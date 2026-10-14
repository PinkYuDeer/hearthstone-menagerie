using System.Text.Json;
using Zoo.Collector.Core;

internal static class SparseDefinitionChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("完整定义省略DAMAGE仍记录首击从0开始，partial实体不补造前值", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            void Feed(string text) => engine.Feed(new(text, "sparse", ++offset, DateTimeOffset.UtcNow));
            foreach (var line in DetailedProcessChecks.Fixture())
            {
                if (line.Contains("tag=DAMAGE value=0")) continue;
                if (line.Contains("BLOCK_START BlockType=ATTACK Entity=10"))
                {
                    Feed("D 12:00:05.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=[entityName=部分随从 id=999 zone=PLAY zonePos=2 cardId=BGS_004 player=1] tag=CARDTYPE value=MINION");
                    Feed("D 12:00:05.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=999 tag=HEALTH value=5");
                }
                Feed(line);
                if (line.Contains("BLOCK_START BlockType=ATTACK Entity=10"))
                    Feed("D 12:00:05.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=999 tag=DAMAGE value=2");
            }
            engine.FinishInput();
            var changes = sink.Events.Select(e => e.Data).OfType<CombatTrace>().SelectMany(t => t.Changes).ToArray();
            Require(changes.Any(d => d.EntityId == 10 && d.Tag == "DAMAGE" && d.Value == "5" && d.PreviousValue == "0"), "完整定义首击未采用省略零值");
            Require(changes.Any(d => d.EntityId == 999 && d.Tag == "DAMAGE" && d.PreviousValue == null), "partial前值被补造");
        });
        run("定义完整性typed与JSON依序保存，重新揭示及新局不会沿用旧完整状态", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            void Feed(string text) => engine.Feed(new("D 12:00:05.0000000 GameState.DebugPrintPower() - " + text, "definitions", ++offset, DateTimeOffset.UtcNow));
            Feed("CREATE_GAME"); Feed("FULL_ENTITY - Creating ID=10 CardID=BGS_004");
            Feed("tag=CARDTYPE value=MINION"); Feed("tag=HEALTH value=5");
            var typed = new ReplayState(); var json = new ReplayState();
            void Apply()
            {
                foreach (var entry in sink.Events)
                {
                    typed.Apply(entry);
                    json.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(entry), CollectorJson.Options)!);
                }
                Require(CollectorJson.Serialize(typed.GetEntities()) == CollectorJson.Serialize(json.GetEntities()), "typed与JSON不一致");
            }
            Apply(); Require(typed.GetEntities().Single().DefinitionComplete == false, "未结束定义被当成完整");
            Feed("TAG_CHANGE Entity=10 tag=ATK value=2"); Apply();
            var complete = typed.GetEntities().Single();
            Require(complete.DefinitionComplete == true, "完整定义未持久化");
            Feed("SHOW_ENTITY - Updating Entity=10 CardID=BGS_004"); Apply();
            Require(typed.GetEntities().Single().DefinitionComplete == false && complete.DefinitionComplete == true, "揭示未重开定义或历史被修改");
            Feed("tag=HEALTH value=6"); engine.FinishInput(); Apply();
            Require(typed.GetEntities().Single().DefinitionComplete == true, "输入结束未提交完整定义");
            Feed("CREATE_GAME"); Apply(); Require(typed.GetEntities().Count == 0, "新局残留完整状态");
        });
    }
}
