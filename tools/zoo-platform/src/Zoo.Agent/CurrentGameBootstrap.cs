using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed partial class LocalSemanticCollector
{
    private readonly Func<IdentityObservation?> bootstrapIdentity;
    private readonly bool allowCurrentGameBootstrap;
    internal const int MaximumBootstrapEvents = 4096;
    internal const int MaximumBootstrapBytes = 2 * 1024 * 1024;
    internal const int MaximumBootstrapEventBytes = 24 * 1024;
    private sealed class CurrentGameBootstrap(Source source, long start, long end, IdentityObservation? presence,
        CollectorEngine previousEngine, Dictionary<int, int> previousOpponents, HashSet<string> previousPairings,
        int previousRound, string? previousGift, PendingNativeBatch? recoveryPending = null, string? connectionKey = null)
    {
        public readonly Source Source = source;
        public readonly long Start = start, End = end;
        public readonly PendingNativeBatch? RecoveryPending = recoveryPending;
        public readonly IdentityObservation? Presence = presence;
        public readonly string? ConnectionKey = connectionKey;
        public readonly CollectorEngine PreviousEngine = previousEngine;
        public readonly Dictionary<int, int> PreviousOpponents = previousOpponents;
        public readonly HashSet<string> PreviousPairings = previousPairings;
        public readonly int PreviousRound = previousRound;
        public readonly string? PreviousGift = previousGift;
        public long Offset = start;
        public byte[] Pending = [];
        public CollectorEvent? Started, Gap;
        // These are compact candidate facts, never input lines or replay state.
        // The receiver's freshly returned plan still decides what is committed.
        public readonly List<CollectorEvent> Backfill = [];
        public int BackfillBytes;
        public int OmittedEvents;
        public readonly HashSet<string> OmittedKinds = new(StringComparer.Ordinal);
        public int? GameEntity;
        public bool DefinitionReady;
    }
    private CurrentGameBootstrap? bootstrap;
    private DateTimeOffset nextBootstrapAttempt;
    public bool IsBootstrapping => bootstrap is not null;

    private static bool FreshIdentity(IdentityObservation? value) => value is not null && value.IsSpectating != true
        && value.Source == "hsmod_presence_bridge" && value.Account is { Lo: not "0" }
        && !string.IsNullOrWhiteSpace(value.GameUuid) && value.GameUuid.Length <= 128
        && value.Players is { Count: > 0 and <= 32 }
        && value.Players.All(player => player is not null)
        && DateTimeOffset.UtcNow - value.ObservedAt <= TimeSpan.FromSeconds(5)
        && value.ObservedAt - DateTimeOffset.UtcNow <= TimeSpan.FromSeconds(1);

    private static IdentityObservation? ReadActiveGameIdentity()
    {
        string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "GameBridge", "identity.json");
        try
        {
            using var stream = Open(path);
            if (stream.Length > 65536) return null;
            using var json = JsonDocument.Parse(stream);
            if (!json.RootElement.TryGetProperty("active", out var active) || active.ValueKind != JsonValueKind.True) return null;
            var value = json.RootElement.Deserialize<IdentityObservation>(AgentJson.Options);
            return FreshIdentity(value) ? value : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    private bool TryBeginBootstrap(Source source)
    {
        if (!allowCurrentGameBootstrap || !nativeRouting || options.SimulationRunId is not null || source.State.Kind != "power-log"
            || source.State.Offset == 0 || engine.GetStatus() is { Active: true } status && status.SessionId == boundNativeSession
            || DateTimeOffset.UtcNow < nextBootstrapAttempt) return false;
        nextBootstrapAttempt = DateTimeOffset.UtcNow.AddSeconds(5);
        var presence = bootstrapIdentity();
        var start = FindCurrentGameStart(source.Stream, source.State.Offset);
        if (start is null) return false;
        if (rejectedNativeThrough.TryGetValue(source.State.Path, out long rejected) && start.Value < rejected) return false;
        string? connectionKey = FreshIdentity(presence) ? null : SavedConnectionProofAt(source, start.Value);
        if (!FreshIdentity(presence) && connectionKey is null) return false;
        if (connectionKey is not null) StartFreshNativeBootstrapSource(source, source.State.Offset);
        BeginBootstrap(source, start.Value, source.State.Offset, FreshIdentity(presence) ? presence : null, connectionKey: connectionKey);
        return true;
    }

    // The caller checks native login/read consent before invoking this gate.
    // A restored definition cannot use ObserveFreshIdentity: its durable cursor
    // intentionally stays before the unapproved game, so CaughtUp is false.
    // Re-read only this exact start under the existing bounded bootstrap proof.
    // True means one more time slice is needed before constructing a handshake.
    public bool RefreshPendingNativeRecovery(string? selectedDirectory)
    {
        if (HasPendingCommit || !nativeRouting || options.SimulationRunId is not null || !allowCurrentGameBootstrap) return false;
        if (inputReadError is string readError) throw new InvalidOperationException(readError);
        var desired = DesiredSources(selectedDirectory);
        try
        {
            if (nativePending is { } savedPending && savedPending.Source.State.Epoch == savedBoundarySourceEpoch && !nativeDefinitionReady)
            {
                var savedSource = savedPending.Source;
                string? savedAvailable = ExistingSourcePath(savedSource.State.Path, savedSource.State.Kind, savedSource.State);
                if (!desired.ContainsKey(savedSource.State.Path) || savedAvailable is null || !Matches(savedSource.Stream, savedPending.After)) return false;
                using (var current = Open(savedAvailable))
                    if (identity(current) != savedSource.State.FileIdentity || !Matches(current, savedPending.After)) return false;
                ReadOne(savedPending.Source);
                return !nativeDefinitionReady;
            }
            if (bootstrap is null && nativePending is null && !engine.GetStatus().Active && TryResumeSavedNativeBoundary(desired))
                return nativePending is not null && !nativeDefinitionReady;
            if (bootstrap is null && nativePending is null && !engine.GetStatus().Active && TryBeginSavedConnectionBootstrap(desired))
            {
                AdvanceBootstrap(desired);
                return bootstrap is not null;
            }
            if (bootstrap is { RecoveryPending: not null } or { ConnectionKey: not null })
            {
                AdvanceBootstrap(desired);
                return bootstrap is not null;
            }
            if (bootstrap is not null || !nativeDefinitionReady || !PendingRestoredSnapshot
                || !string.IsNullOrWhiteSpace(PendingGameUuid) || nativePending is not { } pending) return false;
            if (engine.GetStatus().Perspective?.IsSpectating == true) return false;
            var source = pending.Source;
            string? available = ExistingSourcePath(source.State.Path, source.State.Kind, source.State);
            if (!desired.ContainsKey(source.State.Path) || source.State.Kind != "power-log" || available is null
                || !Matches(source.Stream, pending.After)) return false;
            using (var current = Open(available))
                if (identity(current) != source.State.FileIdentity) return false;
            var presence = bootstrapIdentity();
            if (!FreshIdentity(presence)) return false;
            long end = VisibleLength(source.Stream);
            var started = pending.Events.LastOrDefault(value => value.Kind == "game_started");
            var start = FindCurrentGameStart(source.Stream, end);
            if (started is null || start is null || start != started.Offset
                || rejectedNativeThrough.TryGetValue(source.State.Path, out long rejected) && start < rejected) return false;
            BeginBootstrap(source, start.Value, end, presence!, pending);
            AdvanceBootstrap(desired);
            return bootstrap is not null;
        }
        catch (InvalidDataException error)
        {
            // ReadOne rolled back and latched this source before throwing.
            // The native host already handles InvalidOperationException as a
            // visible recoverable pause, including before ordinary capture runs.
            throw new InvalidOperationException(error.Message, error);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException)
        {
            // No candidate facts or cursors were committed. Keep the previous
            // staged definition intact so a late bridge/source can be retried.
            if (bootstrap?.RecoveryPending is not null) AbortBootstrap();
            return false;
        }
    }

    // An interrupted reader may have durably stopped immediately before the
    // next CREATE_GAME. Unlike discovery at today's tail, this exact saved
    // boundary remains eligible even after that game has finished. Resume only
    // the unchanged source and independently proven native connection; the
    // candidate still waits for authority before its cursor or facts commit.
    private bool TryResumeSavedNativeBoundary(Dictionary<string, string> desired)
    {
        if (options.FixtureInput is not null || options.SimulationRunId is not null || string.IsNullOrWhiteSpace(boundNativeSession)
            || store.GetSetting("semanticSavedBoundaryRecoveryRevoked") == "true") return false;
        var candidate = desired.FirstOrDefault(pair => pair.Value == "power-log");
        if (candidate.Key is null || ExistingSourcePath(candidate.Key, candidate.Value) is not string available) return false;
        bool attached = active.TryGetValue(candidate.Key, out var source);
        FileStream? opened = null;
        try
        {
            var stream = source?.Stream ?? (opened = Open(available));
            var saved = source?.State ?? store.SemanticSources().LastOrDefault(value => value.Path.Equals(candidate.Key, StringComparison.OrdinalIgnoreCase) && value.Status == "open");
            if (saved is null || saved.Offset >= VisibleLength(stream) || saved.PendingLine.Length != 0 || saved.DiscardPrefix
                || saved.FileIdentity != identity(stream) || !Matches(stream, saved)
                || rejectedNativeThrough.TryGetValue(saved.Path, out long rejected) && saved.Offset < rejected) return false;
            if (saved.Offset > 0) { stream.Position = saved.Offset - 1; if (stream.ReadByte() != 10) return false; }
            stream.Position = saved.Offset;
            byte[] bytes = new byte[4096]; int length = 0;
            while (length < bytes.Length)
            {
                int next = stream.ReadByte();
                if (next < 0) return false;
                if (next == 10) break;
                bytes[length++] = (byte)next;
            }
            if (length == bytes.Length) return false;
            string line = Encoding.UTF8.GetString(bytes, 0, length).TrimStart('\uFEFF').TrimEnd('\r');
            int separator = line.IndexOf(" - ", StringComparison.Ordinal);
            if (separator < 0 || !line.AsSpan(0, separator).Contains("GameState.DebugPrintPower()", StringComparison.Ordinal)
                || !line.AsSpan(separator + 3).Trim().SequenceEqual("CREATE_GAME")) return false;
            source ??= new Source(stream, saved);
            string? proof = SavedConnectionProofAt(source, saved.Offset);
            if (proof is null) return false;
            if (!attached) { active.Add(candidate.Key, source); opened = null; }
            savedBoundarySourceEpoch = saved.Epoch; savedBoundaryStart = saved.Offset; savedBoundaryConnectionKey = proof;
            waitForFreshGame = false; lostContinuitySession = null;
            store.SetSetting("semanticSkipResume", "false");
            ReadOne(source);
            return true;
        }
        finally { opened?.Dispose(); }
    }

    // Native connection continuity can restore only an already saved receiver.
    // It supplies no account identity, names or shared game UUID to the parser.
    private string? SavedConnectionProofAt(Source source, long start)
    {
        if (options.FixtureInput is not null || options.SimulationRunId is not null || string.IsNullOrWhiteSpace(boundNativeSession)
            || source.State.Kind != "power-log" || ExistingSourcePath(source.State.Path, source.State.Kind, source.State) is not string available || !Matches(source.Stream, source.State)) return null;
        using (var current = Open(available))
            if (identity(current) != source.State.FileIdentity) return null;
        long position = source.Stream.Position;
        try
        {
            source.Stream.Position = start;
            byte[] line = new byte[4096]; int length = 0;
            while (length < line.Length)
            {
                int next = source.Stream.ReadByte();
                if (next < 0) return null;
                if (next == 10)
                {
                    string text = Encoding.UTF8.GetString(line, 0, length).TrimStart('\uFEFF');
                    int first = text.IndexOf(' '), second = first < 0 ? -1 : text.IndexOf(' ', first + 1);
                    return first < 0 || second < 0 ? null : (nativeConnectionIdentity ??= new(identity))
                        .Resolve(source.State.Path, text[(first + 1)..second]);
                }
                line[length++] = (byte)next;
            }
            return null;
        }
        finally { source.Stream.Position = position; }
    }

    private bool TryBeginSavedConnectionBootstrap(Dictionary<string, string> desired)
    {
        if (options.FixtureInput is not null || options.SimulationRunId is not null || string.IsNullOrWhiteSpace(boundNativeSession)) return false;
        var candidate = desired.FirstOrDefault(pair => pair.Value == "power-log");
        if (candidate.Key is null || ExistingSourcePath(candidate.Key, candidate.Value) is not string available) return false;
        bool attached = active.TryGetValue(candidate.Key, out var source);
        FileStream? opened = null;
        try
        {
            var stream = source?.Stream ?? (opened = Open(available));
            long end = VisibleLength(stream);
            var start = FindCurrentGameStart(stream, end);
            if (start is null || rejectedNativeThrough.TryGetValue(candidate.Key, out long rejected) && start < rejected) return false;
            if (source is null)
            {
                string id = identity(stream);
                var old = store.SemanticSources().LastOrDefault(value => value.Path.Equals(candidate.Key, StringComparison.OrdinalIgnoreCase) && value.Status == "open");
                if (old is not null && (old.FileIdentity != id || !Matches(stream, old))) return false;
                // A temporary state lets the proof be checked before recording
                // any new source. No log contents are cached or persisted.
                source = new Source(stream, old ?? new("", candidate.Key, "power-log", id, WindowsFileIdentity.Fingerprint(stream),
                    end, CursorFingerprint(stream, end), [], false, "open"));
            }
            string? key = SavedConnectionProofAt(source, start.Value);
            if (key is null) return false;
            StartFreshNativeBootstrapSource(source, end);
            if (!attached)
            {
                active.Add(candidate.Key, source); opened = null;
            }
            BeginBootstrap(source, start.Value, end, null, connectionKey: key);
            return true;
        }
        finally { opened?.Dispose(); }
    }

    private void StartFreshNativeBootstrapSource(Source source, long end)
    {
        var previous = source.State;
        // Old event IDs include the source epoch. Replaying a prior epoch with
        // a new observation timestamp conflicts with immutable server receipts.
        // Retire only reader metadata; queued observations keep their receiver,
        // payload, IDs and original durable cursor without any injected gap.
        if (!string.IsNullOrEmpty(previous.Epoch)) store.CommitSemantic(previous, previous with { Status = "closed" }, [], []);
        source.State = store.OpenSemanticSource(previous.Path, previous.Kind, previous.FileIdentity,
            WindowsFileIdentity.Fingerprint(source.Stream), end, false);
    }

    private void BeginBootstrap(Source source, long start, long end, IdentityObservation? presence, PendingNativeBatch? recoveryPending = null,
        string? connectionKey = null)
    {
        bootstrap = new(source, start, end, presence, engine, new(nextOpponents), new(emittedPairings), lastRound, lastGift, recoveryPending, connectionKey);
        engine = new(sink); sink.Events.Clear();
        // Seed only the local account to interpret real historical combat. Lobby
        // identities and game UUID are attached only after raw log anchors verify
        // the fresh bridge again at the fixed tail; they cannot validate themselves.
        if (presence is not null) engine.ObserveIdentity(presence with { Players = [], GameUuid = null }, true);
        sink.Events.Clear();
        nextOpponents.Clear(); emittedPairings.Clear(); lastRound = 0; lastGift = null;
    }

    private void AbortBootstrap()
    {
        if (bootstrap is not { } pending) return;
        engine = pending.PreviousEngine; sink.Events.Clear();
        nextOpponents.Clear(); foreach (var pair in pending.PreviousOpponents) nextOpponents.Add(pair.Key, pair.Value);
        emittedPairings.Clear(); emittedPairings.UnionWith(pending.PreviousPairings);
        lastRound = pending.PreviousRound; lastGift = pending.PreviousGift; bootstrap = null;
    }

    private bool IsBootstrapCandidate(CollectorEvent value)
    {
        if (plan.Mode == "test") return true;
        // Keep room facts and every detail that any current formal animal may
        // need, even when the handshake changes the round/player subscription.
        // Generic action/visual histories must not consume the recovery budget.
        if (value.Kind is "player_activity" or "recruitment_counters") return false;
        if (value.Kind == "player_snapshot" && value.Data is PlayerStateFrame { Boundary: "intra_round_change" }) return false;
        if (SemanticCapturePlan.BaseKinds.Contains(value.Kind, StringComparer.Ordinal)) return true;
        if (value.Kind is "selection_snapshot" or "selection_picked" or "dark_gift_opportunity") return true;
        if (value.Kind == "board_snapshot" && value.Phase == "combat"
            && AgentJson.Element(value.Data).TryGetProperty("trigger", out var trigger)
            && trigger.ValueKind == JsonValueKind.String && trigger.GetString() == "combat_setup_complete") return true;
        // Explicit subscriptions can extend the formal contract without a new
        // local allowlist; final commit still applies the newly confirmed plan.
        return plan.Allows(value);
    }

    private bool RetainBootstrapEvents(CurrentGameBootstrap pending, IEnumerable<CollectorEvent> events)
    {
        foreach (var value in events.Where(IsSemanticKind))
        {
            if (!IsBootstrapCandidate(value))
            {
                if (pending.OmittedEvents < int.MaxValue) pending.OmittedEvents++;
                pending.OmittedKinds.Add(value.Kind);
                continue;
            }
            var compact = SemanticCapturePlan.Compact(value);
            int bytes = JsonSerializer.SerializeToUtf8Bytes(compact, AgentJson.Options).Length;
            if (bytes > MaximumBootstrapEventBytes || pending.Backfill.Count >= MaximumBootstrapEvents
                || bytes > MaximumBootstrapBytes - pending.BackfillBytes) return false;
            pending.Backfill.Add(compact); pending.BackfillBytes += bytes;
        }
        return true;
    }

    private void AdvanceBootstrap(Dictionary<string, string> desired)
    {
        var pending = bootstrap!; var source = pending.Source;
        string? available = ExistingSourcePath(source.State.Path, source.State.Kind, source.State);
        if (!desired.ContainsKey(source.State.Path) || available is null || !Matches(source.Stream, source.State))
        { AbortBootstrap(); return; }
        if (pending.RecoveryPending is { } recovery && (!ReferenceEquals(nativePending, recovery) || !Matches(source.Stream, recovery.After)))
        { AbortBootstrap(); return; }
        using (var current = Open(available))
            if (identity(current) != source.State.FileIdentity) { AbortBootstrap(); return; }
        var clock = Stopwatch.StartNew();
        do
        {
            source.Stream.Position = pending.Offset;
            int maximum = (int)Math.Min(buffer.Length, pending.End - pending.Offset);
            if (maximum == 0) break;
            int count = source.Stream.Read(buffer, 0, maximum);
            if (count == 0) { AbortBootstrap(); return; }
            byte[] combined = new byte[pending.Pending.Length + count];
            pending.Pending.CopyTo(combined, 0); buffer.AsSpan(0, count).CopyTo(combined.AsSpan(pending.Pending.Length));
            long lineOffset = pending.Offset - pending.Pending.Length;
            int start = 0;
            for (int i = 0; i < combined.Length; i++)
            {
                if (combined[i] != 10) continue;
                var input = new LogInput(Encoding.UTF8.GetString(combined.AsSpan(start, i - start)).TrimEnd('\r'),
                    source.State.Epoch, lineOffset + start, DateTimeOffset.UtcNow,
                    SourceKind: source.State.Kind, SourceSessionId: source.SessionId);
                sink.Events.Clear(); engine.Feed(input); Derive(input);
                pending.Started ??= sink.Events.FirstOrDefault(e => e.Kind == "game_started");
                if (!RetainBootstrapEvents(pending, sink.Events)) { AbortBootstrap(); return; }
                int entityAt = input.Text.IndexOf("GameEntity EntityID=", StringComparison.Ordinal);
                if (entityAt >= 0 && int.TryParse(input.Text[(entityAt + 20)..].Split(' ')[0], out int gameId)) pending.GameEntity = gameId;
                if (pending.GameEntity is int id && sink.Events.Any(e => e.Data is ReplayEntityDelta { DefinitionComplete: true } d && d.EntityId == id)) pending.DefinitionReady = true;
                if (pending.Gap is null && pending.Started is not null)
                {
                    sink.Events.Clear(); engine.NotifySourceGap("started_mid_game", source.State.Epoch, DateTimeOffset.UtcNow);
                    pending.Gap = sink.Events.First(e => e.Kind == "coverage_gap");
                    if (!RetainBootstrapEvents(pending, [pending.Gap])) { AbortBootstrap(); return; }
                }
                sink.Events.Clear(); start = i + 1;
            }
            pending.Offset += count; pending.Pending = combined[start..];
            if (pending.Pending.Length > 1024 * 1024) { AbortBootstrap(); return; }
        } while (pending.Offset < pending.End && clock.ElapsedMilliseconds < 25);
        if (pending.Offset < pending.End) return;
        var latest = bootstrapIdentity();
        var status = engine.GetStatus();
        bool fresh = FreshIdentity(latest);
        bool accountsMatch = fresh && status.Players.Any(p => p.Account == latest!.Account)
            && latest!.Players.Where(p => p.Account is { Lo: not "0" }).All(p => status.Players.Any(known => known.PlayerId == p.PlayerId
                && (known.Account is null || known.Account == p.Account)));
        bool bridgeProven = fresh && accountsMatch && pending.Presence is { } previous
            && latest!.Account == previous.Account && latest.GameUuid == previous.GameUuid;
        bool connectionProven = pending.ConnectionKey is not null && pending.Started?.LogTime is string startedClock
            && (nativeConnectionIdentity ??= new(identity)).Resolve(source.State.Path, startedClock) == pending.ConnectionKey;
        if ((!bridgeProven && !connectionProven)
            || !status.Active || status.Perspective?.IsSpectating == true || status.Round < 0 || status.Round == 0 && status.Phase != "hero_selection"
            || !pending.DefinitionReady || pending.Started is null || pending.Gap is null
            || FindCurrentGameStart(source.Stream, VisibleLength(source.Stream)) != pending.Start)
        { AbortBootstrap(); return; }
        sink.Events.Clear();
        if (bridgeProven) engine.ObserveIdentity(latest!, true);
        if (!RetainBootstrapEvents(pending, sink.Events)) { AbortBootstrap(); return; }
        sink.Events.Clear(); engine.FlushRecruitmentObservation();
        if (!RetainBootstrapEvents(pending, sink.Events)) { AbortBootstrap(); return; }
        sink.Events.Clear(); engine.CaptureCurrentObservation(source.State.Epoch, DateTimeOffset.UtcNow);
        emittedPairings.Clear(); lastGift = null;
        Derive(new("", "midgame_state", DateTimeOffset.UtcNow.UtcTicks, DateTimeOffset.UtcNow));
        if (!RetainBootstrapEvents(pending, sink.Events)) { AbortBootstrap(); return; }
        if (pending.RecoveryPending is not null)
        {
            // started_mid_game marks the backfill's incomplete history; keep
            // the reconnect marker too so the server can recover its canonical
            // session instead of classifying this definition as a new game.
            sink.Events.Clear(); engine.NotifySourceGap("restored_game_snapshot", source.State.Epoch, DateTimeOffset.UtcNow);
            if (!RetainBootstrapEvents(pending, sink.Events)) { AbortBootstrap(); return; }
        }
        if (pending.OmittedEvents > 0)
        {
            var omission = Derived("coverage_gap", new("", source.State.Epoch, pending.End, DateTimeOffset.UtcNow), status,
                new { reason = "bootstrap_unsubscribed_details_omitted", eventCount = pending.OmittedEvents,
                    eventKinds = pending.OmittedKinds.Order(StringComparer.Ordinal).ToArray() }, "bootstrap_omissions");
            if (!RetainBootstrapEvents(pending, [omission])) { AbortBootstrap(); return; }
        }
        var after = source.State with { Offset = pending.End, CursorFingerprint = CursorFingerprint(source.Stream, pending.End),
            PendingLine = pending.Pending, DiscardPrefix = false };
        nativePending = new(source, after, [], pending.Backfill, 0); nativeDefinitionReady = true;
        nativeGameEntity = pending.GameEntity; bootstrap = null; waitForFreshGame = false;
        firstTick = false; authorizedTails = null;
        if (pending.RecoveryPending is null) store.SetSetting("semanticSkipResume", "false");
        sink.Events.Clear();
    }

    // Reverse only the current file, retaining one fixed block and one bounded
    // line. A missing/finished/oversized game never falls back to file offset 0.
    internal static long? FindCurrentGameStart(FileStream stream, long end)
    {
        const int blockSize = 65536;
        byte[] block = new byte[blockSize], reversed = new byte[blockSize];
        int length = 0; bool complete = false, oversized = false, finished = false;
        long position = end, minimum = Math.Max(0, end - 64L * 1024 * 1024);
        var completedIds = new HashSet<int>();
        while (position > minimum)
        {
            long start = Math.Max(minimum, position - blockSize); int count = (int)(position - start);
            stream.Position = start;
            try { stream.ReadExactly(block.AsSpan(0, count)); } catch (EndOfStreamException) { return null; }
            for (int i = count - 1; i >= 0; i--)
            {
                if (block[i] == 10)
                {
                    if (complete && !oversized && Inspect()) return finished ? null : start + i + 1;
                    complete = true; length = 0; oversized = false;
                }
                else if (length < reversed.Length) reversed[length++] = block[i];
                else oversized = true;
            }
            position = start;
        }
        return minimum == 0 && complete && !oversized && Inspect() && !finished ? 0 : null;

        bool Inspect()
        {
            var bytes = reversed.AsSpan(0, length);
            if (bytes.IndexOf("EMAG_ETAERC"u8) < 0 && bytes.IndexOf("EGNAHC_GAT"u8) < 0 && bytes.IndexOf("ytitnEemaG"u8) < 0) return false;
            Array.Reverse(reversed, 0, length);
            var text = Encoding.UTF8.GetString(reversed, 0, length).TrimStart('\uFEFF').TrimEnd();
            int separator = text.IndexOf(" - ", StringComparison.Ordinal);
            if (separator < 0 || !text.AsSpan(0, separator).Contains("GameState.DebugPrintPower()", StringComparison.Ordinal)) return false;
            var command = text.AsSpan(separator + 3).Trim();
            if (command.SequenceEqual("CREATE_GAME")) return true;
            const string prefix = "GameEntity EntityID=";
            if (command.StartsWith(prefix, StringComparison.Ordinal))
            {
                var id = command[prefix.Length..]; int space = id.IndexOf(' '); if (space >= 0) id = id[..space];
                if (int.TryParse(id, out int gameId) && completedIds.Contains(gameId)) finished = true;
                return false;
            }
            const string tag = "TAG_CHANGE Entity=", suffix = " tag=STATE value=";
            int at = command.IndexOf(suffix, StringComparison.Ordinal);
            if (!command.StartsWith(tag, StringComparison.Ordinal) || at < tag.Length) return false;
            var value = command[(at + suffix.Length)..];
            if (!value.SequenceEqual("COMPLETE") && !value.SequenceEqual("3")) return false;
            var entity = command[tag.Length..at];
            if (entity.SequenceEqual("GameEntity") || entity.StartsWith("[entityName=GameEntity ", StringComparison.Ordinal)
                || entity.SequenceEqual("[entityName=GameEntity]")) finished = true;
            else if (completedIds.Count < 1024 && int.TryParse(entity, out int id)) completedIds.Add(id);
            return false;
        }
    }
}
