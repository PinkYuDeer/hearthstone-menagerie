using Zoo.Collector.Core;

internal static class PowerMetadataChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
        public IEnumerable<T> Details<T>() => Events.Select(value => value.Data).OfType<LogPacketObservation>()
            .Select(value => value.Details).OfType<T>();
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Fixture() { Engine = new(Sink); Feed("CREATE_GAME"); Feed("GameEntity EntityID=1"); }
        public void Feed(string text, string method = "GameState.DebugPrintPower") => Engine.Feed(
            new($"D 12:00:00.0000000 {method}() - {text}", "metadata-fixture", ++offset, DateTimeOffset.UtcNow));
    }
    public static void Register(Action<string, Action> run)
    {
        run("META_DATA关联实体独立于攻击目标，不修改游戏状态", () =>
        {
            var f = new Fixture();
            f.Feed("BLOCK_START BlockType=ATTACK Entity=10 EffectCardId= EffectIndex=0 Target=20 SubOption=-1");
            f.Feed("META_DATA - Meta=DAMAGE Data=7 InfoCount=1");
            f.Feed("Info[0] = [entityName=附加目标 id=30 zone=PLAY zonePos=1 cardId=BG25_008 player=2]");
            var packet = f.Sink.Details<PowerMetadataObservation>().Single();
            if (packet.Meta != "DAMAGE" || packet.Value != "7" || packet.Entities.Single().EntityId != 30
                || packet.Context.Single().TargetEntityId != 20 || !packet.Complete)
                throw new Exception("元数据目标或攻击上下文混淆");
            if (f.Sink.Events.Any(value => value.Data is ReplayEntityDelta delta && delta.EntityId == 30))
                throw new Exception("观察元数据不应创建实体或推断伤害标签");
        });
        run("META_DATA保留未知种类与不完整包", () =>
        {
            var f = new Fixture();
            f.Feed("META_DATA - Meta=FUTURE_META Data=900 InfoCount=2");
            f.Feed("Info[0] = 404"); f.Feed("TAG_CHANGE Entity=1 tag=STATE value=RUNNING");
            var packet = f.Sink.Details<PowerMetadataObservation>().Single();
            if (packet.Complete || packet.Value != "900" || packet.Entities.Single().EntityId != 404
                || !packet.RawText.Contains("Info[0]")) throw new Exception("截断元数据丢失或被当作完整");
        });
        run("SUB_SPELL按嵌套绑定来源与目标，保留动画证据", () =>
        {
            var f = new Fixture();
            f.Feed("SUB_SPELL_START - SpellPrefabGUID=Outer:abc Source=10 TargetCount=2");
            f.Feed("Source = [entityName=源 id=10 zone=PLAY zonePos=1 cardId=BG25_008 player=1]");
            f.Feed("Targets[0] = 20");
            f.Feed("SUB_SPELL_START - SpellPrefabGUID=Inner:def Source=11 TargetCount=0");
            f.Feed("SUB_SPELL_END"); f.Feed("Targets[1] = 21"); f.Feed("SUB_SPELL_END");
            var packets = f.Sink.Details<PowerSpellObservation>().ToArray();
            if (packets.Length != 2 || packets[0].Prefab != "Inner:def" || packets[1].Source?.EntityId != 10
                || !packets[1].Targets.Select(target => target.EntityId).SequenceEqual(new int?[] { 20, 21 })
                || packets.Any(packet => !packet.Complete)) throw new Exception("动画嵌套或目标关联错误");
        });
        run("OPTIONS聚合候选与无效原因，不冒充操作", () =>
        {
            var f = new Fixture();
            f.Feed("id=5", "GameState.DebugPrintOptions");
            f.Feed("option 0 type=END_TURN mainEntity= error=INVALID errorParam=", "GameState.DebugPrintOptions");
            f.Feed("option 1 type=POWER mainEntity=[entityName=刷新 id=100 zone=PLAY zonePos=0 cardId=TB_BaconShop_8p_Reroll_Button player=1] error=NONE errorParam=", "GameState.DebugPrintOptions");
            f.Feed("subOption 0 type=POWER mainEntity=101 error=NONE errorParam=", "GameState.DebugPrintOptions");
            f.Feed("target 0 entity=200 error=REQ_MINION_TARGET errorParam=extra", "GameState.DebugPrintOptions");
            f.Feed("TAG_CHANGE Entity=1 tag=STATE value=RUNNING");
            var packet = f.Sink.Details<PowerOptionsObservation>().Single(); var target = packet.Entries.Last();
            if (packet.Entries.Count != 4 || packet.Semantics != "available_options_not_actions"
                || target.ParentOption != 1 || target.ParentSubOption != 0 || target.Error != "REQ_MINION_TARGET"
                || target.ErrorParameter != "extra" || target.Entity?.EntityId != 200)
                throw new Exception("候选结构或错误原因丢失");
            if (f.Sink.Events.Any(value => value.Kind is "shop_action" or "recruitment_trace"))
                throw new Exception("候选被当成了操作");
        });
        run("客户端任务队列只读取调度摘要，不重放PowerTaskList", () =>
        {
            var f = new Fixture();
            f.Feed("ID=100 ParentID=99 PreviousID=98 TaskCount=8", "PowerTaskList.DebugDump");
            f.Feed("TAG_CHANGE Entity=1 tag=STATE value=COMPLETE", "PowerTaskList.DebugPrintPower");
            f.Feed("m_currentTaskList=100", "PowerProcessor.PrepareHistoryForCurrentTaskList");
            var packets = f.Sink.Details<PowerTaskQueueObservation>().ToArray();
            if (packets.Length != 2 || packets[0].ParentId != 99 || packets[0].TaskCount != 8
                || packets[1].Operation != "prepare_history" || f.Sink.Events.Any(value => value.Kind == "game_ended"))
                throw new Exception("调度摘要缺失或重复状态流被应用");
        });
        run("观测包结束输入与新局不串联，缺少目标不标完整", () =>
        {
            var f = new Fixture();
            f.Feed("SUB_SPELL_START - SpellPrefabGUID=Incomplete:abc Source=10 TargetCount=1");
            f.Feed("META_DATA - Meta=TARGET Data=0 InfoCount=2");
            f.Feed("Info[7] = 20"); f.Engine.FinishInput();
            if (f.Sink.Details<PowerSpellObservation>().Single().Complete || f.Sink.Details<PowerMetadataObservation>().Single().Complete)
                throw new Exception("输入结束时残缺包被当作完整");
            f.Feed("CREATE_GAME"); f.Feed("Info[1] = 21");
            if (f.Sink.Details<PowerMetadataObservation>().Count() != 1)
                throw new Exception("孤立Info错误附加到上一局元数据");
        });
    }
}
