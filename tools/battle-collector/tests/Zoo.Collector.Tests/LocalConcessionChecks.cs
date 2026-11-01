using Zoo.Collector.Core;

internal static class LocalConcessionChecks
{
    private sealed class Sink : IEventSink
    {
        public List<CollectorEvent> Events { get; } = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Case
    {
        public Sink Sink { get; } = new();
        public CollectorEngine Engine { get; }
        private long line;
        public Case(int recruitRound = 5, int heroes = 8)
        {
            Engine = new(Sink); Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); Feed("tag=HERO_ENTITY value=101");
            Engine.ObserveIdentity(new IdentityObservation("本人#1111", new AccountKey("1", "1"), "concession-identity", [], "fixture", DateTimeOffset.UtcNow));
            for (var id = 1; id <= heroes; id++) Hero(100 + id, id);
            Feed($"TAG_CHANGE Entity=GameEntity tag=TURN value={recruitRound * 2 - 1}");
        }
        public void Hero(int entity, int player)
        {
            Feed($"FULL_ENTITY - Creating ID={entity} CardID=TB_BaconShop_HERO_28");
            Feed("tag=CARDTYPE value=HERO"); Feed($"tag=PLAYER_ID value={player}"); Feed($"tag=CONTROLLER value={player}");
            Feed("tag=ZONE value=SETASIDE"); Feed("tag=HEALTH value=30"); Feed("tag=DAMAGE value=0");
            Feed($"tag=PLAYER_LEADERBOARD_PLACE value={player}"); Feed("definition_end");
        }
        public void Feed(string text) => Engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
            "concession-fixture", ++line, DateTimeOffset.UtcNow));
        public PlayerOutcome? Latest(int player) => Sink.Events.Select(e => e.Data).OfType<PlayerOutcome>().LastOrDefault(p => p.PlayerId == player);
        public int Ended => Sink.Events.Count(e => e.Kind == "game_ended");
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("本人投降：在当前回合以最差未定名次出局，并结束本地对局", () =>
        {
            var f = new Case();
            Require(f.Engine.GetStatus().LocalPlayerId == 1, "夹具未识别本人");
            // Two players already died: the conceder takes sixth place.
            f.Feed("TAG_CHANGE Entity=107 tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=35");
            Require(f.Engine.ObserveLocalConcession(DateTimeOffset.UtcNow), "投降未被接受");
            var outcome = f.Latest(1);
            Require(outcome is { PlayState: "CONCEDED", Eliminated: true, PlacementStatus: "final", FinalPlacement: 6, Placement: 6, EliminationRound: 5 },
                "投降结果错误：" + System.Text.Json.JsonSerializer.Serialize(outcome));
            Require(outcome!.Evidence.Contains("game_net_log:player_conceded"), "缺投降证据");
            Require(f.Ended == 1, "投降后本地对局未结束");
            var status = f.Engine.GetStatus();
            Require(!status.Active && status.Phase == "complete", "投降后仍停留在对局中");
            Require(!f.Engine.ObserveLocalConcession(DateTimeOffset.UtcNow) && f.Ended == 1, "重复投降又结束一次");
        });
        run("名单不完整时投降只记出局回合，不猜名次", () =>
        {
            var f = new Case(heroes: 7);
            Require(f.Engine.ObserveLocalConcession(DateTimeOffset.UtcNow), "投降未被接受");
            var outcome = f.Latest(1);
            Require(outcome is { PlayState: "CONCEDED", Eliminated: true, FinalPlacement: null, Placement: null, PlacementStatus: "unknown", EliminationRound: 5 },
                "不完整名单投降结果错误：" + System.Text.Json.JsonSerializer.Serialize(outcome));
            Require(f.Ended == 1, "投降后本地对局未结束");
        });
        run("对局开始前或已结束时的投降行不改变任何状态", () =>
        {
            var idle = new CollectorEngine(new Sink());
            Require(!idle.ObserveLocalConcession(DateTimeOffset.UtcNow), "无对局时接受了投降");
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            var before = f.Sink.Events.Count;
            Require(!f.Engine.ObserveLocalConcession(DateTimeOffset.UtcNow) && f.Sink.Events.Count == before, "已结束的对局又被投降改写");
        });
    }
}
