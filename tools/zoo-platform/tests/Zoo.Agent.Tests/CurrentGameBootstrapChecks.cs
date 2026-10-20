using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class CurrentGameBootstrapChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:05.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Complete => Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
    private static string Game => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
        .Split("D 12:00:04.0000000", StringSplitOptions.None)[0];
    private static readonly AccountKey Local = new("18446744073709551600", "9007199254740993");
    private static IdentityObservation Presence() => new("同名#1111", Local, "current-game-uuid",
        [new(1, "同名#1111", Local, null), new(2, "同名#2222", new("18446744073709551600", "9007199254740994"), null)],
        "hsmod_presence_bridge", DateTimeOffset.UtcNow);

    public static Task CurrentStateOnly()
    {
        using var f = new Fixture();
        string large = string.Concat(Enumerable.Repeat(Line("TAG_CHANGE Entity=1 tag=STEP value=0"), 14000));
        string path = f.PowerFile(Game + Complete + Game + large + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13"));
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
        Require(events.Count(e => Kind(e) == "game_started") == 1 && events.Count(e => Kind(e) == "round_changed") == 1,
            "Previous games or intermediate rounds were uploaded during bootstrap.");
        Require(!events.Any(e => Kind(e) is "combat_result" or "player_outcome" or "recruitment_trace"), "Historical actions/results escaped current-state reconstruction.");
        Require(events.Any(e => Kind(e) == "coverage_gap" && e.GetProperty("data").GetProperty("reason").GetString() == "started_mid_game"),
            "Midgame reconstruction claimed continuous observation.");
        Require(events.Any(e => Kind(e) == "recruitment_snapshot" && e.GetProperty("gameRound").GetInt32() == 7), "Current lineup missing.");
        Require(store.SemanticJournal().Length == 0 && store.NextFrame() is null, "Bootstrap stored or uploaded raw logs.");
        Require(store.PendingSemantic().Bytes < 65536, "Bootstrap uploaded a whole match rather than its bounded current state.");
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=14")); collector.Tick(f.Directory);
        Require(collector.CurrentStatus.Round == 7 && collector.CurrentStatus.Phase == "combat", "Live reading failed after bootstrap.");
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
            Require(choices.Length == 1 && choices[0].GetProperty("gameRound").GetInt32() == 0
                && choices[0].GetProperty("phase").GetString() == "hero_selection", "Current selection was filtered by round-zero subscriptions or replayed as history.");
            var choice = choices[0].GetProperty("data");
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
}
