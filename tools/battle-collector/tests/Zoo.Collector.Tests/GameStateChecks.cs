using Zoo.Collector.Core;

internal static class GameStateChecks
{
    public static void Run(Action<bool, string> assert)
    {
        var realFixture = Path.Combine(AppContext.BaseDirectory, "fixtures", "loading-scene.log");
        var fixtureEngine = new CollectorEngine(new TestSink());
        var fixtureOffset = 0L;
        foreach (var line in File.ReadLines(realFixture))
            fixtureEngine.Feed(new(line, "loading-scene-fixture", ++fixtureOffset, DateTimeOffset.UtcNow));
        assert(fixtureEngine.GameState.State == "login" && fixtureEngine.GameState.Scene == "LOGIN",
            "real LoadingScreen fixture exposes the login scene");

        var sink = new TestSink();
        var engine = new CollectorEngine(sink);
        var changed = new List<GameStateSnapshot>();
        engine.GameStateChanged += changed.Add;
        var n = 0L;
        void Feed(string text) => engine.Feed(new(text, "state-fixture", ++n,
            DateTimeOffset.UtcNow));
        Feed("LoadingScreen.OnSceneLoaded() - prevMode=STARTUP currMode=LOGIN");
        Feed("LoadingScreen.OnSceneLoaded() - prevMode=LOGIN currMode=HUB");
        Feed("LoadingScreen.OnSceneLoaded() - prevMode=HUB currMode=BACON");
        Feed("LoadingScreen.OnSceneLoaded() - prevMode=BACON currMode=GAMEPLAY");
        Feed("CREATE_GAME");
        Feed("tag=STEP value=MAIN_ACTION");
        Feed("combat_setup_complete");
        Feed("combat_result");
        Feed("game_end");
        assert(engine.GameState.State == "game_over", "Power timeline ends in game_over");
        assert(changed.Select(item => item.State).SequenceEqual(new[] { "login", "hub", "bg_lobby", "in_game", "shop", "combat", "shop", "game_over" }), "state changes follow the fixture truth timeline");
        assert(sink.Events.Count(item => item.Kind == "game_state_changed") == changed.Count, "state changes are emitted exactly once");
        assert(changed.All(item => item.Evidence.Length > 0), "state changes retain evidence");
    }

    private sealed class TestSink : IEventSink
    {
        public List<CollectorEvent> Events { get; } = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
}
