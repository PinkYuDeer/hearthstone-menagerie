using Zoo.Collector.Core;

internal static class HeroSelectionChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }

    private sealed class Case
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        public readonly List<string> Lines = [];
        private long offset;

        public Case(bool battlegrounds = true)
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1"); Feed("tag=CARDTYPE value=GAME");
            if (battlegrounds) Feed("tag=BACON_BARTENDER_CARD_ID value=131115");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); Feed("tag=CARDTYPE value=PLAYER");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]"); Feed("tag=BACON_DUMMY_PLAYER value=1");
            Choice("DebugPrintGame", "PlayerID=1, PlayerName=开局测试#1000");
        }

        public void Feed(string text) => Raw("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text);
        public void Choice(string method, string text) => Raw($"D 12:00:00.0000000 GameState.{method}() - {text}");
        private void Raw(string line)
        {
            Lines.Add(line);
            Engine.Feed(new(line, "hero-selection", ++offset, DateTimeOffset.UtcNow));
        }

        public void Card(int id, string cardId, string type = "HERO", string zone = "HAND", int owner = 1)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={cardId}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={owner}"); Feed($"tag=ZONE value={zone}");
            Feed($"tag=ZONE_POSITION value={id - 100}"); Feed("definition_end");
        }

        public void Header(int id = 1, string type = "MULLIGAN", string source = "GameEntity")
        {
            Choice("DebugPrintEntityChoices", $"id={id} Player=开局测试#1000 TaskList=7 ChoiceType={type} CountMin=1 CountMax=1");
            Choice("DebugPrintEntityChoices", "Source=" + source);
        }

        public void Candidate(int index, int entity, string card, string zone = "HAND") =>
            Choice("DebugPrintEntityChoices", $"Entities[{index}]=[entityName=候选英雄 id={entity} zone={zone} zonePos={entity - 100} cardId={card} player=1]");

        public void Pick(int entity, string card, int choice = 1, int count = 1)
        {
            Choice("DebugPrintEntitiesChosen", $"id={choice} Player=开局测试#1000 EntitiesCount={count}");
            Choice("DebugPrintEntitiesChosen", $"Entities[0]=[entityName=已选英雄 id={entity} zone=HAND zonePos={entity - 100} cardId={card} player=1]");
        }

        public void Offer(int count)
        {
            for (var index = 0; index < count; index++) Card(101 + index, Heroes[index]);
            Header();
            for (var index = 0; index < count; index++) Candidate(index, 101 + index, Heroes[index]);
            Engine.FlushRecruitmentObservation();
        }

        public CollectorEvent[] HeroEvents => Sink.Events.Where(e => e.Data is SelectionFrame { Category: "hero_selection" }).ToArray();
    }

    private static readonly string[] Heroes = ["BG35_HERO_001", "TB_BaconShop_HERO_11_SKIN_F", "TB_BaconShop_HERO_23_SKIN_F", "BG31_HERO_811"];
    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }

    // A fully synthetic opening for protocol tests; no entitlement or hidden choices are invented.
    public static string[] Fixture(int candidateCount = 4, bool confirm = true)
    {
        var f = new Case(); f.Offer(candidateCount);
        if (confirm) f.Pick(101, Heroes[0]);
        return f.Lines.ToArray();
    }

    public static void Register(Action<string, Action> run)
    {
        run("战棋开局定义在TURN1之前进入英雄选择round0，不由英雄实体编造候选", () =>
        {
            var f = new Case();
            var status = f.Engine.GetStatus();
            Require(status.Active && status.Round == 0 && status.Phase == "hero_selection", "开局必须在回合一之前提供选英雄状态");
            Require(f.Sink.Events.Any(e => e.Kind == "round_changed" && e.GameRound == 0 && e.Phase == "hero_selection"), "选英雄阶段需要可上报的round0事件");
            f.Card(101, Heroes[0]); f.Card(201, Heroes[1], zone: "PLAY", owner: 9);
            f.Feed("TAG_CHANGE Entity=201 tag=BACON_HERO_CAN_BE_DRAFTED value=1");
            f.Engine.FlushRecruitmentObservation();
            Require(f.HeroEvents.Length == 0, "HERO和可招募标签不等于真实候选packet");
        });

        foreach (var count in new[] { 2, 4, 1 })
            run($"英雄选择仅保留日志公开的{count}个候选，不补足四个也不推断礼遇", () =>
            {
                var f = new Case(); f.Offer(count);
                var captured = f.HeroEvents.Last(); var frame = (SelectionFrame)captured.Data;
                Require(captured.Kind == "selection_snapshot" && captured.GameRound == 0 && captured.Phase == "hero_selection", "候选事件必须属于开局阶段");
                Require(frame.Candidates.Count == count && frame.Candidates.Select(c => c.CardId).SequenceEqual(Heroes.Take(count)), "候选数量或内容偏离packet");
                Require(frame.Selected.Count == 0 && frame.CountMin == 1 && frame.CountMax == 1 && frame.Source?.EntityId == 1, "候选阶段不能擅自确认选择或丢失GameEntity来源");
                Require(frame.PlayerId == 1 && frame.Quality == "disclosed_candidates", "候选应按已观测的玩家和质量标注");
                Require(!f.Sink.Events.Any(e => e.Kind == "selection_picked"), "未收到确认packet不能产生已选事件");
            });

        run("服务器确认英雄保持真实候选和已选，不记录为发现卡牌来源", () =>
        {
            var f = new Case(); f.Offer(4); f.Pick(104, Heroes[3]);
            var captured = f.HeroEvents.Single(e => e.Kind == "selection_picked"); var frame = (SelectionFrame)captured.Data;
            Require(captured.GameRound == 0 && captured.Phase == "hero_selection" && frame.Selected.Single().CardId == Heroes[3], "服务器选择未归入开局");
            Require(frame.Candidates.Count == 4 && frame.Quality == "server_confirmed" && frame.Evidence == "gamestate_entities_chosen", "丢失确认依据或候选");
            Require(frame.Origin == null && frame.Opportunity == null && frame.Selected.All(e => e.Origins?.All(o => o.Kind != "discover") != false), "英雄选择不应成为发现或黑暗之赐");
        });

        run("英雄候选按真实锁定标签区分四个展示与两个可选，不按左右位置或礼遇按钮推断", () =>
        {
            var f = new Case(); f.Offer(4);
            f.Feed("TAG_CHANGE Entity=101 tag=BACON_LOCKED_MULLIGAN_HERO value=1");
            f.Feed("TAG_CHANGE Entity=104 tag=3877 value=1");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=BACON_UNLOCK_MULLIGAN_HERO_ENABLED value=1");
            f.Engine.FlushRecruitmentObservation();
            var frame = (SelectionFrame)f.HeroEvents.Last().Data;
            Require(frame.Candidates.Select(item => item.HeroSelectionLocked).SequenceEqual(new bool?[] { true, false, false, true }),
                "锁定英雄或完整定义的默认未锁定状态丢失，或购买/重掷按钮被误当成礼遇");
            f.Feed("TAG_CHANGE Entity=104 tag=3877 value=0");
            f.Engine.FlushRecruitmentObservation();
            Require(((SelectionFrame)f.HeroEvents.Last().Data).Candidates[3].HeroSelectionLocked == false, "实际解锁没有刷新当前英雄选项");
            f.Pick(104, Heroes[3]);
            Require(((SelectionFrame)f.HeroEvents.Last().Data).Selected.Single().HeroSelectionLocked == false, "确认选择丢失当前锁定状态");
            var picked = f.HeroEvents.Last();
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1"); f.Feed("TAG_CHANGE Entity=104 tag=3877 value=1");
            f.Engine.FlushRecruitmentObservation();
            Require(f.HeroEvents.Last() == picked && ((SelectionFrame)picked.Data).Candidates[3].HeroSelectionLocked == false,
                "确认后不应使用后续状态回填原选项");
        });

        run("不完整候选锁定未知，非法或冲突标签不能冒充解锁", () =>
        {
            var partial = new Case(); partial.Header(); partial.Candidate(0, 101, Heroes[0]);
            partial.Engine.FlushRecruitmentObservation();
            Require(((SelectionFrame)partial.HeroEvents.Last().Data).Candidates[0].HeroSelectionLocked == null,
                "仅公开引用不证明英雄已解锁");
            foreach (var bad in new[] { "-1", "not-a-number" })
            {
                var f = new Case(); f.Offer(1); f.Feed($"TAG_CHANGE Entity=101 tag=BACON_LOCKED_MULLIGAN_HERO value={bad}");
                f.Engine.FlushRecruitmentObservation();
                Require(((SelectionFrame)f.HeroEvents.Last().Data).Candidates[0].HeroSelectionLocked == null, "非法锁定标签被当成可选");
            }
            var conflict = new Case(); conflict.Offer(1);
            conflict.Feed("TAG_CHANGE Entity=101 tag=BACON_LOCKED_MULLIGAN_HERO value=1");
            conflict.Feed("TAG_CHANGE Entity=101 tag=3877 value=0"); conflict.Engine.FlushRecruitmentObservation();
            Require(((SelectionFrame)conflict.HeroEvents.Last().Data).Candidates[0].HeroSelectionLocked == null, "冲突标签被当成可信锁定状态");
            var discover = new Case(); discover.Card(101, Heroes[0]); discover.Feed("TAG_CHANGE Entity=101 tag=3877 value=1");
            discover.Header(type: "GENERAL"); discover.Candidate(0, 101, Heroes[0]); discover.Engine.FlushRecruitmentObservation();
            Require(((SelectionFrame)discover.Sink.Events.Last(e => e.Kind == "selection_snapshot").Data).Candidates[0].HeroSelectionLocked == null,
                "非英雄选择泄漏候选锁定语义");
        });

        run("选英雄确认缺少候选packet时保留未知候选和未知选择约束", () =>
        {
            var f = new Case(); f.Card(101, Heroes[0]); f.Pick(101, Heroes[0]);
            var frame = (SelectionFrame)f.HeroEvents.Single().Data;
            Require(frame.Candidates.Count == 0 && frame.Source == null && frame.ChoiceType == null && frame.CountMin == null && frame.CountMax == null,
                "不能从确认选择补造候选、来源或选项数");
            Require(frame.Selected.Single().CardId == Heroes[0] && frame.Quality == "server_confirmed", "真实确认必须保留");
        });

        run("明确选英雄packet即使缺少实体定义仍保留候选引用", () =>
        {
            var f = new Case(); f.Header(); f.Candidate(0, 101, Heroes[0]); f.Candidate(1, 102, Heroes[1]);
            f.Engine.FlushRecruitmentObservation();
            var frame = (SelectionFrame)f.HeroEvents.Last().Data;
            Require(frame.Candidates.Count == 2 && frame.Candidates.All(e => e.Zone == "HAND" && e.Controller == 1), "公开引用中的区域和控制者不可丢失");
            Require(frame.Candidates.All(e => e.CardType == null), "缺少CARDTYPE时不能伪造实体定义");
            f.Pick(101, Heroes[0]);
            Require(((SelectionFrame)f.HeroEvents.Last().Data).Selected.Single().CardId == Heroes[0], "缺少定义不能丢失服务器确认");
        });

        run("选英雄候选packet跨观察批次仍与原header关联", () =>
        {
            var f = new Case(); f.Card(101, Heroes[0]); f.Card(102, Heroes[1]);
            f.Header(); f.Candidate(0, 101, Heroes[0]); f.Engine.FlushRecruitmentObservation();
            f.Candidate(1, 102, Heroes[1]); f.Engine.FlushRecruitmentObservation();
            Require(((SelectionFrame)f.HeroEvents.Last().Data).Candidates.Count == 2, "批次flush清除了尚未结束的选择header");
            f.Pick(102, Heroes[1]);
            Require(((SelectionFrame)f.HeroEvents.Last().Data).Candidates.Count == 2, "确认时必须保留跨批次候选");
        });

        run("选英雄重掷只更新已经公开的候选，确认后不回填游戏内状态", () =>
        {
            var f = new Case(); f.Offer(2);
            f.Card(103, Heroes[2]); // Another visible hero never appeared in the choice packet.
            f.Feed($"CHANGE_ENTITY - Updating Entity=[entityName=旧英雄 id=102 zone=HAND zonePos=2 cardId={Heroes[1]} player=1] CardID=BG20_HERO_280");
            f.Feed("tag=CARDTYPE value=HERO"); f.Feed("tag=ARMOR value=12"); f.Feed("definition_end");
            f.Engine.FlushRecruitmentObservation();
            var offered = (SelectionFrame)f.HeroEvents.Last().Data;
            Require(offered.Candidates.Count == 2 && offered.Candidates[1].CardId == "BG20_HERO_280" && offered.Candidates[1].Armor == 12,
                "重掷必须刷新同一公开实体且不得增加候选");
            Require(offered.Evidence == "gamestate_entity_choices_with_observed_hero_updates", "重掷快照应标明额外观测依据");
            f.Pick(102, "BG20_HERO_280");
            var picked = f.HeroEvents.Last();
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1"); f.Feed("TAG_CHANGE Entity=102 tag=ARMOR value=4");
            f.Engine.FlushRecruitmentObservation();
            Require(f.HeroEvents.Last() == picked && ((SelectionFrame)picked.Data).Selected.Single().Armor == 12, "选择完成后不得回填后续护甲或游戏状态");
        });

        run("英雄重掷与确认同批次仍保留更新后的实际候选", () =>
        {
            var f = new Case(); f.Offer(2);
            f.Feed($"CHANGE_ENTITY - Updating Entity=102 CardID=BG20_HERO_280"); f.Feed("tag=CARDTYPE value=HERO"); f.Feed("definition_end");
            f.Pick(102, "BG20_HERO_280");
            var picked = (SelectionFrame)f.HeroEvents.Last().Data;
            Require(picked.Candidates[1].CardId == "BG20_HERO_280" && picked.Selected.Single().CardId == "BG20_HERO_280", "确认前尚未flush的重掷也必须被保留");
        });

        run("回合一之后不误将英雄或技能发现标成开局，迟到确认仍归原round0", () =>
        {
            var f = new Case(); f.Offer(2); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            f.Pick(101, Heroes[0]);
            Require(f.HeroEvents.Last().GameRound == 0 && f.HeroEvents.Last().Phase == "hero_selection" && f.Engine.GetStatus().Phase == "recruit", "迟到确认不能改变当前回合或丢失原选择阶段");
            f.Card(103, Heroes[2]); f.Header(2); f.Candidate(0, 103, Heroes[2]); f.Engine.FlushRecruitmentObservation();
            Require(((SelectionFrame)f.Sink.Events.Last(e => e.Kind == "selection_snapshot").Data).Category != "hero_selection", "回合内英雄不能重新被识别成开局候选");
        });

        run("普通对战换牌、GENERAL英雄发现、SETASIDE战斗英雄不识别成开局", () =>
        {
            var normal = new Case(battlegrounds: false); normal.Card(101, "CS2_029", "SPELL"); normal.Header();
            normal.Candidate(0, 101, "CS2_029"); normal.Engine.FlushRecruitmentObservation();
            Require(normal.HeroEvents.Length == 0 && normal.Engine.GetStatus().Phase == "unknown", "非战棋换牌不得进入选英雄阶段");
            var discover = new Case(); discover.Card(101, Heroes[0]); discover.Header(type: "GENERAL"); discover.Candidate(0, 101, Heroes[0]); discover.Engine.FlushRecruitmentObservation();
            Require(discover.HeroEvents.Length == 0, "普通英雄发现不能被当作开局");
            var combat = new Case(); combat.Card(101, Heroes[0], zone: "SETASIDE"); combat.Header(); combat.Candidate(0, 101, Heroes[0], "SETASIDE"); combat.Engine.FlushRecruitmentObservation();
            Require(combat.HeroEvents.Length == 0, "战斗或备用英雄不能被当作HAND选项");
        });

        run("当前观测重发尚未完成的开局候选与确认，不回放其他游戏阶段", () =>
        {
            var f = new Case(); f.Card(101, Heroes[0]); f.Card(102, Heroes[1]);
            f.Header(); f.Candidate(0, 101, Heroes[0]); f.Candidate(1, 102, Heroes[1]);
            f.Sink.Events.Clear(); f.Engine.CaptureCurrentObservation("startup-current-state", DateTimeOffset.UtcNow);
            var offered = f.HeroEvents.Single();
            Require(offered.Kind == "selection_snapshot" && offered.GameRound == 0 && ((SelectionFrame)offered.Data).Candidates.Count == 2,
                "伴侣在选英雄中启动时没有重发尚未flush的真实候选");
            f.Pick(102, Heroes[1]); f.Sink.Events.Clear();
            f.Engine.CaptureCurrentObservation("startup-confirmed-state", DateTimeOffset.UtcNow);
            Require(f.HeroEvents.Single().Kind == "selection_picked" && ((SelectionFrame)f.HeroEvents.Single().Data).Selected.Single().CardId == Heroes[1],
                "当前确认状态丢失或回放了多个选择事件");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1"); f.Sink.Events.Clear();
            f.Engine.CaptureCurrentObservation("startup-recruit-state", DateTimeOffset.UtcNow);
            Require(f.HeroEvents.Length == 0, "进入招募后仍回放旧选英雄事件");
        });

        run("新CREATE_GAME不能继承上一局选英雄候选和选择来源", () =>
        {
            var f = new Case(); f.Offer(4); f.Feed("CREATE_GAME"); f.Pick(101, Heroes[0]);
            var frame = (SelectionFrame)f.Sink.Events.Last(e => e.Kind == "selection_picked").Data;
            Require(frame.Candidates.Count == 0 && frame.Source == null && frame.Category != "hero_selection", "新局继承了旧选择或旧战棋上下文");
        });
    }
}
