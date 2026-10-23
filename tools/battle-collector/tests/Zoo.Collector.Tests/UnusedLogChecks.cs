using System.Text.Json;
using Zoo.Collector.Core;

internal static class UnusedLogChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    public static string[] Fixture() =>
    [
        "CREATE_GAME", "GameEntity EntityID=1",
        "Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]",
        "PlayerID=1, PlayerName=日志测试#1000", "TAG_CHANGE Entity=GameEntity tag=TURN value=1",
        "FULL_ENTITY - Creating ID=10 CardID=BGS_004", "tag=CARDTYPE value=MINION", "tag=CONTROLLER value=1",
        "tag=ZONE value=PLAY", "tag=ZONE_POSITION value=1", "tag=HEALTH value=3", "tag=ATK value=2",
        "tag=UNIMPLEMENTED_FEATURE value=17",
        "BLOCK_START BlockType=TRIGGER Entity=10 EffectCardId= EffectIndex=0 Target=0 SubOption=-1",
        "TAG_CHANGE Entity=10 tag=UNIMPLEMENTED_FEATURE value=18",
        "TAG_CHANGE Entity=10 tag=UNIMPLEMENTED_FEATURE value=18",
        "META_DATA - Meta=JOUST Data=0 InfoCount=1", "Info[0] = [entityName=未知 id=10 zone=PLAY zonePos=1 cardId=BGS_004 player=1]",
        "BLOCK_END", "NEW_GAME_PACKET Data=original data with spaces 中文",
        "TAG_CHANGE Entity=未能关联的名字 tag=NEW_FIELD value=7",
        "tag=ORPHAN_FIELD value=9"
    ];
    public static string FormatLine(string line) => $"D 12:00:00.0000000 GameState.{(line.StartsWith("PlayerID=", StringComparison.Ordinal) ? "DebugPrintGame" : "DebugPrintPower")}() - {line}";
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("未利用日志保留初始化/重复字段、元数据、整行及关联失败，不污染战斗状态", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            foreach (var line in Fixture())
                engine.Feed(new(FormatLine(line), "audit-fixture", ++offset, DateTimeOffset.UtcNow, true));
            var audit = sink.Events.Where(e => e.Kind == "unused_log_entry").ToArray();
            var tags = audit.Select(e => e.Data).OfType<UnusedLogEntry>().Where(e => e.Tag == "UNIMPLEMENTED_FEATURE").ToArray();
            Require(tags.Length == 3 && tags[0].PreviousValue == null && tags[1].PreviousValue == "17" && tags[2].PreviousValue == "18", "初始化或重复未知字段丢失");
            Require(tags[1].EntityId == 10 && tags[1].CardId == "BGS_004" && tags[1].Context?.Single().BlockType == "TRIGGER", "字段实体/上下文不完整");
            Require(audit.All(e => e.SourceId == "audit-fixture" && e.Historical && e.Offset > 0 && e.GameRound == 1), "原始来源或回合丢失");
            var entries = audit.Select(e => (UnusedLogEntry)e.Data).ToArray();
            Require(entries.Count(e => e.Category == "structured_packet" && (e.RawText.Contains("META_DATA") || e.RawText.Contains("Info[0]"))) == 2, "结构化元数据或Info原文未保留");
            Require(entries.Any(e => e.Category == "unparsed_line" && e.Operation == "NEW_GAME_PACKET" && e.RawText.EndsWith("original data with spaces 中文")), "整行原文被截断");
            Require(entries.Count(e => e.Category == "unresolved_tag") == 2, "关联失败或孤立字段丢失");
            Require(!entries.Any(e => e.Tag is "ATK" or "HEALTH" or "TURN" or "CARDTYPE"), "已利用字段冒充未知");
            var replay = new ReplayState();
            foreach (var value in sink.Events) replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(value), CollectorJson.Options)!);
            Require(replay.GetEntities().Single(e => e.EntityId == 10).Tags["UNIMPLEMENTED_FEATURE"] == "18" && !replay.CoverageGap, "审计影响原回放数据");
            var count = audit.Length;
            engine.Feed(new("NEW_PACKET", "audit-fixture", offset, DateTimeOffset.UtcNow));
            engine.Feed(new("D 12:00:00.0000000 PowerTaskList.DebugPrintPower() - TAG_CHANGE Entity=10 tag=UNIMPLEMENTED_FEATURE value=99", "audit-fixture", ++offset, DateTimeOffset.UtcNow));
            Require(sink.Events.Count(e => e.Kind == "unused_log_entry") == count, "重复offset或重复Dump生成重复审计");
        });
        run("脚本字段与费用按实际用途判断，其他实体脚本字段仍进入未利用表", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            void Feed(string line) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + line, "audit-tags", ++offset, DateTimeOffset.UtcNow));
            Feed("CREATE_GAME"); Feed("FULL_ENTITY - Creating ID=419 CardID=BG36_Button_DarkGift");
            Feed("tag=TAG_SCRIPT_DATA_NUM_2 value=3"); Feed("tag=TAG_SCRIPT_DATA_NUM_3 value=5");
            Feed("FULL_ENTITY - Creating ID=10 CardID=BGS_004"); Feed("tag=TAG_SCRIPT_DATA_NUM_2 value=99"); Feed("tag=COST value=2");
            Feed("FULL_ENTITY - Creating ID=20 CardID=TB_BaconShop_8p_Reroll_Button"); Feed("tag=COST value=0");
            var audit = sink.Events.Select(e => e.Data).OfType<UnusedLogEntry>().ToArray();
            Require(audit.Length == 3 && !audit.Any(e => e.EntityId == 20)
                && audit.Any(e => e.EntityId == 10 && e.Tag == "TAG_SCRIPT_DATA_NUM_2"), "共享脚本字段被全局误认为已利用");
        });
        run("未利用日志独立完整落盘，表格有界历史不挤占回放轨迹", () =>
        {
            var directory = Path.Combine(Environment.CurrentDirectory, "artifacts", "unused-log-tests", Guid.NewGuid().ToString("N"));
            try
            {
                using (var sink = new JsonlEventSink(directory))
                {
                    for (var sequence = 1; sequence <= 5002; sequence++)
                        sink.Write(new(sequence.ToString(), sequence, "unused_log_entry", sequence <= 2 ? "old" : "new", 1, "recruit",
                            DateTimeOffset.UtcNow, "12:00:00", "test", sequence, true,
                            new UnusedLogEntry("unparsed_line", "TEST", null, null, null, null, null, null, null, "原始日志 " + sequence, "test")));
                    Require(sink.UnusedLogTotal == 5002 && sink.UnusedLogHistorySequence == 5002, "总数/游标不正确");
                    Require(sink.UnusedLogHistory().Count == 5000 && sink.UnusedLogHistory()[0].Sequence == 3, "表格历史无界或丢最新");
                    Require(sink.ViewHistory().Count == 0, "审计挤占游戏轨迹");
                }
                var lines = File.ReadAllLines(Path.Combine(directory, "unused-logs.jsonl"));
                Require(lines.Length == 5002 && JsonSerializer.Deserialize<CollectorEvent>(lines[0], CollectorJson.Options)?.Sequence == 1, "完整记录因表格截断丢失");
            }
            finally { if (Directory.Exists(directory)) Directory.Delete(directory, true); }
        });
    }
}
