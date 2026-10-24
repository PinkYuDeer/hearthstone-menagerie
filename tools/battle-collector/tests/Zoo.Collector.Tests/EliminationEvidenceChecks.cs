using Zoo.Collector.Core;

internal static class EliminationEvidenceChecks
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
        public Case()
        {
            Engine = new(Sink); Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); Feed("tag=HERO_ENTITY value=101");
            for (var id = 1; id <= 8; id++) Hero(100 + id, id);
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=23"); Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=24");
        }
        public void Hero(int entity, int player, string? extra = null)
        {
            Feed($"FULL_ENTITY - Creating ID={entity} CardID=TB_BaconShop_HERO_28");
            Feed("tag=CARDTYPE value=HERO"); Feed($"tag=PLAYER_ID value={player}"); Feed($"tag=CONTROLLER value={player}");
            Feed("tag=ZONE value=SETASIDE"); Feed("tag=HEALTH value=30"); Feed("tag=DAMAGE value=0");
            Feed($"tag=PLAYER_LEADERBOARD_PLACE value={player}"); if (extra != null) Feed(extra); Feed("definition_end");
        }
        public void Feed(string text) => Engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
            "elimination-fixture", ++line, DateTimeOffset.UtcNow));
        public PlayerOutcome Latest(int player) => Sink.Events.Select(e => e.Data).OfType<PlayerOutcome>().Last(p => p.PlayerId == player);
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("持久英雄第12轮致死即发淘汰事实，无名次重发也不延后到第13轮", () =>
        {
            var f = new Case(); f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=41");
            var death = f.Sink.Events.Single(e => e.Data is PlayerOutcome { PlayerId: 8, Eliminated: true });
            Require(death.GameRound == 12 && death.Data is PlayerOutcome { FinalPlacement: null }, "致死回合或未确认名次错误");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
            Require(f.Latest(8) is { FinalPlacement: 8, Eliminated: true }, "招募边界未补充名次");
        });
        run("瞬时复制体、幽灵、免疫与未触发冰箱的零血均不发布真实淘汰", () =>
        {
            foreach (var flag in new[] { "tag=TRANSIENT_ENTITY value=1", "tag=BACON_COMBAT_PHASE_HERO value=1", "tag=BACON_IS_KEL_THUZAD value=1", "tag=COPIED_FROM_ENTITY_ID value=108" })
            {
                var f = new Case(); f.Hero(208, 8, flag); f.Feed("TAG_CHANGE Entity=208 tag=DAMAGE value=41");
                Require(!f.Sink.Events.Any(e => e.Data is PlayerOutcome { PlayerId: 8, Eliminated: true }), "复制体或幽灵误判：" + flag);
            }
            foreach (var ice in new[] { false, true })
            {
                var f = new Case();
                if (!ice) f.Feed("TAG_CHANGE Entity=108 tag=IMMUNE value=1");
                else { f.Feed("FULL_ENTITY - Creating ID=300 CardID=EX1_295"); f.Feed("tag=CONTROLLER value=8"); f.Feed("tag=ZONE value=SECRET"); f.Feed("definition_end"); }
                f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=41"); f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=29");
                Require(!f.Sink.Events.Any(e => e.Data is PlayerOutcome { PlayerId: 8, Eliminated: true }), "保护期间零血误判");
            }
        });
        run("同轮死亡的完整招募榜位置换仅更正死者，不给两名活人最终名次", () =>
        {
            var f = new Case();
            for (var p = 3; p <= 8; p++) { f.Feed($"TAG_CHANGE Entity={100 + p} tag=DAMAGE value=35"); f.Feed($"TAG_CHANGE Entity={100 + p} tag=PLAYER_LEADERBOARD_PLACE value={p}"); }
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
            f.Feed("TAG_CHANGE Entity=106 tag=PLAYER_LEADERBOARD_PLACE value=7");
            f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=6");
            Require(f.Latest(6).FinalPlacement == 6, "未封闭批次先行更正");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            Require(f.Latest(6) is { FinalPlacement: 7, Settlement: not null } && f.Latest(7).FinalPlacement == 6, "完整结算未更正");
            Require(f.Latest(1).FinalPlacement == null && f.Latest(2).FinalPlacement == null, "局部结束误给活人最终1/2");
        });
        run("不同死亡轮、榜位重复或覆盖缺口不能触发结算名次更正", () =>
        {
            foreach (var mode in new[] { "different_round", "duplicate", "gap" })
            {
                var f = new Case(); f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=35"); f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=8");
                if (mode == "different_round") { f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25"); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=26"); }
                f.Feed("TAG_CHANGE Entity=107 tag=DAMAGE value=35"); f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=7");
                f.Feed($"TAG_CHANGE Entity=GameEntity tag=TURN value={(mode == "different_round" ? 27 : 25)}");
                if (mode == "gap") f.Engine.NotifySourceGap("gap", "gap", DateTimeOffset.UtcNow);
                f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=7");
                if (mode != "duplicate") f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=8");
                f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
                Require(f.Latest(8).FinalPlacement == 8 && f.Latest(7).FinalPlacement == 7, "不可靠结算被接受：" + mode);
            }
        });
    }
}
