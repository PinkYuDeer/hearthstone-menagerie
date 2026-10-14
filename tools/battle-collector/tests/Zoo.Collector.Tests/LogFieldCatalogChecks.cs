using Zoo.Collector.Core;

internal static class LogFieldCatalogChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static UnusedLogEntry Entry(string operation, string raw, string category = "unparsed_line") =>
        new(category, operation, null, null, null, null, null, null, null, raw, "fixture");
    public static void Register(Action<string, Action> run)
    {
        run("日志功能分类区分操作候选、真实效果元数据与运行任务队列", () =>
        {
            Require(LogFieldCatalog.Describe(Entry("target", "GameState.DebugPrintOptions() - target 0 entity=10 error=NONE")).Category == "options", "候选目标误当成执行目标");
            Require(LogFieldCatalog.Describe(Entry("Targets", "GameState.DebugPrintPower() - Targets[0] = 10")).Category == "effect_metadata", "效果目标丢失");
            Require(LogFieldCatalog.Describe(Entry("m_currentTaskList", "PowerProcessor.PrepareHistoryForCurrentTaskList() - m_currentTaskList=1")).Category == "client_runtime", "运行元数据归类错误");
            Require(LogFieldCatalog.Describe(Entry("META_DATA", "META_DATA - Meta=DAMAGE Data=5 InfoCount=1", "metadata")).Category == "effect_metadata", "伤害元数据未归类");
            Require(LogFieldCatalog.Describe(Entry("NEW_PACKET", "NEW_PACKET opaque")).Category == "other", "未知包强行解读");
        });
        run("数字字段与共享脚本槽保持原值，只有已验证字段用于业务观察", () =>
        {
            Require(LogFieldCatalog.Describe("4901").Category == "anonymous" && !LogFieldCatalog.Describe("4901").Observable, "数字字段猜测含义");
            Require(LogFieldCatalog.Describe("TAG_SCRIPT_DATA_NUM_2").Category == "script" && !LogFieldCatalog.Describe("TAG_SCRIPT_DATA_NUM_2").Observable, "共享脚本槽被当作统一计数");
            Require(LogFieldCatalog.FormatValue("4901", "1") == "1" && LogFieldCatalog.FormatValue("TAG_SCRIPT_DATA_NUM_2", "3") == "3", "未知原值被改写");
            Require(LogFieldCatalog.Describe("BACON_SELL_VALUE").Observable && LogFieldCatalog.Describe("BACON_SELL_VALUE").Category == "resources", "出售价格未利用");
            Require(LogFieldCatalog.Describe("BACON_TURNS_LEFT_TO_DISCOVER_TRINKET").Category == "trinket", "饰品倒计时归类错误");
            Require(!LogFieldCatalog.Describe("SCORE_VALUE_1").Observable, "脚本分数被猜为排名分");
            Require(LogFieldCatalog.FormatValue("EXHAUSTED", "1") == "是" && LogFieldCatalog.FormatValue("EXHAUSTED", "2") == "2", "状态格式改变原值语义");
            Require(LogFieldCatalog.CanObserve("NUM_CARDS_PLAYED_THIS_TURN") && !LogFieldCatalog.CanObserve("NUM_NEW_UNVERIFIED_COUNTER"), "动态计数仅已验证标签可观察");
            Require(LogFieldCatalog.FormatValue("BACON_TRIPLE_UPGRADE_MINION_ID", "95262").Contains(CardNameCatalog.Resolve("BG25_008_G")!)
                && LogFieldCatalog.FormatValue("BACON_TRIPLED_BASE_MINION_ID", "132630").Contains(CardNameCatalog.Resolve("BG36_330")!), "已验证三连卡牌dbid未解析");
            Require(LogFieldCatalog.FormatValue("LINKED_ENTITY", "95262") == "95262", "实体编号误作为卡牌dbid");
        });
    }
}
