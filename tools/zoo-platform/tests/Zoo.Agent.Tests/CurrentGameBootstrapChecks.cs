using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class CurrentGameBootstrapChecks
{
    // Checklist: current game only; verified fixed tail; real outcomes; latest
    // plan authority; bounded compact memory; no raw cache; restart isolation.
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:05.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Complete => Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
    private static string Game => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
        .Split("D 12:00:04.0000000", StringSplitOptions.None)[0];
    private static readonly AccountKey Local = new("18446744073709551600", "9007199254740993");
    private const int MaximumBackfillEvents = 4096, MaximumBackfillBytes = 2 * 1024 * 1024;
    private static IdentityObservation Presence() => new("同名#1111", Local, "current-game-uuid",
        [new(1, "同名#1111", Local, null), new(2, "同名#2222", new("18446744073709551600", "9007199254740994"), null)],
        "hsmod_presence_bridge", DateTimeOffset.UtcNow);

    public static Task CurrentStateOnly()
    {
        using var f = new Fixture();
        string large = string.Concat(Enumerable.Repeat(Line("TAG_CHANGE Entity=1 tag=STEP value=0"), 14000));
        string path = f.PowerFile(Game + Complete + Game
            + Line("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1") + Line("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2")
            + Line("TAG_CHANGE Entity=5 tag=DAMAGE value=45") + Line("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8")
            + large + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13"));
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
        using var store = new SpoolStore(options);
        using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
        collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
        collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "test", revision = "test/1", eventKinds = SemanticCapturePlan.DetailKinds }));
        int ticks = 0;
        while (collector.PendingGameSessionId is null && ticks++ < 2000)
        {
            collector.Tick(f.Directory);
            if (collector.IsBootstrapping)
                Require(!collector.CurrentStatus.Active && collector.CurrentStatus.Round == 0 && store.PendingSemantic().Count == 0,
                    "Intermediate replay rounds or events escaped before the current tail was reached.");
        }
        Require(collector.PendingGameSessionId is not null && collector.CurrentStatus.Active && collector.CurrentStatus.Round == 7,
            "A running game present before launch was not reconstructed at its actual round.");
        Require(collector.PendingJoinedInProgress && !collector.PendingRestoredSnapshot, "First midgame join requested a nonexistent restore alias.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        var events = store.NextObservations(true).Select(e => e.Metadata.Payload.GetProperty("event")).ToArray();
        string Kind(JsonElement e) => e.GetProperty("kind").GetString()!;
        Require(events.Count(e => Kind(e) == "game_started") == 1 && events.Count(e => Kind(e) == "round_changed") > 1,
            "Current-match backfill lost real prior rounds or imported a previous game's start.");
        Require(events.Any(e => Kind(e) == "combat_result" && e.GetProperty("data").GetProperty("outcome").GetString() == "win"),
            "Current-match backfill lost or guessed a real earlier combat result.");
        Require(events.Any(e => Kind(e) == "player_outcome" && e.GetProperty("data").TryGetProperty("finalPlacement", out var rank) && rank.ValueKind == JsonValueKind.Number && rank.GetInt32() == 8),
            "Current-match backfill dropped a real earlier elimination and final placement.");
        long startOffset = Encoding.UTF8.GetByteCount(Game + Complete);
        var started = events.Single(e => Kind(e) == "game_started");
        Require(started.GetProperty("offset").GetString() == startOffset.ToString() && started.GetProperty("logTime").GetString() == "12:00:00.0000000"
            && events.Where(e => e.GetProperty("sourceId").GetString() == started.GetProperty("sourceId").GetString()
                && Kind(e) != "coverage_gap" && e.GetProperty("logTime").ValueKind == JsonValueKind.String)
                .All(e => long.Parse(e.GetProperty("offset").GetString()!) >= startOffset),
            "Backfill replaced the original start timestamp/offset or crossed into a previous game.");
        Require(events.Any(e => Kind(e) == "coverage_gap" && e.GetProperty("data").GetProperty("reason").GetString() == "started_mid_game"),
            "Midgame reconstruction claimed continuous observation.");
        Require(events.Any(e => Kind(e) == "recruitment_snapshot" && e.GetProperty("gameRound").GetInt32() == 7), "Current lineup missing.");
        Require(store.SemanticJournal().Length == 0 && store.NextFrame() is null, "Bootstrap stored or uploaded raw logs.");
        Require(store.PendingSemantic().Count <= MaximumBackfillEvents
            && store.PendingSemantic().Bytes < MaximumBackfillBytes * 2L,
            "Bootstrap exceeded its bounded compact semantic transfer.");
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=14")); collector.Tick(f.Directory);
        Require(collector.CurrentStatus.Round == 7 && collector.CurrentStatus.Phase == "combat", "Live reading failed after bootstrap.");
        return Task.CompletedTask;
    }

    public static Task RejectedReceiverBeforeFirstRead()
    {
        using var f = new Fixture(); string path = f.PowerFile(Game);
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
        using var store = new SpoolStore(options);
        store.BindCapture(new("old-device", "old-capture", "epoch", "profile"));
        using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
        collector.EnableNativeRouting("old-game"); collector.ArmNativeInput(f.Directory);
        Require(store.SemanticSources().Length == 0, "Cold-start fixture had already opened a source.");
        collector.RetireRejectedNativeReceiver(f.Directory);
        store.BindCapture(new("new-device", "new-capture", "epoch", "profile"), preserveLiveSource: true);
        for (int i = 0; i < 8; i++) collector.Tick(f.Directory);
        Require(!collector.CurrentStatus.Active && collector.PendingGameSessionId is null && store.PendingSemantic().Count == 0,
            "Fresh identity bootstrapped a rejected saved game's unopened source into a new receiver.");
        File.AppendAllText(path, Game);
        for (int i = 0; i < 8 && collector.PendingGameSessionId is null; i++) collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null, "The rejection fence also blocked a newly appended game start.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        Require(store.NextSemanticObservation() is not null, "A fresh game could not commit after cold-start receiver rejection.");
        return Task.CompletedTask;
    }

    public static Task SafeBoundaries()
    {
        foreach (string terminal in new[] { Complete, Line("TAG_CHANGE Entity=1 tag=STATE value=3") })
        {
            using var f = new Fixture(); string path = f.PowerFile(Game + terminal);
            var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
            using var store = new SpoolStore(options);
            using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
            collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory); collector.Tick(f.Directory);
            Require(!collector.CurrentStatus.Active && collector.PendingGameSessionId is null && store.PendingSemantic().Count == 0,
                "A completed last game was presented as current even though the bridge claimed active.");
            File.AppendAllText(path, Game);
            for (int i = 0; i < 100 && collector.PendingGameSessionId is null; i++) collector.Tick(f.Directory);
            Require(collector.PendingGameSessionId is not null && !collector.PendingJoinedInProgress, "The next real CREATE_GAME was not collected normally.");
        }
        foreach (var presence in new Func<IdentityObservation?>[] { () => null, () => Presence() with { ObservedAt = DateTimeOffset.UtcNow.AddSeconds(-10) },
            () => Presence() with { GameUuid = null }, () => Presence() with { GameUuid = " " },
            () => Presence() with { Account = new("1", "999"), Players = [new(1, "其他#1234", new("1", "999"), null)] } })
        {
            using var f = new Fixture(); string path = f.PowerFile(Game);
            var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
            using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: presence);
            collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
            for (int i = 0; i < 50; i++) collector.Tick(f.Directory);
            Require(!collector.CurrentStatus.Active && collector.PendingGameSessionId is null && store.PendingSemantic().Count == 0,
                "A missing, stale or mismatching live game identity imported old bytes.");
        }
        return Task.CompletedTask;
    }

    public static Task ScannerAndPartialTail()
    {
        using var f = new Fixture();
        string fake = "D 12:00:00.0000001 PowerTaskList.DebugPrintPower() - CREATE_GAME\n"
            + "D 12:00:00.0000002 PowerTaskList.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE\n";
        byte[] change = Encoding.UTF8.GetBytes(Line("TAG_CHANGE Entity=[entityName=中文随从 id=10 zone=PLAY zonePos=1 cardId=BGS_001 player=1] tag=ATK value=123"));
        int split = Array.IndexOf(change, (byte)0xe4) + 1;
        string path = f.PowerFile(new string('x', 65520) + "\n" + Game + fake);
        using (var stream = new FileStream(path, FileMode.Append)) stream.Write(change.AsSpan(0, split));
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, FrameBytes = 71, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
        collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
        collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "test", revision = "test/1", eventKinds = SemanticCapturePlan.DetailKinds }));
        for (int i = 0; i < 1000 && collector.PendingGameSessionId is null; i++) collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null, "Cross-block marker, replay marker or a partial UTF8 tail broke bootstrap.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        using (var stream = new FileStream(path, FileMode.Append)) stream.Write(change.AsSpan(split));
        for (int i = 0; i < 20; i++) collector.Tick(f.Directory);
        Require(store.NextObservations(true).Any(e => e.Metadata.Payload.GetProperty("event").GetProperty("kind").GetString() == "recruitment_snapshot"
            && e.Metadata.Payload.GetProperty("event").GetProperty("data").GetProperty("board").EnumerateArray().Any(card => card.GetProperty("attack").GetInt32() == 123)),
            "A partial startup line was lost or decoded incorrectly after bootstrap.");
        return Task.CompletedTask;
    }

    public static Task HeroSelectionBeforeRecruitment()
    {
        foreach (var candidateCount in new[] { 2, 4 })
        foreach (var confirmed in new[] { false, true })
        {
            using var f = new Fixture();
            var heroes = new[] { "BG35_HERO_001", "BG31_HERO_811", "TB_BaconShop_HERO_11_SKIN_F", "TB_BaconShop_HERO_23_SKIN_F" };
            var opening = new StringBuilder(Game.Split("D 12:00:00.0000080", StringSplitOptions.None)[0]);
            opening.Append(Line("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=131115"));
            for (var index = 0; index < candidateCount; index++)
                opening.Append(Line($"FULL_ENTITY - Creating ID={101 + index} CardID={heroes[index]}"))
                    .Append(Line("tag=CARDTYPE value=HERO")).Append(Line("tag=CONTROLLER value=1"))
                    .Append(Line("tag=ZONE value=HAND")).Append(Line($"tag=ZONE_POSITION value={index + 1}"));
            opening.Append("D 12:00:05.0000001 GameState.DebugPrintEntityChoices() - id=1 Player=同名#1111 TaskList=7 ChoiceType=MULLIGAN CountMin=1 CountMax=1\n")
                .Append("D 12:00:05.0000001 GameState.DebugPrintEntityChoices() - Source=GameEntity\n");
            for (var index = 0; index < candidateCount; index++)
                opening.Append($"D 12:00:05.0000001 GameState.DebugPrintEntityChoices() - Entities[{index}]=[entityName=英雄候选 id={101 + index} zone=HAND zonePos={index + 1} cardId={heroes[index]} player=1]\n");
            if (confirmed)
                opening.Append("D 12:00:05.0000001 GameState.DebugPrintEntitiesChosen() - id=1 Player=同名#1111 EntitiesCount=1\n")
                    .Append($"D 12:00:05.0000001 GameState.DebugPrintEntitiesChosen() - Entities[0]=[entityName=已选英雄 id=101 zone=HAND zonePos=1 cardId={heroes[0]} player=1]\n");
            string path = f.PowerFile(opening.ToString());
            var options = f.Options with { FixtureInput = path, StartFromEnd = true, FrameBytes = 71, PersistSemanticJournal = false };
            using var store = new SpoolStore(options);
            using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
            collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
            collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "test", revision = "hero-start/1",
                subscriptions = new[] { new { gameRound = 0, eventKinds = new[] { "selection_snapshot", "selection_picked" }, playerIds = new[] { 1 } } } }));
            for (var tick = 0; tick < 2000 && collector.PendingGameSessionId is null; tick++) collector.Tick(f.Directory);
            Require(collector.PendingGameSessionId is not null && collector.CurrentStatus is { Active: true, Round: 0, Phase: "hero_selection" },
                "Starting the companion during hero selection must bind the current game before TURN=1.");
            Require(collector.PendingJoinedInProgress, "Launching during an existing selection must retain its explicit coverage gap.");
            collector.CommitNativeSession(collector.PendingGameSessionId!);
            var events = store.NextObservations(true).Select(row => row.Metadata.Payload.GetProperty("event")).ToArray();
            var choices = events.Where(row => row.GetProperty("kind").GetString() is "selection_snapshot" or "selection_picked").ToArray();
            Require(choices.Length > 0 && choices.All(row => row.GetProperty("gameRound").GetInt32() == 0
                && row.GetProperty("phase").GetString() == "hero_selection"), "Current selection was filtered by round-zero subscriptions or assigned a fabricated round.");
            var choice = choices[^1].GetProperty("data");
            Require(choice.GetProperty("category").GetString() == "hero_selection" && choice.GetProperty("candidates").GetArrayLength() == candidateCount,
                "The bounded startup observation lost or fabricated disclosed heroes.");
            Require(choice.GetProperty("selected").GetArrayLength() == (confirmed ? 1 : 0), "Startup invented or discarded a server-confirmed hero selection.");
            Require(store.SemanticJournal().Length == 0 && store.NextFrame() is null, "Hero-selection bootstrap retained raw log bytes.");
            File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1"));
            for (var tick = 0; tick < 20 && collector.CurrentStatus.Round == 0; tick++) collector.Tick(f.Directory);
            Require(collector.CurrentStatus is { Round: 1, Phase: "recruit" }, "Binding at hero selection failed to continue into recruitment.");
        }
        return Task.CompletedTask;
    }

    public static Task RemoteAccountEnrichment()
    {
        using var f = new Fixture();
        string game = Game.Replace("D 12:00:00.0000020 GameState.DebugPrintPower() -     Player EntityID=3 PlayerID=2 GameAccountId=[hi=18446744073709551600 lo=9007199254740994]\n", "")
            .Replace("D 12:00:00.0000021 GameState.DebugPrintPower() -         tag=HERO_ENTITY value=5\n", "")
            + Line("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1") + Line("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2");
        string path = f.PowerFile(game);
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
        collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
        for (int i = 0; i < 100 && collector.PendingGameSessionId is null; i++) collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null && collector.CurrentStatus.Players.Any(p => p.PlayerId == 2 && p.Account == Presence().Players[1].Account),
            "The native bridge could not enrich a remote leaderboard hero whose account is absent from Power.log.");
        return Task.CompletedTask;
    }

    private static JsonElement[] Drain(SpoolStore store)
    {
        var result = new List<JsonElement>();
        while (store.NextSemanticObservation() is { } row)
        {
            result.Add(row.Metadata.Payload.GetProperty("event").Clone());
            store.AcceptObservation(row, AgentJson.Element(new { status = "accepted", receiptId = "fixture-" + row.Id,
                observationId = row.Metadata.ObservationId, controlSeq = row.Metadata.ControlSeq }));
        }
        return result.ToArray();
    }

    private static void ReachPending(LocalSemanticCollector collector, Fixture fixture)
    {
        for (int tick = 0; tick < 2000 && collector.PendingGameSessionId is null; tick++) collector.Tick(fixture.Directory);
        Require(collector.PendingGameSessionId is not null, "Verified current game did not reach its staged semantic boundary.");
    }

    public static Task PlanAtCommit()
    {
        foreach (bool initiallyDetailed in new[] { false, true })
        {
            using var f = new Fixture(); string path = f.PowerFile(Game);
            var options = f.Options with { FixtureInput = path, StartFromEnd = true, FrameBytes = 71, PersistSemanticJournal = false };
            using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
            collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
            collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "formal", revision = "before-handshake",
                eventKinds = initiallyDetailed ? SemanticCapturePlan.DetailKinds : [] }));
            ReachPending(collector, f);
            Require(store.PendingSemantic().Count == 0, "A staged replay bypassed native receiver confirmation.");
            var received = new DeviceCredential("verified-fixture-token", "new-receiver", "epoch", "profile");
            store.BindCapture(received, preserveLiveSource: true);
            collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "formal", revision = "confirmed-handshake",
                subscriptions = initiallyDetailed ? Array.Empty<object>() : [new { gameRound = 1, phase = "combat", playerIds = new[] { 1 },
                    eventKinds = new[] { "combat_trace", "board_snapshot" } }] }));
            collector.CommitNativeSession(collector.PendingGameSessionId!);
            var events = Drain(store);
            var details = events.Where(e => SemanticCapturePlan.DetailKinds.Contains(e.GetProperty("kind").GetString())).ToArray();
            Require(initiallyDetailed ? details.Length == 0 : details.Length > 0 && details.All(e => e.GetProperty("gameRound").GetInt32() == 1
                && e.GetProperty("phase").GetString() == "combat" && e.GetProperty("kind").GetString() is "combat_trace" or "board_snapshot"),
                "Backfill used a stale subscription or lost details first authorized by the handshake.");
            if (!initiallyDetailed)
                Require(!details.Any(e => e.GetProperty("kind").GetString() == "combat_trace") && events.Any(e => e.GetProperty("kind").GetString() == "coverage_gap"
                    && e.GetProperty("data").GetProperty("reason").GetString() == "bootstrap_unsubscribed_details_omitted"
                    && e.GetProperty("data").GetProperty("eventKinds").EnumerateArray().Any(kind => kind.GetString() == "combat_trace")),
                    "A new detail subscription silently treated unretained history as fully recovered.");
            foreach (var trace in details.Where(e => e.GetProperty("kind").GetString() == "combat_trace"))
                Require(!trace.GetProperty("data").TryGetProperty("after", out _) && !trace.GetRawText().Contains("GameState.DebugPrintPower"),
                    "A compact bootstrap trace retained a full replay board or raw input text.");
        }
        using var explicitFixture = new Fixture(); string explicitPath = explicitFixture.PowerFile(Game);
        var explicitOptions = explicitFixture.Options with { FixtureInput = explicitPath, StartFromEnd = true, PersistSemanticJournal = false };
        using var explicitStore = new SpoolStore(explicitOptions);
        using var explicitCollector = new LocalSemanticCollector(explicitStore, explicitOptions, currentGameIdentity: Presence);
        explicitCollector.EnableNativeRouting(); explicitCollector.ArmNativeInput(explicitFixture.Directory);
        explicitCollector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "formal", revision = "explicit-extra-detail",
            subscriptions = new[] { new { gameRound = 1, phase = "combat", playerIds = new[] { 1 }, eventKinds = new[] { "combat_trace" } } } }));
        ReachPending(explicitCollector, explicitFixture); explicitCollector.CommitNativeSession(explicitCollector.PendingGameSessionId!);
        Require(Drain(explicitStore).Any(e => e.GetProperty("kind").GetString() == "combat_trace"),
            "Explicit formal extensions were discarded by the bounded candidate allowlist.");
        return Task.CompletedTask;
    }

    private sealed class EventCounter : IEventSink
    {
        public int CombatTraces;
        public void Write(CollectorEvent value) { if (value.Kind == "combat_trace") CombatTraces++; }
    }

    public static Task FormalIrrelevantDetails()
    {
        // Real parser attack blocks produce >4096 semantic traces, rather than
        // mocking a sink or feeding unrelated no-op lines to the bootstrap.
        const int attacks = 5500;
        string attack = Line("BLOCK_START BlockType=ATTACK Entity=[entityName=随从一 id=10 zone=PLAY zonePos=1 cardId=BGS_001 player=1] EffectCardId= EffectIndex=0 Target=[entityName=随从二 id=11 zone=PLAY zonePos=1 cardId=BGS_002 player=2] SubOption=-1")
            + Line("BLOCK_END");
        int actualHeroAttack = Game.IndexOf("D 12:00:02.0000000", StringComparison.Ordinal);
        string contents = Game[..actualHeroAttack] + string.Concat(Enumerable.Repeat(attack, attacks)) + Game[actualHeroAttack..]
            + Line("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1") + Line("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2")
            + Line("TAG_CHANGE Entity=5 tag=DAMAGE value=45") + Line("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8");
        var counter = new EventCounter(); var engine = new CollectorEngine(counter);
        engine.ObserveIdentity(Presence() with { Players = [], GameUuid = null }, true);
        long offset = 0;
        foreach (var line in contents.Split('\n'))
        { engine.Feed(new(line, "formal-pressure", offset, DateTimeOffset.UtcNow)); offset += Encoding.UTF8.GetByteCount(line) + 1; }
        Require(counter.CombatTraces >= attacks, "The formal stress fixture did not generate real high-volume combat details.");

        using var fixture = new Fixture(); string path = fixture.PowerFile(contents);
        var options = fixture.Options with { FixtureInput = path, StartFromEnd = true, FrameBytes = 16384, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
        collector.EnableNativeRouting(); collector.ArmNativeInput(fixture.Directory);
        collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "formal", revision = "formal-room",
            baseEventKinds = SemanticCapturePlan.BaseKinds.Except(new[] { "recruitment_counters", "player_activity" }).ToArray(),
            playerFields = "room-basics-v1", subscriptions = new[] { new { eventKinds = new[] { "board_snapshot" }, fromGameRound = 1,
                throughGameRound = 100, phase = "combat", triggers = new[] { "combat_setup_complete" } } } }));
        ReachPending(collector, fixture);
        Require(store.PendingSemantic().Count == 0, "Formal pressure replay leaked facts before native session confirmation.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        var events = Drain(store);
        Require(events.Any(e => e.GetProperty("kind").GetString() == "combat_result" && e.GetProperty("data").GetProperty("outcome").GetString() == "win")
            && events.Any(e => e.GetProperty("kind").GetString() == "player_outcome" && e.GetProperty("data").TryGetProperty("finalPlacement", out var rank) && rank.ValueKind == JsonValueKind.Number && rank.GetInt32() == 8),
            "Unsubscribed combat traces displaced real combat results or final placement.");
        Require(events.Any(e => e.GetProperty("kind").GetString() == "board_snapshot" && e.GetProperty("data").GetProperty("trigger").GetString() == "combat_setup_complete"),
            "Formal pressure replay lost immutable start-of-combat board evidence.");
        var omitted = events.Single(e => e.GetProperty("kind").GetString() == "coverage_gap" && e.GetProperty("data").GetProperty("reason").GetString() == "bootstrap_unsubscribed_details_omitted");
        Require(omitted.GetProperty("data").GetProperty("eventCount").GetInt32() >= attacks && events.Length < 128
            && !events.Any(e => e.GetProperty("kind").GetString() is "combat_trace" or "recruitment_trace" or "recruitment_counters" or "player_activity"),
            "Unrequested formal detail history occupied the bootstrap budget or escaped final subscriptions.");
        Require(events.Any(e => e.GetProperty("kind").GetString() == "coverage_gap" && e.GetProperty("data").GetProperty("reason").GetString() == "started_mid_game")
            && store.SemanticJournal().Length == 0 && store.NextFrame() is null,
            "Formal detail omission claimed continuous coverage or cached raw input.");
        Console.WriteLine($"BOOTSTRAP formal: {counter.CombatTraces} real traces excluded before budget; {events.Length} subscribed facts retained.");
        return Task.CompletedTask;
    }

    public static Task FixedTailAndFreshIdentity()
    {
        foreach (string boundary in new[] { "fixed-tail", "changed-uuid", "changed-account", "stale-presence", "missing-presence", "missing-players", "completed-during-read", "replaced-source" })
        {
            using var f = new Fixture(); string path = f.PowerFile(Game
                + string.Concat(Enumerable.Repeat(Line("TAG_CHANGE Entity=1 tag=STEP value=0"), 14000)));
            var options = f.Options with { FixtureInput = path, StartFromEnd = true, FrameBytes = 71, PersistSemanticJournal = false };
            int reads = 0;
            IdentityObservation? CurrentIdentity()
            {
                reads++;
                if (reads == 1) return Presence();
                return boundary switch
                {
                    "changed-uuid" => Presence() with { GameUuid = "another-game" },
                    "changed-account" => Presence() with { Account = Presence().Players[1].Account },
                    "stale-presence" => Presence() with { ObservedAt = DateTimeOffset.UtcNow.AddSeconds(-20) },
                    "missing-presence" => null,
                    "missing-players" => Presence() with { Players = null! },
                    _ => Presence()
                };
            }
            using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: CurrentIdentity);
            collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory); collector.Tick(f.Directory);
            Require(collector.IsBootstrapping && !collector.CurrentStatus.Active && store.PendingSemantic().Count == 0,
                "Small replay chunks exposed facts before the pinned tail.");
            if (boundary == "fixed-tail") File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13"));
            if (boundary == "completed-during-read") File.AppendAllText(path, Complete);
            if (boundary == "replaced-source") { File.Move(path, path + ".old"); File.WriteAllText(path, Game); }
            for (int tick = 0; tick < 1000 && collector.IsBootstrapping; tick++)
            {
                collector.Tick(f.Directory);
                Require(store.PendingSemantic().Count == 0, "Bootstrap committed facts before native account/room confirmation.");
            }
            if (boundary == "fixed-tail")
            {
                Require(collector.PendingGameSessionId is not null && collector.CurrentStatus.Round == 2,
                    "A growing log moved the fixed bootstrap horizon or lost its verified staged result.");
                collector.CommitNativeSession(collector.PendingGameSessionId!); Drain(store);
                for (int tick = 0; tick < 1000 && collector.CurrentStatus.Round != 7; tick++) collector.Tick(f.Directory);
                Require(collector.CurrentStatus.Round == 7, "Live collection skipped bytes appended after the fixed bootstrap horizon.");
            }
            else Require(collector.PendingGameSessionId is null && !collector.CurrentStatus.Active && store.SemanticJournal().Length == 0,
                "Failed live identity/source validation leaked a partial current-game backfill: " + boundary);
        }
        return Task.CompletedTask;
    }

    public static Task BoundedBackfill()
    {
        void Reject(string contents, string limit)
        {
            using var bounded = new Fixture(); string input = bounded.PowerFile(contents);
            var settings = bounded.Options with { FixtureInput = input, StartFromEnd = true, FrameBytes = 4096, PersistSemanticJournal = false };
            using var spool = new SpoolStore(settings); using var reader = new LocalSemanticCollector(spool, settings, currentGameIdentity: Presence);
            reader.EnableNativeRouting(); reader.ArmNativeInput(bounded.Directory);
            reader.Tick(bounded.Directory);
            for (int tick = 0; tick < 4000 && reader.IsBootstrapping; tick++) reader.Tick(bounded.Directory);
            Require(!reader.IsBootstrapping && reader.PendingGameSessionId is null && !reader.CurrentStatus.Active
                && spool.PendingSemantic().Count == 0 && spool.NextFrame() is null && spool.SemanticJournal().Length == 0,
                "Bootstrap partially committed or accepted a buffer exceeding " + limit + ".");
        }
        string named = Game.Replace("同名#1111", new string('a', 2000) + "#1111").Replace("同名#2222", new string('b', 2000) + "#2222");
        Reject(named + string.Concat(Enumerable.Range(1, 1500).Select(index => Line("TAG_CHANGE Entity=4 tag=ARMOR value=" + index % 2))),
            "the 2 MiB aggregate compact-byte limit before reaching the 4096 event limit");
        Reject(Game + "D 12:00:05.0000001 GameState.DebugPrintGame() - PlayerID=2, PlayerName=" + new string('x', 30000) + "#2222\n",
            "the 24 KiB individual compact-event limit");
        using var f = new Fixture();
        string path = f.PowerFile(Game + string.Concat(Enumerable.Range(1, MaximumBackfillEvents + 1)
            .Select(turn => Line("TAG_CHANGE Entity=GameEntity tag=TURN value=" + (turn + 3)))));
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, FrameBytes = 4096, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
        collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
        collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "test", revision = "all", eventKinds = SemanticCapturePlan.DetailKinds }));
        collector.Tick(f.Directory);
        for (int tick = 0; tick < 4000 && collector.IsBootstrapping; tick++)
        {
            Require(store.PendingSemantic().Count == 0 && store.SemanticJournal().Length == 0, "Bounded bootstrap spilled its unverified buffer to disk.");
            collector.Tick(f.Directory);
        }
        Require(!collector.IsBootstrapping && collector.PendingGameSessionId is null && !collector.CurrentStatus.Active
            && store.PendingSemantic().Count == 0 && store.NextFrame() is null,
            "Oversized semantic backfill was truncated and reported as a successful complete batch.");
        string largePath = Path.Combine(f.Directory, "bounded-scan.log");
        using (var large = new FileStream(largePath, FileMode.Create, FileAccess.ReadWrite))
        { large.Write(Encoding.UTF8.GetBytes(Game)); large.SetLength(65L * 1024 * 1024); }
        using var largeStore = new SpoolStore(options with { DataDirectory = Path.Combine(f.Directory, "large-scan-state"), FixtureInput = largePath });
        using var largeCollector = new LocalSemanticCollector(largeStore, options with { DataDirectory = Path.Combine(f.Directory, "large-scan-state"), FixtureInput = largePath }, currentGameIdentity: Presence);
        largeCollector.EnableNativeRouting(); largeCollector.ArmNativeInput(f.Directory); largeCollector.Tick(f.Directory);
        Require(!largeCollector.IsBootstrapping && largeCollector.PendingGameSessionId is null && !largeCollector.CurrentStatus.Active,
            "Bootstrap crossed the fixed 64 MiB current-game scan bound.");
        return Task.CompletedTask;
    }

    public static Task RestartBackfill()
    {
        using var f = new Fixture(); string path = f.PowerFile(Game);
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, FrameBytes = 71, PersistSemanticJournal = false };
        long lastSequence = 0; string? previousSession = null;
        for (int restart = 0; restart < 3; restart++)
        {
            using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: Presence);
            collector.EnableNativeRouting(previousSession); collector.ArmNativeInput(f.Directory);
            ReachPending(collector, f);
            var session = collector.PendingGameSessionId!;
            Require(previousSession is null || session != previousSession,
                "A restarted parser reused old session authority despite its new source epoch.");
            Require(collector.PendingJoinedInProgress && !collector.PendingRestoredSnapshot && collector.BoundNativeSessionId == previousSession,
                "A restart silently granted a new parser session the old receiver's authority.");
            collector.CommitNativeSession(session);
            var events = Drain(store);
            Require(events.Length <= MaximumBackfillEvents && events.Select(e => e.GetProperty("eventId").GetString()).Distinct().Count() == events.Length,
                "A repeated bootstrap accumulated duplicate facts inside one staged attempt.");
            foreach (var value in events)
            {
                long next = value.GetProperty("sequence").GetInt64();
                Require(next > lastSequence, "Restart backfill rewound the durable semantic event sequence."); lastSequence = next;
            }
            Require(events.Any(e => e.GetProperty("kind").GetString() == "combat_result") && store.SemanticJournal().Length == 0,
                "A parser restart discarded current-game outcomes or created a raw replay journal.");
            previousSession = session;
        }
        return Task.CompletedTask;
    }
}
