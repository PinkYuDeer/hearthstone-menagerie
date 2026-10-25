using System.Text.Json;
using Zoo.Agent;

internal static class NativeBoundaryChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1") + Line("    tag=STATE value=RUNNING")
        + Line("    tag=TURN value=1") + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("    tag=CARDTYPE value=PLAYER") + Line("    tag=HERO_ENTITY value=107")
        + Line("FULL_ENTITY - Creating ID=107 CardID=HERO_01") + Line("    tag=CARDTYPE value=HERO")
        + Line("    tag=CONTROLLER value=8") + Line("    tag=HEALTH value=30")
        + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    private static List<Observation> Drain(SpoolStore store)
    {
        var all = new List<Observation>();
        while (store.NextSemanticObservation() is { } item)
        { all.Add(item.Metadata); store.AcceptObservation(item, BatchChecks.Receipt(item.Metadata)); }
        return all;
    }
    private static string Kind(Observation item) => item.Payload.GetProperty("event").GetProperty("kind").GetString()!;

    public static Task StartupWaitsForFreshGame()
    {
        using var f = new Fixture(); string path = f.PowerFile(Game);
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory); collector.Tick(f.Directory);
        Require(!collector.CurrentStatus.Active && collector.PendingGameSessionId is null && store.PendingSemantic().Count == 0,
            "Startup imported an already-running game instead of waiting for a new log boundary.");
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=9")); collector.Tick(f.Directory);
        Require(!collector.CurrentStatus.Active && collector.PendingGameSessionId is null && store.PendingSemantic().Count == 0,
            "A turn line without a newly observed start created a live game.");
        File.AppendAllText(path, Game);
        for (int i = 0; i < 10 && collector.PendingGameSessionId is null; i++) collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null, "A fresh game after startup was not routed.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        Require(Drain(store).Count(o => Kind(o) == "game_started") == 1, "Startup emitted old or duplicate game starts.");
        return Task.CompletedTask;
    }

    public static Task IncompleteRotation()
    {
        using var f = new Fixture(); string path = f.PowerFile(Line("CREATE_GAME") + Line("GameEntity EntityID=1"));
        var options = f.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        collector.EnableNativeRouting(); collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is null, "Incomplete game was routed.");
        File.Move(path, path + ".old"); File.WriteAllText(path, Game);
        for (int i = 0; i < 5 && collector.PendingGameSessionId is null; i++) collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null, "Incomplete game pinned collection to the old file.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        Require(Drain(store).Count(o => Kind(o) == "game_started") == 1, "Abandoned staged game escaped into the receiver.");
        return Task.CompletedTask;
    }

    public static Task PauseBeforeBinding()
    {
        using var f = new Fixture(); string path = f.PowerFile("");
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        collector.EnableNativeRouting(); collector.Tick(f.Directory);
        File.AppendAllText(path, Game); collector.Tick(f.Directory);
        string first = collector.PendingGameSessionId!; Require(first is not null, "Initial game missing.");
        collector.CommitNativeSession(first!); Drain(store);
        File.AppendAllText(path, Game); collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null && collector.PendingGameSessionId != first, "Second game missing.");
        Drain(store); collector.Stop(); collector.Tick(f.Directory); Drain(store);
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=5")); collector.Tick(f.Directory);
        Require(!collector.CurrentStatus.Active && Drain(store).All(o => Kind(o) != "round_changed"), "Unbound game continued into the old receiver after pause.");
        File.AppendAllText(path, Game); collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null, "Fresh start could not resume routing after pause.");
        return Task.CompletedTask;
    }

    public static Task NewRoomPlan()
    {
        foreach (bool enabledBefore in new[] { false, true })
        {
            using var f = new Fixture(); string path = f.PowerFile(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog")));
            var options = f.Options with { FixtureInput = path, PersistSemanticJournal = false };
            using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
            JsonElement Plan(bool enabled) => AgentJson.Element(new { schemaVersion = 1, mode = "test", eventKinds = enabled ? SemanticCapturePlan.DetailKinds : Array.Empty<string>() });
            collector.ApplyCapturePlan(Plan(enabledBefore)); collector.EnableNativeRouting(); collector.Tick(f.Directory);
            Require(collector.PendingGameSessionId is not null, "Semantic fixture did not stage a classified game.");
            collector.ApplyCapturePlan(Plan(!enabledBefore)); collector.CommitNativeSession(collector.PendingGameSessionId!);
            bool hasBoard = Drain(store).Any(o => Kind(o) == "board_snapshot");
            Require(hasBoard == !enabledBefore, "Initial events followed the previous room's subscription.");
        }
        return Task.CompletedTask;
    }

    public static Task UnassignedGameIsDiscarded()
    {
        using var f = new Fixture(); string path = f.PowerFile(Game);
        var options = f.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        collector.EnableNativeRouting(); collector.Tick(f.Directory);
        string rejected = collector.PendingGameSessionId!;
        Require(rejected is not null && collector.PendingGameStartedAt is not null, "Game start timestamp was not preserved.");
        collector.RejectPendingNativeSession(rejected!);
        Require(!collector.CurrentStatus.Active && collector.PendingGameSessionId is null && Drain(store).Count == 0,
            "Unassigned game entered the old receiver or remained active.");
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=11")); collector.Tick(f.Directory);
        Require(!collector.CurrentStatus.Active && Drain(store).Count == 0, "Rejected game's later turns leaked.");
        File.AppendAllText(path, Game); collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is string fresh && fresh != rejected, "Fresh game could not follow a rejected game.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        Require(Drain(store).Count(o => Kind(o) == "game_started") == 1, "Rejected game's start was replayed in the new receiver.");
        return Task.CompletedTask;
    }
}
