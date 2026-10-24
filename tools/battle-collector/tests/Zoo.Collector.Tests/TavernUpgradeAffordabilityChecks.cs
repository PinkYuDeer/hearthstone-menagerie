using Zoo.Collector.Core;

internal static class TavernUpgradeAffordabilityChecks
{
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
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
        public Fixture(int resources = 3, int used = 0, int temporary = 0, int cost = 5)
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1"); Feed("definition_end");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed($"tag=RESOURCES value={resources}"); Feed($"tag=RESOURCES_USED value={used}");
            Feed($"tag=TEMP_RESOURCES value={temporary}"); Feed("definition_end");
            Engine.ObserveIdentity(new("本人#1000", new("1", "1"), "upgrade-fixture", [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "TB_BaconShop_HERO_01", "HERO", "PLAY");
            Feed("TAG_CHANGE Entity=10 tag=HEALTH value=30");
            Feed("TAG_CHANGE Entity=10 tag=PLAYER_ID value=1");
            Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=1");
            Card(20, "TB_BaconShopTechUp02_Button", "GAME_MODE_BUTTON", "PLAY");
            Feed($"TAG_CHANGE Entity=20 tag=COST value={cost}");
        }
        public void Feed(string text) => Raw("GameState.DebugPrintPower() - " + text);
        public void Raw(string text) => Engine.Feed(new("D 12:00:00.0000000 " + text,
            "upgrade-fixture", ++offset, DateTimeOffset.UtcNow));
        public void Card(int id, string cardId, string type, string zone, int owner = 1)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={cardId}");
            Feed($"tag=CARDTYPE value={type}"); Feed($"tag=CONTROLLER value={owner}");
            Feed($"tag=ZONE value={zone}"); Feed("definition_end");
        }
        public void Start() => Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
        public void Flush() => Engine.FlushRecruitmentObservation();
        public TavernUpgradeAffordability[] Facts => Sink.Events.Select(e => e.Data).OfType<TavernUpgradeAffordability>().ToArray();
        public void Offer(int id = 1)
        {
            Card(50, "BG30_Trinket_1st", "SPELL", "PLAY");
            Card(51, "BG36_MagicItem_309", "BATTLEGROUND_TRINKET", "SETASIDE");
            Raw($"GameState.DebugPrintEntityChoices() - id={id} Player=2 TaskList=0 ChoiceType=GENERAL CountMin=1 CountMax=1");
            Raw("GameState.DebugPrintEntityChoices() - Source=50");
            Raw("GameState.DebugPrintEntityChoices() - Entities[0]=51");
            Feed("packet_end");
        }
        public void Pick(int id = 1)
        {
            Raw($"GameState.DebugPrintEntitiesChosen() - id={id} Player=2 EntitiesCount=1");
            Raw("GameState.DebugPrintEntitiesChosen() - Entities[0]=51");
        }
    }

    // Opt-in real-log audit. Deliberately split the input at preparation,
    // resource and choice packets; retain only bounded decision evidence.
    public static void Audit(string path)
    {
        var sink = new AuditSink(); var engine = new CollectorEngine(sink); long offset = 0;
        foreach (var line in File.ReadLines(path))
        {
            if (line.Contains("GameState.DebugPrintPower()", StringComparison.Ordinal))
            {
                if (line.Contains("CREATE_GAME", StringComparison.Ordinal)) sink.Step = null;
                var step = System.Text.RegularExpressions.Regex.Match(line, @"Entity=GameEntity tag=STEP value=(\w+)");
                if (step.Success) sink.Step = step.Groups[1].Value;
            }
            engine.Feed(new(line, "upgrade-real-log-audit", ++offset, DateTimeOffset.UtcNow, true));
            if (line.Contains("GameState.DebugPrintPowerList()", StringComparison.Ordinal)
                || line.Contains("GameState.DebugPrintEntitiesChosen()", StringComparison.Ordinal)
                || line.Contains("GameState.DebugPrintPower()", StringComparison.Ordinal)
                    && (line.Contains("tag=STEP ", StringComparison.Ordinal)
                        || line.Contains("tag=TURN ", StringComparison.Ordinal)
                        || line.Contains("tag=RESOURCES", StringComparison.Ordinal)
                        || line.Contains("tag=TEMP_RESOURCES", StringComparison.Ordinal)))
                engine.FlushRecruitmentObservation();
        }
        engine.FinishInput();
        Require(sink.EarlyComplete == 0, "真实日志在MAIN_ACTION之前固定了可靠能力");
        Require(sink.Facts.Where(f => f.CanUpgrade != null).GroupBy(f => (f.Round, f.PlayerId)).All(g => g.Count() == 1),
            "同回合重复或改写了可靠能力");
        Console.WriteLine(CollectorJson.Serialize(new { lines = offset, rawLogsWritten = false, sink.EarlyComplete,
            observedRounds = sink.Facts.Select(f => f.Round).Distinct().Count(),
            reliableRounds = sink.Facts.Where(f => f.CanUpgrade != null).Select(f => f.Round).Distinct().Count(),
            completeRounds = sink.Facts.Where(f => f.Quality == "observed_complete").Select(f => f.Round).Distinct().Count(),
            maximumTierRounds = sink.Facts.Where(f => f.Quality == "observed_maximum_tier").Select(f => f.Round).Distinct().Count(),
            unknownObservations = sink.Facts.Count(f => f.CanUpgrade == null),
            rounds = sink.Facts.Select(f => new { f.Round, f.Trigger, f.Quality, f.CanUpgrade, f.TavernTier,
                f.MaximumTavernTier, f.UpgradeCost, f.AvailableCoins, f.Shortfall, f.BoardMinionCount, f.HandMinionCount,
                f.CoinSpellCount, f.BloodCoinSpellCount, f.CorruptedCoinSpellCount, f.Evidence }) }));
    }
    private sealed class AuditSink : IEventSink
    {
        public string? Step;
        public int EarlyComplete;
        public readonly List<TavernUpgradeAffordability> Facts = [];
        public void Write(CollectorEvent value)
        {
            if (value.Data is not TavernUpgradeAffordability fact) return;
            if (fact.CanUpgrade != null && Step != "MAIN_ACTION") EarlyComplete++;
            Facts.Add(fact);
        }
    }

    public static void Register(Action<string, Action> run)
    {
        run("招募准备和饰品连带选择跨批次时等待MAIN_ACTION，之后能力与本数固定", () =>
        {
            var f = new Fixture(resources: 3, cost: 7);
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STEP value=MAIN_NEXT"); f.Start(); f.Flush();
            Require(f.Facts.Length == 0, "TURN与下一准备包之间提前固定");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=5"); f.Flush();
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STEP value=MAIN_START_TRIGGERS"); f.Flush();
            Require(f.Facts.Length == 0, "饰品倒计时到达前提前固定");
            f.Offer(); f.Pick(); f.Flush();
            Require(f.Facts.Length == 0, "饰品选中后、奖励和连带选择前提前固定");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=3");
            f.Card(60, "BGS_004", "MINION", "HAND"); f.Flush();
            Require(f.Facts.Length == 0, "MAIN_START_TRIGGERS期间无block边界被误当稳定");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STEP value=MAIN_ACTION"); f.Flush();
            Require(f.Facts.Single() is { Trigger: "trinket_selection_completed", TavernTier: 1,
                AvailableCoins: 8, HandMinionCount: 1, Shortfall: -2, CanUpgrade: true }, "未使用饰品及连带效果结算后的状态");
            f.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=2");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=9"); f.Flush();
            Require(f.Facts.Length == 1 && f.Facts[0].TavernTier == 1, "后续收益或升级改写开始能力/本数");
        });
        run("明确观测酒馆本数上限才可无按钮判无法，六本与七本不硬编码且部分阵容不伪造完整", () =>
        {
            foreach (var tier in new[] { 6, 7 })
            {
                var f = new Fixture(resources: 99, cost: 0);
                f.Feed($"TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value={tier}");
                f.Feed($"TAG_CHANGE Entity=10 tag=BACON_MAX_PLAYER_TECH_LEVEL value={tier}");
                f.Feed("TAG_CHANGE Entity=20 tag=ZONE value=REMOVEDFROMGAME"); f.Start(); f.Flush();
                Require(f.Facts.Single() is { CanUpgrade: false, Quality: "observed_maximum_tier", UpgradeCost: null,
                    Shortfall: null, BoardComplete: true, HandComplete: true }
                    && f.Facts[0].TavernTier == tier && f.Facts[0].MaximumTavernTier == tier
                    && f.Facts[0].Evidence.Contains("maximum_tavern_tier_observed"), "明确本数上限未形成独立无法升本依据: " + CollectorJson.Serialize(f.Facts[0]));
            }
            foreach (var maximum in new int?[] { null, 0, 8 })
            {
                var f = new Fixture(); f.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=6");
                if (maximum != null) f.Feed($"TAG_CHANGE Entity=10 tag=BACON_MAX_PLAYER_TECH_LEVEL value={maximum}");
                f.Feed("TAG_CHANGE Entity=20 tag=ZONE value=REMOVEDFROMGAME"); f.Start(); f.Flush();
                Require(f.Facts.Single() is { CanUpgrade: null, MaximumTavernTier: null }, "缺按钮或非法上限猜成满本");
            }
            var gap = new Fixture(); gap.Feed("TAG_CHANGE Entity=10 tag=BACON_MAX_PLAYER_TECH_LEVEL value=1");
            gap.Start(); gap.Engine.NotifySourceGap("fixture_gap", "upgrade-fixture", DateTimeOffset.UtcNow); gap.Flush();
            Require(gap.Facts.Single() is { CanUpgrade: null, Quality: "partial" }, "满本分支忽略了快照缺口");
            var partial = new Fixture();
            partial.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=6");
            partial.Feed("TAG_CHANGE Entity=10 tag=BACON_MAX_PLAYER_TECH_LEVEL value=6");
            partial.Feed("TAG_CHANGE Entity=20 tag=ZONE value=REMOVEDFROMGAME");
            partial.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=-1");
            partial.Card(30, "", "MINION", "PLAY"); partial.Card(31, "", "MINION", "HAND");
            partial.Start(); partial.Flush();
            Require(partial.Facts.Single() is { CanUpgrade: false, Quality: "observed_maximum_tier", UpgradeCost: null,
                AvailableCoins: null, Shortfall: null, BoardComplete: false, HandComplete: false }
                && partial.Facts[0].Board.Count == 1 && partial.Facts[0].Hand.Count == 1
                && string.IsNullOrEmpty(partial.Facts[0].Board[0].CardId)
                && partial.Facts[0].Evidence.Contains("board_incomplete") && partial.Facts[0].Evidence.Contains("hand_incomplete"),
                "满本客观证明被不完整阵容/经济阻塞，或部分快照被伪造完整");
            var conflict = new Fixture(); conflict.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=6");
            conflict.Feed("TAG_CHANGE Entity=10 tag=BACON_MAX_PLAYER_TECH_LEVEL value=6");
            conflict.Feed("TAG_CHANGE Entity=2 tag=BACON_MAX_PLAYER_TECH_LEVEL value=7"); conflict.Start(); conflict.Flush();
            Require(conflict.Facts.Single() is { CanUpgrade: null, MaximumTavernTier: null }
                && conflict.Facts[0].Evidence.Contains("maximum_tavern_tier_conflicting"), "冲突上限被任取一个");
        });
        run("已选饰品和弃置候选的残留零倒计时不阻塞以后回合，新槽选择仍等待", () =>
        {
            var f = new Fixture(); f.Card(50, "BG30_Trinket_1st", "SPELL", "PLAY");
            f.Feed("TAG_CHANGE Entity=50 tag=BACON_TURNS_LEFT_TO_DISCOVER_TRINKET value=0");
            f.Start(); f.Flush(); Require(f.Facts.Length == 0, "到期槽未等待选择包");
            f.Offer(); f.Pick(); f.Flush(); Require(f.Facts.Length == 1, "已完成选择仍阻塞本回合");
            f.Card(70, "BG36_MagicItem_309", "BATTLEGROUND_TRINKET", "SETASIDE");
            f.Feed("TAG_CHANGE Entity=70 tag=BACON_TURNS_LEFT_TO_DISCOVER_TRINKET value=0");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); f.Flush();
            Require(f.Facts.Length == 2 && f.Facts.Last() is { Round: 2, Trigger: "round_start", CanUpgrade: false },
                "旧选择源/候选残留倒计时永久阻塞以后回合");
            f.Card(71, "BG30_Trinket_2nd", "SPELL", "PLAY");
            f.Feed("TAG_CHANGE Entity=71 tag=BACON_TURNS_LEFT_TO_DISCOVER_TRINKET value=0");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=4");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=5"); f.Flush();
            Require(f.Facts.Length == 2, "新的到期槽被旧选择完成状态跳过");
        });
        run("招募开始本数与战斗开始本数独立保存，明确升级变化不回填旧证据", () =>
        {
            var f = new Fixture(); f.Start(); f.Flush();
            f.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=2");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            var combat = f.Sink.Events.Select(e => e.Data).OfType<CombatStartProtection>().Single();
            Require(f.Facts.Single().TavernTier == 1 && combat.Players.Single(p => p.PlayerId == 1).TavernTier == 2,
                "开始本数或开战本数缺失");
            Require(f.Sink.Events.Any(e => e.Kind == "tavern_upgraded" && e.Data is RecruitmentAction { FromTier: 1, ToTier: 2 }),
                "明确本数变化未发升级事实");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            f.Feed("TAG_CHANGE Entity=10 tag=PLAYER_TECH_LEVEL value=3");
            Require(combat.Players.Single(p => p.PlayerId == 1).TavernTier == 2, "后来本数变化改写战斗开始证据");
        });
        run("升本估算正差额默认不能升本，零及负差额能升本，后续操作不重算边界", () =>
        {
            foreach (var (cost, expected, shortfall) in new[] { (5, false, 2), (3, true, 0), (1, true, -2) })
            {
                var f = new Fixture(cost: cost); f.Start();
                Require(f.Facts.Length == 0, "TURN单行尚未稳定就发结论");
                f.Flush();
                Require(f.Facts.Single() is { Quality: "observed_complete", BoardComplete: true, HandComplete: true }
                    && f.Facts[0].CanUpgrade == expected && f.Facts[0].Shortfall == shortfall, "正负边界估算错误");
                f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=20"); f.Flush(); f.Flush();
                Require(f.Facts.Length == 1 && f.Facts[0].AvailableCoins == 3, "回合内收益改写或重复回合开始结论");
            }
        });
        run("升本估算使用含临时金币的同一余额并接受负RESOURCES_USED，不把临时金币重复相加", () =>
        {
            var f = new Fixture(resources: 5, used: 4, temporary: 2, cost: 5); f.Start(); f.Flush();
            Require(f.Facts.Single() is { AvailableCoins: 3, Shortfall: 2, CanUpgrade: false }, "临时金币或消费余额计算错误");
            var negativeUsed = new Fixture(resources: 0, used: -2, temporary: 1, cost: 3); negativeUsed.Start(); negativeUsed.Flush();
            Require(negativeUsed.Facts.Single() is { AvailableCoins: 3, Shortfall: 0, CanUpgrade: true }, "负已用资源被丢弃");
            var invalid = new Fixture(resources: -1); invalid.Start(); invalid.Flush();
            Require(invalid.Facts.Single() is { AvailableCoins: null, Shortfall: null, CanUpgrade: null, Quality: "partial" }, "非法资源伪造了无法升本");
        });
        run("升本估算只数场上和手牌随从，金色与锁定各算一，原快照保留状态供裁判复核", () =>
        {
            var f = new Fixture(resources: 0, cost: 5);
            f.Card(30, "BGS_004", "MINION", "PLAY"); f.Feed("TAG_CHANGE Entity=30 tag=PREMIUM value=1");
            f.Feed("TAG_CHANGE Entity=30 tag=BACON_SELL_VALUE value=99");
            f.Card(31, "BGS_004", "4", "HAND"); f.Feed("TAG_CHANGE Entity=31 tag=2798 value=1");
            f.Card(32, "BGS_004", "MINION", "SETASIDE"); f.Card(33, "BGS_004", "MINION", "PLAY", owner: 9);
            f.Start(); f.Flush(); var fact = f.Facts.Single();
            Require(fact is { BoardMinionCount: 1, HandMinionCount: 1, Shortfall: 3, CanUpgrade: false }, "出售价格、金色或其他区域混入数量公式");
            Require(fact.Board.Single().Golden == true && fact.Hand.Single().KeywordFlags == "10000", "裁判快照丢失金色或手牌锁定");
            f.Feed("TAG_CHANGE Entity=31 tag=ZONE value=PLAY");
            Require(fact.Hand.Single().Zone == "HAND", "后来变化改写了裁判快照");
        });
        run("铸币法术精确卡ID与类型边界，血币一枚腐蚀币两枚，拒绝肖像附魔及相似前缀", () =>
        {
            var f = new Fixture(resources: 0, cost: 6);
            f.Card(30, "TB_BaconShop_HP_008a", "SPELL", "HAND");
            f.Card(31, "BG28_810", "42", "HAND");
            f.Card(32, "BG28_571", "BATTLEGROUND_SPELL", "HAND");
            f.Card(33, "BG36_303", "5", "HAND");
            f.Feed("TAG_CHANGE Entity=33 tag=UNPLAYABLE_VISUALS value=1");
            f.Card(34, "BG36_303e", "SPELL", "HAND");
            f.Card(35, "BG36_MagicItem_400", "SPELL", "HAND");
            f.Card(36, "BGS_Treasures_014", "SPELL", "HAND");
            f.Card(37, "GAME_005", "SPELL", "HAND");
            f.Card(38, "BG36_303", "MINION", "HAND");
            f.Start(); f.Flush();
            Require(f.Facts.Single() is { CoinSpellCount: 2, BloodCoinSpellCount: 1, CorruptedCoinSpellCount: 1,
                HandMinionCount: 1, Shortfall: 0, CanUpgrade: true }, "法术计数或两倍腐蚀币错误");
        });
        run("饰品到期与选择包阻塞升本计算，选完后的金币和新增手牌进入同一稳定快照", () =>
        {
            var f = new Fixture(resources: 3, cost: 7);
            f.Card(50, "BG30_Trinket_1st", "SPELL", "PLAY");
            f.Feed("TAG_CHANGE Entity=50 tag=BACON_TURNS_LEFT_TO_DISCOVER_TRINKET value=0");
            f.Start(); f.Flush(); Require(f.Facts.Length == 0, "饰品包到达前就给出结论");
            f.Offer(); f.Flush(); Require(f.Facts.Length == 0, "饰品候选未选完就给出结论");
            f.Raw("GameState.DebugPrintEntitiesChosen() - id=1 Player=2 EntitiesCount=1");
            f.Flush(); Require(f.Facts.Length == 0, "残缺选择包被当作完成");
            f.Raw("GameState.DebugPrintEntitiesChosen() - Entities[0]=51");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=2");
            f.Card(60, "BG36_303", "BATTLEGROUND_SPELL", "HAND");
            f.Card(61, "BGS_004", "MINION", "HAND"); f.Flush();
            Require(f.Facts.Single() is { Trigger: "trinket_selection_completed", AvailableCoins: 1,
                HandMinionCount: 1, CorruptedCoinSpellCount: 1, Shortfall: 3, CanUpgrade: false }, "没有在饰品结算后重新取金币/手牌");
            f.Flush(); Require(f.Facts.Length == 1, "重复flush重复结论");
        });
        run("回合切换等待资源重置，缺口隐藏手牌及缺少实际升级费只给未知", () =>
        {
            var f = new Fixture(resources: 5, used: 2, temporary: 2); f.Start(); f.Flush();
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3"); f.Flush();
            Require(f.Facts.Last().CanUpgrade == null && f.Facts.Last().Evidence.Contains("round_resource_reset_pending"), "沿用上回合未重置资源给出结论");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=0");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=0"); f.Flush();
            Require(f.Facts.Last() is { Round: 2, CanUpgrade: true }, "重置后无法恢复完整结论");
            var hidden = new Fixture(); hidden.Card(30, "", "MINION", "HAND"); hidden.Start(); hidden.Flush();
            Require(hidden.Facts.Single() is { CanUpgrade: null, HandComplete: false } && hidden.Facts[0].Hand.Count == 1, "隐藏手牌被漏掉并宣称完整");
            var noCost = new Fixture(); noCost.Feed("TAG_CHANGE Entity=20 tag=COST value=bad"); noCost.Start(); noCost.Flush();
            Require(noCost.Facts.Single() is { CanUpgrade: null, UpgradeCost: null }, "缺失升级费套用静态费用");
            using var unknownJson = System.Text.Json.JsonDocument.Parse(CollectorJson.Serialize(noCost.Facts.Single()));
            Require(unknownJson.RootElement.GetProperty("canUpgrade").ValueKind == System.Text.Json.JsonValueKind.Null,
                "未知能力序列化时丢失显式三态");
            var gap = new Fixture(); gap.Start(); gap.Engine.NotifySourceGap("fixture_gap", "upgrade-fixture", DateTimeOffset.UtcNow); gap.Flush();
            Require(gap.Facts.Single() is { CanUpgrade: null, BoardComplete: false, HandComplete: false }, "日志缺口冒充完整快照");
        });
        run("未赶上回合开始和选择完成前已操作都不能以稍后状态补造可靠结论", () =>
        {
            var mid = new Fixture(); mid.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=5"); mid.Flush();
            Require(mid.Facts.Single() is { CanUpgrade: null, Quality: "partial" }, "跳回合被当作观察到回合开始");
            var f = new Fixture(); f.Start(); f.Offer();
            f.Feed("BLOCK_START BlockType=PLAY Entity=20 EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
            f.Feed("BLOCK_END"); f.Pick(); f.Flush();
            Require(f.Facts.Length == 0, "玩家已操作后才选择的状态补造回合开始事实");
            var before = new Fixture(); before.Start();
            before.Feed("BLOCK_START BlockType=PLAY Entity=20 EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
            before.Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=3"); before.Feed("BLOCK_END"); before.Flush();
            Require(before.Facts.Single() is { AvailableCoins: 3, Shortfall: 2 }, "首个操作消费覆盖了回合开始余额");
        });
        run("长开GameEntity根PLAY可在稳定批边界取证，嵌套效果未闭合时继续等待", () =>
        {
            var f = new Fixture(resources: 3, cost: 5);
            f.Feed("BLOCK_START BlockType=PLAY Entity=GameEntity EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
            f.Start();
            f.Feed("BLOCK_START BlockType=TRIGGER Entity=10 EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=2"); f.Flush();
            Require(f.Facts.Length == 0, "嵌套效果未结束就发布暂态金币");
            f.Feed("BLOCK_END"); f.Flush();
            Require(f.Facts.Single() is { CanUpgrade: true, AvailableCoins: 5, Shortfall: 0 }, "长开系统根PLAY阻塞整个招募阶段");
            f.Feed("BLOCK_END"); f.Flush(); Require(f.Facts.Length == 1, "系统根关闭重复结论");
        });
    }
}
