using Zoo.Collector.Core;
using Zoo.Collector.Windows;

internal static class LogObservationDisplayChecks
{
    public static void Run(Action<bool, string> check)
    {
        LogObservation Observation(string category, params string[] fields)
        {
            var values = fields.Select(field => field.Split('=')).ToDictionary(pair => pair[0], pair => pair[1]);
            var first = values.First();
            return new(category, 90, 1, "秘密神明", first.Key, null, first.Value, values, "fixture");
        }
        var complete = LogObservationPresenter.Detail(Observation("objective", "QUEST_PROGRESS=1", "QUEST_PROGRESS_TOTAL=4"));
        check(complete.Contains("1 / 4") && complete.Contains("剩余 3") && !complete.Contains('?'), "神明目标显示进度和剩余");
        var partial = LogObservationPresenter.Detail(Observation("quest", "QUEST_PROGRESS=2"));
        check(partial.Contains("进度 2") && !partial.Contains('?') && !partial.Contains("剩余"), "缺任务目标只显示已知进度");
        var resource = LogObservationPresenter.Detail(Observation("resources", "RESOURCES_USED=3"));
        check(resource.Contains("已用资源 3") && !resource.Contains('?') && !resource.Contains("临时"), "缺金币字段不显示问号或假零");
        var finished = LogObservationPresenter.Detail(Observation("objective", "QUEST_PROGRESS=5", "QUEST_PROGRESS_TOTAL=4"));
        check(finished.Contains("已完成") && !finished.Contains("-1"), "超目标进度显示完成");
        var stat = LogObservationPresenter.Detail(Observation("quest", "BACON_OLD_GOD_ATTACK=20"));
        check(stat.Contains("神明攻击值 20") && !stat.Contains("进度"), "神明属性不冒充任务进度");
        check(LogObservationPresenter.Transition("EXHAUSTED", null, "1") == "是", "首次状态没有未知前态");
        var option = new UnusedLogEntry("unparsed_line", "option", null, null, null, null, null, null, null,
            "D 00 GameState.DebugPrintOptions() - option 1 type=POWER mainEntity=[entityName=坏名 id=90 cardId=BGS_004] error=NONE", "fixture");
        var summary = LogObservationPresenter.Summary(option);
        check(summary.Contains("可用") && summary.Contains("实体 90") && summary.Contains(CardNameCatalog.Resolve("BGS_004")!), "候选选项解析实体和可用性");
        var meta = option with { Category = "metadata", Operation = "META_DATA", RawText = "GameState.DebugPrintPower() - META_DATA - Meta=DAMAGE Data=5 InfoCount=1" };
        check(LogObservationPresenter.Summary(meta) == "伤害元数据 · 参数 5 · 关联条目 1", "元数据只显示原参数和关联数，避免重复计算伤害");
    }
}
