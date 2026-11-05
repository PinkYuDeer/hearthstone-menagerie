using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed partial class LocalSemanticCollector
{
    // Store only source coordinates, hashes and semantic identity observations.
    // Log text stays in Hearthstone's original files and is never copied here.
    private const string UpdateCheckpointKey = "semanticUpdateCheckpoint";
    private const int MaximumUpdateSteps = 16384;
    private const long MaximumUpdateBytes = 128L * 1024 * 1024;
    private sealed record UpdateStep(string Kind, string SourceId, long Start, long End, IdentityObservation? Identity = null);
    private sealed record UpdateHeader(string Key, UpdateStep Step);
    private sealed record UpdateSource(SemanticSourceState State, int PendingLength, long Start, string Sha256);
    private sealed record UpdateCheckpoint(int Schema, string CaptureId, string AccountId, string RoomId, string PlayerId, int RoomRound,
        string Server, string SessionId, DateTimeOffset CreatedAt, UpdateSource[] Sources,
        UpdateStep[] Steps, Dictionary<string, string> Builds, JsonElement[] Selections);
    private sealed class UpdateReplay(UpdateCheckpoint checkpoint, Dictionary<string, Source> sources)
    {
        public readonly UpdateCheckpoint Checkpoint = checkpoint;
        public readonly Dictionary<string, Source> Sources = sources;
        public int Step;
        public long? Offset;
    }
    private readonly List<UpdateStep> updateSteps = [];
    private readonly List<UpdateHeader> updateHeaders = [];
    private bool updateHistoryComplete;
    private bool updateCheckpointChecked;
    private UpdateReplay? updateReplay;
    private string? updateAccountId, updateRoomId, updatePlayerId;
    private int? updateRoomRound;
    public bool IsRestoringUpdate => updateReplay is not null;

    public void SetUpdateRecoveryScope(string? accountId, string? roomId, string? playerId, int? roomRound)
    { updateAccountId = accountId; updateRoomId = roomId; updatePlayerId = playerId; updateRoomRound = roomRound; }

    private static bool IsSessionContextPreamble(string text) => System.Text.RegularExpressions.Regex.IsMatch(text,
        @"(?:^|\s)GameState\.DebugPrintGame\(\)\s*-\s*(?:GameType|FormatType|ScenarioID)\s*[=:]\s*[A-Za-z0-9_]+(?:\s|$)");

    private void ObserveUpdateHeader(LogInput input)
    {
        foreach (string key in new[] { "BuildNumber", "GameType", "FormatType", "ScenarioID", "Spectating", "Spectator" })
        {
            if (!input.Text.Contains(key, StringComparison.Ordinal)) continue;
            string category = key is "Spectating" or "Spectator" ? "spectator" : key;
            updateHeaders.RemoveAll(header => header.Key == category && header.Step.SourceId == input.SourceId);
            updateHeaders.Add(new(category, new("log", input.SourceId, input.Offset, input.Offset)));
        }
        if (updateHeaders.Count > 128) updateHeaders.RemoveAt(0);
    }

    private void RememberUpdateRead(SemanticSourceState before, SemanticSourceState after,
        LogInput? first, LogInput? last, CollectorEvent? started, UpdateStep[]? preamble)
    {
        if (nativeRouting || first is null || last is null) return;
        if (started is not null)
        {
            updateSteps.Clear(); updateHistoryComplete = true;
            if (preamble is not null) updateSteps.AddRange(preamble);
            if (IdentityCandidate is { } identityObservation)
                updateSteps.Add(new("identity", identityObservation.Source, 0, 0, identityObservation));
        }
        if (!updateHistoryComplete) return;
        updateSteps.Add(new("log", before.Epoch, started?.Offset ?? first.Offset, last.Offset));
        updateSteps.Add(new("flush", before.Epoch, last.Offset, last.Offset));
        if (updateSteps.Count > MaximumUpdateSteps) InvalidateUpdateHistory(clearCheckpoint: false);
    }

    private void RememberUpdateIdentity(IdentityObservation value)
    {
        if (!nativeRouting && updateHistoryComplete)
        {
            updateSteps.Add(new("identity", value.Source, 0, 0, value));
            if (updateSteps.Count > MaximumUpdateSteps) InvalidateUpdateHistory(clearCheckpoint: false);
        }
    }

    private void InvalidateUpdateHistory(bool clearCheckpoint = true)
    {
        updateHistoryComplete = false; updateSteps.Clear();
        if (clearCheckpoint) store.SetSetting(UpdateCheckpointKey, "");
        if (updateReplay is { } restoring)
            foreach (var source in restoring.Sources.Values) source.Dispose();
        updateReplay = null;
    }

    public void PrepareUpdateRecovery(string? accountId, string? roomId, string? playerId, int? roomRound)
    {
        RetryPendingCommit();
        store.SetSetting(UpdateCheckpointKey, "");
        var status = engine.GetStatus();
        if (nativeRouting || options.PersistSemanticJournal || !updateHistoryComplete || updateReplay is not null
            || HasPendingCommit || !status.Active || status.SessionId is null || accountId is null || roomId is null || playerId is null || roomRound is null
            || store.GetSetting("nativePaused") == "true" || store.GetSetting("nativeReauthenticationRequired") == "true") return;
        var sources = new List<UpdateSource>(); long bytes = 0;
        foreach (var source in active.Values)
        {
            var state = source.State;
            var spans = updateSteps.Where(step => step.Kind == "log" && step.SourceId == state.Epoch).ToArray();
            long start = spans.Length == 0 ? state.Offset : spans.Min(step => step.Start);
            bytes += state.Offset - start;
            if (bytes > MaximumUpdateBytes || !Matches(source.Stream, state)) return;
            sources.Add(new(state with { PendingLine = [] }, state.PendingLine.Length, start,
                HashUpdateRange(source.Stream, start, state.Offset)));
        }
        if (sources.Count is 0 or > 8 || updateSteps.Any(step => step.Kind is "log" or "flush"
            && sources.All(source => source.State.Epoch != step.SourceId))) return;
        var checkpoint = new UpdateCheckpoint(1, store.CaptureId, accountId, roomId, playerId, roomRound.Value,
            store.GetSetting("serverUrl") ?? "", status.SessionId, DateTimeOffset.UtcNow,
            sources.ToArray(), updateSteps.ToArray(), new(cardDataSourceBuilds), store.CurrentSelections().ToArray());
        string serialized = JsonSerializer.Serialize(checkpoint, AgentJson.Options);
        if (Encoding.UTF8.GetByteCount(serialized) <= 1024 * 1024) store.SetSetting(UpdateCheckpointKey, serialized);
    }

    private static string HashUpdateRange(FileStream stream, long start, long end)
    {
        stream.Position = start;
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        byte[] block = new byte[64 * 1024]; long remaining = end - start;
        while (remaining > 0)
        {
            int count = stream.Read(block, 0, (int)Math.Min(block.Length, remaining));
            if (count == 0) throw new EndOfStreamException();
            hash.AppendData(block, 0, count); remaining -= count;
        }
        return Convert.ToHexStringLower(hash.GetHashAndReset());
    }

    private bool TryRestoreUpdate(Dictionary<string, string> desired)
    {
        if (!updateCheckpointChecked)
        {
            updateCheckpointChecked = true;
            string? serialized = store.GetSetting(UpdateCheckpointKey);
            if (string.IsNullOrEmpty(serialized)) return false;
            // Single-use: a crash during reconstruction never replays unbounded
            // old input on every launch. A later update creates a new checkpoint.
            store.SetSetting(UpdateCheckpointKey, "");
            var opened = new Dictionary<string, Source>(StringComparer.Ordinal);
            try
            {
                var saved = JsonSerializer.Deserialize<UpdateCheckpoint>(serialized, AgentJson.Options);
                if (saved is null || saved.Schema != 1 || saved.Sources is null || saved.Steps is null || saved.Builds is null || saved.Selections is null
                    || saved.Selections.Length > 16 || saved.Builds.Count > 32 || saved.CaptureId != store.CaptureId
                    || saved.AccountId != updateAccountId || saved.RoomId != updateRoomId || saved.PlayerId != updatePlayerId || saved.RoomRound != updateRoomRound
                    || saved.Server != store.GetSetting("serverUrl") || saved.Sources.Length is 0 or > 8
                    || saved.Steps.Length is 0 or > MaximumUpdateSteps
                    || DateTimeOffset.UtcNow - saved.CreatedAt is var age && (age < TimeSpan.Zero || age > TimeSpan.FromMinutes(15))
                    || store.GetSetting("nativePaused") == "true" || store.GetSetting("nativeReauthenticationRequired") == "true"
                    || store.GetSetting("semanticSavedBoundaryRecoveryRevoked") == "true") return false;
                long total = 0;
                foreach (var item in saved.Sources)
                {
                    var state = item.State;
                    var durable = store.SemanticSources().SingleOrDefault(source => source.Epoch == state.Epoch);
                    if (durable is null || JsonSerializer.Serialize(durable with { PendingLine = [] }, AgentJson.Options)
                        != JsonSerializer.Serialize(state, AgentJson.Options) || item.Start < 0 || item.Start > state.Offset || item.PendingLength < 0
                        || item.PendingLength > 1024 * 1024 || item.PendingLength > state.Offset
                        || !desired.TryGetValue(state.Path, out var kind) || kind != state.Kind
                        || !File.Exists(state.Path) || (total += state.Offset - item.Start) > MaximumUpdateBytes)
                        throw new InvalidDataException("Update source changed.");
                    var stream = Open(state.Path);
                    var source = new Source(stream, state);
                    opened.Add(state.Epoch, source);
                    if (identity(stream) != state.FileIdentity || !Matches(stream, state)
                        || HashUpdateRange(stream, item.Start, state.Offset) != item.Sha256)
                        throw new InvalidDataException("Update input no longer matches its saved cursor.");
                    byte[] pending = new byte[item.PendingLength];
                    stream.Position = state.Offset - pending.Length; stream.ReadExactly(pending);
                    source.State = state with { PendingLine = pending };
                }
                foreach (var step in saved.Steps)
                    if (step.Kind is "log" or "flush" && (!opened.TryGetValue(step.SourceId, out var source)
                        || step.Start < 0 || step.End < step.Start || step.End >= source.State.Offset - source.State.PendingLine.Length)
                        || step.Kind is not ("log" or "flush" or "identity")
                        || step.Kind == "identity" && step.Identity is null)
                        throw new InvalidDataException("Invalid update reconstruction coordinates.");
                engine = new(sink); nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
                foreach (var (key, value) in saved.Builds) cardDataSourceBuilds[key] = value;
                updateReplay = new(saved, opened);
            }
            catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or JsonException or ArgumentException)
            {
                foreach (var source in opened.Values) source.Dispose();
                return false;
            }
        }
        if (updateReplay is not { } pendingReplay) return false;
        try
        {
            if (pendingReplay.Checkpoint.AccountId != updateAccountId || pendingReplay.Checkpoint.RoomId != updateRoomId
                || pendingReplay.Checkpoint.PlayerId != updatePlayerId || pendingReplay.Checkpoint.RoomRound != updateRoomRound
                || pendingReplay.Checkpoint.CaptureId != store.CaptureId || store.GetSetting("nativePaused") == "true"
                || store.GetSetting("nativeReauthenticationRequired") == "true")
                throw new InvalidDataException("Update recovery authorization changed.");
            var clock = Stopwatch.StartNew();
            while (pendingReplay.Step < pendingReplay.Checkpoint.Steps.Length)
            {
                var step = pendingReplay.Checkpoint.Steps[pendingReplay.Step];
                sink.Events.Clear();
                if (step.Kind == "identity")
                {
                    engine.ObserveIdentity(step.Identity!, true); IdentityCandidate = step.Identity;
                    lastIdentityAt = step.Identity!.ObservedAt;
                    Derive(new("", step.SourceId, lastIdentityAt.UtcTicks, lastIdentityAt));
                }
                else
                {
                    var source = pendingReplay.Sources[step.SourceId];
                    if (step.Kind == "flush")
                    {
                        engine.FlushRecruitmentObservation();
                        Derive(new("", step.SourceId, step.Start, DateTimeOffset.UtcNow));
                    }
                    else
                    {
                        long offset = pendingReplay.Offset ?? step.Start;
                        source.Stream.Position = offset;
                        using var line = new MemoryStream();
                        while (true)
                        {
                            int next = source.Stream.ReadByte();
                            if (next < 0 || source.Stream.Position > source.State.Offset - source.State.PendingLine.Length)
                                throw new InvalidDataException("Incomplete reconstruction line.");
                            if (next == 10) break;
                            if (line.Length >= 1024 * 1024) throw new InvalidDataException("Oversized reconstruction line.");
                            line.WriteByte((byte)next);
                        }
                        var input = new LogInput(Encoding.UTF8.GetString(line.GetBuffer(), 0, (int)line.Length).TrimEnd('\r'),
                            step.SourceId, offset, DateTimeOffset.UtcNow, false, SourceKind: source.State.Kind, SourceSessionId: source.SessionId);
                        ObserveUpdateHeader(input); FeedWithCardData(input); Derive(input);
                        pendingReplay.Offset = source.Stream.Position;
                        if (offset < step.End)
                        {
                            if (pendingReplay.Offset > step.End) throw new InvalidDataException("Reconstruction cursor crossed its last line.");
                            if (clock.ElapsedMilliseconds >= 25) return true;
                            continue;
                        }
                        pendingReplay.Offset = null;
                    }
                }
                pendingReplay.Step++;
                if (clock.ElapsedMilliseconds >= 25) return true;
            }
            if (engine.GetStatus().SessionId != pendingReplay.Checkpoint.SessionId || !engine.GetStatus().Active)
                throw new InvalidDataException("Update reconstruction did not recover the same game.");
            foreach (var item in pendingReplay.Checkpoint.Sources)
            {
                using var current = Open(item.State.Path);
                if (identity(current) != item.State.FileIdentity || !Matches(current, item.State)
                    || HashUpdateRange(current, item.Start, item.State.Offset) != item.Sha256)
                    throw new InvalidDataException("Update source changed during reconstruction.");
            }
            foreach (var source in pendingReplay.Sources.Values) active.Add(source.State.Path, source);
            updateSteps.Clear(); updateSteps.AddRange(pendingReplay.Checkpoint.Steps); updateHistoryComplete = true;
            updateReplay = null; waitForFreshGame = false; lostContinuitySession = null; firstTick = false; authorizedTails = null;
            store.RestoreUpdateSelections(pendingReplay.Checkpoint.Selections);
            store.SetSetting("semanticSkipResume", "false");
            sink.Events.Clear();
            return true;
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or InvalidOperationException)
        {
            InvalidateUpdateHistory(); engine = new(sink); sink.Events.Clear();
            nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
            return false;
        }
    }
}

public sealed partial class SpoolStore
{
    internal void RestoreUpdateSelections(IReadOnlyList<JsonElement> selections)
    {
        lock (gate)
        {
            currentSelections.Clear(); currentSelectionSession = null;
            foreach (var item in selections.TakeLast(16))
            {
                currentSelections.Add(item.Clone());
                if (item.TryGetProperty("sessionId", out var session)) currentSelectionSession = session.GetString();
            }
        }
    }
}

public sealed partial class AgentHost
{
    private string? UpdateRecoveryPlayerId()
    {
        var context = accountSession is null ? null : ingestV2Session?.GetCompanionContext(accountSession.AccountId);
        return context is { } value && value.TryGetProperty("playerId", out var player) ? player.GetString() : null;
    }
}
