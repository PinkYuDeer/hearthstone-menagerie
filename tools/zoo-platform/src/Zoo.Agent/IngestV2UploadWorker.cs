using System.Text.Json;
using System.Collections.Concurrent;

namespace Zoo.Agent;

/// <summary>Strict, opt-in delivery of durable semantic observations to ingest-v2.</summary>
public sealed class IngestV2UploadWorker(SpoolStore store, IngestV2Session session, Func<DeviceCredential?> credential,
    Func<IngestV2CaptureDecision>? captureGate = null, bool requireServerState = false, GameArchiveCoordinator? archiveCoordinator = null)
{
    private readonly SemaphoreSlim sendGate = new(1, 1);
    public string? LastError { get; private set; }
    private readonly ConcurrentQueue<GameArchiveBoundary> pendingArchives = new();
    public void EnqueueArchive(GameArchiveBoundary boundary) => pendingArchives.Enqueue(boundary);

    public async Task<bool> TickAsync(CancellationToken ct = default)
    {
        if (!await sendGate.WaitAsync(0, ct)) return false;
        try
        {
            var auth = credential();
            if (auth is null || store.GetSetting("recoveryRequired") == "true"
                || !string.IsNullOrEmpty(store.GetSetting("uploadPausedReason"))) return false;
            if (captureGate?.Invoke() is { Upload: false }) return false;
            StoredObservation[] rows = [];
            try
            {
                if (session.SessionToken is null) await session.LoginAsync(ct);
                if (session.CaptureId is null)
                    await session.EnsureCaptureAsync(auth.CaptureId, "agent:" + auth.CaptureId,
                        new { provider = "zoo-agent", profileDigest = auth.ProfileDigest }, ct);
                if (requireServerState)
                {
                    var status = await session.StatusAsync(new { gameActive = captureGate?.Invoke().Upload }, ct);
                    if (!status.TryGetProperty("webState", out var webState) || webState.ValueKind != JsonValueKind.Object
                        || !webState.TryGetProperty("state", out var state) || state.ValueKind != JsonValueKind.String || state.GetString() != "in_room")
                    { LastError = "ingest-v2 web state is not in_room"; return false; }
                }
                rows = store.NextObservations(semanticOnly: true, maximumCount: CollectorApi.MaximumObservationBatchCount,
                    maximumBytes: CollectorApi.MaximumObservationBatchBytes);
                if (rows.Length == 0) return await DrainArchivesAsync(ct);
                var events = rows.Select(row => IngestV2EventMapper.Map(row, auth.CaptureId)).ToArray();
                ValidateContiguous(events, session.Ack + 1);
                await session.UploadAsync(events, ct);
                var receipts = rows.Select(row => AgentJson.Element(new
                {
                    status = "accepted", receiptId = "ingest-v2:" + row.Metadata.ObservationId,
                    observationId = row.Metadata.ObservationId, controlSeq = row.Metadata.ControlSeq
                })).ToArray();
                store.AcceptObservations(rows, receipts);
                if (store.PendingSemantic().Count == 0) await DrainArchivesAsync(ct);
                LastError = null;
                return true;
            }
            catch (InvalidDataException error)
            {
                LastError = error.Message;
                store.SetSetting("uploadPausedReason", "ingest-v2_event_provenance_required");
                return false;
            }
            catch (Exception error) when (error is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                LastError = error.Message;
                if (rows.Length > 0) store.RetryObservations(rows, DateTimeOffset.UtcNow);
                return false;
            }
        }
        finally { sendGate.Release(); }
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
            if (!events[i].TryGetProperty("sequence", out var sequence) || !sequence.TryGetInt64(out var value)
                || value != expected + i) throw new InvalidDataException("ingest-v2 semantic sequence is not contiguous.");
    }
}
