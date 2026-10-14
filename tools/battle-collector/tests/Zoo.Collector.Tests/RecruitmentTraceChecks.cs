using Zoo.Collector.Core;

internal static class RecruitmentTraceChecks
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
        public readonly List<string> Lines = [];
        private long offset;
        public Fixture()
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]");
            Feed("tag=BACON_DUMMY_PLAYER value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=TB_BaconShopBob");
            Feed("PlayerID=1, PlayerName=测试玩家#1000");
            Engine.ObserveIdentity(new("本人#1000", new("1", "1"), "fixture", [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "BG36_HERO_105", "HERO", 1, "PLAY", 0);
            Feed("tag=PLAYER_ID value=1"); Feed("tag=HEALTH value=30"); Feed("tag=PLAYER_TECH_LEVEL value=2");
            Card(30, "BGS_004", "MINION", 1, "PLAY", 1); Feed("tag=ATK value=3"); Feed("tag=HEALTH value=3");
            Card(31, "BG32_236", "MINION", 1, "PLAY", 2);
            Card(40, "BGS_004", "MINION", 9, "PLAY", 1); Feed("tag=FROZEN value=0");
            Card(41, "BG32_236", "MINION", 9, "PLAY", 2); Feed("tag=FROZEN value=0");
            Card(50, "BG36_884", "BATTLEGROUND_SPELL", 1, "HAND", 1);
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            Engine.FinishInput(); Sink.Events.Clear();
        }
        public void Feed(string line)
        {
            var text = "D 12:00:00.0000000 GameState.DebugPrintPower() - " + line;
            Lines.Add(text); Engine.Feed(new(text, "trace-fixture", ++offset, DateTimeOffset.UtcNow));
        }
        public void Choice(string function, string line)
        {
            var text = "D 12:00:00.0000000 GameState." + function + "() - " + line;
            Lines.Add(text); Engine.Feed(new(text, "trace-fixture", ++offset, DateTimeOffset.UtcNow));
        }
        public void Card(int id, string card, string type, int controller, string zone, int pos)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={controller}"); Feed($"tag=ZONE value={zone}"); Feed($"tag=ZONE_POSITION value={pos}");
        }
        public void Start(string type, int actor, string card, int target = 0, string zone = "PLAY") =>
            Feed($"BLOCK_START BlockType={type} Entity=[entityName=UNKNOWN ENTITY id={actor} zone={zone} zonePos=0 cardId={card} player=1] EffectCardId= EffectIndex=0 Target={target} SubOption=-1");
        public RecruitmentTrace[] Traces => Sink.Events.Where(e => e.Kind == "recruitment_trace").Select(e => (RecruitmentTrace)e.Data).ToArray();
    }
    public static void WriteLiveFixture(string directory)
    {
        var f = new Fixture();
        f.Start("PLAY", 30, "BGS_004", 50, "PLAY"); // Deliberately keep this parent open.
        // The link is visible before the gift definition. Keep the root open;
        // the appended gift metadata must be committed by the live poll.
        f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230");
        f.Engine.FlushRecruitmentObservation();
        var prefixLength = f.Lines.Count;
        f.Card(230, "BG36_MidGameEffect_000t13", "SPELL", 1, "SETASIDE", 0);
        f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=1");
        f.Start("PLAY", 50, "BG36_884", 30, "HAND"); f.Start("POWER", 50, "BG36_884", 30);
        f.Feed("TAG_CHANGE Entity=30 tag=ATK value=5"); f.Feed("TAG_CHANGE Entity=30 tag=HEALTH value=6");
        f.Feed("TAG_CHANGE Entity=30 tag=DIVINE_SHIELD value=1"); f.Feed("TAG_CHANGE Entity=30 tag=TAUNT value=1");
        f.Feed("TAG_CHANGE Entity=30 tag=REBORN value=1"); f.Feed("BLOCK_END");
        f.Feed("TAG_CHANGE Entity=50 tag=ZONE value=GRAVEYARD"); f.Feed("BLOCK_END");
        f.Choice("DebugPrintEntityChoices", "id=1 Player=测试玩家#1000 TaskList=100 ChoiceType=GENERAL CountMin=1 CountMax=1");
        f.Choice("DebugPrintEntityChoices", "Source=[entityName=小型饰品 id=200 zone=PLAY zonePos=0 cardId=BG30_Trinket_1st player=1]");
        f.Choice("DebugPrintEntityChoices", "Entities[0]=[entityName=地精钱包 id=210 zone=SETASIDE zonePos=0 cardId=BG30_MagicItem_847 player=1]");
        f.Choice("DebugPrintEntityChoices", "Entities[1]=[entityName=老旧的烛台 id=211 zone=SETASIDE zonePos=0 cardId=BG35_MagicItem_823 player=1]");
        f.Choice("DebugPrintEntitiesChosen", "id=1 Player=测试玩家#1000 EntitiesCount=1");
        f.Choice("DebugPrintEntitiesChosen", "Entities[0]=[entityName=地精钱包 id=210 zone=SETASIDE zonePos=0 cardId=BG30_MagicItem_847 player=1]");
        f.Card(221, "BG28_582", "MINION", 1, "SETASIDE", 0);
        f.Card(231, "BG36_MidGameEffect_000t18", "SPELL", 1, "SETASIDE", 0);
        f.Feed("TAG_CHANGE Entity=221 tag=DARK_GIFT_ENTITY value=231");
        f.Feed("TAG_CHANGE Entity=221 tag=HAS_DARK_GIFT value=1");
        f.Choice("DebugPrintEntityChoices", "id=2 Player=测试玩家#1000 TaskList=101 ChoiceType=GENERAL CountMin=1 CountMax=1");
        f.Choice("DebugPrintEntityChoices", "Source=[entityName=酒馆战棋黑暗之赐[DNT] id=220 zone=PLAY zonePos=0 cardId=BG36_MidGameEffect_010 player=1]");
        f.Choice("DebugPrintEntityChoices", "Entities[0]=[entityName=重伤的强盗 id=221 zone=SETASIDE zonePos=0 cardId=BG28_582 player=1]");
        f.Choice("DebugPrintEntityChoices", "Entities[1]=[entityName=神圣先锋 id=222 zone=SETASIDE zonePos=0 cardId=BG36_372 player=1]");
        f.Choice("DebugPrintEntityChoices", "Entities[2]=[entityName=魔网浮灵 id=223 zone=SETASIDE zonePos=0 cardId=BG35_881 player=1]");
        f.Choice("DebugPrintEntitiesChosen", "id=2 Player=测试玩家#1000 EntitiesCount=1");
        f.Choice("DebugPrintEntitiesChosen", "Entities[0]=[entityName=重伤的强盗 id=221 zone=SETASIDE zonePos=0 cardId=BG28_582 player=1]");
        Directory.CreateDirectory(directory);
        File.WriteAllLines(Path.Combine(directory, "Power.log"), f.Lines.Take(prefixLength), new System.Text.UTF8Encoding(false));
        File.WriteAllLines(Path.Combine(directory, "append.powerlog"), f.Lines.Skip(prefixLength), new System.Text.UTF8Encoding(false));
    }
    public static void WriteFixture(string path)
    {
        var f = new Fixture();
        f.Start("PLAY", 100, "TB_BaconShop_8p_Reroll_Button");
        f.Feed("TAG_CHANGE Entity=40 tag=ZONE value=SETASIDE"); f.Feed("TAG_CHANGE Entity=41 tag=ZONE value=SETASIDE");
        f.Card(42, "BG32_236", "MINION", 9, "PLAY", 1); f.Feed("tag=FROZEN value=0");
        f.Card(43, "BG36_884", "BATTLEGROUND_SPELL", 9, "PLAY", 2); f.Feed("tag=FROZEN value=0"); f.Feed("BLOCK_END");
        f.Start("PLAY", 50, "BG36_884", 30, "HAND"); f.Start("POWER", 50, "BG36_884", 30);
        f.Feed("TAG_CHANGE Entity=30 tag=ATK value=5"); f.Feed("TAG_CHANGE Entity=30 tag=HEALTH value=6");
        f.Feed("BLOCK_END"); f.Feed("TAG_CHANGE Entity=50 tag=ZONE value=GRAVEYARD"); f.Feed("BLOCK_END");
        f.Start("PLAY", 100, "TB_BaconShopLockAll_Button");
        f.Feed("TAG_CHANGE Entity=42 tag=FROZEN value=1"); f.Feed("TAG_CHANGE Entity=43 tag=FROZEN value=1"); f.Feed("BLOCK_END");
        f.Start("PLAY", 100, "TB_BaconShopLockAll_Button");
        f.Feed("TAG_CHANGE Entity=42 tag=FROZEN value=0"); f.Feed("TAG_CHANGE Entity=43 tag=FROZEN value=0"); f.Feed("BLOCK_END");
        f.Start("POWER", 30, "BGS_004"); f.Feed("TAG_CHANGE Entity=30 tag=ZONE_POSITION value=2");
        f.Feed("TAG_CHANGE Entity=31 tag=ZONE_POSITION value=1"); f.Feed("TAG_CHANGE Entity=42 tag=ZONE_POSITION value=2");
        f.Feed("TAG_CHANGE Entity=43 tag=ZONE_POSITION value=1"); f.Feed("BLOCK_END");
        f.Start("PLAY", 100, "TB_BaconShop_DragBuy", 42); f.Feed("TAG_CHANGE Entity=42 tag=CONTROLLER value=1");
        f.Feed("TAG_CHANGE Entity=42 tag=ZONE value=HAND"); f.Feed("TAG_CHANGE Entity=42 tag=ZONE_POSITION value=1"); f.Feed("BLOCK_END");
        f.Start("PLAY", 42, "BG32_236", 0, "HAND"); f.Feed("TAG_CHANGE Entity=42 tag=ZONE value=PLAY");
        f.Feed("TAG_CHANGE Entity=42 tag=ZONE_POSITION value=3"); f.Feed("BLOCK_END");
        f.Start("PLAY", 100, "TB_BaconShop_DragSell", 42); f.Feed("TAG_CHANGE Entity=42 tag=ZONE value=GRAVEYARD"); f.Feed("BLOCK_END");
        f.Start("PLAY", 100, "TB_BaconShopTechUp03_Button"); f.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=3"); f.Feed("BLOCK_END");
        f.Feed("TAG_CHANGE Entity=10 tag=ARMOR value=8");
        // A following neutral boundary lets a file replay commit the final TAG cluster.
        f.Feed("BLOCK_START BlockType=TRIGGER Entity=10 EffectCardId= EffectIndex=0 Target=0 SubOption=-1"); f.Feed("BLOCK_END");
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        File.WriteAllLines(path, f.Lines, new System.Text.UTF8Encoding(false));
    }
    public static void Register(Action<string, Action> run)
    {
        run("开放根PLAY中的赠礼绑定与后到定义即时可见，历史不回填，定义关键词不冒充实际词条", () =>
        {
            var f = new Fixture(); f.Start("PLAY", 30, "BGS_004", 50);
            f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230");
            f.Engine.FlushRecruitmentObservation();
            var early = f.Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last();
            Require(early.Board.Single(e => e.EntityId == 30).Effects!.Single().CardId == null);
            Require(f.Traces.Single().Action == "dark_gift_applied" && f.Traces.Single().TargetEntityId == 30);
            f.Card(230, "BG36_MidGameEffect_000t13", "SPELL", 1, "SETASIDE", 0);
            f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=1"); f.Engine.FlushRecruitmentObservation();
            var later = f.Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last();
            var minion = later.Board.Single(e => e.EntityId == 30); var gift = minion.Effects!.Single();
            Require(gift is { Kind: "dark_gift", EntityId: 230, CardId: "BG36_MidGameEffect_000t13", Name: "鹰身人之爪" });
            Require(gift.Text != null && gift.Text.Contains("圣盾") && gift.Text.Contains("风怒"));
            Require(gift.DefinedKeywords.Contains("DIVINE_SHIELD") && gift.DefinedKeywords.Contains("WINDFURY"));
            Require(!minion.Tags.ContainsKey("DIVINE_SHIELD") && !minion.Tags.ContainsKey("WINDFURY"));
            Require(early.Board.Single(e => e.EntityId == 30).Effects!.Single().CardId == null, "未来定义回填了历史");
            Require(f.Traces.Last().Action == "dark_gift_revealed" && f.Traces.Last().After.Board.Single(e => e.EntityId == 30).Effects!.Single().Text == gift.Text);
            f.Feed("BLOCK_END"); Require(f.Traces.Count(t => t.Action == "dark_gift_applied") == 1);
            f.Feed("HIDE_ENTITY - Entity=230 tag=ZONE value=SETASIDE"); f.Engine.FlushRecruitmentObservation();
            var hidden = f.Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last().Board.Single(e => e.EntityId == 30).Effects!.Single();
            Require(hidden.CardId == null && hidden.Name == null && hidden.Text == null && hidden.DefinedKeywords.Count == 0);
            f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=0"); f.Engine.FlushRecruitmentObservation();
            Require(f.Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last().Board.Single(e => e.EntityId == 30).Effects!.Count == 0);
        });
        run("赠礼实体按replay序号关联，typed/JSON一致，隐藏定义不泄漏旧说明", () =>
        {
            var f = new Fixture(); f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230");
            var typed = new ReplayState(); var json = new ReplayState();
            void Replay()
            {
                foreach (var observation in f.Sink.Events)
                {
                    typed.Apply(observation);
                    json.Apply(System.Text.Json.JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(observation), CollectorJson.Options)!);
                }
            }
            // Events were cleared after fixture setup, so restore visible host first.
            f.Feed("SHOW_ENTITY - Updating Entity=30 CardID=BGS_004"); Replay();
            Require(typed.GetEntities().Single(e => e.EntityId == 30).Effects!.Single().CardId == null);
            var early = typed.GetEntities().Single(e => e.EntityId == 30);
            f.Card(230, "BG36_MidGameEffect_000t13", "SPELL", 1, "SETASIDE", 0); Replay();
            Require(typed.GetEntities().Single(e => e.EntityId == 30).Effects!.Single().Name == "鹰身人之爪");
            Require(CollectorJson.Serialize(typed.GetEntities()) == CollectorJson.Serialize(json.GetEntities()));
            Require(early.Effects!.Single().CardId == null);
            f.Feed("HIDE_ENTITY - Entity=230 tag=ZONE value=SETASIDE"); Replay();
            var hidden = typed.GetEntities().Single(e => e.EntityId == 30).Effects!.Single();
            Require(hidden.CardId == null && hidden.Name == null && hidden.Text == null);
        });
        run("战斗拷贝赠礼仅按明确复制链与HAS标志继承，无标志及循环不猜测", () =>
        {
            var f = new Fixture(); f.Card(230, "BG36_MidGameEffect_000t13", "SPELL", 1, "SETASIDE", 0);
            f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230");
            f.Card(300, "BGS_004", "MINION", 1, "PLAY", 3); f.Feed("tag=COPIED_FROM_ENTITY_ID value=30");
            f.Card(301, "BGS_004", "MINION", 1, "PLAY", 4); f.Feed("tag=COPIED_FROM_ENTITY_ID value=30"); f.Feed("tag=HAS_DARK_GIFT value=1");
            f.Card(302, "BGS_004", "MINION", 1, "PLAY", 5); f.Feed("tag=COPIED_FROM_ENTITY_ID value=303"); f.Feed("tag=HAS_DARK_GIFT value=1");
            f.Card(303, "BGS_004", "MINION", 1, "PLAY", 6); f.Feed("tag=COPIED_FROM_ENTITY_ID value=302"); f.Feed("tag=HAS_DARK_GIFT value=1");
            f.Feed("definition_end"); f.Engine.FlushRecruitmentObservation();
            var board = f.Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last().Board;
            Require(board.Single(e => e.EntityId == 300).Effects!.Count == 0);
            Require(board.Single(e => e.EntityId == 301).Effects!.Single() is { EntityId: 230, Name: "鹰身人之爪", Evidence: "copied_from_entity_dark_gift_link" });
            Require(board.Single(e => e.EntityId == 302).Effects!.Count == 0 && board.Single(e => e.EntityId == 303).Effects!.Count == 0);
            var replay = new ReplayState(); foreach (var observation in f.Sink.Events) replay.Apply(observation);
            f.Feed("SHOW_ENTITY - Updating Entity=30 CardID=BGS_004"); foreach (var observation in f.Sink.Events) replay.Apply(observation);
            Require(replay.GetEntities().Single(e => e.EntityId == 301).Effects!.Single().Name == "鹰身人之爪");
            f.Feed("TAG_CHANGE Entity=301 tag=HAS_DARK_GIFT value=0"); foreach (var observation in f.Sink.Events) replay.Apply(observation);
            Require(replay.GetEntities().Single(e => e.EntityId == 301).Effects!.Count == 0);
        });
        run("选择保留候选已有关联赠礼，选中不伪造再次赋予", () =>
        {
            var f = new Fixture(); f.Card(221, "BG28_582", "MINION", 1, "SETASIDE", 0);
            f.Card(231, "BG36_MidGameEffect_000t18", "SPELL", 1, "SETASIDE", 0);
            f.Feed("TAG_CHANGE Entity=221 tag=DARK_GIFT_ENTITY value=231"); f.Feed("TAG_CHANGE Entity=221 tag=HAS_DARK_GIFT value=1");
            f.Engine.FlushRecruitmentObservation(); f.Sink.Events.Clear();
            f.Choice("DebugPrintEntityChoices", "id=2 Player=测试玩家#1000 TaskList=101 ChoiceType=GENERAL CountMin=1 CountMax=1");
            f.Choice("DebugPrintEntityChoices", "Source=[entityName=酒馆战棋黑暗之赐[DNT] id=220 zone=PLAY zonePos=0 cardId=BG36_MidGameEffect_010 player=1]");
            f.Choice("DebugPrintEntityChoices", "Entities[0]=[entityName=重伤的强盗 id=221 zone=SETASIDE zonePos=0 cardId=BG28_582 player=1]");
            f.Choice("DebugPrintEntitiesChosen", "id=2 Player=测试玩家#1000 EntitiesCount=1");
            f.Choice("DebugPrintEntitiesChosen", "Entities[0]=[entityName=重伤的强盗 id=221 zone=SETASIDE zonePos=0 cardId=BG28_582 player=1]");
            var offered = (SelectionFrame)f.Sink.Events.Single(e => e.Kind == "selection_snapshot").Data;
            var picked = (SelectionFrame)f.Sink.Events.Single(e => e.Kind == "selection_picked").Data;
            Require(offered.Candidates.Single().Effects!.Single().CardId == "BG36_MidGameEffect_000t18");
            Require(picked.Selected.Single().Effects!.Single().Name == "不断复制" && picked.Category == "dark_gift_discover");
            Require(f.Traces.All(t => t.Action != "dark_gift_applied"));
        });
        run("开放父PLAY中嵌套目标法术即时提交自己的效果与词条；手牌目标不伪装打出随从", () =>
        {
            var f = new Fixture(); f.Start("PLAY", 30, "BGS_004", 50, "PLAY");
            f.Start("PLAY", 50, "BG36_884", 30, "HAND"); f.Start("POWER", 50, "BG36_884", 30);
            f.Feed("TAG_CHANGE Entity=30 tag=DIVINE_SHIELD value=1"); f.Feed("TAG_CHANGE Entity=30 tag=REBORN value=1");
            f.Feed("BLOCK_END"); f.Feed("TAG_CHANGE Entity=50 tag=ZONE value=GRAVEYARD"); f.Feed("BLOCK_END");
            var trace = f.Traces.Single();
            Require(trace.Action == "cast_spell" && trace.TargetName == "愤怒编织者" && trace.TargetCardId == "BGS_004");
            Require(trace.Changes.Any(c => c.Tag == "DIVINE_SHIELD" && c.PreviousValue == "0" && c.Value == "1"));
            Require(trace.Changes.Any(c => c.Tag == "REBORN" && c.PreviousValue == "0"));
            Require(f.Traces.All(t => t.Action != "play_minion"));
            f.Feed("BLOCK_END"); Require(f.Traces.Length == 1, "父PLAY重复已提交的目标法术");
        });
        run("同session缓存仅恢复玩家名与账号，不恢复血量或覆盖观战者身份；异局拒绝", () =>
        {
            var fresh = new CollectorEngine(new Sink());
            Require(!fresh.RestoreRecordedPlayerNames("unknown", [new(1, "旧名#1000", new("1", "1"), "BG36_HERO_105")]));
            var f = new Fixture(); f.Feed("PlayerID=1, PlayerName=缓存玩家");
            f.Feed("TAG_CHANGE Entity=10 tag=DAMAGE value=5");
            var before = f.Engine.GetStatus(); var currentSession = before.SessionId!;
            var metadata = new[] { new LobbyParticipant(1, "缓存玩家#8888", new("1", "1"), "BG36_HERO_105") };
            Require(!f.Engine.RestoreRecordedPlayerNames("other-session", metadata));
            Require(f.Sink.Events.All(e => e.Kind != "player_names_restored"));
            Require(f.Engine.RestoreRecordedPlayerNames(currentSession, metadata));
            var restored = f.Engine.GetStatus(); var player = restored.Players.Single(p => p.PlayerId == 1);
            Require(player.Name == "缓存玩家#8888" && player.Account == new AccountKey("1", "1"));
            Require(player.Health == before.Players.Single(p => p.PlayerId == 1).Health && player.Health == 25);
            Require(player.HeroEntityId == 10 && player.Damage == 5 && player.MaxHealth == 30);
            Require(restored.BattleTag == before.BattleTag && restored.Rating == before.Rating && restored.Perspective == before.Perspective);
            Require(f.Sink.Events.Any(e => e.Kind == "player_names_restored")
                && f.Sink.Events.Any(e => e.Data is PlayerStateChange { Reason: "recorded_session_names" }));
            f.Engine.RestoreRecordedPlayerNames(currentSession, [new(1, "缓存玩家", new("1", "1"), "BG36_HERO_105")]);
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).Name == "缓存玩家#8888");
            f.Feed("CREATE_GAME"); Require(!f.Engine.RestoreRecordedPlayerNames(currentSession, metadata));
        });
        run("招募回放typed与JSON按序还原前后状态，进入战斗及新局清空商店", () =>
        {
            var f = new Fixture();
            f.Start("PLAY", 100, "TB_BaconShopLockAll_Button");
            f.Feed("TAG_CHANGE Entity=40 tag=FROZEN value=1"); f.Feed("TAG_CHANGE Entity=41 tag=FROZEN value=1"); f.Feed("BLOCK_END");
            var typed = new ReplayState(); var json = new ReplayState();
            foreach (var observation in f.Sink.Events)
            {
                typed.Apply(observation);
                json.Apply(System.Text.Json.JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(observation), CollectorJson.Options)!);
            }
            Require(typed.Recruitment?.Frozen == true && json.Recruitment?.Frozen == true);
            Require(CollectorJson.Serialize(typed.Recruitment) == CollectorJson.Serialize(json.Recruitment));
            var historical = typed.Recruitment!;
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            foreach (var observation in f.Sink.Events) { typed.Apply(observation); json.Apply(observation); }
            Require(typed.Recruitment == null && json.Recruitment == null && historical.Shop.All(e => e.Tags["FROZEN"] == "1"));
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            f.Start("PLAY", 100, "TB_BaconShopLockAll_Button"); f.Feed("BLOCK_END");
            foreach (var observation in f.Sink.Events) typed.Apply(observation);
            Require(typed.Recruitment?.Round == 2);
            f.Feed("CREATE_GAME"); foreach (var observation in f.Sink.Events) typed.Apply(observation);
            Require(typed.Recruitment == null); typed.Reset(); Require(typed.Recruitment == null);
        });
        run("回放刷新关联稳定前后商店；初始建实体不冒充购买与换位", () =>
        {
            var f = new Fixture();
            f.Start("PLAY", 100, "TB_BaconShop_8p_Reroll_Button");
            f.Feed("TAG_CHANGE Entity=40 tag=ZONE value=SETASIDE");
            f.Feed("TAG_CHANGE Entity=41 tag=ZONE value=SETASIDE");
            f.Card(42, "BG32_236", "MINION", 9, "PLAY", 1);
            f.Card(43, "BG36_884", "BATTLEGROUND_SPELL", 9, "PLAY", 2);
            f.Feed("BLOCK_END");
            var trace = f.Traces.Single();
            Require(trace.Action == "refresh_shop" && trace.Before!.Shop.Count == 2 && trace.After.Shop.Count == 2);
            Require(trace.Before!.Shop[0].EntityId == 40 && trace.After.Shop[0].EntityId == 42);
            Require(trace.After.Shop[1].CardId == "BG36_884" && trace.Changes.Any(c => c.EntityId == 43 && c.Tag == "ZONE_POSITION"));
            f.Feed("TAG_CHANGE Entity=42 tag=ATK value=99"); f.Engine.FlushRecruitmentObservation();
            Require(trace.After.Shop[0].Attack != 99, "后续增益改写历史商店");
        });
        run("施放酒馆法术关联POWER/TRIGGER实际增益，不猜文字效果", () =>
        {
            var f = new Fixture(); f.Start("PLAY", 50, "BG36_884", 30, "HAND");
            f.Start("POWER", 50, "BG36_884", 30);
            f.Feed("TAG_CHANGE Entity=30 tag=ATK value=5");
            f.Start("TRIGGER", 30, "BGS_004"); f.Feed("TAG_CHANGE Entity=30 tag=HEALTH value=6");
            f.Feed("BLOCK_END"); f.Feed("BLOCK_END");
            f.Feed("TAG_CHANGE Entity=50 tag=ZONE value=GRAVEYARD"); f.Feed("BLOCK_END");
            var trace = f.Traces.Single();
            Require(trace.Action == "cast_spell" && trace.Name == "武器锻造" && trace.TargetEntityId == 30);
            Require(trace.Changes.Any(c => c.Tag == "ATK" && c.PreviousValue == "3" && c.Value == "5"));
            Require(trace.Changes.Any(c => c.Tag == "HEALTH" && c.Value == "6"));
            Require(trace.Effects.Select(e => e.BlockType).SequenceEqual(new[] { "PLAY", "POWER", "TRIGGER" }));
            Require(trace.After.Hand.Count == 0 && trace.Before!.Hand.Single().CardId == "BG36_884");
        });
        run("冻结与解冻依据商店实际FROZEN；仅点击按钮保留方向未知", () =>
        {
            var f = new Fixture();
            f.Start("PLAY", 100, "TB_BaconShopLockAll_Button");
            f.Feed("TAG_CHANGE Entity=40 tag=FROZEN value=1"); f.Feed("TAG_CHANGE Entity=41 tag=FROZEN value=1"); f.Feed("BLOCK_END");
            Require(f.Traces.Single().Action == "freeze_shop" && f.Traces.Single().After.Frozen == true);
            f.Start("PLAY", 100, "TB_BaconShopLockAll_Button");
            f.Feed("TAG_CHANGE Entity=40 tag=FROZEN value=0"); f.Feed("TAG_CHANGE Entity=41 tag=FROZEN value=0"); f.Feed("BLOCK_END");
            Require(f.Traces.Last().Action == "unfreeze_shop" && f.Traces.Last().After.Frozen == false);
            f.Start("PLAY", 100, "TB_BaconShopLockAll_Button"); f.Feed("BLOCK_END");
            Require(f.Traces.Last().Action == "toggle_shop_freeze");
        });
        run("阵容及商店换位合并TAG簇；卖出后的自动缩位不声称手动换位", () =>
        {
            var f = new Fixture();
            f.Feed("TAG_CHANGE Entity=30 tag=ZONE_POSITION value=2"); f.Feed("TAG_CHANGE Entity=31 tag=ZONE_POSITION value=1");
            f.Feed("TAG_CHANGE Entity=40 tag=ZONE_POSITION value=2"); f.Feed("TAG_CHANGE Entity=41 tag=ZONE_POSITION value=1");
            f.Engine.FlushRecruitmentObservation();
            Require(f.Traces.Length == 2 && f.Traces.All(t => t.Observation == "observed_position_change"));
            Require(f.Traces.Any(t => t.Action == "board_position_change") && f.Traces.Any(t => t.Action == "shop_position_change"));
            f.Start("PLAY", 100, "TB_BaconShop_DragSell", 31);
            f.Feed("TAG_CHANGE Entity=31 tag=ZONE value=GRAVEYARD"); f.Feed("TAG_CHANGE Entity=30 tag=ZONE_POSITION value=1"); f.Feed("BLOCK_END");
            Require(f.Traces.Last().Action == "sell_minion" && f.Traces.Last().After.Board.Count == 1);
        });
        run("随从打出保留手牌到阵容轨迹，隐藏实体后不泄漏旧卡名", () =>
        {
            var f = new Fixture(); f.Card(60, "BGS_004", "MINION", 1, "HAND", 2);
            f.Start("PLAY", 60, "BGS_004", 0, "HAND"); f.Feed("TAG_CHANGE Entity=60 tag=ZONE value=PLAY");
            f.Feed("TAG_CHANGE Entity=60 tag=ZONE_POSITION value=3"); f.Feed("BLOCK_END");
            Require(f.Traces.Single().Action == "play_minion");
            f.Feed("HIDE_ENTITY - Entity=50 tag=ZONE value=HAND"); f.Engine.FlushRecruitmentObservation();
            f.Sink.Events.Clear(); f.Start("POWER", 30, "BGS_004"); f.Feed("TAG_CHANGE Entity=50 tag=ATK value=999"); f.Feed("BLOCK_END");
            Require(f.Traces.All(t => t.Changes.All(c => c.EntityId != 50) && t.After.Hand.All(e => e.EntityId != 50)));
        });
        run("同局partial大厅名字补读按账号合并，不抹名且新对局不继承旧名", () =>
        {
            var f = new Fixture();
            f.Feed("PlayerID=1, PlayerName=完整昵称");
            IdentityObservation Lobby(string? name, string uuid) => new(null, null, uuid,
                [new(1, name, new("1", "1"), "BG36_HERO_105")], "metadata", DateTimeOffset.UtcNow);
            f.Engine.ObserveIdentity(Lobby("完整昵称#1000", "fixture"));
            f.Engine.ObserveIdentity(Lobby(null, "fixture"));
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).Name == "完整昵称#1000");
            f.Engine.ObserveIdentity(Lobby("完整昵称", "fixture"));
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).Name == "完整昵称#1000", "nickname覆盖完整BattleTag");
            f.Feed("CREATE_GAME"); f.Card(10, "BG36_HERO_105", "HERO", 1, "PLAY", 0); f.Feed("tag=PLAYER_ID value=1");
            f.Engine.ObserveIdentity(Lobby(null, "next-fixture"));
            Require(f.Engine.GetStatus().Players.Single(p => p.PlayerId == 1).Name == null);
        });
    }
    private static void Require(bool result, string message = "招募回放轨迹断言失败")
    { if (!result) throw new Exception(message); }
}
