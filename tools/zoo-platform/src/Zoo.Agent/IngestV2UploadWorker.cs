using System.Text.Json;
using System.Collections.Concurrent;

namespace Zoo.Agent;

/// <summary>Strict delivery of durable semantic observations to ingest-v2.</summary>
public sealed class IngestV2UploadWorker(SpoolStore store, IngestV2Session session, Func<DeviceCredential?> credential,
    Func<IngestV2CaptureDecision>? captureGate = null, bool requireServerState = false,
    GameArchiveCoordinator? archiveCoordinator = null, Func<DeviceCredential, object>? captureContext = null,
    Func<PartyStatusDecision>? partyStatus = null, Func<PartyStatusDecision>? selectionStatus = null,
    Func<PartyStatusDecision>? matchmakingStatus = null, Func<string?>? gameSessionId = null)
{
    public const string ProvenancePauseReason = "ingest-v2_event_provenance_required";
    public const int MaximumObservationBatchCount = 64;
    public const int MaximumObservationBatchBytes = 512 * 1024;
    private readonly SemaphoreSlim sendGate = new(1, 1);
    // The server drops an idle compression stream (or all of them on restart)
    // and asks for a fresh epoch. That is a resync, not a failure: resend at
    // once. Only a stream that keeps refusing falls back to the usual backoff.
    private const int MaximumImmediateResyncs = 3;
    private int consecutiveResyncs;
    public string? LastError { get; private set; }
    private readonly ConcurrentQueue<GameArchiveBoundary> pendingArchives = new();
    public void EnqueueArchive(GameArchiveBoundary boundary) => pendingArchives.Enqueue(boundary);
    public void AuthorizationRecovered() => LastError = null;
    public static TimeSpan Backoff(int attempts) => TimeSpan.FromSeconds(Math.Min(300, Math.Pow(2, Math.Min(8, attempts))) * (0.8 + Random.Shared.NextDouble() * 0.4));

    public async Task<bool> TickAsync(CancellationToken ct = default)
    {
        if (!await sendGate.WaitAsync(0, ct)) return false;
        try
        {
            var auth = credential();
            if (auth is null || store.GetSetting("recoveryRequired") == "true"
                || !string.IsNullOrEmpty(store.GetSetting("uploadPausedReason"))) return false;
            StoredObservation[] rows = [];
            try
            {
                if (session.SessionToken is null) await session.LoginAsync(ct);
                if (session.CaptureId is null)
                {
                    await session.EnsureCaptureAsync(auth.CaptureId, "agent-" + auth.CaptureId,
                        captureContext?.Invoke(auth) ?? new { provider = "zoo-agent", profileDigest = auth.ProfileDigest,
                            gameUuid = "agent-" + auth.CaptureId }, ct);
                    store.ReconcileIngestV2Ack(session.Ack);
                    session.StartTransport(store.IngestV2BaselinePlayers());
                }
                var decision = captureGate?.Invoke();
                if (requireServerState)
                {
                    // Live party, choice and matchmaking reports ride on this heartbeat.
                    var status = await session.StatusAsync(new { gameActive = decision?.GameActive == true }, ct, partyStatus?.Invoke() ?? default, selectionStatus?.Invoke() ?? default, matchmakingStatus?.Invoke() ?? default);
                    if (!status.TryGetProperty("webState", out var webState) || webState.ValueKind != JsonValueKind.Object
                        || !webState.TryGetProperty("state", out var state) || state.ValueKind != JsonValueKind.String || state.GetString() != "in_room")
                    { ClearRecoveredIdleError(); return false; }
                    string scope = "";
                    if (status.TryGetProperty("context", out var context) && context.ValueKind == JsonValueKind.Object
                        && session.RoomId is not null && session.RoomRound is not null)
                    {
                        scope = JsonSerializer.Serialize(new { roomId = session.RoomId, roomRound = session.RoomRound,
                            attemptId = context.TryGetProperty("attemptId", out var attempt) && attempt.ValueKind == JsonValueKind.String ? attempt.GetString() : null });
                    }
                    if (webState.TryGetProperty("uploadRequired", out var required) && required.ValueKind == JsonValueKind.False)
                    {
                        string? stoppedSession = gameSessionId?.Invoke();
                        if (!string.IsNullOrWhiteSpace(stoppedSession))
                        {
                            store.StopIngestV2GameUpload(stoppedSession, session.Ack, scope);
                            session.StartTransport(store.IngestV2BaselinePlayers());
                        }
                        ClearRecoveredIdleError(); return false;
                    }
                    store.ResumeIngestV2GameUpload();
                    decision = captureGate?.Invoke();
                }
                if (decision is { Upload: false }) { ClearRecoveredIdleError(); return false; }
                rows = store.NextObservations(semanticOnly: true, maximumCount: MaximumObservationBatchCount,
                    maximumBytes: MaximumObservationBatchBytes);
                var unattributed = rows.Where(IngestV2EventMapper.Unattributed).ToArray();
                if (unattributed.Length > 0)
                {
                    bool dropped = store.DropUnattributedObservations(unattributed);
                    rows = [];
                    return dropped;
                }
                if (rows.Length == 0)
                {
                    bool archived = await DrainArchivesAsync(ct);
                    ClearRecoveredIdleError();
                    return archived;
                }
                rows = store.AssignIngestV2Sequences(rows, session.Ack + 1);
                long firstSequence = rows[0].IngestSequence!.Value;
                var events = rows.Select(row => IngestV2EventMapper.Map(row, auth.CaptureId, row.IngestSequence!.Value)).ToArray();
                ValidateContiguous(events, session.Ack + 1);
                var uploaded = await session.UploadAsync(events,
                    chunk => store.PrepareIngestV2Upload(rows, chunk), ct);
                var receipts = rows.Select(row => AgentJson.Element(new
                {
                    status = "accepted", receiptId = "ingest-v2:" + row.Metadata.ObservationId,
                    observationId = row.Metadata.ObservationId, controlSeq = row.Metadata.ControlSeq
                })).ToArray();
                store.CommitIngestV2Batch(rows, receipts, uploaded.Ack, uploaded.NextEpoch,
                    uploaded.NextChunk, uploaded.BaselinePlayers);
                if (store.PendingSemantic().Count == 0) await DrainArchivesAsync(ct);
                LastError = null;
                consecutiveResyncs = 0;
                return true;
            }
            catch (HttpRequestException error) when (IsResync(error) && consecutiveResyncs < MaximumImmediateResyncs)
            {
                consecutiveResyncs++;
                session.RequireRecovery();
                return true;
            }
            catch (IngestV2TransportException error)
            {
                LastError = error.Message;
                session.RequireRecovery();
                if (rows.Length > 0) store.RetryObservations(rows, DateTimeOffset.UtcNow);
                return false;
            }
            catch (InvalidDataException error)
            {
                LastError = error.Message;
                store.SetSetting("uploadPausedReason", ProvenancePauseReason);
                return false;
            }
            catch (Exception error) when (error is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                LastError = error.Message;
                session.RequireRecovery(error is HttpRequestException http
                    && http.StatusCode == System.Net.HttpStatusCode.Unauthorized);
                if (rows.Length > 0) store.RetryObservations(rows, DateTimeOffset.UtcNow);
                return false;
            }
        }
        finally { sendGate.Release(); }
    }

    private static bool IsResync(HttpRequestException error) => error.StatusCode == System.Net.HttpStatusCode.Conflict
        && error.Message.EndsWith(": reset_required", StringComparison.Ordinal);

    private void ClearRecoveredIdleError()
    {
        // No eligible rows can also mean pending observations are in backoff.
        // A healthy heartbeat proves recovery only once all delivery is done.
        if (store.PendingSemantic().Count == 0 && pendingArchives.IsEmpty) LastError = null;
    }

    private async Task<bool> DrainArchivesAsync(CancellationToken ct)
    {
        if (archiveCoordinator is null || !session.ArchiveEnabled || session.RoomId is null || session.AccountId is null
            || session.GameUuid is null || session.RoomRound is not int round || round < 1) return false;
        bool uploaded = false;
        while (pendingArchives.TryPeek(out var boundary))
        {
            var context = new GameArchiveUploadContext(true, session.RoomId, round, session.GameUuid, session.AccountId);
            await archiveCoordinator.CompleteAsync(boundary, context, ct);
            pendingArchives.TryDequeue(out _);
            uploaded = true;
        }
        return uploaded;
    }

    private static void ValidateContiguous(IReadOnlyList<JsonElement> events, long expected)
    {
        for (int i = 0; i < events.Count; i++)
            if (!events[i].TryGetProperty("seq", out var sequence) || !sequence.TryGetInt64(out var value)
                || value != expected + i) throw new InvalidDataException("ingest-v2 semantic sequence is not contiguous.");
    }
}
