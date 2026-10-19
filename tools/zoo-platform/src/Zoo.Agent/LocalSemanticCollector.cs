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
        public void Dispose() => Stream.Dispose();
    }
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private readonly SpoolStore store;
    private readonly AgentOptions options;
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
        var events = pending.Events.Where(plan.Allows).Select(SemanticCapturePlan.Compact).ToArray();
        CommitOrHold(() =>
        {
            store.CommitSemantic(before, pending.After, pending.Inputs, events, pending.GameStartIndex, nativeGameSessionId: sessionId);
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

    public LocalSemanticCollector(SpoolStore store, AgentOptions options, Func<FileStream, string>? fileIdentity = null, Func<long>? readLimit = null,
        Func<IdentityObservation?>? currentGameIdentity = null)
    {
        this.store = store; this.options = options; identity = fileIdentity ?? WindowsFileIdentity.Read; this.readLimit = readLimit;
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
        if (RetryPendingCommit()) return;
        var desired = DesiredSources(selectedDirectory);
        if (bootstrap is not null) { AdvanceBootstrap(desired); return; }
        if (nativePending is null && active.Values.Any(TryBeginBootstrap)) { AdvanceBootstrap(desired); return; }
        if (nativePending is not null)
        {
            var pending = nativePending;
            string path = pending.Source.State.Path;
            bool valid = desired.ContainsKey(path) && File.Exists(path) && Matches(pending.Source.Stream, pending.After);
            if (valid) { using var current = Open(path); valid = identity(current) == pending.Source.State.FileIdentity; }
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
            if (File.Exists(pair.Key)) { using var file = Open(pair.Key); current = identity(file); }
            bool rotated = current != source.State.FileIdentity || !desired.ContainsKey(pair.Key);
            ReadOne(source);
            if (nativePending is not null) return;
            if (rotated && source.State.Offset >= source.Stream.Length) Close(pair.Key, "source_rotated", source.State.PendingLine.Length > 0);
        }
        foreach (var pair in desired)
        {
            if (active.ContainsKey(pair.Key) || !File.Exists(pair.Key)) continue;
            var stream = Open(pair.Key);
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
        if (CaughtUp && options.FixtureInput is null) ReadGameBridgeSnapshot();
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
        long lineOffset = source.State.Offset - source.State.PendingLine.Length;
        try
        {
            for (int i = 0; i < combined.Length; i++)
            {
                if (combined[i] != 10) continue;
                if (!discard)
                {
                    var input = new LogInput(Encoding.UTF8.GetString(combined.AsSpan(start, i - start)).TrimEnd('\r'),
                        source.State.Epoch, lineOffset + start, DateTimeOffset.UtcNow, false);
                    if (waitForFreshGame)
                    {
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
                    entries.Add(new("log", JsonSerializer.Serialize(input, AgentJson.Options)));
                    selected.AddRange(sink.Events.Where(IsSemanticKind));
                    lastInput = input;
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
                var oldSelected = oldEvents.Where(plan.Allows).Select(SemanticCapturePlan.Compact).ToArray();
                CommitOrHold(() =>
                {
                    if (oldSelected.Length > 0) store.CommitSemantic(null, null, [], oldSelected);
                    if (inputGeneration == generation) nativePending = next;
                }, oldSelected, entries, original.Epoch, oldSelected.FirstOrDefault()?.SessionId);
                sink.Events.Clear(); return;
            }
            var before = source.State;
            var events = selected.Where(plan.Allows).Select(SemanticCapturePlan.Compact).ToArray();
            CommitOrHold(() =>
            {
                store.CommitSemantic(before, after, entries, events, lastStart);
                source.State = after;
            }, events, entries, before.Epoch, engine.GetStatus().SessionId);
            sink.Events.Clear();
        }
        catch { source.State = original; if (!HasPendingCommit) RecoverParserAfterFailure(); throw; }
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
        var events = sink.Events.Where(plan.Allows).Select(SemanticCapturePlan.Compact).ToArray();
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
        if (!CaughtUp || clock - observation.ObservedAt > TimeSpan.FromSeconds(5)
            || observation.ObservedAt - clock > TimeSpan.FromSeconds(1) || observation.ObservedAt <= lastIdentityAt) return false;
        IdentityCandidate = observation;
        var status = engine.GetStatus();
        if (!status.Active || observation.Players.Count == 0) return false;
        // UUID alone cannot bind a snapshot before logs have independently established that UUID.
        if (observation.GameUuid is not null && status.GameUuid is not null && observation.GameUuid != status.GameUuid) return false;
        bool accountAnchor = observation.Players.Any(p => p.PlayerId is int id && p.Account is { Lo: not "0" } account
            && status.Players.Any(known => known.PlayerId == id && known.Account == account));
        if (!accountAnchor) return false;
        sink.Events.Clear(); engine.ObserveIdentity(observation, true);
        Derive(new("", observation.Source, observation.ObservedAt.UtcTicks, observation.ObservedAt));
        try
        {
            SemanticJournalEntry[] inputs = [new("identity", JsonSerializer.Serialize(observation, AgentJson.Options))];
            var events = sink.Events.Where(plan.Allows).Select(SemanticCapturePlan.Compact).ToArray();
            CommitOrHold(() => { store.CommitSemantic(null, null, inputs, events); lastIdentityAt = observation.ObservedAt; },
                events, inputs, observation.Source, status.SessionId);
            sink.Events.Clear(); return true;
        }
        catch { if (!HasPendingCommit) RecoverParserAfterFailure(); throw; }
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

    private void ReadGameBridgeSnapshot()
    {
        string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "GameBridge", "identity.json");
        try
        {
            if (!File.Exists(path)) return;
            using var stream = Open(path);
            if (stream.Length > 65536) return;
            using var document = JsonDocument.Parse(stream);
            if (!document.RootElement.TryGetProperty("active", out var enabled) || enabled.ValueKind != JsonValueKind.True) return;
            var snapshot = document.RootElement.Deserialize<IdentityObservation>(AgentJson.Options);
            if (snapshot is not null && snapshot.Source == "hsmod_presence_bridge" && snapshot.Players is not null) ObserveFreshIdentity(snapshot);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
    }

    public void Stop()
    {
        inputGeneration++;
        catchUpTargets = null;
        store.ClearSnapshotSignatures();
        if (nativeRouting || !options.PersistSemanticJournal) RecoverParserAfterFailure(force: nativeRouting);
        nativePending = null;
        authorizedTails = null;
        store.SetSetting("semanticSkipResume", "true");
        foreach (var source in active.Values) source.Dispose(); active.Clear();
    }
    public void FinishSimulationInput()
    {
        if (simulationInputFinished) return;
        if (HasPendingCommit) throw new InvalidOperationException("已解析模拟事件仍在等待落盘。");
        if (options.SimulationRunId is null || nativePending is not null) throw new InvalidOperationException("模拟开局仍在等待接收房间。");
        sink.Events.Clear(); engine.FinishInput();
        var events = sink.Events.Where(plan.Allows).Select(SemanticCapturePlan.Compact).ToArray();
        try { CommitOrHold(() => { store.CommitSemantic(null, null, [], events); simulationInputFinished = true; }, events, [], null, engine.GetStatus().SessionId); }
        catch { if (!HasPendingCommit) RecoverParserAfterFailure(); throw; }
        finally { sink.Events.Clear(); }
    }
    public void Dispose() { foreach (var source in active.Values) source.Dispose(); active.Clear(); }
}
