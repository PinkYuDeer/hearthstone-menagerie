using System.Text.Json;
using Zoo.Collector.Core;

internal static class ExtendedObservationChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    public static void Register(Action<string, Action> run)
    {
        run("已验证扩展字段输出实际变化，初始化和匿名脚本保留分类原值", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            void Feed(string text) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text, "extended", ++offset, DateTimeOffset.UtcNow));
            Feed("CREATE_GAME"); Feed("FULL_ENTITY - Creating ID=10 CardID=BGS_004");
            Feed("tag=CARDTYPE value=MINION"); Feed("tag=ZONE value=PLAY"); Feed("tag=COST value=2");
            if (sink.Events.Any(e => e.Data is LogObservation)) throw new Exception("初始化费用冒充变化");
            Feed("TAG_CHANGE Entity=10 tag=COST value=1"); Feed("TAG_CHANGE Entity=10 tag=COST value=1");
            Feed("TAG_CHANGE Entity=10 tag=TAG_SCRIPT_DATA_NUM_2 value=99"); Feed("TAG_CHANGE Entity=10 tag=4901 value=5");
            Feed("TAG_CHANGE Entity=10 tag=EXTRA_DEATHRATTLES_ADDITIONAL value=2");
            var observations = sink.Events.Select(e => e.Data).OfType<LogObservation>().ToArray();
            if (observations.Length != 2 || observations[0].Category != "resources" || observations[0].BeforeValue != "2"
                || observations[1].Category != "card_effect") throw new Exception("语义字段未输出或重复变化");
            var audit = sink.Events.Select(e => e.Data).OfType<UnusedLogEntry>().ToArray();
            if (!audit.Any(e => e.Tag == "COST" && e.Reason == "observed_initial_state")
                || !audit.Any(e => e.Tag == "COST" && e.Reason == "repeated_state")
                || !audit.Any(e => e.Tag == "TAG_SCRIPT_DATA_NUM_2") || !audit.Any(e => e.Tag == "4901")) throw new Exception("初始化/重复/匿名原值丢失");
            Feed("TAG_CHANGE Entity=10 tag=ZONE value=REMOVEDFROMGAME"); Feed("TAG_CHANGE Entity=10 tag=COST value=0");
            if (sink.Events.Count(e => e.Data is LogObservation) != 2) throw new Exception("清理归零冒充实际费用变化");
        });
        run("结构化数据包有界缓存不挤占战斗轨迹，完整内容持续写入回放JSON", () =>
        {
            var directory = Path.Combine(Environment.CurrentDirectory, "artifacts", "packet-tests", Guid.NewGuid().ToString("N"));
            try
            {
                using (var sink = new JsonlEventSink(directory))
                {
                    for (var sequence = 1; sequence <= 5002; sequence++)
                        sink.Write(new(sequence.ToString(), sequence, "log_packet", "session", 1, "combat", DateTimeOffset.UtcNow,
                            "12:00:00", "fixture", sequence, true, new LogPacketObservation("combat_effect", "DAMAGE", "伤害元数据", [], ["原文"], new { value = 3 })));
                    if (sink.PacketTotal != 5002 || sink.PacketHistorySequence != 5002 || sink.PacketHistory().Count != 5000
                        || sink.PacketHistory()[0].Sequence != 3 || sink.ViewHistory().Count != 0) throw new Exception("结构化缓存或隔离不正确");
                }
                var rows = File.ReadAllLines(Path.Combine(directory, "replay.jsonl"));
                if (rows.Length != 5002 || JsonSerializer.Deserialize<CollectorEvent>(rows[0], CollectorJson.Options)!.Kind != "log_packet") throw new Exception("回放完整包丢失");
            }
            finally { if (Directory.Exists(directory)) Directory.Delete(directory, true); }
        });
    }
}
