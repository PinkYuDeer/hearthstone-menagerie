using Zoo.Collector.Core;

internal static class EventDetailChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Fixture()
        {
            Engine = new(Sink); Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]"); Feed("tag=BACON_DUMMY_PLAYER value=1");
            Feed("TAG_CHANGE Entity=3 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=2");
            Engine.ObserveIdentity(new("本人#1000", new("1", "1"), "fixture", [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "BG36_HERO_105", "HERO", 1, "PLAY", 0, 30); Feed("tag=PLAYER_ID value=1"); Feed("tag=DAMAGE value=10");
            Card(20, "TB_BaconShop_HERO_21", "HERO", 9, "SETASIDE", 0, 30); Feed("tag=PLAYER_ID value=2");
            Card(100, "BGS_004", "MINION", 1, "PLAY", 1, 3); Feed("tag=ATK value=2"); Feed("tag=REBORN value=1");
            Card(200, "BG32_236", "MINION", 9, "PLAY", 1, 4); Feed("tag=ATK value=3"); Feed("tag=DIVINE_SHIELD value=1");
            Feed("TAG_CHANGE Entity=2 tag=HERO_ENTITY value=10"); Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            Start("TRIGGER", 10, "BG36_HERO_105"); Feed("BLOCK_END"); Sink.Events.Clear();
        }
        public void Feed(string line) => Raw("D 13:31:00.0000000 GameState.DebugPrintPower() - " + line);
        public void Raw(string line) => Engine.Feed(new(line, "detail-fixture", ++offset, DateTimeOffset.UtcNow));
        public void Choice(string function, string line) => Raw("D 13:32:00.0000000 GameState." + function + "() - " + line);
        public void Card(int id, string card, string type, int controller, string zone, int pos, int health)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={controller}"); Feed($"tag=ZONE value={zone}"); Feed($"tag=ZONE_POSITION value={pos}");
            Feed($"tag=HEALTH value={health}");
        }
        public void Start(string type, int id, string card, int target = 0) =>
            Feed($"BLOCK_START BlockType={type} Entity=[entityName=UNKNOWN ENTITY id={id} zone=PLAY zonePos=0 cardId={card} player=1] EffectCardId= EffectIndex=0 Target={target} SubOption=-1");
    }
    public static void Register(Action<string, Action> run)
    {
        run("完整英雄省略ARMOR按默认0，未完成及仅TAG观测英雄仍未知", () =>
        {
            var f = new Fixture(); Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).Armor == 0);
            f.Feed("TAG_CHANGE Entity=10 tag=ARMOR value=0");
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).Armor == 0);
            f.Card(90, "BG35_HERO_001", "HERO", 3, "PLAY", 0, 30); f.Feed("tag=PLAYER_ID value=3");
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 3).Armor == null);
            f.Feed("definition_end"); Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 3).Armor == 0);
            f.Feed("TAG_CHANGE Entity=[entityName=费林伯爵 id=91 zone=SETASIDE zonePos=0 cardId=BG22_HERO_201_SKIN_A player=4] tag=CARDTYPE value=HERO");
            f.Feed("TAG_CHANGE Entity=91 tag=PLAYER_ID value=4"); f.Feed("TAG_CHANGE Entity=91 tag=HEALTH value=30");
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 4).Armor == null);
        });
        run("玩家伤害关联确切英雄攻击；招募叠甲保留实际block来源，block外变化不继承旧来源", () =>
        {
            var f = new Fixture(); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=20 tag=ATK value=3"); f.Start("ATTACK", 20, "TB_BaconShop_HERO_21", 10);
            f.Feed("TAG_CHANGE Entity=10 tag=DAMAGE value=13"); f.Feed("BLOCK_END");
            var damage = f.Sink.Events.Select(e => e.Data).OfType<PlayerStateChange>().Single(c => c.PlayerId == 1 && c.After.Health == 17);
            Require(damage.Source is { Kind: "hero_attack", ActorEntityId: 20, TargetEntityId: 10, ActorCardId: "TB_BaconShop_HERO_21" });
            Require(damage.Source!.ActorName == CardNameCatalog.Resolve("TB_BaconShop_HERO_21"));
            Require(f.Sink.Events.Select(e => e.Data).OfType<CombatSummary>().Single().Source?.ActorEntityId == 20);
            f.Feed("TAG_CHANGE Entity=10 tag=DAMAGE value=14");
            Require(f.Sink.Events.Select(e => e.Data).OfType<PlayerStateChange>().Last().Source == null);
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); f.Start("TRIGGER", 100, "BGS_004", 10);
            f.Feed("TAG_CHANGE Entity=10 tag=ARMOR value=2"); f.Feed("BLOCK_END");
            Require(f.Sink.Events.Select(e => e.Data).OfType<PlayerStateChange>().Last().Source is
                { Kind: "block_context", ActorEntityId: 100, TargetEntityId: 10, Evidence: "active_trigger_context" });
        });
        run("战斗轨迹在ATTACK自身结束提交目标、破盾、死亡和复生后的阵容", () =>
        {
            var f = new Fixture(); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Start("TRIGGER", 10, "BG36_HERO_105"); // Parent stays open.
            f.Start("ATTACK", 100, "BGS_004"); f.Feed("TAG_CHANGE Entity=GameEntity tag=PROPOSED_DEFENDER value=200");
            f.Feed("TAG_CHANGE Entity=200 tag=DIVINE_SHIELD value=0");
            f.Feed("TAG_CHANGE Entity=200 tag=DAMAGE value=4"); f.Feed("TAG_CHANGE Entity=200 tag=ZONE value=GRAVEYARD");
            f.Feed("TAG_CHANGE Entity=100 tag=DAMAGE value=3"); f.Feed("TAG_CHANGE Entity=100 tag=ZONE value=GRAVEYARD");
            f.Card(101, "BGS_004", "MINION", 1, "PLAY", 1, 1); f.Feed("tag=REBORN value=0"); f.Feed("BLOCK_END");
            var trace = f.Sink.Events.Select(e => e.Data).OfType<CombatTrace>().Single();
            Require(trace.Action == "attack" && trace.ActorEntityId == 100 && trace.TargetEntityId == 200 && trace.TargetName == "夺金健将");
            Require(trace.Before.FriendlyBoard.Single().EntityId == 100 && trace.After.FriendlyBoard.Single().EntityId == 101);
            Require(trace.After.FriendlyBoard.Single().Health == 1 && trace.After.OpponentBoard.Count == 0);
            Require(trace.Changes.Any(c => c.Tag == "DIVINE_SHIELD" && c.PreviousValue == "1" && c.Value == "0"));
            Require(trace.Changes.Any(c => c.Tag == "ZONE" && c.Value == "GRAVEYARD") && trace.Changes.Any(c => c.EntityId == 101 && c.Tag == "REBORN"));
        });
        run("饰品与黑暗发现只记录明确候选及服务器已选，未决和新session不补造", () =>
        {
            var f = new Fixture();
            f.Choice("DebugPrintEntityChoices", "id=4 Player=本人#1000 TaskList=100 ChoiceType=GENERAL CountMin=1 CountMax=1");
            f.Choice("DebugPrintEntityChoices", "Source=[entityName=小型饰品 id=417 zone=PLAY zonePos=0 cardId=BG30_Trinket_1st player=1]");
            f.Choice("DebugPrintEntityChoices", "Entities[0]=[entityName=地精钱包 id=3465 zone=SETASIDE zonePos=0 cardId=BG30_MagicItem_847 player=1]");
            f.Choice("DebugPrintEntityChoices", "Entities[1]=[entityName=老旧的烛台 id=3468 zone=SETASIDE zonePos=0 cardId=BG35_MagicItem_823 player=1]");
            f.Engine.FlushRecruitmentObservation();
            var offered = (SelectionFrame)f.Sink.Events.Single(e => e.Kind == "selection_snapshot").Data;
            Require(offered.Category == "trinket" && offered.Candidates.Count == 2 && offered.Selected.Count == 0);
            Require(!f.Sink.Events.Any(e => e.Kind == "selection_picked"));
            f.Choice("DebugPrintEntitiesChosen", "id=4 Player=本人#1000 EntitiesCount=1");
            f.Choice("DebugPrintEntitiesChosen", "Entities[0]=[entityName=地精钱包 id=3465 zone=SETASIDE zonePos=0 cardId=BG30_MagicItem_847 player=1]");
            var picked = (SelectionFrame)f.Sink.Events.Single(e => e.Kind == "selection_picked").Data;
            Require(picked.Selected.Single().CardId == "BG30_MagicItem_847" && picked.Quality == "server_confirmed");
            f.Choice("DebugPrintEntityChoices", "id=5 Player=本人#1000 TaskList=101 ChoiceType=GENERAL CountMin=1 CountMax=1");
            f.Choice("DebugPrintEntityChoices", "Source=[entityName=酒馆战棋黑暗之赐[DNT] id=5331 zone=PLAY zonePos=0 cardId=BG36_MidGameEffect_010 player=1]");
            f.Choice("DebugPrintEntityChoices", "Entities[0]=[entityName=重伤的强盗 id=5332 zone=SETASIDE zonePos=0 cardId=BG28_582 player=1]");
            f.Engine.FlushRecruitmentObservation();
            Require(((SelectionFrame)f.Sink.Events.Last(e => e.Kind == "selection_snapshot").Data).Category == "dark_gift_discover");
            f.Feed("CREATE_GAME"); f.Choice("DebugPrintEntitiesChosen", "id=4 Player=本人#1000 EntitiesCount=1");
            f.Choice("DebugPrintEntitiesChosen", "Entities[0]=[entityName=地精钱包 id=3465 zone=SETASIDE zonePos=0 cardId=BG30_MagicItem_847 player=1]");
            var newSession = (SelectionFrame)f.Sink.Events.Last(e => e.Kind == "selection_picked").Data;
            Require(newSession.Candidates.Count == 0 && newSession.Source == null && newSession.ChoiceType == null);
        });
    }
    private static void Require(bool result) { if (!result) throw new Exception("事件详情回归断言失败"); }
}
