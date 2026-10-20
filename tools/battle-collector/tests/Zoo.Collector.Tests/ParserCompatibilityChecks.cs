using System.Text.Json;
using Zoo.Collector.Core;

internal static class ParserCompatibilityChecks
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
        public long Offset;
        public Fixture() => Engine = new(Sink);
        public void Feed(string text, string method = "GameState.DebugPrintPower") => Engine.Feed(new(
            $"D 12:00:00.0000000 {method}() - {text}", "parser-compatibility", ++Offset, DateTimeOffset.UtcNow));
        public ReplayState Replay(bool json = false)
        {
            var state = new ReplayState();
            foreach (var value in Sink.Events)
                state.Apply(json ? JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(value), CollectorJson.Options)! : value);
            return state;
        }
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("CREATE_GAME丢弃上一局截断定义，不将旧实体误标完整", () =>
        {
            var f = new Fixture(); f.Feed("CREATE_GAME");
            f.Feed("FULL_ENTITY - Creating ID=10 CardID=BGS_004");
            f.Feed("tag=CARDTYPE value=MINION"); f.Feed("tag=HEALTH value=5");
            Require(f.Replay().GetEntities().Single().DefinitionComplete == false, "夹具不是截断定义");
            f.Feed("CREATE_GAME");
            Require(!f.Sink.Events.Any(e => e.Offset == f.Offset && e.Data is ReplayEntityDelta { EntityId: 10, DefinitionComplete: true }),
                "新局把旧实体截断定义补成了完整");
            Require(f.Replay().GetEntities().Count == 0, "旧实体泄漏至新局");
        });
        run("GameEntity与Player完整定义依次提交，任务副本不提前提交", () =>
        {
            var f = new Fixture(); f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1");
            f.Feed("tag=STATE value=RUNNING"); f.Feed("tag=TURN value=1");
            Require(f.Replay().GetEntities().Single().DefinitionComplete == false, "GameEntity提前完整");
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=HERO_ENTITY value=10");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6", "PowerTaskList.DebugPrintPower");
            var entities = f.Replay().GetEntities();
            Require(entities.Single(e => e.EntityId == 1).DefinitionComplete == true, "GameEntity未稳定提交");
            Require(entities.Single(e => e.EntityId == 2).DefinitionComplete == false && f.Engine.GetStatus().Round == 1,
                "重复任务流提前提交定义或覆写回合");
            f.Engine.FinishInput();
            Require(f.Replay().GetEntities().Single(e => e.EntityId == 2).DefinitionComplete == true, "Player末尾定义未提交");
        });
        run("恢复中的GameEntity快照标记缺失历史，typed与JSON回放一致", () =>
        {
            foreach (var state in new[] { "RUNNING", "2" })
            {
                var f = new Fixture(); f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1");
                f.Feed("tag=TURN value=9"); f.Feed("tag=STATE value=" + state);
                Require(!f.Sink.Events.Any(e => e.Kind == "coverage_gap"), "尚未结束定义就确认恢复");
                f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
                Require(f.Engine.GetStatus().Round == 5 && f.Engine.GetStatus().Diagnostics.Contains("restored_game_snapshot"),
                    "恢复快照未保留回合或未标记历史缺口");
                Require(f.Replay().CoverageGap && f.Replay(true).CoverageGap, "恢复快照缺口未进入两种回放协议");
                f.Engine.FinishInput();
                Require(f.Sink.Events.Count(e => e.Kind == "coverage_gap") == 1, "一次快照重复标记历史缺口");
            }
        });
        run("正常开局随后TURN增长不误判成恢复快照", () =>
        {
            var f = new Fixture(); f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1");
            f.Feed("tag=STATE value=RUNNING"); f.Feed("tag=TURN value=1");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); f.Engine.FinishInput();
            Require(!f.Replay().CoverageGap && !f.Engine.GetStatus().Diagnostics.Contains("restored_game_snapshot"),
                "正常进入下一回合被当成恢复快照");
        });
        run("结构化元数据结束实体定义后，孤立属性不写入旧实体", () =>
        {
            var f = new Fixture(); f.Feed("CREATE_GAME");
            f.Feed("FULL_ENTITY - Creating ID=10 CardID=BGS_004");
            f.Feed("tag=CARDTYPE value=MINION"); f.Feed("tag=HEALTH value=5");
            f.Feed("META_DATA - Meta=DAMAGE Data=1 InfoCount=0");
            f.Feed("tag=ATK value=99");
            var entity = f.Replay().GetEntities().Single(e => e.EntityId == 10);
            Require(entity.DefinitionComplete == true && !entity.Tags.ContainsKey("ATK"), "结束的定义吞入孤立属性");
            Require(f.Sink.Events.Any(e => e.Data is UnusedLogEntry { Category: "unresolved_tag", Tag: "ATK" }),
                "孤立属性未进入未解析分类");
        });
        run("TAVERN_TIER兼容英雄和玩家等级，初始化及别名重复不当升本", () =>
        {
            var f = new Fixture(); f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=TAVERN_TIER value=1"); f.Feed("tag=HERO_ENTITY value=10");
            f.Feed("FULL_ENTITY - Creating ID=10 CardID=HERO_1");
            f.Feed("tag=CARDTYPE value=HERO"); f.Feed("tag=PLAYER_ID value=1");
            f.Feed("tag=HEALTH value=30"); f.Feed("tag=ZONE value=PLAY"); f.Feed("tag=TAVERN_TIER value=1");
            f.Feed("TAG_CHANGE Entity=10 tag=TAVERN_TIER value=2");
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).TavernTier == 2, "TAVERN_TIER未用于玩家等级");
            f.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=2");
            f.Feed("TAG_CHANGE Entity=10 tag=TAVERN_TIER value=3");
            var upgrades = f.Sink.Events.Where(e => e.Kind == "tavern_upgraded").Select(e => e.Data).OfType<RecruitmentAction>().ToArray();
            Require(upgrades.Length == 1 && upgrades[0].FromTier == 1 && upgrades[0].ToTier == 2, "初始化或后备别名触发重复升本");
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).TavernTier == 2, "后备字段覆盖权威等级");
        });
    }
}
