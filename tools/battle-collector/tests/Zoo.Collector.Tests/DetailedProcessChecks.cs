using Zoo.Collector.Core;

internal static class DetailedProcessChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    public static string[] Fixture()
    {
        var rows = File.ReadAllLines(Path.Combine(AppContext.BaseDirectory, "fixtures", "armor-combat.powerlog"))
            .TakeWhile(line => !line.Contains("tag=TURN value=1")).ToList();
        void Add(string text) => rows.Add("D 12:00:05.0000000 GameState.DebugPrintPower() - " + text);
        void Card(int id, string card, string zone, int owner, int hp = 3, int atk = 2)
        {
            Add($"FULL_ENTITY - Creating ID={id} CardID={card}"); Add("tag=CARDTYPE value=MINION");
            Add($"tag=CONTROLLER value={owner}"); Add($"tag=ZONE value={zone}"); Add("tag=ZONE_POSITION value=2");
            Add($"tag=HEALTH value={hp}"); Add("tag=DAMAGE value=0"); Add($"tag=ATK value={atk}");
        }
        void Block(string type, int actor, int target, string keyword = "TAG_NOT_SET") =>
            Add($"BLOCK_START BlockType={type} Entity={actor} EffectCardId= EffectIndex=0 Target={target} SubOption=-1 TriggerKeyword={keyword}");
        Add("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1"); Add("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2");
        Add("TAG_CHANGE Entity=5 tag=PLAYER_TECH_LEVEL value=1"); Add("TAG_CHANGE Entity=5 tag=PLAYER_TRIPLES value=0");
        Add("TAG_CHANGE Entity=2 tag=RESOURCES value=10"); Add("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=0");
        Add("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
        Add("TAG_CHANGE Entity=5 tag=PLAYER_TECH_LEVEL value=2"); Add("TAG_CHANGE Entity=5 tag=PLAYER_TRIPLES value=1");
        Add("TAG_CHANGE Entity=5 tag=ARMOR value=7"); Add("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=3");
        Card(30, "BGS_004", "HAND", 1); Add("tag=BATTLECRY value=1");
        Block("PLAY", 30, 10); Add("TAG_CHANGE Entity=30 tag=ZONE value=PLAY");
        Block("TRIGGER", 30, 10, "BATTLECRY"); Add("TAG_CHANGE Entity=10 tag=ATK value=4"); Add("BLOCK_END"); Add("BLOCK_END");
        Block("TRIGGER", 30, 10, "END_OF_TURN_TRIGGER"); Add("TAG_CHANGE Entity=10 tag=HEALTH value=5"); Add("BLOCK_END");
        Add("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
        Block("TRIGGER", 30, 10, "START_OF_COMBAT"); Add("TAG_CHANGE Entity=10 tag=ATK value=5"); Add("BLOCK_END");
        Add("TAG_CHANGE Entity=11 tag=DIVINE_SHIELD value=1");
        Block("ATTACK", 10, 11); Add("TAG_CHANGE Entity=11 tag=DIVINE_SHIELD value=0");
        Add("TAG_CHANGE Entity=10 tag=DAMAGE value=5"); Add("TAG_CHANGE Entity=11 tag=DAMAGE value=2"); Add("BLOCK_END");
        Block("DEATHS", 1, 0); Add("TAG_CHANGE Entity=10 tag=ZONE value=GRAVEYARD"); Add("TAG_CHANGE Entity=11 tag=ZONE value=GRAVEYARD");
        Block("TRIGGER", 11, 0, "DEATHRATTLE"); Card(12, "BG32_236", "PLAY", 2, 2, 1); Add("tag=CREATOR value=11");
        Add("BLOCK_END"); Add("BLOCK_END");
        Card(13, "BGS_001", "PLAY", 1, 1, 3); Add("tag=CREATOR value=10"); Add("tag=HAS_BEEN_REBORN value=1");
        Add("definition_end");
        Add("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); Add("TAG_CHANGE Entity=GameEntity tag=STEP value=MAIN_START_TRIGGERS");
        Block("TRIGGER", 30, 13); Add("TAG_CHANGE Entity=13 tag=ATK value=4"); Add("BLOCK_END");
        Add("TAG_CHANGE Entity=GameEntity tag=STEP value=MAIN_ACTION");
        foreach (var (id, card, gift) in new[] { (501,"BG28_582","BG36_MidGameEffect_000t13"), (502,"BG36_372","BG36_MidGameEffect_000t50"), (503,"BG35_881","BG36_MidGameEffect_000t11") })
        {
            Card(id, card, "SETASIDE", 1); Add($"tag=DARK_GIFT_ENTITY value={id + 100}");
            Add($"FULL_ENTITY - Creating ID={id + 100} CardID={gift}"); Add("tag=CARDTYPE value=SPELL"); Add("tag=ZONE value=SETASIDE");
        }
        Add("FULL_ENTITY - Creating ID=6000 CardID=BG36_Button_DarkGift"); Add("tag=CONTROLLER value=1");
        Block("PLAY", 6000, 0); Add("BLOCK_END");
        void Choice(string fn, string text) => rows.Add($"D 12:00:06.0000000 GameState.{fn}() - {text}");
        Choice("DebugPrintEntityChoices", "id=99 Player=同名#1111 TaskList=100 ChoiceType=GENERAL CountMin=1 CountMax=1");
        Choice("DebugPrintEntityChoices", "Source=[entityName=黑暗之赐 id=599 zone=PLAY zonePos=0 cardId=BG36_MidGameEffect_010 player=1]");
        foreach (var (index, id, card) in new[] { (0,501,"BG28_582"),(1,502,"BG36_372"),(2,503,"BG35_881") })
            Choice("DebugPrintEntityChoices", $"Entities[{index}]=[entityName=候选 id={id} zone=SETASIDE zonePos=0 cardId={card} player=1]");
        Choice("DebugPrintEntitiesChosen", "id=99 Player=同名#1111 EntitiesCount=1");
        Choice("DebugPrintEntitiesChosen", "Entities[0]=[entityName=候选 id=501 zone=SETASIDE zonePos=0 cardId=BG28_582 player=1]");
        return rows.ToArray();
    }
    public static void Register(Action<string, Action> run)
    {
        run("候选赐福定义晚到更新选择状态，早期候选不被未来信息覆盖", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            var skip = false;
            foreach (var line in Fixture())
            {
                if (line.Contains("FULL_ENTITY")) skip = line.Contains("CardID=BG36_MidGameEffect_000t");
                if (line.Contains("BLOCK_START") || line.Contains("DebugPrintEntityChoices") || line.Contains("DebugPrintEntitiesChosen")) skip = false;
                if (!skip) engine.Feed(new(line,"late-fixture",++offset,DateTimeOffset.UtcNow));
            }
            engine.FlushRecruitmentObservation();
            var old = sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            if (old.Candidates.Any(c => c.Effects?.Any(e => e.Text != null) == true)) throw new Exception("未揭示的赐福泄漏");
            foreach (var text in new[] { "FULL_ENTITY - Creating ID=601 CardID=BG36_MidGameEffect_000t13", "tag=CARDTYPE value=SPELL", "definition_end" })
                engine.Feed(new("D 12:00:07.0000000 GameState.DebugPrintPower() - " + text, "late-fixture",++offset,DateTimeOffset.UtcNow));
            engine.FlushRecruitmentObservation();
            var latest = sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            if (latest.Candidates.Single(c => c.EntityId == 501).Effects?.Single().Text != "圣盾。风怒"
                || old.Candidates.Any(c => c.Effects?.Any(e => e.Text != null) == true)
                || latest.Selected.Count != 1) throw new Exception("选择定义更新或历史不可变失败");
        });
        run("战斗外层死亡复生、双方伤害和特殊触发按观察顺序保留", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long offset = 0;
            engine.ObserveIdentity(new("同名#1111", new("18446744073709551600", "9007199254740993"), null, [], "fixture", DateTimeOffset.UtcNow));
            foreach (var line in Fixture()) engine.Feed(new(line, "process-fixture", ++offset, DateTimeOffset.UtcNow));
            engine.FlushRecruitmentObservation();
            var steps = sink.Events.Select(e => e.Data).OfType<CombatTrace>().SelectMany(t => t.Steps ?? []).DistinctBy(s => s.Order).ToArray();
            if (!steps.Any(s => s.Kind == "damage" && s.After.EntityId == 10 && s.Before!.Health == 5 && s.After.Health == 0)
                || !steps.Any(s => s.Kind == "damage" && s.After.EntityId == 11)
                || steps.Count(s => s.Kind == "death") != 2
                || !steps.Any(s => s.Kind == "reborn" && s.After.EntityId == 13 && s.After.Health == 1 && s.RelatedEntityId == 10)
                || !steps.Any(s => s.Kind == "summoned" && s.After.EntityId == 12 && s.Timing == "deathrattle")
                || !steps.Any(s => s.Timing == "start_of_combat")) throw new Exception("战斗详细步骤缺失");
            var recruit = sink.Events.Select(e => e.Data).OfType<RecruitmentTrace>().SelectMany(t => t.Steps ?? []).ToArray();
            if (!recruit.Any(s => s.Timing == "battlecry") || !recruit.Any(s => s.Timing == "end_of_turn") || !recruit.Any(s => s.Timing == "start_of_turn"))
                throw new Exception("招募特殊触发缺失");
            var activity = sink.Events.Select(e => e.Data).OfType<PlayerActivity>().Where(a => a.PlayerId == 2).ToArray();
            if (activity.Length != 3 || !activity.Any(a => a.Action == "triple" && a.FromValue == 0 && a.ToValue == 1)) throw new Exception("对手活动缺失或初始化误报");
            var choice = sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            if (choice.Candidates.Count != 3 || choice.Candidates.Any(c => c.Effects?.SingleOrDefault()?.Text == null)) throw new Exception("三个候选赠礼说明不完整");
        });
    }
}
