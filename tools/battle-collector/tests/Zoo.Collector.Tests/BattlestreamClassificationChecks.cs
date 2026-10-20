using Zoo.Collector.Core;

internal static class BattlestreamClassificationChecks
{
    private static void Require(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    public static void Register(Action<string, Action> run)
    {
        run("元素加成使用精确字段分类，不泛化所有元素或脚本参数", () =>
        {
            foreach (var tag in new[] { "BACON_ELEMENTAL_BUFFATKVALUE", "BACON_ELEMENTAL_BUFFHEALTHVALUE" })
                Require(LogFieldCatalog.Describe(tag) is { Category: "card_effect", Observable: true }, "元素成长字段未分类");
            Require(LogFieldCatalog.FormatValue("BACON_ELEMENTAL_BUFFATKVALUE", "4") == "4", "字段原值被改写");
            Require(!LogFieldCatalog.CanObserve("BACON_ELEMENTAL_UNVERIFIED_VALUE"), "未知元素字段被赋予成长含义");
            Require(LogFieldCatalog.Describe("TAG_SCRIPT_DATA_NUM_1") is { Category: "script", Observable: false }, "通用脚本槽冒充攻击加成");
        });

        run("双打队友编号与传递规则分类保留，不把单个标记解释为模式确认", () =>
        {
            foreach (var tag in new[] { "BACON_DUO_TEAMMATE_PLAYER_ID", "BACON_DUO_PASSABLE", "BACON_DUOS_PUNISH_LEAVERS" })
                Require(LogFieldCatalog.Describe(tag) is { Category: "duos", Observable: false }, "双打结构字段误作操作事件");
            Require(LogFieldCatalog.FormatValue("BACON_DUO_TEAMMATE_PLAYER_ID", "7") == "7", "队友编号被当成卡牌或布尔值");
            Require(LogFieldCatalog.FormatValue("BACON_DUO_PASSABLE", "1") == "是"
                && LogFieldCatalog.FormatValue("BACON_DUOS_PUNISH_LEAVERS", "0") == "否"
                && LogFieldCatalog.FormatValue("BACON_DUOS_PUNISH_LEAVERS", "2") == "2", "规则标记格式改变原值范围");
            Require(LogFieldCatalog.CategoryLabel("duos") == "双打 / 队友", "双打分类缺少可读名称");
        });

        run("玩家身份与当前参战编号区别于卡牌数据库编号", () =>
        {
            Require(LogFieldCatalog.Describe("PLAYER_ID").Category == "players"
                && LogFieldCatalog.Describe("CONTROLLER").Category == "players"
                && LogFieldCatalog.Describe("PLAYER_LEADERBOARD_PLACE").Category == "players", "玩家字段归类错误");
            Require(LogFieldCatalog.Describe("BACON_CURRENT_COMBAT_PLAYER_ID").Category == "combat"
                && LogFieldCatalog.Describe("BACON_COMBAT_PHASE_HERO").Category == "combat", "战斗身份关联归类错误");
            Require(LogFieldCatalog.Describe("HERO_ENTITY").Category == "entity_link", "英雄实体关联归类错误");
            Require(LogFieldCatalog.FormatValue("HERO_ENTITY", "95262") == "95262"
                && LogFieldCatalog.FormatValue("CONTROLLER", "95262") == "95262", "玩家或实体编号被误解为卡牌dbid");
            Require(LogFieldCatalog.FormatValue("BACON_COMBAT_PHASE_HERO", "1") == "是", "战斗复制英雄标记被当成实体编号");
        });

        run("塑造法术提示与纳迦成长计数分离，其他数字字段继续保留原值", () =>
        {
            Require(LogFieldCatalog.Describe("SPELLCRAFT_HINT") is { Category: "card_effect", Observable: false }, "提示标记冒充施法动作");
            Require(LogFieldCatalog.FormatValue("SPELLCRAFT_HINT", "1") == "是"
                && LogFieldCatalog.FormatValue("SPELLCRAFT_HINT", "0") == "否", "塑造法术标记不可读");
            Require(LogFieldCatalog.Describe("3809") is { Category: "growth", Observable: true }
                && LogFieldCatalog.FormatValue("3809", "51") == "51", "HDT明确读取的纳迦成长计数未分类");
            Require(LogFieldCatalog.Describe("4901") is { Category: "anonymous", Observable: false }
                && LogFieldCatalog.FormatValue("4901", "51") == "51", "无关数字字段被赋予施法含义");
        });

        run("TAVERN_TIER实际变化作为酒馆观察，初始化与重复值保留原始分类", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            void Feed(string text) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
                "battlestream-classification", ++offset, DateTimeOffset.UtcNow));
            Feed("CREATE_GAME"); Feed("FULL_ENTITY - Creating ID=10 CardID=BGS_004");
            Feed("tag=CARDTYPE value=MINION"); Feed("tag=ZONE value=PLAY"); Feed("tag=TAVERN_TIER value=2");
            Feed("TAG_CHANGE Entity=10 tag=TAVERN_TIER value=3");
            Feed("TAG_CHANGE Entity=10 tag=TAVERN_TIER value=3");
            var observations = sink.Events.Select(e => e.Data).OfType<LogObservation>().Where(e => e.Tag == "TAVERN_TIER").ToArray();
            Require(observations is [{ Category: "recruit", BeforeValue: "2", Value: "3" }], "酒馆等级别名变化缺失或重复");
            var audit = sink.Events.Select(e => e.Data).OfType<UnusedLogEntry>().Where(e => e.Tag == "TAVERN_TIER").ToArray();
            Require(audit.Any(e => e.Reason == "observed_initial_state") && audit.Any(e => e.Reason == "repeated_state"), "初始化或重复等级的原始记录丢失");
        });
    }

    private sealed class Sink : IEventSink
    {
        public List<CollectorEvent> Events { get; } = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
}
