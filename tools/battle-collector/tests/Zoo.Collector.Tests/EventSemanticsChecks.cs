using Zoo.Collector.Core;

internal static class EventSemanticsChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Case
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Case()
        {
            Engine = new(Sink);
            foreach (var line in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "fixtures", "armor-combat.powerlog"))
                .TakeWhile(line => !line.Contains("tag=TURN value=1")))
                Engine.Feed(new(line, "event-semantics", ++offset, DateTimeOffset.UtcNow));
            Feed("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1");
            Feed("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
        }
        public void Feed(string text) => Engine.Feed(new(
            "D 12:00:05.0000000 GameState.DebugPrintPower() - " + text,
            "event-semantics", ++offset, DateTimeOffset.UtcNow));
        public void Card(int id, string cardId, string cardType, int controller = 1)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={cardId}");
            Feed($"tag=CARDTYPE value={cardType}");
            Feed($"tag=CONTROLLER value={controller}");
            Feed("tag=ZONE value=SETASIDE");
        }
        public PlayerActivity[] Activities(string action) => Sink.Events.Select(e => e.Data)
            .OfType<PlayerActivity>().Where(a => a.Action == action).ToArray();
        public EntitySnapshot Entity(int id)
        {
            var replay = new ReplayState();
            foreach (var item in Sink.Events) replay.Apply(item);
            return replay.GetEntities().Single(e => e.EntityId == id);
        }
    }
    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }

    public static void Register(Action<string, Action> run)
    {
        run("首个三连采用完整定义省略的零基线，玩家和英雄镜像不重复", () =>
        {
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_TRIPLES value=1");
            f.Feed("TAG_CHANGE Entity=3 tag=PLAYER_TRIPLES value=1");
            var activities = f.Activities("triple");
            Require(activities.Length == 1 && activities[0].PlayerId == 2
                && activities[0].FromValue == 0 && activities[0].ToValue == 1,
                "零值被省略的首次三连未记录，或镜像重复计数");
        });
        run("三连不把初始化、缺失定义和战斗复制当作新操作", () =>
        {
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=90 tag=CARDTYPE value=HERO");
            f.Feed("TAG_CHANGE Entity=90 tag=PLAYER_ID value=3");
            f.Feed("TAG_CHANGE Entity=90 tag=PLAYER_TRIPLES value=1");
            f.Card(91, "TB_BaconShop_HERO_03", "HERO", 3);
            f.Feed("tag=PLAYER_ID value=3");
            f.Feed("tag=PLAYER_TRIPLES value=4");
            f.Card(92, "TB_BaconShop_HERO_02", "HERO", 2);
            f.Feed("tag=PLAYER_ID value=2");
            f.Feed("tag=COPIED_FROM_ENTITY_ID value=5");
            f.Feed("definition_end");
            f.Feed("TAG_CHANGE Entity=92 tag=PLAYER_TRIPLES value=1");
            Require(f.Activities("triple").Length == 0, "把已有累计值或战斗复制当作新三连");
        });
        run("酒馆等级别名只按有效等级增加记录一次", () =>
        {
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_TECH_LEVEL value=1");
            f.Feed("TAG_CHANGE Entity=5 tag=TAVERN_TIER value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_TECH_LEVEL value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=TAVERN_TIER value=3");
            var activities = f.Activities("upgrade_tavern");
            Require(activities.Length == 1 && activities[0].FromValue == 1 && activities[0].ToValue == 2,
                "次要等级标签覆盖了有效等级或重复记录升级");
        });
        run("只有TAVERN_TIER的英雄记录升级，后来的主标签不重复", () =>
        {
            var f = new Case();
            f.Card(91, "TB_BaconShop_HERO_03", "HERO", 3);
            f.Feed("tag=PLAYER_ID value=3");
            f.Feed("tag=HEALTH value=30");
            f.Feed("tag=TAVERN_TIER value=1");
            f.Feed("definition_end");
            f.Feed("TAG_CHANGE Entity=91 tag=TAVERN_TIER value=2");
            f.Feed("TAG_CHANGE Entity=91 tag=PLAYER_TECH_LEVEL value=2");
            var activities = f.Activities("upgrade_tavern");
            Require(activities.Length == 1 && activities[0].PlayerId == 3
                && activities[0].FromValue == 1 && activities[0].ToValue == 2,
                "兼容等级字段缺失或与主标签重复");
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 3).TavernTier == 2,
                "玩家状态没有采用兼容等级字段");
        });
        run("数值饰品44保留来源，宠物45不误判为饰品", () =>
        {
            var f = new Case();
            f.Card(100, "TEST_NUMERIC_TRINKET", "44");
            f.Card(101, "BGS_001", "MINION");
            f.Feed("tag=CREATOR value=100");
            f.Card(110, "TEST_NUMERIC_PET", "45");
            f.Card(111, "BGS_002", "MINION");
            f.Feed("tag=CREATOR value=110");
            f.Feed("definition_end");
            Require(f.Entity(101).Origins?.Any(o => o.Kind == "trinket" && o.SourceEntityId == 100) == true,
                "数值饰品类型没有分类为饰品来源");
            Require(f.Entity(111).Origins?.Any(o => o.Kind == "trinket") != true,
                "宠物数值类型误判为饰品来源");
        });
    }
}
