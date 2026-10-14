using System.Text.Json;
using Zoo.Collector.Core;

internal static class ObjectiveProgressChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    public static void Register(Action<string, Action> run) => run("秘密神明完整定义初始0/4，真实死亡进度及清理归零分开，JSON保留卡牌与剩余", () =>
    {
        var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
        void Feed(string text) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text, "objective", ++offset, DateTimeOffset.UtcNow));
        Feed("CREATE_GAME"); Feed("FULL_ENTITY - Creating ID=382 CardID=BG_OldGod");
        foreach (var tag in new[] { "CONTROLLER value=1", "CARDTYPE value=SPELL", "ZONE value=SECRET", "QUEST_PROGRESS_TOTAL value=4", "TAG_SCRIPT_DATA_NUM_1 value=4", "QUEST_HIDE_PROGRESS value=1" }) Feed("tag=" + tag);
        if (sink.Events.Any(e => e.Data is LogObservation)) throw new Exception("未完整定义不能输出半截任务");
        Feed("TAG_CHANGE Entity=382 tag=4901 value=0");
        var initial = sink.Events.Select(e => e.Data).OfType<LogObservation>().Single();
        if (initial.Category != "objective" || initial.Fields["QUEST_PROGRESS"] != "0" || initial.Fields["QUEST_PROGRESS_TOTAL"] != "4" || initial.CardId != "BG_OldGod") throw new Exception("初始进度丢失");
        Feed("TAG_CHANGE Entity=382 tag=QUEST_PROGRESS value=1"); Feed("TAG_CHANGE Entity=382 tag=TAG_SCRIPT_DATA_NUM_1 value=3");
        var progress = sink.Events.Select(e => e.Data).OfType<LogObservation>().Last();
        var json = JsonSerializer.Deserialize<LogObservation>(CollectorJson.Serialize(progress), CollectorJson.Options)!;
        if (json.Fields["QUEST_PROGRESS"] != "1" || json.Fields["QUEST_PROGRESS_TOTAL"] != "4" || json.Fields["TAG_SCRIPT_DATA_NUM_1"] != "3") throw new Exception("真实计数未保留");
        Feed("TAG_CHANGE Entity=382 tag=ZONE value=REMOVEDFROMGAME");
        var count = sink.Events.Count(e => e.Data is LogObservation);
        Feed("TAG_CHANGE Entity=382 tag=QUEST_PROGRESS value=0"); Feed("TAG_CHANGE Entity=382 tag=QUEST_PROGRESS_TOTAL value=0"); Feed("TAG_CHANGE Entity=382 tag=TAG_SCRIPT_DATA_NUM_1 value=0");
        Feed("TAG_CHANGE Entity=382 tag=TAG_SCRIPT_DATA_NUM_1 value=4"); Feed("TAG_CHANGE Entity=382 tag=QUEST_PROGRESS_TOTAL value=4");
        if (sink.Events.Count(e => e.Data is LogObservation) != count) throw new Exception("清理归零/还原冒充任务变化");
        Feed("TAG_CHANGE Entity=[entityName=局部任务 id=500 zone=SECRET zonePos=0 cardId=BG_UNKNOWN player=1] tag=QUEST_PROGRESS_TOTAL value=4");
        if (sink.Events.Select(e => e.Data).OfType<LogObservation>().Last().Fields.ContainsKey("QUEST_PROGRESS")) throw new Exception("部分实体伪造0进度");
    });
}
