using Zoo.Collector.Core;

internal static class HeroCleanupChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Fixture()
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=2 GameAccountId=[hi=1 lo=2]");
            Feed("Player EntityID=3 PlayerID=10 GameAccountId=[hi=0 lo=0]"); Feed("tag=BACON_DUMMY_PLAYER value=1");
            Engine.ObserveIdentity(new("本人#1000", new("1", "2"), "fixture", [], "fixture", DateTimeOffset.UtcNow));
            Hero(96, "BG36_HERO_105", 2, 2, 30, 20);
            Feed("tag=ARMOR value=5"); Feed("TAG_CHANGE Entity=2 tag=HERO_ENTITY value=96");
            // Exact restored opponent shape from the 2026-10-13 log: a copied
            // leaderboard hero remains valid; it is not the temporary combat hero.
            Hero(156, "BG22_HERO_201_SKIN_A", 8, 10, 30, 21);
            Feed("tag=PLAYER_TECH_LEVEL value=6"); Feed("tag=COPIED_FROM_ENTITY_ID value=113");
            Feed("tag=USE_LEADERBOARD_AS_SPAWN_ORIGIN value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=23"); Engine.FinishInput(); Sink.Events.Clear();
        }
        public void Feed(string line) => Engine.Feed(new("D 12:53:33.8840328 GameState.DebugPrintPower() - " + line,
            "cleanup-fixture", ++offset, DateTimeOffset.UtcNow));
        public void Hero(int id, string card, int player, int controller, int max, int damage)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CONTROLLER value={controller}");
            Feed("tag=CARDTYPE value=HERO"); Feed($"tag=PLAYER_ID value={player}");
            Feed($"tag=HEALTH value={max}"); Feed($"tag=DAMAGE value={damage}"); Feed("tag=ZONE value=SETASIDE");
        }
        public PlayerSnapshot Player(int id) => Engine.GetStatus().Players.Single(p => p.PlayerId == id);
    }
    public static void Register(Action<string, Action> run)
    {
        run("真实战斗英雄清理：leaderboard拷贝有效，combat源及副本移除归零不伪造加减血", () =>
        {
            var f = new Fixture(); Require(f.Player(8).Health == 9 && f.Player(8).HeroEntityId == 156);
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=24");
            f.Hero(18592, "BG22_HERO_201_SKIN_A", 8, 2, 30, 21);
            f.Feed("TAG_CHANGE Entity=18592 tag=BACON_COMBAT_PHASE_HERO value=1");
            f.Hero(18998, "BG22_HERO_201_SKIN_A", 8, 10, 30, 21);
            f.Feed("tag=COPIED_FROM_ENTITY_ID value=18592");
            f.Feed("TAG_CHANGE Entity=18998 tag=BACON_COMBAT_PHASE_HERO value=1");
            f.Feed("TAG_CHANGE Entity=3 tag=HERO_ENTITY value=18998");
            f.Feed("TAG_CHANGE Entity=18998 tag=TRANSIENT_ENTITY value=1");
            f.Feed("TAG_CHANGE Entity=18592 tag=ZONE value=REMOVEDFROMGAME");
            f.Feed("TAG_CHANGE Entity=18592 tag=HEALTH value=0"); Require(f.Player(8).Health == 9);
            f.Feed("TAG_CHANGE Entity=18592 tag=DAMAGE value=0"); Require(f.Player(8).Health == 9);
            f.Feed("TAG_CHANGE Entity=18592 tag=PLAYER_TECH_LEVEL value=0");
            f.Feed("TAG_CHANGE Entity=18592 tag=HEALTH value=30"); Require(f.Player(8).Health == 9);
            f.Engine.FinishInput();
            Require(f.Player(8).HeroEntityId == 156 && f.Player(8).TavernTier == 6);
            Require(!f.Sink.Events.Any(e => e.Data is PlayerStateChange { PlayerId: 8 } change
                && (change.After.Health != 9 || change.After.MaxHealth != 30)));
            Require(f.Sink.Events.Any(e => e.Data is ReplayEntityDelta { EntityId: 18592, Tag: "HEALTH", Value: "0" }));
        });
        run("持久英雄移除后的tag重置不治疗；真实招募战斗叠甲治疗与新英雄替换仍记录", () =>
        {
            var f = new Fixture();
            f.Feed("TAG_CHANGE Entity=96 tag=ARMOR value=8"); Require(f.Player(2).Armor == 8);
            f.Feed("TAG_CHANGE Entity=96 tag=DAMAGE value=15"); Require(f.Player(2).Health == 15);
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=24");
            f.Feed("TAG_CHANGE Entity=96 tag=DAMAGE value=25"); Require(f.Player(2).Health == 5);
            f.Feed("TAG_CHANGE Entity=96 tag=HEALTH value=35"); Require(f.Player(2).Health == 10);
            f.Feed("TAG_CHANGE Entity=96 tag=ZONE value=REMOVEDFROMGAME");
            f.Feed("TAG_CHANGE Entity=96 tag=HEALTH value=0"); Require(f.Player(2).Health == 10);
            f.Feed("TAG_CHANGE Entity=96 tag=DAMAGE value=0");
            f.Feed("TAG_CHANGE Entity=96 tag=ARMOR value=0");
            f.Feed("TAG_CHANGE Entity=96 tag=PLAYER_TECH_LEVEL value=0");
            f.Feed("TAG_CHANGE Entity=96 tag=HEALTH value=30");
            Require(f.Player(2).Health == 10 && f.Player(2).MaxHealth == 35 && f.Player(2).Damage == 25 && f.Player(2).Armor == 8);
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
            f.Hero(97, "BG35_HERO_001", 2, 2, 30, 8);
            f.Feed("TAG_CHANGE Entity=2 tag=HERO_ENTITY value=97"); f.Engine.FinishInput();
            Require(f.Player(2).HeroEntityId == 97 && f.Player(2).Health == 22);
            Require(f.Sink.Events.Any(e => e.Data is PlayerStateChange { After.Health: 5 })
                && f.Sink.Events.Any(e => e.Data is PlayerStateChange { After.MaxHealth: 35, After.Health: 10 }));
        });
    }
    private static void Require(bool result) { if (!result) throw new Exception("英雄清理回归断言失败"); }
}
