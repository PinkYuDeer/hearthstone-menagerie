using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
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
    private readonly Dictionary<string, (string Path, string Epoch, long Offset)> archiveStarts = new(StringComparer.Ordinal);
    private Dictionary<string, long>? catchUpTargets;
    // At most one parsed input block is held. Its parser state stays advanced,
    // but its durable cursor does not move until this exact commit succeeds.
    private sealed record PendingSemanticCommit(string CaptureId, string? SourceEpoch, string? SessionId,
        Action Commit, int EventCount, long Bytes);
    private PendingSemanticCommit? pendingCommit;
    private long inputGeneration;
    public bool HasPendingCommit => pendingCommit is not null;
    public int PendingCommitEvents => pendingCommit is { } pending ? Math.Max(1, pending.EventCount) : 0;
    public long PendingCommitBytes => pendingCommit?.Bytes ?? 0;
    public string? BoundNativeSessionId => boundNativeSession;
    public event Action<GameArchiveBoundary>? GameCompleted;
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
    private readonly Dictionary<int, (int Opponent, string Source, string? Scope, string Boundary)> nextOpponents = [];
    // Only Battlegrounds is captured. A session whose own GameType line names
    // another mode (a ranked or casual match played while waiting) keeps none
    // of its events; the Battlegrounds session after it is captured as usual.
    private readonly HashSet<string> otherModeSessions = new(StringComparer.Ordinal);
    private static bool IsBattlegrounds(string type) => type.StartsWith("GT_BATTLEGROUNDS", StringComparison.Ordinal) || type == "BATTLEGROUNDS";
    private bool Keep(CollectorEvent value) => plan.Allows(value) && (value.SessionId is null || !otherModeSessions.Contains(value.SessionId));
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
    public void UseIngestRouting()
    {
        if (!nativeRouting) return;
        ResetNativeUser();
        nativeRouting = false;
    }
    public void ResumeIngestRouting()
    {
        if (!nativeRouting) return;
        RetryPendingCommit();
        if (nativePending is not null)
        {
            // Same verified device/capture: finish its existing staged input
            // before leaving the legacy per-game handshake. Incomplete input
            // remains live and is read normally until the definition is ready.
            if (PendingGameSessionId is not string session) return;
            CommitNativeSession(session);
            if (nativePending is not null || HasPendingCommit) return;
        }
        nativeRouting = false;
    }
    public void ArmNativeInput(string? selectedDirectory)
    {
        if (options.FixtureInput is null) matchmaking.Arm(selectedDirectory);
        if (authorizedTails is not null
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
        var events = pending.Events.Where(Keep).Select(plan.Project).ToArray();
        string? connectionKey = PendingGameConnectionKey;
        CommitOrHold(() =>
        {
            store.CommitSemantic(before, pending.After, pending.Inputs, events, pending.GameStartIndex, nativeGameSessionId: sessionId);
            PublishArchiveBoundaries(pending.Source.State.Path, pending.Source.State.Epoch, pending.After.Offset, events);
            CommitNativeConnectionIdentity(sessionId, connectionKey);
            pending.Source.State = pending.After; boundNativeSession = sessionId; nativePending = null;
        }, events, pending.Inputs, before.Epoch, sessionId);
    }
    private long VisibleLength(FileStream file) => readLimit is null ? file.Length : Math.Min(file.Length, Math.Max(0, readLimit()));
    public bool CaughtUp => !HasPendingCommit && bootstrap is null && updateReplay is null && active.Count > 0 && active.Values.All(s => s.State.Offset == VisibleLength(s.Stream) && s.State.PendingLine.Length == 0);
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
    public CollectorStatus CurrentStatus => bootstrap is null && updateReplay is null ? CardDataCollectorStatus()
        : CardDataCollectorStatus() with { Active = false, SessionId = null, Round = 0, Phase = "unknown" };
    public IdentityObservation? IdentityCandidate { get; private set; }

    public LocalSemanticCollector(SpoolStore store, AgentOptions options, Func<FileStream, string>? fileIdentity = null, Func<long>? readLimit = null,
        Func<IdentityObservation?>? currentGameIdentity = null)
    {
        this.store = store; this.options = options; identity = fileIdentity ?? WindowsFileIdentity.Read; this.readLimit = readLimit;
        matchmaking = new(identity);
        buffer = new byte[options.FrameBytes]; captureId = store.CaptureId;
        // The retired in-game plugin no longer publishes a live identity file.
        // Production bootstrap relies on saved connection proofs; tests may inject an identity.
        bootstrapIdentity = currentGameIdentity ?? (() => null);
        allowCurrentGameBootstrap = options.FixtureInput is null || currentGameIdentity is not null;
        engine = new(sink); Restore();
        if (!options.PersistSemanticJournal && store.SemanticSources().Any(s => s.Status == "open"))
        { store.SetSetting("semanticSkipResume", "true"); waitForFreshGame = true; lostContinuitySession = store.GetSetting("nativeGameSessionId"); }
        if (store.GetSetting("capturePlan") is string saved)
            try { plan = SemanticCapturePlan.Parse(JsonDocument.Parse(saved).RootElement); } catch (JsonException) { }
        // No server plan (ingest-v2 sends none): capture what ingest consumes.
        if (plan.Revision == "base") plan = SemanticCapturePlan.IngestV2Default();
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
                FeedWithCardData(input); Derive(input);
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
            else if (entry.Kind == "concession")
                engine.ObserveLocalConcession(JsonSerializer.Deserialize<Concession>(entry.Payload, AgentJson.Options)!.ObservedAt);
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
        if (options.FixtureInput is null)
        {
            matchmaking.Arm(selectedDirectory); matchmaking.Tick(selectedDirectory);
            if (matchmaking.TakeConcession() is DateTimeOffset conceded) pendingConcession = conceded;
            var status = CurrentStatus;
            if (status.Active && (status.Phase == "hero_selection" || status.Round > 0)) matchmaking.Clear();
        }
        if (RetryPendingCommit()) return;
        if (inputReadError is string readError) throw new InvalidDataException(readError);
        ApplyConcession();
        var desired = DesiredSources(selectedDirectory);
        if (TryRestoreUpdate(desired)) return;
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
            captureId = store.CaptureId; engine = new(sink); sink.Events.Clear(); nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
            // A new capture starts from the same plan as a fresh start; a bare
            // base plan would silently drop choices, boards and recruitment.
            plan = SemanticCapturePlan.IngestV2Default();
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
                    if (old is not null) CloseState(old, resumed ? "authorization_resumed_from_now" : "source_changed_or_unavailable", true);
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
                // Existing bytes were skipped at authorization. Without an
                // observed game start, later turn lines cannot establish one.
                if (tailExisting && pair.Value == "power-log" && !engine.GetStatus().Active) waitForFreshGame = true;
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
    }

    private void ReadOne(Source source)
    {
        using var cardDataScope = CardDataCatalogs.UseBuild(cardDataSourceBuilds.GetValueOrDefault(source.State.Epoch));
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
        LogInput? lastInput = null, firstInput = null;
        UpdateStep[]? updatePreamble = null;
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
                        if (!input.Text.Contains("CREATE_GAME", StringComparison.Ordinal))
                        {
                            // Eligible headers after consent belong to the next
                            // game. Observe only that header; never derive or
                            // flush facts from the rejected preceding game.
                            if (IsCardDataBuildHeader(input.Text) || IsSessionContextPreamble(input.Text))
                            {
                                ObserveUpdateHeader(input);
                                sink.Events.Clear(); bool headerBoundary = FeedWithCardData(input);
                                entries.Add(new("log", JsonSerializer.Serialize(input, AgentJson.Options))); sink.Events.Clear();
                                if (headerBoundary) { boundaryOffset = lineOffset + i + 1; start = i + 1; break; }
                            }
                            discard = false; start = i + 1; continue;
                        }
                        waitForFreshGame = false;
                    }
                    // Finish the preceding game's bytes before parsing a new
                    // CREATE_GAME. New-session events cannot enter an old room.
                    if (nativeRouting && entries.Count > 0 && input.Text.Contains("CREATE_GAME", StringComparison.Ordinal))
                    { boundaryOffset = lineOffset + start; break; }
                    if (input.Text.Contains("CREATE_GAME", StringComparison.Ordinal)) { nativeDefinitionReady = false; nativeGameEntity = null; }
                    firstInput ??= input;
                    if (input.Text.Contains("CREATE_GAME", StringComparison.Ordinal)) updatePreamble = updateHeaders.Select(header => header.Step).ToArray();
                    ObserveUpdateHeader(input);
                    int entityAt = input.Text.IndexOf("GameEntity EntityID=", StringComparison.Ordinal);
                    if (entityAt >= 0 && int.TryParse(input.Text[(entityAt + 20)..].Split(' ')[0], out int gameEntity)) nativeGameEntity = gameEntity;
                    sink.Events.Clear(); bool cardDataBoundary = FeedWithCardData(input); Derive(input);
                    if (nativeGameEntity is int gameId && sink.Events.Any(e => e.Data is ReplayEntityDelta { DefinitionComplete: true } d && d.EntityId == gameId)) nativeDefinitionReady = true;
                    if (sink.Events.Any(e => e.Kind == "game_started")) lastStart = entries.Count;
                    string payload = JsonSerializer.Serialize(input, AgentJson.Options);
                    entries.Add(new("log", payload)); stagedCharacters += payload.Length;
                    selected.AddRange(sink.Events.Where(IsSemanticKind));
                    lastInput = input;
                    if (cardDataBoundary) { boundaryOffset = lineOffset + i + 1; start = i + 1; break; }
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
                var oldSelected = oldEvents.Where(Keep).Select(plan.Project).ToArray();
                CommitOrHold(() =>
                {
                    if (oldSelected.Length > 0) store.CommitSemantic(null, null, [], oldSelected);
                    if (inputGeneration == generation) nativePending = next;
                }, oldSelected, entries, original.Epoch, oldSelected.FirstOrDefault()?.SessionId);
                sink.Events.Clear(); return;
            }
            var before = source.State;
            var events = selected.Where(Keep).Select(plan.Project).ToArray();
            CommitOrHold(() =>
            {
                store.CommitSemantic(before, after, entries, events, lastStart);
                PublishArchiveBoundaries(before.Path, before.Epoch, after.Offset, events);
                source.State = after;
                RememberUpdateRead(before, after, firstInput, lastInput, started, updatePreamble);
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

    private void PublishArchiveBoundaries(string path, string epoch, long endOffset, IReadOnlyList<CollectorEvent> events)
    {
        foreach (var started in events.Where(value => value.Kind == "game_started" && value.SessionId is not null))
            archiveStarts[started.SessionId!] = (path, epoch, Math.Max(0, started.Offset));
        foreach (var ended in events.Where(value => value.Kind == "game_ended" && value.SessionId is not null))
        {
            if (!archiveStarts.Remove(ended.SessionId!, out var start) || endOffset < start.Offset) continue;
            GameCompleted?.Invoke(new(start.Path, start.Epoch, ended.SessionId!, start.Offset, endOffset, DateTimeOffset.UtcNow));
        }
    }

    private static bool IsSemanticKind(CollectorEvent value) => SemanticCapturePlan.BaseKinds.Contains(value.Kind, StringComparer.Ordinal)
        || SemanticCapturePlan.DetailKinds.Contains(value.Kind, StringComparer.Ordinal);

    private void Derive(LogInput input)
    {
        if (sink.Events.Any(e => e.Kind == "game_started")) { nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null; }
        // Runs on every line: the player list is read only for a new pairing.
        var status = engine.GetStatus(includePlayers: false);
        IReadOnlyList<PlayerSnapshot>? players = null;
        if (status.SessionId is string session && status.GameState?.GameType is string gameType
            && input.Text.Contains("GameType", StringComparison.Ordinal))
        {
            if (IsBattlegrounds(gameType)) otherModeSessions.Remove(session);
            else otherModeSessions.Add(session);
        }
        if (lastRound > 0 && status.Round != lastRound) nextOpponents.Clear();
        lastRound = status.Round;
        foreach (var delta in sink.Events.Select(e => e.Data).OfType<ReplayEntityDelta>().ToArray())
            if (delta.Tag == "NEXT_OPPONENT_PLAYER_ID" && delta.PlayerId is int player && int.TryParse(delta.Value, out int opponent) && opponent > 0)
                nextOpponents[player] = (opponent, "next_opponent_player_id",
                    status.Phase == "recruit" ? "scheduled_in_recruit" : status.Phase == "combat" ? "observed_in_combat" : null,
                    "next_opponent_observed");
        if (status.LastBattle?.Round == status.Round && status.LastBattle.LocalPlayerId is int battleLocal && status.LastBattle.OpponentPlayerId is int battleOpponent)
            nextOpponents.TryAdd(battleLocal, (battleOpponent, "last_battle", "observed_battle_result", "last_battle_observed"));
        if (status.Active && status.Round > 0)
        {
            foreach (var (playerId, pairing) in nextOpponents)
            {
                int? local = playerId == status.LocalPlayerId ? playerId : null;
                string key = $"{status.SessionId}:{status.Round}:{playerId}:{pairing.Opponent}:{local}:{pairing.Source}:{pairing.Scope}";
                if (emittedPairings.Add(key))
                    sink.Events.Add(Derived("combat_pairing", input, status, new { round = status.Round, playerId,
                        localPlayerId = local, opponentPlayerId = pairing.Opponent, source = pairing.Source,
                        boundary = pairing.Boundary, pairingScope = pairing.Scope, players = players ??= engine.GetStatus().Players,
                        perspective = status.Perspective }, $"{playerId}:{pairing.Source}:{pairing.Scope}"));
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
        InvalidateUpdateHistory();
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
        if (!nativeRouting || options.FixtureInput is not null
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

    private sealed record Concession(DateTimeOffset ObservedAt);
    private DateTimeOffset? pendingConcession;
    // The local concession ends the current game; it waits while the logs
    // catch up or a commit is pending, and expires with the observer window.
    private void ApplyConcession(DateTimeOffset? now = null)
    {
        if (pendingConcession is not DateTimeOffset at) return;
        if ((now ?? DateTimeOffset.UtcNow) - at > TimeSpan.FromSeconds(90)) { pendingConcession = null; return; }
        if (!CaughtUp || HasPendingCommit) return;
        var status = engine.GetStatus(includePlayers: false);
        sink.Events.Clear();
        if (!engine.ObserveLocalConcession(at)) { pendingConcession = null; sink.Events.Clear(); return; }
        pendingConcession = null;
        try
        {
            SemanticJournalEntry[] inputs = [new("concession", JsonSerializer.Serialize(new Concession(at), AgentJson.Options))];
            var events = sink.Events.Where(plan.Allows).Select(plan.Project).ToArray();
            CommitOrHold(() => store.CommitSemantic(null, null, inputs, events), events, inputs, "game-net-log", status.SessionId);
            sink.Events.Clear();
        }
        catch { if (!HasPendingCommit) RecoverParserAfterFailure(); throw; }
    }

    public bool ObserveFreshIdentity(IdentityObservation observation, DateTimeOffset? now = null)
    {
        var clock = now ?? DateTimeOffset.UtcNow;
        string? rejected = IdentityRejection(observation, clock);
        if (rejected is not null) return false;
        IdentityCandidate = observation;
        var status = engine.GetStatus();
        sink.Events.Clear(); engine.ObserveIdentity(observation, true);
        Derive(new("", observation.Source, observation.ObservedAt.UtcTicks, observation.ObservedAt));
        try
        {
            SemanticJournalEntry[] inputs = [new("identity", JsonSerializer.Serialize(observation, AgentJson.Options))];
            var events = sink.Events.Where(plan.Allows).Select(plan.Project).ToArray();
            CommitOrHold(() => { store.CommitSemantic(null, null, inputs, events); lastIdentityAt = observation.ObservedAt; RememberUpdateIdentity(observation); },
                events, inputs, observation.Source, status.SessionId);
            sink.Events.Clear();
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
        InvalidateUpdateHistory();
        bootstrap = null;
        if (options.PersistSemanticJournal && !force) { Restore(); return; }
        lostContinuitySession = pendingCommit?.SessionId ?? boundNativeSession ?? engine.GetStatus().SessionId;
        nativePending = null; nativeDefinitionReady = false;
        engine = new(sink); sink.Events.Clear();
        nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
        waitForFreshGame = true;
    }
    private bool waitForFreshGame;

    public void Stop()
    {
        InvalidateUpdateHistory();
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
    public void Dispose() { matchmaking.Dispose(); foreach (var source in active.Values) source.Dispose(); active.Clear(); }
}
