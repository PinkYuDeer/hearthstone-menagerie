using System.Text.Json;
using Zoo.Collector.Core;

internal static class CoinCapChecks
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
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("tag=HERO_ENTITY value=101"); Feed("definition_end");
            Engine.ObserveIdentity(new("本人#1111", new("1", "1"), "coin-game", [], "fixture",
                DateTimeOffset.UtcNow, IsSpectating: false));
            Feed("FULL_ENTITY - Creating ID=101 CardID=TB_BaconShop_HERO_28");
            Feed("tag=CARDTYPE value=HERO"); Feed("tag=PLAYER_ID value=1"); Feed("tag=CONTROLLER value=1");
            Feed("tag=ZONE value=SETASIDE"); Feed("tag=HEALTH value=30"); Feed("tag=DAMAGE value=0");
            Feed("tag=PLAYER_LEADERBOARD_PLACE value=1"); Feed("definition_end");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=5");
        }
        public void Feed(string text) => Engine.Feed(new("D 12:00:05.0000000 GameState.DebugPrintPower() - " + text,
            "coin-cap-fixture", ++line, DateTimeOffset.UtcNow));
        public void Cap(int value) => Feed("TAG_CHANGE Entity=2 tag=3148 value=" + value);
        public CoinCapSnapshot[] Caps => Sink.Events.Select(e => e.Data).OfType<CoinCapSnapshot>().ToArray();
        public CoinCapSnapshot Last => Caps.Last();
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("铸币上限最小事实仅本人，MAXRESOURCES不替代3148，余额不影响变化", CurrentAndPrivateShape);
        run("铸币上限别名冲突、零清理和覆盖缺口明确失效，不沿用旧值", Invalidations);
        run("铸币上限四种本人终止状态按当时值冻结，观战后不覆盖", TerminalStates);
        run("铸币上限本人真实持久致命转变可终结，初始负血不冒充终点", LethalBoundary);
        run("铸币上限首次真实终点含未知均冻结，后续本人状态不补值，新局才重置", EndAndConcession);
        run("铸币上限EOF、断流、结束观战不伪造终局，新局不继承", NonTerminalBoundaries);
    }
    private static void CurrentAndPrivateShape()
    {
        var f = new Case(); f.Cap(18);
        Require(f.Last is { PlayerId: 1, CoinCap: 18, CoinCapEvidence: "battlegrounds_gold_cap:3148", Final: false }, "丢失本人上限");
        var count = f.Caps.Length;
        f.Feed("TAG_CHANGE Entity=2 tag=MAXRESOURCES value=99"); f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=99");
        f.Cap(18); Require(f.Caps.Length == count, "通用上限、余额或同值重复生成上限变化");
        f.Feed("Player EntityID=3 PlayerID=2 GameAccountId=[hi=2 lo=2]"); f.Feed("tag=3148 value=77"); f.Feed("definition_end");
        Require(f.Caps.All(x => x.PlayerId == 1) && f.Caps.Length == count, "他人经济被当成本人事实");
        var data = JsonSerializer.SerializeToElement(f.Last, CollectorJson.Options);
        Require(data.EnumerateObject().Select(p => p.Name).Order().SequenceEqual(new[] { "playerId", "coinCap", "coinCapEvidence", "trigger", "stateQuality", "final" }.Order()), "最小事实包含额外经济字段");
    }
    private static void Invalidations()
    {
        var f = new Case(); f.Cap(18); f.Feed("TAG_CHANGE Entity=2 tag=BACON_MAX_GOLD value=19");
        Require(f.Last is { CoinCap: null, CoinCapEvidence: null, Final: false }, "别名冲突选择了一个值");
        f.Feed("TAG_CHANGE Entity=2 tag=BACON_MAX_GOLD value=18"); Require(f.Last.CoinCap == 18, "一致别名未恢复");
        f.Cap(0); Require(f.Last.CoinCap == null, "零清理当成真实零上限");
        f.Cap(18); f.Engine.NotifySourceGap("coin-gap", "coin-cap-fixture", DateTimeOffset.UtcNow);
        Require(f.Last is { CoinCap: null, StateQuality: "post_gap_partial", Final: false }, "缺口没有发送失效null");
        f.Cap(18); Require(f.Last.CoinCap == 18, "缺口后同值明确标签未恢复");
        f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); f.Feed("definition_end");
        Require(f.Last.CoinCap == null, "替换Player定义遗漏全部标签仍沿用旧值");
    }
    private static void TerminalStates()
    {
        foreach (var state in new[] { "WON", "LOST", "TIED", "CONCEDED" })
        {
            var f = new Case(); f.Cap(99); f.Cap(18); f.Feed("TAG_CHANGE Entity=2 tag=PLAYSTATE value=" + state);
            Require(f.Last is { CoinCap: 18, Final: true } && f.Last.Trigger == "player_terminal:" + state, "终点误用峰值/未标final: " + state);
            var final = CollectorJson.Serialize(f.Last); var count = f.Caps.Length;
            f.Feed("Begin Spectating"); f.Cap(88); f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            Require(f.Caps.Length == count && CollectorJson.Serialize(f.Last) == final, "转观战后覆盖本人终点: " + state);
        }
    }
    private static void LethalBoundary()
    {
        var f = new Case(); f.Cap(19); f.Feed("TAG_CHANGE Entity=101 tag=DAMAGE value=35");
        Require(f.Last is { CoinCap: 19, Final: true, Trigger: "persistent_hero_lethal_transition" }, "可靠致命未锁终点");
        var unknown = new Case(); unknown.Cap(19); unknown.Engine.NotifySourceGap("gap", "coin-cap-fixture", DateTimeOffset.UtcNow);
        unknown.Feed("FULL_ENTITY - Creating ID=101 CardID=TB_BaconShop_HERO_28");
        unknown.Feed("tag=CARDTYPE value=HERO"); unknown.Feed("tag=PLAYER_ID value=1"); unknown.Feed("tag=CONTROLLER value=1");
        unknown.Feed("tag=ZONE value=SETASIDE"); unknown.Feed("tag=HEALTH value=30"); unknown.Feed("tag=DAMAGE value=35"); unknown.Feed("definition_end");
        Require(!unknown.Caps.Any(x => x.Final), "缺口后首次负血被当作真实终点");
    }
    private static void EndAndConcession()
    {
        var f = new Case(); f.Cap(99); f.Cap(17); f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
        Require(f.Last is { Final: true, CoinCap: 17, Trigger: "game_end" }, "game_end取错峰值或未终结");
        var conceded = new Case(); conceded.Cap(18); Require(conceded.Engine.ObserveLocalConcession(DateTimeOffset.UtcNow), "投降失败");
        Require(conceded.Last is { Final: true, CoinCap: 18, Trigger: "local_concession" }, "投降未采终点");
        var gap = new Case(); gap.Cap(18); gap.Engine.NotifySourceGap("gap", "coin-cap-fixture", DateTimeOffset.UtcNow);
        gap.Feed("TAG_CHANGE Entity=2 tag=PLAYSTATE value=LOST");
        Require(gap.Last is { Final: true, CoinCap: null }, "缺口终点用了旧上限");
        var final = CollectorJson.Serialize(gap.Last); var count = gap.Caps.Length;
        void Frozen(string trigger) => Require(gap.Caps.Length == count && CollectorJson.Serialize(gap.Last) == final,
            "终点后本人状态补写未知上限: " + trigger);
        gap.Cap(19); Frozen("fresh_cap");
        gap.Feed("TAG_CHANGE Entity=101 tag=PLAYER_LEADERBOARD_PLACE value=8"); Frozen("ordinary_rank");
        gap.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=7"); Frozen("round_start");
        gap.Feed("TAG_CHANGE Entity=2 tag=PLAYSTATE value=TIED"); Frozen("new_terminal");
        gap.Engine.NotifySourceGap("later-gap", "coin-cap-fixture", DateTimeOffset.UtcNow); Frozen("later_gap");
        gap.Cap(20); gap.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"); Frozen("game_end");
        gap.Feed("CREATE_GAME"); gap.Feed("GameEntity EntityID=1");
        gap.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); gap.Feed("definition_end");
        gap.Engine.ObserveIdentity(new("本人#1111", new("1", "1"), "new-after-unknown", [], "fixture", DateTimeOffset.UtcNow, IsSpectating: false));
        gap.Cap(21); Require(gap.Last is { CoinCap: 21, Final: false }, "新局未解除未知终点冻结");
    }
    private static void NonTerminalBoundaries()
    {
        var f = new Case(); f.Cap(18); f.Engine.FinishInput();
        Require(!f.Caps.Any(x => x.Final), "EOF伪造终点");
        f.Engine.NotifySourceGap("gap", "coin-cap-fixture", DateTimeOffset.UtcNow);
        Require(!f.Caps.Any(x => x.Final), "断流伪造终点");
        var count = f.Caps.Length;
        f.Feed("Begin Spectating"); f.Cap(77); f.Feed("TAG_CHANGE Entity=2 tag=PLAYSTATE value=LOST");
        Require(f.Caps.Length == count, "观战视角产生当前或最终上限");
        f.Feed("End Spectating"); Require(!f.Caps.Any(x => x.Final), "结束观战伪造终点");
        f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1");
        f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); f.Feed("definition_end");
        f.Engine.ObserveIdentity(new("本人#1111", new("1", "1"), "new-coin-game", [], "fixture", DateTimeOffset.UtcNow, IsSpectating: false));
        Require(f.Last is { CoinCap: null, Final: false }, "新局继承旧上限/终点");
    }
}
