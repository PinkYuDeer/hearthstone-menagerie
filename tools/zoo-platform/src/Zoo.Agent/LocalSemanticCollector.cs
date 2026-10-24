using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed partial class LocalSemanticCollector : ILocalCollector
{
    private sealed class Source(FileStream stream, SemanticSourceState state) : IDisposable
    {
        public FileStream Stream { get; } = stream;
        public SemanticSourceState State { get; set; } = state;
        public string SessionId { get; } = SemanticSourceContext.SessionId(state.Path);
        public void Dispose() => Stream.Dispose();
    }
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private readonly SpoolStore store;
    private readonly AgentOptions options;
    private readonly MatchmakingLogObserver matchmaking;
    public MatchmakingObservation? Matchmaking => matchmaking.Current;
    private readonly Func<FileStream, string> identity;
    private readonly Func<long>? readLimit;
    private readonly Dictionary<string, Source> active = new(StringComparer.OrdinalIgnoreCase);
    private Dictionary<string, long>? catchUpTargets;
    // At most one parsed input block is held. Its parser state stays advanced,
    // but its durable cursor does not move until this exact commit succeeds.
    private sealed record PendingSemanticCommit(string CaptureId, string? SourceEpoch, string? SessionId,
        Action Commit, int EventCount, long Bytes);
    private PendingSemanticCommit? pendingCommit;
    private long inputGeneration;
    private bool simulationInputFinished;
    public bool HasPendingCommit => pendingCommit is not null;
    public int PendingCommitEvents => pendingCommit is { } pending ? Math.Max(1, pending.EventCount) : 0;
    public long PendingCommitBytes => pendingCommit?.Bytes ?? 0;
    public string? BoundNativeSessionId => boundNativeSession;
    private static bool TransientCommitFailure(Exception error) => error is SpoolCapacityException
        || error is Microsoft.Data.Sqlite.SqliteException { SqliteErrorCode: 5 or 6 or 13 };
    private void CommitOrHold(Action commit, IReadOnlyList<CollectorEvent> events,
        IReadOnlyList<SemanticJournalEntry> inputs, string? sourceEpoch, string? sessionId)
    {
        if (pendingCommit is not null) throw new InvalidOperationException("已有解析批次等待落盘，不能继续解析或提交另一批次。");
        try { commit(); }
        catch (Exception error) when (TransientCommitFailure(error))
        {
            pendingCommit = new(store.CaptureId, sourceEpoch, sessionId, commit, events.Count,
                inputs.Sum(input => (long)Encoding.UTF8.GetByteCount(input.Payload))
                + events.Sum(value => (long)JsonSerializer.SerializeToUtf8Bytes(value, AgentJson.Options).Length));
            sink.Events.Clear(); throw;
        }
    }
    public bool RetryPendingCommit()
    {
        if (pendingCommit is not { } pending) return false;
        if (pending.CaptureId != store.CaptureId)
            throw new InvalidOperationException("已解析待落盘事件仍属于原采集会话；禁止提交到另一账号或接收房间。");
        try { pending.Commit(); pendingCommit = null; sink.Events.Clear(); return true; }
        catch (Exception error) when (TransientCommitFailure(error)) { throw; }
        catch { pendingCommit = null; RecoverParserAfterFailure(); throw; }
    }
    // Only explicit confirmed reset/logout may discard this volatile evidence.
    public void DiscardPendingCommit() => pendingCommit = null;
    private readonly Sink sink = new();
    private readonly byte[] buffer;
    private CollectorEngine engine;
    private SemanticCapturePlan plan = new();
    private string captureId;
    private bool firstTick = true;
    private string? inputReadError;
    private Dictionary<string, SemanticSourceState?>? authorizedTails;
    private readonly Dictionary<int, int> nextOpponents = [];
    private readonly HashSet<string> emittedPairings = [];
    private int lastRound;
    private string? lastGift;
    private DateTimeOffset lastIdentityAt;
    private bool nativeRouting;
    private string? boundNativeSession;
    private sealed record PendingNativeBatch(Source Source, SemanticSourceState After,
        List<SemanticJournalEntry> Inputs, List<CollectorEvent> Events, int? GameStartIndex);
    private PendingNativeBatch? nativePending;
    private bool nativeDefinitionReady;
    private int? nativeGameEntity;
    private string? lostContinuitySession;
    public string? PendingGameSessionId => !HasPendingCommit && nativeDefinitionReady ? nativePending?.Events.LastOrDefault(e => e.Kind == "game_started")?.SessionId : null;
    public bool PendingRestoredSnapshot => nativePending?.Events.Any(e => e.Kind == "coverage_gap"
        && AgentJson.Element(e.Data).TryGetProperty("reason", out var reason) && reason.GetString() == "restored_game_snapshot") == true;
    public bool PendingJoinedInProgress => nativePending?.Events.Any(e => e.Kind == "coverage_gap"
        && AgentJson.Element(e.Data).TryGetProperty("reason", out var reason) && reason.GetString() == "started_mid_game") == true;
    public string? PendingGameUuid => engine.GetStatus().GameUuid;
    public void EnableNativeRouting(string? boundSession = null) { nativeRouting = true; boundNativeSession = boundSession; }
    public void ArmNativeInput(string? selectedDirectory)
    {
        if (options.FixtureInput is null && options.SimulationRunId is null) matchmaking.Arm(selectedDirectory);
        if (authorizedTails is not null || options.SimulationRunId is not null
            || active.Count > 0 || nativePending is not null) return;
        var tails = new Dictionary<string, SemanticSourceState?>(StringComparer.OrdinalIgnoreCase);
        foreach (var (path, kind) in DesiredSources(selectedDirectory))
        {
            if (!File.Exists(path)) continue;
            try
            {
                using var stream = Open(path);
                long offset = stream.Length;
                bool partial = false;
                if (offset > 0) { stream.Position = offset - 1; partial = stream.ReadByte() != 10; }
                tails[path] = new("", path, kind, identity(stream), WindowsFileIdentity.Fingerprint(stream), offset,
                    CursorFingerprint(stream, offset), [], partial, "open");
            }
            // A temporarily inaccessible file must not prevent remembered login.
            // Its existing bytes are excluded when it becomes readable later.
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { tails[path] = null; }
        }
        // Pin the consented input boundary before networking. A delayed first
        // handshake must not skip a game that starts while the server is down.
        // Only bounded cursor metadata is retained; no log content is cached.
        authorizedTails = tails;
    }
    public void ResetNativeUser()
    {
        DiscardPendingCommit();
        Stop(); engine = new(sink); sink.Events.Clear(); boundNativeSession = null;
        nativeDefinitionReady = false; nativeGameEntity = null; lostContinuitySession = null;
        nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
        waitForFreshGame = true;
    }
    public void CommitNativeSession(string sessionId)
    {
        if (nativePending is not { } pending || PendingGameSessionId != sessionId) return;
        var before = pending.Source.State;
        var events = pending.Events.Where(plan.Allows).Select(plan.Project).ToArray();
        string? connectionKey = PendingGameConnectionKey;
        CommitOrHold(() =>
        {
            store.CommitSemantic(before, pending.After, pending.Inputs, events, pending.GameStartIndex, nativeGameSessionId: sessionId);
            CommitNativeConnectionIdentity(sessionId, connectionKey);
            pending.Source.State = pending.After; boundNativeSession = sessionId; nativePending = null;
        }, events, pending.Inputs, before.Epoch, sessionId);
    }
    private long VisibleLength(FileStream file) => readLimit is null ? file.Length : Math.Min(file.Length, Math.Max(0, readLimit()));
    public bool CaughtUp => !HasPendingCommit && bootstrap is null && active.Count > 0 && active.Values.All(s => s.State.Offset == VisibleLength(s.Stream) && s.State.PendingLine.Length == 0);
    // An unterminated line is already read: waiting for its newline must not spin.
    // A classified native start waits for routing, not more log bytes.
    public bool HasUnreadInput => HasPendingCommit || bootstrap is not null || (nativePending is { } pending
        ? !nativeDefinitionReady && pending.After.Offset < VisibleLength(pending.Source.Stream)
        : active.Values.Any(s => s.State.Offset < VisibleLength(s.Stream)));
    public bool ContinueCatchUp()
    {
        if (HasPendingCommit) return false;
        // Fix a finite horizon for this upload opportunity. A log that keeps
        // growing faster than parsing must not starve uploads or plan polling.
        if (bootstrap is not null) return true; // Bootstrap already pins End.
        if (nativePending is not null && nativeDefinitionReady) { catchUpTargets = null; return false; }
        catchUpTargets ??= [];
        foreach (var source in active.Values) catchUpTargets.TryAdd(source.State.Epoch, VisibleLength(source.Stream));
        bool remaining = nativePending is { } pending
            ? pending.After.Offset < catchUpTargets.GetValueOrDefault(pending.Source.State.Epoch)
            : active.Values.Any(source => source.State.Offset < catchUpTargets[source.State.Epoch]);
        if (!remaining) catchUpTargets = null;
        return remaining;
    }
    public bool HasPendingNativeInput => nativePending is not null;
    public long ConsumedInputBytes => active.Values.Select(s => s.State.Offset).DefaultIfEmpty(0).Max();
    public CollectorStatus CurrentStatus => bootstrap is null ? engine.GetStatus()
        : engine.GetStatus() with { Active = false, SessionId = null, Round = 0, Phase = "unknown" };
    public IdentityObservation? IdentityCandidate { get; private set; }
    private BridgeIdentityDiagnostics bridgeIdentity = new();
    public BridgeIdentityDiagnostics RefreshBridgeIdentityDiagnostics()
    {
        if (options.FixtureInput is null && options.SimulationRunId is null) ReadGameBridgeSnapshot(apply: false);
        return bridgeIdentity;
    }

    public LocalSemanticCollector(SpoolStore store, AgentOptions options, Func<FileStream, string>? fileIdentity = null, Func<long>? readLimit = null,
        Func<IdentityObservation?>? currentGameIdentity = null)
    {
        this.store = store; this.options = options; identity = fileIdentity ?? WindowsFileIdentity.Read; this.readLimit = readLimit;
        matchmaking = new(identity);
        buffer = new byte[options.FrameBytes]; captureId = store.CaptureId;
        bootstrapIdentity = currentGameIdentity ?? ReadActiveGameIdentity;
        allowCurrentGameBootstrap = options.FixtureInput is null || currentGameIdentity is not null;
        engine = new(sink); Restore();
        if (options.SimulationRunId is null && !options.PersistSemanticJournal && store.SemanticSources().Any(s => s.Status == "open"))
        { store.SetSetting("semanticSkipResume", "true"); waitForFreshGame = true; lostContinuitySession = store.GetSetting("nativeGameSessionId"); }
        if (store.GetSetting("capturePlan") is string saved)
            try { plan = SemanticCapturePlan.Parse(JsonDocument.Parse(saved).RootElement); } catch (JsonException) { }
    }

    public void ApplyCapturePlan(JsonElement value)
    {
        var next = SemanticCapturePlan.Parse(value);
        store.SetSetting("capturePlan", value.GetRawText()); plan = next;
    }

    private void Restore()
    {
        engine = new(sink); nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
        foreach (var entry in store.SemanticJournal())
        {
            sink.Events.Clear();
            if (entry.Kind == "log")
            {
                var input = JsonSerializer.Deserialize<LogInput>(entry.Payload, AgentJson.Options)!;
                engine.Feed(input); Derive(input);
            }
            else if (entry.Kind == "flush_recruitment")
            {
                var input = JsonSerializer.Deserialize<LogInput>(entry.Payload, AgentJson.Options)!;
                engine.FlushRecruitmentObservation(); Derive(input);
            }
            else if (entry.Kind == "identity")
            {
                var observation = JsonSerializer.Deserialize<IdentityObservation>(entry.Payload, AgentJson.Options)!;
                engine.ObserveIdentity(observation, true);
                Derive(new("", observation.Source, observation.ObservedAt.UtcTicks, observation.ObservedAt));
            }
            else if (entry.Kind == "gap")
            {
                var gap = JsonSerializer.Deserialize<Gap>(entry.Payload, AgentJson.Options)!;
                engine.NotifySourceGap(gap.Reason, gap.SourceId, gap.ObservedAt);
            }
        }
        sink.Events.Clear();
    }

    private Dictionary<string, string> DesiredSources(string? selectedDirectory)
    {
        string? session = options.FixtureInput is null && selectedDirectory is not null ? WindowsLogLocator.CurrentSession(selectedDirectory) : null;
        return options.FixtureInput is string fixture
            ? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { [Path.GetFullPath(fixture)] = "power-log" }
            : session is null ? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            : new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            { [Path.Combine(session, "Power.log")] = "power-log", [Path.Combine(session, "Bob.log")] = "bob-log", [Path.Combine(session, "Zone.log")] = "zone-log" };
    }

    public void Tick(string? selectedDirectory)
    {
        if (nativeRouting && options.FixtureInput is null && options.SimulationRunId is null)
        {
            matchmaking.Arm(selectedDirectory); matchmaking.Tick(selectedDirectory);
            var status = CurrentStatus;
            if (status.Active && (status.Phase == "hero_selection" || status.Round > 0)) matchmaking.Clear();
        }
        if (RetryPendingCommit()) return;
        if (inputReadError is string readError) throw new InvalidDataException(readError);
        var desired = DesiredSources(selectedDirectory);
        if (bootstrap is not null) { AdvanceBootstrap(desired); return; }
        if (nativePending is null && active.Values.Any(TryBeginBootstrap)) { AdvanceBootstrap(desired); return; }
        if (nativePending is not null)
        {
            var pending = nativePending;
            string path = pending.Source.State.Path;
            string? available = ExistingSourcePath(path, pending.Source.State.Kind, pending.Source.State);
            bool valid = desired.ContainsKey(path) && available is not null && Matches(pending.Source.Stream, pending.After);
            if (valid) { using var current = Open(available!); valid = identity(current) == pending.Source.State.FileIdentity && Matches(current, pending.After); }
            if (valid)
            {
                if (!nativeDefinitionReady) ReadOne(pending.Source);
                return;
            }
            // A half-written game must not pin the reader to a dead stream.
            // Discard its unbound in-memory definition and seek a verified start.
            RecoverParserAfterFailure(force: true);
            Close(path, "incomplete_game_source_changed", true);
            firstTick = false;
        }
        if (!string.IsNullOrWhiteSpace(lostContinuitySession))
        {
            var lost = lostContinuitySession;
            var gap = new CollectorEvent("lost_" + Guid.NewGuid().ToString("N"), 0, "coverage_gap", lost, null, "unknown",
                DateTimeOffset.UtcNow, null, "local-state", 0, false, new { reason = "local_parser_state_lost_waiting_for_new_game" });
            store.CommitSemantic(null, null, [], [gap]); lostContinuitySession = null;
        }
        bool switched = captureId != store.CaptureId;
        if (switched && nativeRouting) { captureId = store.CaptureId; switched = false; }
        if (switched)
        {
            foreach (var source in active.Values) source.Dispose(); active.Clear();
            captureId = store.CaptureId; engine = new(sink); sink.Events.Clear(); nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null; plan = new();
        }
        bool resumed = store.GetSetting("semanticSkipResume") == "true";
        // --from-now applies equally to the explicit fixture used by acceptance
        // tests; a fixture is still a file source and must not make old bytes
        // eligible merely because it was passed on the command line.
        bool tailExisting = (options.FixtureInput is null || options.StartFromEnd) && (firstTick || resumed || switched);

        foreach (var pair in active.ToArray())
        {
            var source = pair.Value;
            if (!Matches(source.Stream, source.State)) { Close(pair.Key, "source_truncated_or_rewritten", true); continue; }
            string? current = null;
            // Drain a proven renamed source, but still notice a replacement at
            // its live path so the old epoch closes once its own tail commits.
            string? available = File.Exists(pair.Key) ? pair.Key : ExistingSourcePath(pair.Key, source.State.Kind, source.State);
            if (available is not null) { using var file = Open(available); current = identity(file); }
            bool rotated = current != source.State.FileIdentity || !desired.ContainsKey(pair.Key);
            ReadOne(source);
            if (nativePending is not null) return;
            if (rotated && source.State.Offset >= source.Stream.Length) Close(pair.Key, "source_rotated", source.State.PendingLine.Length > 0);
        }
        foreach (var pair in desired)
        {
            string? available = ExistingSourcePath(pair.Key, pair.Value);
            if (active.ContainsKey(pair.Key) || available is null) continue;
            var stream = Open(available);
            try
            {
                string id = identity(stream);
                var old = store.SemanticSources().LastOrDefault(s => s.Path.Equals(pair.Key, StringComparison.OrdinalIgnoreCase) && s.Status == "open");
                SemanticSourceState state;
                if (!resumed && !switched && old is not null && old.FileIdentity == id && Matches(stream, old)) state = old;
                else
                {
                    if (old is not null) CloseState(old, resumed ? "authorization_resumed_from_now" : "source_changed_or_unavailable", options.SimulationRunId is null);
                    SemanticSourceState? anchor = null;
                    authorizedTails?.TryGetValue(pair.Key, out anchor);
                    bool anchored = tailExisting && anchor is not null && anchor.FileIdentity == id && Matches(stream, anchor);
                    long offset = anchored ? anchor!.Offset : tailExisting && (authorizedTails is null
                        || authorizedTails.TryGetValue(pair.Key, out var unavailable) && unavailable is null) ? stream.Length : 0;
                    bool partial = false;
                    if (offset > 0) { stream.Position = offset - 1; partial = stream.ReadByte() != 10; }
                    if (anchored) partial = anchor!.DiscardPrefix;
                    state = store.OpenSemanticSource(pair.Key, pair.Value, id, WindowsFileIdentity.Fingerprint(stream), offset, partial);
                }
                var source = new Source(stream, state); active.Add(pair.Key, source);
                if (pair.Value == "power-log") store.SetSetting("semanticSavedBoundaryRecoveryRevoked", "false");
                if (tailExisting && TryBeginBootstrap(source)) { AdvanceBootstrap(desired); return; }
                ReadOne(source);
                if (nativePending is not null) return;
            }
            catch { if (!active.ContainsKey(pair.Key)) stream.Dispose(); throw; }
        }
        foreach (var stale in store.SemanticSources().Where(s => s.Status == "open" && !active.ContainsKey(s.Path)))
            if (!desired.ContainsKey(stale.Path) || !File.Exists(stale.Path)) CloseState(stale, "source_missing_after_restart", true);
        firstTick = false;
        authorizedTails = null;
        if (resumed) store.SetSetting("semanticSkipResume", "false");
        // Optional fixed JSON from the separately installed, read-only game bridge.
        if (options.FixtureInput is null && options.SimulationRunId is null) ReadGameBridgeSnapshot();
    }

    private void ReadOne(Source source)
    {
        var original = source.State;
        var continuation = nativePending;
        if (continuation is not null) source.State = continuation.After;
        source.Stream.Position = source.State.Offset;
        int maximum = (int)Math.Min(buffer.Length, Math.Max(0, VisibleLength(source.Stream) - source.State.Offset));
        int count = source.Stream.Read(buffer, 0, maximum);
        if (count == 0) { source.State = original; return; }
        byte[] combined = new byte[source.State.PendingLine.Length + count];
        source.State.PendingLine.CopyTo(combined, 0); buffer.AsSpan(0, count).CopyTo(combined.AsSpan(source.State.PendingLine.Length));
        var entries = new List<SemanticJournalEntry>(); var selected = new List<CollectorEvent>();
        int start = 0; bool discard = source.State.DiscardPrefix; int? lastStart = null;
        LogInput? lastInput = null;
        long? boundaryOffset = null;
        long stagedCharacters = continuation?.Inputs.Sum(entry => (long)entry.Payload.Length) ?? 0;
        long lineOffset = source.State.Offset - source.State.PendingLine.Length;
        try
        {
            for (int i = 0; i < combined.Length; i++)
            {
                if (combined[i] != 10) continue;
                if (!discard)
                {
                    var input = new LogInput(Encoding.UTF8.GetString(combined.AsSpan(start, i - start)).TrimEnd('\r'),
                        source.State.Epoch, lineOffset + start, DateTimeOffset.UtcNow, false,
                        SourceKind: source.State.Kind, SourceSessionId: source.SessionId);
                    if (waitForFreshGame)
                    {
                        if (rejectedNativeThrough.TryGetValue(source.State.Path, out long rejectedThrough) && lineOffset + start < rejectedThrough)
                        { discard = false; start = i + 1; continue; }
                        if (!input.Text.Contains("CREATE_GAME", StringComparison.Ordinal)) { discard = false; start = i + 1; continue; }
                        waitForFreshGame = false;
                    }
                    // Finish the preceding game's bytes before parsing a new
                    // CREATE_GAME. New-session events cannot enter an old room.
                    if (nativeRouting && entries.Count > 0 && input.Text.Contains("CREATE_GAME", StringComparison.Ordinal))
                    { boundaryOffset = lineOffset + start; break; }
                    if (input.Text.Contains("CREATE_GAME", StringComparison.Ordinal)) { nativeDefinitionReady = false; nativeGameEntity = null; }
                    int entityAt = input.Text.IndexOf("GameEntity EntityID=", StringComparison.Ordinal);
                    if (entityAt >= 0 && int.TryParse(input.Text[(entityAt + 20)..].Split(' ')[0], out int gameEntity)) nativeGameEntity = gameEntity;
                    sink.Events.Clear(); engine.Feed(input); Derive(input);
                    if (nativeGameEntity is int gameId && sink.Events.Any(e => e.Data is ReplayEntityDelta { DefinitionComplete: true } d && d.EntityId == gameId)) nativeDefinitionReady = true;
                    if (sink.Events.Any(e => e.Kind == "game_started")) lastStart = entries.Count;
                    string payload = JsonSerializer.Serialize(input, AgentJson.Options);
                    entries.Add(new("log", payload)); stagedCharacters += payload.Length;
                    selected.AddRange(sink.Events.Where(IsSemanticKind));
                    lastInput = input;
                    // Hand off a complete GameEntity before its staging budget
                    // fills. A restored world can fill the remainder of this
                    // read block with thousands of entity tags; retaining their
                    // serialized LogInputs before the handshake can exceed the
                    // staging limit even though the game definition is ready.
                    // Leave that suffix in the file, at an exact line boundary,
                    // so approval commits this prefix and normal reading resumes
                    // without importing unapproved facts into the old receiver.
                    if (nativeRouting && nativeDefinitionReady
                        && stagedCharacters >= 512 * 1024
                        && (lastStart is not null || continuation is not null)
                        && engine.GetStatus().SessionId != boundNativeSession)
                    { boundaryOffset = lineOffset + i + 1; start = i + 1; break; }
                }
                discard = false; start = i + 1;
            }
            if (lastInput is not null)
            {
                // Publish changes inside long, still-open recruitment blocks at a
                // complete-line boundary. Replay this boundary too: flushing can
                // consume pending actions and changes later event ordinals.
                sink.Events.Clear(); engine.FlushRecruitmentObservation(); Derive(lastInput);
                entries.Add(new("flush_recruitment", JsonSerializer.Serialize(lastInput with { Text = "" }, AgentJson.Options)));
                selected.AddRange(sink.Events.Where(IsSemanticKind));
            }
            if (boundaryOffset is null && combined.Length - start > 1024 * 1024) throw new InvalidDataException("日志单行超过1 MiB；暂停读取并保留原位置。");
            long nextOffset = boundaryOffset ?? source.State.Offset + count;
            string fingerprint = CursorFingerprint(source.Stream, nextOffset);
            var after = source.State with { Offset = nextOffset, CursorFingerprint = fingerprint, PendingLine = boundaryOffset is null ? combined[start..] : [], DiscardPrefix = discard };
            var started = selected.LastOrDefault(e => e.Kind == "game_started") ?? continuation?.Events.LastOrDefault(e => e.Kind == "game_started");
            if (nativeRouting && started?.SessionId is string newSession && newSession != boundNativeSession)
            {
                // Staged only in memory (one bounded input block), then committed
                // after the account handshake selects this game's receiver.
                var oldEvents = selected.Where(e => e.SessionId is not null && e.SessionId != newSession).ToArray();
                selected.RemoveAll(e => e.SessionId is not null && e.SessionId != newSession);
                if (continuation is not null) { entries.InsertRange(0, continuation.Inputs); selected.InsertRange(0, continuation.Events); lastStart = continuation.GameStartIndex; }
                if (entries.Sum(e => (long)e.Payload.Length) > 1024 * 1024) throw new InvalidDataException("开局定义超过内存边界，等待下一次完整开局。");
                source.State = original;
                var next = new PendingNativeBatch(source, after, entries, selected, lastStart);
                long generation = inputGeneration;
                var oldSelected = oldEvents.Where(plan.Allows).Select(plan.Project).ToArray();
                CommitOrHold(() =>
                {
                    if (oldSelected.Length > 0) store.CommitSemantic(null, null, [], oldSelected);
                    if (inputGeneration == generation) nativePending = next;
                }, oldSelected, entries, original.Epoch, oldSelected.FirstOrDefault()?.SessionId);
                sink.Events.Clear(); return;
            }
            var before = source.State;
            var events = selected.Where(plan.Allows).Select(plan.Project).ToArray();
            CommitOrHold(() =>
            {
                store.CommitSemantic(before, after, entries, events, lastStart);
                source.State = after;
            }, events, entries, before.Epoch, engine.GetStatus().SessionId);
            sink.Events.Clear();
        }
        catch (Exception error)
        {
            source.State = original;
            if (!HasPendingCommit) RecoverParserAfterFailure();
            // A malformed definition must not be parsed again every host tick.
            // Keep its exact durable cursor and queue until an explicit stop
            // establishes a new from-now authorization boundary.
            if (error is InvalidDataException) inputReadError = error.Message;
            throw;
        }
    }

    private static bool IsSemanticKind(CollectorEvent value) => SemanticCapturePlan.BaseKinds.Contains(value.Kind, StringComparer.Ordinal)
        || SemanticCapturePlan.DetailKinds.Contains(value.Kind, StringComparer.Ordinal);

    private void Derive(LogInput input)
    {
        if (sink.Events.Any(e => e.Kind == "game_started")) { nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null; }
        var status = engine.GetStatus();
        if (lastRound > 0 && status.Round != lastRound) nextOpponents.Clear();
        lastRound = status.Round;
        foreach (var delta in sink.Events.Select(e => e.Data).OfType<ReplayEntityDelta>().ToArray())
            if (delta.Tag == "NEXT_OPPONENT_PLAYER_ID" && delta.PlayerId is int player && int.TryParse(delta.Value, out int opponent) && opponent > 0)
                nextOpponents[player] = opponent;
        if (status.LastBattle?.Round == status.Round && status.LastBattle.LocalPlayerId is int battleLocal && status.LastBattle.OpponentPlayerId is int battleOpponent)
            nextOpponents[battleLocal] = battleOpponent;
        if (status.Active && status.Round > 0)
        {
            foreach (var (playerId, opponentPlayer) in nextOpponents)
            {
                int? local = playerId == status.LocalPlayerId ? playerId : null;
                string key = $"{status.SessionId}:{status.Round}:{playerId}:{opponentPlayer}:{local}";
                if (emittedPairings.Add(key))
                    sink.Events.Add(Derived("combat_pairing", input, status, new { round = status.Round, playerId,
                        localPlayerId = local, opponentPlayerId = opponentPlayer, players = status.Players,
                        perspective = status.Perspective }, playerId.ToString()));
            }
        }
        // The queue retains the latest stable shop; suppressing every later
        // shop here would leave the server showing the first shop of the round.
        string gift = JsonSerializer.Serialize(status.DarkGiftOpportunities, AgentJson.Options);
        if (status.Active && gift != lastGift && status.DarkGiftOpportunities is { Count: > 0 })
        {
            foreach (var opportunity in status.DarkGiftOpportunities)
                sink.Events.Add(Derived("dark_gift_opportunity", input, status, opportunity, opportunity.ButtonEntityId.ToString()));
        }
        lastGift = gift;
    }

    private static CollectorEvent Derived(string kind, LogInput input, CollectorStatus status, object data, string suffix = "")
        => new(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{input.SourceId}:{input.Offset}:{kind}:{suffix}")))[..24], 0,
            kind, status.SessionId, status.Round > 0 ? status.Round : null, status.Phase, input.ObservedAt, null, input.SourceId, input.Offset, false, data);

    private sealed record Gap(string Reason, string SourceId, DateTimeOffset ObservedAt);
    private void CloseState(SemanticSourceState state, string reason, bool gap, Action? committed = null)
    {
        sink.Events.Clear(); var entries = new List<SemanticJournalEntry>();
        if (gap)
        {
            var value = new Gap(reason, state.Epoch, DateTimeOffset.UtcNow);
            engine.NotifySourceGap(reason, state.Epoch, value.ObservedAt);
            entries.Add(new("gap", JsonSerializer.Serialize(value, AgentJson.Options)));
        }
        var events = sink.Events.Where(plan.Allows).Select(plan.Project).ToArray();
        try
        {
            CommitOrHold(() => { store.CommitSemantic(state, state with { Status = "closed" }, entries, events); committed?.Invoke(); },
                events, entries, state.Epoch, engine.GetStatus().SessionId);
        }
        catch { if (!HasPendingCommit) RecoverParserAfterFailure(); throw; }
        sink.Events.Clear();
    }
    private void Close(string path, string reason, bool gap)
    {
        var source = active[path];
        CloseState(source.State, reason, gap, () =>
        {
            source.Dispose();
            if (active.TryGetValue(path, out var current) && ReferenceEquals(current, source)) active.Remove(path);
        });
    }
    private static FileStream Open(string path) => new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 4096, FileOptions.SequentialScan);
    // Hearthstone renames only this exact sibling at shutdown. Recover a
    // previously authorized Power source by its saved file identity and cursor,
    // retaining its logical path/epoch. Never enumerate historical log files or
    // adopt Power_old for a fresh source or a different physical file.
    private string? ExistingSourcePath(string path, string kind, SemanticSourceState? saved = null)
    {
        bool exists = File.Exists(path);
        if (!nativeRouting || options.FixtureInput is not null || options.SimulationRunId is not null
            || string.IsNullOrWhiteSpace(boundNativeSession) || kind != "power-log"
            || store.GetSetting("semanticSavedBoundaryRecoveryRevoked") == "true"
            || !Path.GetFileName(path).Equals("Power.log", StringComparison.OrdinalIgnoreCase)) return exists ? path : null;
        saved ??= store.SemanticSources().LastOrDefault(value => value.Status == "open" && value.Path.Equals(path, StringComparison.OrdinalIgnoreCase));
        if (saved is null) return exists ? path : null;
        if (exists)
        {
            using var current = Open(path);
            if (identity(current) == saved.FileIdentity && Matches(current, saved)) return path;
        }
        string renamed = Path.Combine(Path.GetDirectoryName(path)!, "Power_old.log");
        if (File.Exists(renamed))
        {
            using var stream = Open(renamed);
            if (identity(stream) == saved.FileIdentity && Matches(stream, saved)) return renamed;
        }
        return exists ? path : null;
    }
    private static string CursorFingerprint(FileStream stream, long offset)
    {
        int count = (int)Math.Min(4096, offset); byte[] tail = new byte[count];
        stream.Position = offset - count; stream.ReadExactly(tail);
        return $"{count}:{Convert.ToHexStringLower(SHA256.HashData(tail))}";
    }
    private static bool Matches(FileStream stream, SemanticSourceState state)
    {
        if (stream.Length < state.Offset || !WindowsFileIdentity.MatchesFingerprint(stream, state.Fingerprint)) return false;
        if (state.CursorFingerprint.Length == 0) return true;
        var cursor = new SourceState(state.Epoch, state.Kind, state.Path, state.FileIdentity, state.Fingerprint, 0,
            state.Offset, 1, 0, 0, state.Status) { CursorFingerprint = state.CursorFingerprint };
        return WindowsFileIdentity.MatchesCursor(stream, cursor);
    }

    public bool ObserveFreshIdentity(IdentityObservation observation, DateTimeOffset? now = null)
    {
        var clock = now ?? DateTimeOffset.UtcNow;
        string? rejected = IdentityRejection(observation, clock);
        if (rejected is not null)
        {
            if (observation?.Source == "hsmod_presence_bridge") SetBridgeIdentityStatus(rejected);
            return false;
        }
        IdentityCandidate = observation;
        var status = engine.GetStatus();
        sink.Events.Clear(); engine.ObserveIdentity(observation, true);
        Derive(new("", observation.Source, observation.ObservedAt.UtcTicks, observation.ObservedAt));
        try
        {
            SemanticJournalEntry[] inputs = [new("identity", JsonSerializer.Serialize(observation, AgentJson.Options))];
            var events = sink.Events.Where(plan.Allows).Select(plan.Project).ToArray();
            CommitOrHold(() => { store.CommitSemantic(null, null, inputs, events); lastIdentityAt = observation.ObservedAt; },
                events, inputs, observation.Source, status.SessionId);
            sink.Events.Clear();
            if (observation.Source == "hsmod_presence_bridge") SetBridgeIdentityStatus("accepted");
            return true;
        }
        catch { if (!HasPendingCommit) RecoverParserAfterFailure(); throw; }
    }

    private string? IdentityRejection(IdentityObservation? observation, DateTimeOffset clock, bool allowObserved = false)
    {
        if (observation is null || observation.Players is not { Count: > 0 and <= 32 }
            || observation.Players.Any(player => player is null)) return "invalid_players";
        if (!CaughtUp) return "waiting_log_catchup";
        if (clock - observation.ObservedAt > TimeSpan.FromSeconds(5)) return "snapshot_stale";
        if (observation.ObservedAt - clock > TimeSpan.FromSeconds(1)) return "snapshot_future";
        if (!allowObserved && observation.ObservedAt <= lastIdentityAt) return "already_observed";
        var status = engine.GetStatus();
        var finalHistory = observation.IsSpectating == false
            && (observation.Source == "hsmod_presence_bridge" && observation.CombatHistory is { Count: > 0 and <= 32 }
                || observation.Source == "windows_hearthmirror_bridge" && observation.CombatCache is { Count: > 0 and <= 256 })
            && status.Phase == "complete"
            && status.GameUuid is not null && status.GameUuid == observation.GameUuid;
        if (!status.Active && !finalHistory) return "log_game_inactive";
        if (observation.GameUuid is not null && status.GameUuid is not null && observation.GameUuid != status.GameUuid)
            return "game_uuid_mismatch";
        if (observation.Players.Any(p => p.PlayerId is int id && p.Account is not null
            && status.Players.Any(known => known.PlayerId == id && known.Account is not null && known.Account != p.Account)))
            return "account_conflict";
        // The log independently anchors a real player ID and exact account. A
        // UUID or a full display tag can never establish this association alone.
        return observation.Players.Any(p => p.PlayerId is int id && p.Account is { Lo: not "0" } account
            && status.Players.Any(known => known.PlayerId == id && known.Account == account)) ? null : "account_anchor_missing";
    }

    private void RecoverParserAfterFailure(bool force = false)
    {
        bootstrap = null;
        if (options.PersistSemanticJournal && !force) { Restore(); return; }
        lostContinuitySession = pendingCommit?.SessionId ?? boundNativeSession ?? engine.GetStatus().SessionId;
        nativePending = null; nativeDefinitionReady = false;
        engine = new(sink); sink.Events.Clear();
        nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
        waitForFreshGame = true;
    }
    private bool waitForFreshGame;

    public bool ReadGameBridgeSnapshot(string? snapshotPath = null, DateTimeOffset? now = null, bool apply = true)
    {
        string path = snapshotPath ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "GameBridge", "identity.json");
        var clock = now ?? DateTimeOffset.UtcNow;
        bridgeIdentity = new() { CheckedAt = clock, IsSpectating = engine.GetStatus().Perspective?.IsSpectating };
        IdentityObservation? snapshot;
        try
        {
            if (!File.Exists(path)) { SetBridgeIdentityStatus("snapshot_missing"); return false; }
            bridgeIdentity = bridgeIdentity with { FileUpdatedAt = File.GetLastWriteTimeUtc(path) };
            using var stream = Open(path);
            if (stream.Length > 65536) { SetBridgeIdentityStatus("snapshot_oversize"); return false; }
            using var document = JsonDocument.Parse(stream);
            var root = document.RootElement;
            snapshot = root.Deserialize<IdentityObservation>(AgentJson.Options);
            if (snapshot is null) { SetBridgeIdentityStatus("snapshot_invalid"); return false; }
            if (snapshot.IsSpectating == true) snapshot = snapshot with { Account = null, BattleTag = null };
            var enabled = root.TryGetProperty("active", out var activeValue) && activeValue.ValueKind == JsonValueKind.True;
            // Older compatible bridges may send fullBattleTag independently of
            // the short display name. Consume that explicit value after checking
            // its syntax; never synthesize a numeric suffix from a nickname.
            if (snapshot.Players is { Count: > 0 and <= 32 } && root.TryGetProperty("players", out var rawPlayers)
                && rawPlayers.ValueKind == JsonValueKind.Array && rawPlayers.GetArrayLength() == snapshot.Players.Count)
                snapshot = snapshot with { Players = snapshot.Players.Select((player, index) => player is not null
                    && rawPlayers[index].TryGetProperty("fullBattleTag", out var tag) && tag.ValueKind == JsonValueKind.String
                    && IsFullBattleTag(tag.GetString()) ? player with { Name = tag.GetString() } : player).ToArray()! };
            var players = snapshot.Players ?? [];
            bridgeIdentity = bridgeIdentity with { ObservedAt = snapshot.ObservedAt,
                SnapshotAgeSeconds = Math.Round((clock - snapshot.ObservedAt).TotalSeconds, 1),
                Source = snapshot.Source == "hsmod_presence_bridge" ? snapshot.Source : "unrecognized",
                PluginDiagnostic = SafePluginDiagnostic(snapshot.Diagnostic),
                PluginBuildId = root.TryGetProperty("bridgeBuildId", out var build) && build.ValueKind == JsonValueKind.String
                    && build.GetString() is string buildId && Regex.IsMatch(buildId, "^[a-fA-F0-9]{32}$") ? buildId : null,
                Active = enabled, IsSpectating = bridgeIdentity.IsSpectating ?? snapshot.IsSpectating, HasGameUuid = !string.IsNullOrWhiteSpace(snapshot.GameUuid),
                HasLocalAccount = snapshot.Account is { Lo: not "0" }, PlayerCount = players.Count,
                FullBattleTagCount = players.Count(p => p is not null && IsFullBattleTag(p.Name)),
                AccountCount = players.Count(p => p?.Account is { Lo: not "0" }),
                GameProcessId = root.TryGetProperty("gameProcessId", out var pid) && pid.TryGetInt32(out int id) && id > 0 ? id : null };
            string? reason = snapshot.Source != "hsmod_presence_bridge" ? "source_rejected"
                : clock - snapshot.ObservedAt > TimeSpan.FromSeconds(5) ? "snapshot_stale"
                : snapshot.ObservedAt - clock > TimeSpan.FromSeconds(1) ? "snapshot_future"
                : !enabled && snapshot.CombatHistory is not { Count: > 0 and <= 32 } ? snapshot.IsSpectating == true ? "spectating" : "no_active_lobby"
                : IdentityRejection(snapshot, clock, allowObserved: !apply);
            if (reason is not null) { SetBridgeIdentityStatus(reason); return false; }
            if (!apply) { SetBridgeIdentityStatus(snapshot.ObservedAt <= lastIdentityAt ? "accepted" : "ready"); return false; }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException)
        { SetBridgeIdentityStatus(ex is JsonException or InvalidOperationException ? "snapshot_invalid" : "snapshot_unreadable"); return false; }
        // Parser/spool failures are not malformed files. Preserve the normal
        // retry/hold behavior instead of hiding them as a bridge read rejection.
        return ObserveFreshIdentity(snapshot, clock);
    }

    private static bool IsFullBattleTag(string? tag) => tag is { Length: > 2 and <= 128 } && !tag.Any(char.IsControl)
        && Regex.IsMatch(tag, "^[^#]+#[0-9]+$") && ulong.TryParse(tag[(tag.IndexOf('#') + 1)..], out ulong number) && number > 0;
    private static string? SafePluginDiagnostic(string? value)
    {
        if (value is not { Length: > 0 and <= 512 }) return null;
        return value.Split(';').All(code => code is "ok" or "bridge_started" or "bridge_stopped" or "no_active_battlegrounds_lobby"
            or "game_entity_unavailable" or "lobby_unavailable" or "shared_player_account_field_unavailable" or "lobby_size_exceeded"
            or "presence_unavailable" or "lobby_empty" or "full_battletags_incomplete" or "lobby_accounts_incomplete"
            or "local_account_unavailable" or "local_account_not_in_lobby" or "spectating" or "game_uuid_unavailable"
            || Regex.IsMatch(code, "^(capture_error|presence):[A-Za-z][A-Za-z0-9]{0,100}Exception$")) ? value : null;
    }
    private void SetBridgeIdentityStatus(string status)
    {
        string message = status switch {
            "snapshot_missing" => "当前使用标准游戏日志，未收到可选身份增强；不能据此保证全员完整战网后缀。",
            "snapshot_stale" => "身份桥文件已停止心跳；请检查炉石是否已退出、插件是否加载或写入失败。",
            "snapshot_future" => "身份桥时间超前，暂不采用；请检查系统时间。",
            "snapshot_oversize" => "身份桥文件超过限制，未采用。",
            "snapshot_invalid" or "invalid_players" => "身份桥文件格式或玩家名单无效，未采用。",
            "snapshot_unreadable" => "暂时无法读取身份桥文件，将自动重试。",
            "source_rejected" => "身份桥来源不受支持，未采用。",
            "no_active_lobby" => "身份桥正在运行，等待酒馆对局名单。",
            "spectating" => "当前是观战视角，不提供选手本人身份。",
            "waiting_log_catchup" => "等待读取当前游戏日志后验证身份桥。",
            "log_game_inactive" => "身份桥有名单，但游戏日志尚未识别当前对局。",
            "game_uuid_mismatch" => "身份桥与当前日志的对局标识不一致，未采用。",
            "account_conflict" => "身份桥的玩家账号与当前日志冲突，未采用。",
            "account_anchor_missing" => "身份桥名单尚不能与当前日志的玩家账号对应，未采用。",
            "already_observed" => "该次身份桥心跳已处理，等待新心跳。",
            "ready" => "身份桥已通过当前日志校验，等待采集轮询采用。",
            "accepted" when bridgeIdentity.IsSpectating == true => "已识别观战名单，不提供选手本人身份。",
            "accepted" when !bridgeIdentity.HasGameUuid => "已采用身份桥，但尚缺共享对局标识。",
            "accepted" when bridgeIdentity.PlayerCount < 8 => "已采用身份桥，当前名单尚未包含八位选手。",
            "accepted" when bridgeIdentity.FullBattleTagCount < bridgeIdentity.PlayerCount => "已采用身份桥，部分完整战网标签仍等待游戏缓存。",
            "accepted" => "已采用本局身份桥与完整玩家身份。",
            _ => "等待本地身份桥检查。" };
        bridgeIdentity = bridgeIdentity with { Status = status, Message = message };
    }

    public void Stop()
    {
        inputReadError = null;
        matchmaking.Stop();
        ResetNativeConnectionIdentity();
        inputGeneration++;
        catchUpTargets = null;
        store.ClearSnapshotSignatures();
        if (nativeRouting || !options.PersistSemanticJournal) RecoverParserAfterFailure(force: nativeRouting);
        nativePending = null;
        authorizedTails = null;
        store.SetSetting("semanticSkipResume", "true");
        // Explicit stop revokes unread bytes. A later process restart must not
        // reinterpret that saved boundary as an interrupted authorized read.
        store.SetSetting("semanticSavedBoundaryRecoveryRevoked", "true");
        foreach (var source in active.Values) source.Dispose(); active.Clear();
    }
    public void FinishSimulationInput()
    {
        if (simulationInputFinished) return;
        if (HasPendingCommit) throw new InvalidOperationException("已解析模拟事件仍在等待落盘。");
        if (options.SimulationRunId is null || nativePending is not null) throw new InvalidOperationException("模拟开局仍在等待接收房间。");
        sink.Events.Clear(); engine.FinishInput();
        var events = sink.Events.Where(plan.Allows).Select(plan.Project).ToArray();
        try { CommitOrHold(() => { store.CommitSemantic(null, null, [], events); simulationInputFinished = true; }, events, [], null, engine.GetStatus().SessionId); }
        catch { if (!HasPendingCommit) RecoverParserAfterFailure(); throw; }
        finally { sink.Events.Clear(); }
    }
    public void Dispose() { matchmaking.Dispose(); foreach (var source in active.Values) source.Dispose(); active.Clear(); }
}
