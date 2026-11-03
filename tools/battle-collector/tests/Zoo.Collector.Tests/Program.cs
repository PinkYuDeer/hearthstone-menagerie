using System.Text;
using Zoo.Collector.Core;

if (args is ["--check-coin-cap"])
{
    CoinCapChecks.Register((name, check) => { check(); Console.WriteLine("PASS " + name); });
    Console.WriteLine("6/6 coin cap checks passed.");
    return 0;
}

if (args.Length == 2 && args[0] == "--audit-selection")
{
    SelectionReplayChecks.Audit(args[1]);
    return 0;
}

if (args.Length == 2 && args[0] == "--audit-zone-accounts")
{
    ZoneLobbyAccountsChecks.Audit(args[1]);
    return 0;
}

if (args.Length == 2 && args[0] == "--audit-recruitment")
{
    RecruitmentCounterAudit.Run(args[1]);
    return 0;
}

if (args.Length == 2 && args[0] == "--audit-players")
{
    RealPlayerAudit.Run(args[1]);
    return 0;
}

if (args.Length == 2 && args[0] == "--audit-loadouts")
{
    PlayerLoadoutChecks.Audit(args[1]);
    return 0;
}

if (args.Length == 2 && args[0] == "--audit-economy")
{
    RealEconomyAudit.Run(args[1]);
    return 0;
}

if (args.Length == 2 && args[0] == "--audit-upgrade-affordability")
{
    TavernUpgradeAffordabilityChecks.Audit(args[1]);
    return 0;
}

if (args.Length == 2 && args[0] == "--write-trinket-fixture")
{
    File.WriteAllLines(args[1], TrinketTraceChecks.Fixture(), new UTF8Encoding(false));
    return 0;
}

if (args.Length == 2 && args[0] == "--write-unused-fixture")
{
    File.WriteAllLines(args[1], UnusedLogChecks.Fixture().Select(UnusedLogChecks.FormatLine), new UTF8Encoding(false));
    return 0;
}

if (args.Length == 2 && args[0] == "--write-origin-fixture")
{
    File.WriteAllLines(args[1], OriginChecks.Fixture(), new UTF8Encoding(false));
    return 0;
}

if (args.Length == 2 && args[0] == "--write-detailed-process-fixture")
{
    File.WriteAllLines(args[1], DetailedProcessChecks.Fixture(), new UTF8Encoding(false));
    return 0;
}

if (args.Length == 2 && args[0] == "--write-recruitment-fixture")
{
    RecruitmentTraceChecks.WriteFixture(args[1]);
    return 0;
}
if (args.Length == 2 && args[0] == "--write-live-trace-fixture")
{
    RecruitmentTraceChecks.WriteLiveFixture(args[1]);
    return 0;
}

if (PartyRosterClientChecks.TryRunFakeBridge(args)) return 0;
if (args.Length is 2 or 4 && args[0] == "--library-dir")
{
    Console.OutputEncoding = new UTF8Encoding(false);
    Console.WriteLine(CollectorJson.Serialize(new IdentityObservation("同名#1111",
        new AccountKey("18446744073709551600", "9007199254740993"), "fixture-game",
        [new LobbyParticipant(1, "同名", new AccountKey("18446744073709551600", "9007199254740993"), null)],
        "protocol-test", DateTimeOffset.UtcNow)));
    return 0;
}
var failures = new List<string>();
GameStateChecks.Run((ok, message) => { if (!ok) failures.Add(message); });
var checks = 0;
SessionContextChecks.Register(Run);
ShopActionParserChecks.Register(Run);
ShopSnapshotExtractorChecks.Register(Run);
RecruitmentTraceChecks.Register(Run);
DarkGiftChecks.Register(Run);
RecruitmentCounterChecks.Register(Run);
TrinketTraceChecks.Register(Run);
HeroCleanupChecks.Register(Run);
EventDetailChecks.Register(Run);
UsefulLogObservationChecks.Register(Run);
DetailedProcessChecks.Register(Run);
OriginChecks.Register(Run);
UnusedLogChecks.Register(Run);
SparseDefinitionChecks.Register(Run);
ObjectiveProgressChecks.Register(Run);
PowerMetadataChecks.Register(Run);
GeneratedRegexChecks.Register(Run);
LogFieldCatalogChecks.Register(Run);
ExtendedObservationChecks.Register(Run);
IdentityMetadataChecks.Register(Run);
PowerIdentityChecks.Register(Run);
PublicCombatHistoryChecks.Register(Run);
PublicCombatMemoryChecks.Register(Run);
NativeWarbandSummaryChecks.Register(Run);
ZoneLobbyAccountsChecks.Register(Run);
BattlestreamClassificationChecks.Register(Run);
ParserCompatibilityChecks.Register(Run);
EventSemanticsChecks.Register(Run);
SemanticFactChecks.Register(Run);
CoinCapChecks.Register(Run);
EliminationEvidenceChecks.Register(Run);
LocalConcessionChecks.Register(Run);
CombatPairingChecks.Register(Run);
PlayerLoadoutChecks.Register(Run);
HeroCombatSettlementChecks.Register(Run);
GrowthCounterChecks.Register(Run);
EntityKeywordChecks.Register(Run);
HandLockChecks.Register(Run);
HeroSelectionChecks.Register(Run);
QuestChecks.Register(Run);
TavernUpgradeAffordabilityChecks.Register(Run);
Run("回放状态增量、序列去重和JSON协议可还原实体", ReplayStateChecks.VerifyBasics);
Run("变形更新卡名，隐藏后属性变化不会泄漏旧卡牌可见值", () =>
{
    var engine = NewEngine(out var sink);
    Feed(engine, "CREATE_GAME");
    Feed(engine, "FULL_ENTITY - Creating ID=500 CardID=BGS_004");
    Feed(engine, "tag=CARDTYPE value=MINION");
    Feed(engine, "CHANGE_ENTITY - Updating Entity=[entityName=愤怒编织者 id=500 zone=PLAY zonePos=1 cardId=BGS_004 player=1] CardID=BG32_236");
    var replay = new ReplayState();
    foreach (var value in sink.Events) replay.Apply(value);
    Equal("夺金健将", replay.GetEntities().Single(e => e.EntityId == 500).Name);
    Feed(engine, "HIDE_ENTITY - Entity=500 tag=ZONE value=HAND");
    Feed(engine, "TAG_CHANGE Entity=500 tag=ZONE_POSITION value=2");
    foreach (var value in sink.Events) replay.Apply(value);
    Equal<string?>(null, replay.GetEntities().Single(e => e.EntityId == 500).CardId);
});
Run("真实战斗增量可还原攻击目标、破盾、死亡与复生", () =>
{
    var engine = NewEngine(out var sink);
    Feed(engine, "CREATE_GAME"); Feed(engine, "GameEntity EntityID=22");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=2");
    foreach (var line in ReadFixture("replay-battle.powerlog")) engine.Feed(line);
    var replay = new ReplayState();
    foreach (var value in sink.Events) replay.Apply(value);
    var entities = replay.GetEntities();
    Equal("0", entities.Single(e => e.EntityId == 429).Tags["DIVINE_SHIELD"]);
    Equal("GRAVEYARD", entities.Single(e => e.EntityId == 655).Zone);
    Equal(1, entities.Single(e => e.EntityId == 680).Health);
    Equal("655", entities.Single(e => e.EntityId == 680).Tags["CREATOR"]);
    True(sink.Events.Any(e => e.Data is ReplayAttack { AttackerEntityId: 429, DefenderEntityId: 655 }), "缺少实际攻击目标");
});
Run("真实刷新结束时保留商店随从与酒馆法术，不截取初始空店", () =>
{
    var engine = NewEngine(out var sink);
    Feed(engine, "CREATE_GAME"); Feed(engine, "GameEntity EntityID=1");
    Feed(engine, "Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
    Feed(engine, "Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]");
    Feed(engine, "tag=BACON_DUMMY_PLAYER value=1");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=11");
    foreach (var line in ReadFixture("real-shop-refresh.powerlog")) engine.Feed(line);
    var shop = engine.GetStatus().LastShop ?? throw new Exception("缺少稳定商店快照");
    Equal(5, shop.Offers.Count); Equal("BG36_624", shop.Offers.Last().CardId);
    Equal("BATTLEGROUND_SPELL", shop.Offers.Last().CardType);
    Equal("outer_block_end", shop.Trigger);
    var replay = new ReplayState();
    foreach (var value in sink.Events) replay.Apply(value);
    Equal("BG36_624", replay.GetEntities().Single(e => e.EntityId == 3520).CardId);
});
Run("真实重连英雄名不会覆盖已读取的玩家昵称", () =>
{
    var engine = NewEngine(out _);
    Feed(engine, "CREATE_GAME"); AddLobbyHeroes(engine);
    Feed(engine, "TAG_CHANGE Entity=真实玩家#1234 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=5");
    Feed(engine, "FULL_ENTITY - Creating ID=500 CardID=BG31_HERO_003");
    Feed(engine, "tag=CARDTYPE value=HERO");
    var heroName = CardNameCatalog.Resolve("BG31_HERO_003") ?? throw new Exception("缺少测试英雄名称");
    Feed(engine, $"TAG_CHANGE Entity={heroName} tag=BACON_CURRENT_COMBAT_PLAYER_ID value=5");
    Equal("真实玩家#1234", engine.GetStatus().Players.Single(p => p.PlayerId == 5).Name);
});
Run("招募操作进入持久事件；明确PLAY之外不猜测出售", () =>
{
    var engine = NewEngine(out var sink);
    Feed(engine, "CREATE_GAME");
    Feed(engine, "FULL_ENTITY - Creating ID=20 CardID=TB_BaconShop_DragSell");
    Feed(engine, "tag=CONTROLLER value=1");
    Feed(engine, "FULL_ENTITY - Creating ID=30 CardID=BGS_004");
    Feed(engine, "tag=CARDTYPE value=MINION");
    Feed(engine, "tag=CONTROLLER value=1");
    var sell = "BLOCK_START BlockType=PLAY Entity=[entityName=出售 id=20 zone=PLAY zonePos=0 cardId=TB_BaconShop_DragSell player=1] EffectCardId= EffectIndex=0 Target=[entityName=愤怒编织者 id=30 zone=PLAY zonePos=1 cardId=BGS_004 player=1] SubOption=-1";
    Feed(engine, sell);
    Feed(engine, "BLOCK_END");
    Feed(engine, sell.Replace("BlockType=PLAY", "BlockType=POWER"));
    Feed(engine, "BLOCK_END");
    var action = (RecruitmentAction)sink.Events.Single(e => e.Kind == "shop_action").Data;
    Equal(1, action.PlayerId); Equal("愤怒编织者", action.TargetName);
    Equal(30, action.TargetEntityId); Equal("play_record", action.Observation);
});
Run("升本确认只用已知英雄动态增加，初始化和战斗复制不算升级", () =>
{
    var engine = NewEngine(out var sink);
    Feed(engine, "CREATE_GAME"); Feed(engine, "GameEntity EntityID=1");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Feed(engine, "FULL_ENTITY - Creating ID=40 CardID=HERO_1");
    Feed(engine, "tag=CARDTYPE value=HERO"); Feed(engine, "tag=PLAYER_ID value=1");
    Feed(engine, "tag=PLAYER_TECH_LEVEL value=1");
    Equal(0, sink.Events.Count(e => e.Kind == "tavern_upgraded"));
    Feed(engine, "TAG_CHANGE Entity=40 tag=PLAYER_TECH_LEVEL value=2");
    var action = (RecruitmentAction)sink.Events.Single(e => e.Kind == "tavern_upgraded").Data;
    Equal(1, action.FromTier); Equal(2, action.ToTier);
    Feed(engine, "FULL_ENTITY - Creating ID=41 CardID=HERO_1");
    Feed(engine, "tag=CARDTYPE value=HERO"); Feed(engine, "tag=PLAYER_ID value=1");
    Feed(engine, "tag=PLAYER_TECH_LEVEL value=2");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=2");
    Feed(engine, "TAG_CHANGE Entity=41 tag=PLAYER_TECH_LEVEL value=3");
    Equal(1, sink.Events.Count(e => e.Kind == "tavern_upgraded"));
});
Run("TURN 1/2 属于同一回合；TURN 3 属于第二回合", () =>
{
    var engine = NewEngine(out _);
    Feed(engine, "CREATE_GAME");
    Feed(engine, "GameEntity EntityID=1");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Equal(1, engine.GetStatus().Round);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=2");
    Equal(1, engine.GetStatus().Round);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=3");
    Equal(2, engine.GetStatus().Round);
});
Run("精确大整数 AccountId 映射身份；同名玩家不会混淆", () =>
{
    var engine = Load("armor-combat.powerlog", out _);
    var status = engine.GetStatus();
    Equal(1, status.LocalPlayerId);
    Equal("9007199254740993", status.Players.Single(p => p.PlayerId == 1).Account?.Lo);
    Equal("9007199254740994", status.Players.Single(p => p.PlayerId == 2).Account?.Lo);
    Equal("18446744073709551600", status.Players.Single(p => p.PlayerId == 1).Account?.Hi);
    Equal("同名#1111", status.Players.Single(p => p.PlayerId == 1).Name);
});
Run("3533 准备完成记录阵容，后续增益不改变已保存快照", () =>
{
    var status = Load("armor-combat.powerlog", out _).GetStatus();
    var battle = status.LastBattle ?? throw new Exception("缺少战斗快照");
    Equal(1, battle.Round);
    Equal(2, battle.OpponentPlayerId);
    Equal(1, battle.FriendlyBoard.Count);
    Equal(1, battle.OpponentBoard.Count);
    Equal(3, battle.FriendlyBoard.Single().Attack);
    Equal(4, battle.FriendlyBoard.Single().Health);
    Equal("TB_BaconShop_HERO_01", battle.Players.Single(p => p.PlayerId == 1).HeroCardId);
    Equal("TB_BaconShop_HERO_02", battle.Players.Single(p => p.PlayerId == 2).HeroCardId);
});
Run("英雄结算区分护甲和血量；招募自伤不计入战斗", () =>
{
    var status = Load("armor-combat.powerlog", out _).GetStatus();
    var combat = status.LastCombat ?? throw new Exception("缺少战斗结算");
    Equal(1, combat.Round);
    Equal(4, combat.AttackerEntityId);
    Equal(5, combat.DefenderEntityId);
    Equal(9, combat.DamageApplied);
    Equal(4, combat.HealthLost);
    Equal(5, combat.ArmorLost);
    Equal(15, combat.DamageCap);
    Equal(38, status.Players.Single(p => p.PlayerId == 1).Health);
    Equal(36, status.Players.Single(p => p.PlayerId == 2).Health);
    Equal(false, status.Active);
});
Run("重复 source/offset 不重复记录事件", () =>
{
    var engine = Load("armor-combat.powerlog", out var sink);
    var count = sink.Events.Count;
    foreach (var line in ReadFixture("armor-combat.powerlog")) engine.Feed(line);
    Equal(count, sink.Events.Count);
    Equal(count, sink.Events.Select(e => e.EventId).Distinct().Count());
});
Run("没有英雄结算的战斗保留未知结果", () =>
{
    var engine = Load("unknown-combat.powerlog", out _);
    var combat = engine.GetStatus().LastCombat ?? throw new Exception("缺少未知结果记录");
    Equal("unknown", combat.Outcome);
    Equal<int?>(null, combat.DamageApplied);
});
Run("日志中断记录诊断信息", () =>
{
    var engine = Load("unknown-combat.powerlog", out _);
    var before = engine.GetStatus().Diagnostics.Count;
    engine.NotifySourceGap("test truncation", "fixture", DateTimeOffset.UtcNow);
    True(engine.GetStatus().Diagnostics.Count > before, "中断应保留诊断");
});
Run("仅有日志玩家账号，不擅自认定本机玩家", () =>
{
    var engine = NewEngine(out _);
    foreach (var line in ReadFixture("armor-combat.powerlog")) engine.Feed(line);
    Equal<int?>(null, engine.GetStatus().LocalPlayerId);
});
Run("伤害上限下保留攻击值20与实际承伤15", () =>
{
    var engine = NewEngine(out _);
    var lines = ReadFixture("armor-combat.powerlog").ToArray();
    engine.Feed(lines[0]);
    engine.ObserveIdentity(new IdentityObservation("同名#1111", new AccountKey("18446744073709551600", "9007199254740993"),
        "fixture-cap", [], "fixture", DateTimeOffset.UtcNow));
    foreach (var line in lines.Skip(1)) engine.Feed(line with { Text = line.Text.Replace("tag=ATK value=9", "tag=ATK value=20")
        .Replace("tag=DAMAGE value=4", "tag=DAMAGE value=10") });
    engine.FinishInput();
    var combat = engine.GetStatus().LastCombat ?? throw new Exception("缺少伤害结算");
    Equal(20, combat.AttackValue);
    Equal(15, combat.DamageApplied);
    Equal(10, combat.HealthLost);
    Equal(5, combat.ArmorLost);
});
Run("CREATE_GAME 和 TURN=0 不误报重连", () =>
{
    var engine = NewEngine(out _);
    Feed(engine, "CREATE_GAME");
    Feed(engine, "GameEntity EntityID=1");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=0");
    Equal(0, engine.GetStatus().ReconnectCount);
    Equal(0, engine.GetStatus().Round);
});
Run("中途读取缺少 CREATE_GAME 应标记历史缺口", () =>
{
    var engine = NewEngine(out var sink);
    foreach (var line in ReadFixture("unknown-combat.powerlog").Skip(1)) engine.Feed(line);
    True(engine.GetStatus().Diagnostics.Contains("started_mid_log"), "中途开始应标记缺口");
    True(sink.Events.Any(e => e.Kind == "coverage_gap"), "需要coverage_gap事件");
});
Run("其他玩家投降不直接结束本局采集", () =>
{
    var engine = Load("unknown-combat.powerlog", out _);
    Feed(engine, "TAG_CHANGE Entity=[entityName=Player id=3 zone=PLAY zonePos=0 cardId= player=2] tag=PLAYSTATE value=CONCEDED");
    Equal(true, engine.GetStatus().Active);
});
Run("新 CREATE_GAME 建立新会话并清除旧阵容结算", () =>
{
    var engine = Load("armor-combat.powerlog", out _);
    var session = engine.GetStatus().SessionId;
    Feed(engine, "CREATE_GAME");
    var status = engine.GetStatus();
    True(session != status.SessionId, "新局应使用独立sessionId");
    Equal(0, status.Players.Count);
    Equal<BattleSnapshot?>(null, status.LastBattle);
    Equal<CombatSummary?>(null, status.LastCombat);
});
Run("PowerTaskList 重复历史不重复驱动战斗事件", () =>
{
    var engine = NewEngine(out var sink);
    var fixture = ReadFixture("armor-combat.powerlog").ToArray();
    engine.Feed(fixture[0]);
    engine.ObserveIdentity(new IdentityObservation("同名#1111", new AccountKey("18446744073709551600", "9007199254740993"),
        "fixture-duplicates", [], "fixture", DateTimeOffset.UtcNow));
    foreach (var line in fixture.Skip(1))
    {
        engine.Feed(line);
        engine.Feed(line with { Text = line.Text.Replace("GameState.DebugPrintPower()", "PowerTaskList.DebugDump()"), SourceId = "duplicate-stream" });
    }
    Equal(1, sink.Events.Count(e => e.Kind == "combat_result"));
    Equal(1, sink.Events.Count(e => e.Kind == "board_snapshot"));
});
Run("招募阶段假战斗标志和英雄攻击不记录战斗", () =>
{
    var engine = NewEngine(out var sink);
    var fixture = ReadFixture("armor-combat.powerlog").ToArray();
    engine.Feed(fixture[0]);
    engine.ObserveIdentity(new IdentityObservation("同名#1111", new AccountKey("18446744073709551600", "9007199254740993"),
        "fixture-recruit", [], "fixture", DateTimeOffset.UtcNow));
    foreach (var line in fixture.Skip(1).TakeWhile(l => !l.Text.Contains("tag=TURN value=2"))) engine.Feed(line);
    Feed(engine, "TAG_CHANGE Entity=[entityName=Player id=2 zone=PLAY zonePos=0 cardId= player=1] tag=2022 value=0");
    Feed(engine, "TAG_CHANGE Entity=[entityName=Player id=2 zone=PLAY zonePos=0 cardId= player=1] tag=3533 value=1");
    Feed(engine, "TAG_CHANGE Entity=[entityName=Player id=2 zone=PLAY zonePos=0 cardId= player=1] tag=3533 value=0");
    Feed(engine, "BLOCK_START BlockType=ATTACK Entity=[entityName=英雄一 id=4 zone=PLAY zonePos=0 cardId=TB_BaconShop_HERO_01 player=1] EffectCardId= EffectIndex=0 Target=[entityName=英雄二 id=5 zone=PLAY zonePos=0 cardId=TB_BaconShop_HERO_02 player=2] SubOption=-1");
    Feed(engine, "TAG_CHANGE Entity=[entityName=英雄二 id=5 zone=PLAY zonePos=0 cardId=TB_BaconShop_HERO_02 player=2] tag=DAMAGE value=4");
    Feed(engine, "BLOCK_END");
    engine.FinishInput();
    Equal("recruit", engine.GetStatus().Phase);
    Equal<BattleSnapshot?>(null, engine.GetStatus().LastBattle);
    Equal<CombatSummary?>(null, engine.GetStatus().LastCombat);
    Equal(0, sink.Events.Count(e => e.Kind is "combat_started" or "combat_result" or "board_snapshot"));
});
Run("身份桥暂时失败保留此前精确验证的账号身份", () =>
{
    var engine = Load("armor-combat.powerlog", out _);
    engine.ObserveIdentity(new IdentityObservation(null, null, null, [], "windows_hearthmirror_bridge",
        DateTimeOffset.UtcNow, "bridge_timeout"));
    var status = engine.GetStatus();
    Equal(1, status.LocalPlayerId);
    Equal("同名#1111", status.BattleTag);
    Equal("18446744073709551600", status.Players.Single(p => p.PlayerId == 1).Account?.Hi);
    Equal("9007199254740993", status.Players.Single(p => p.PlayerId == 1).Account?.Lo);
    True(status.Diagnostics.Contains("bridge_timeout"), "临时失败仍应保存诊断");
});
Run("用户明确选择另一个完整BattleTag替换旧账号绑定，桥失败不抹除选择", () =>
{
    var engine = Load("armor-combat.powerlog", out _);
    Equal(1, engine.GetStatus().LocalPlayerId);
    engine.ObserveIdentity(new IdentityObservation("同名#2222", null, null, [], "manual_battletag", DateTimeOffset.UtcNow));
    Equal(2, engine.GetStatus().LocalPlayerId);
    Equal("同名#2222", engine.GetStatus().BattleTag);
    engine.ObserveIdentity(new IdentityObservation(null, null, null, [], "windows_hearthmirror_bridge", DateTimeOffset.UtcNow, "bridge_timeout"));
    Equal(2, engine.GetStatus().LocalPlayerId);
    Equal("同名#2222", engine.GetStatus().BattleTag);
});
Run("手动完整 BattleTag 唯一匹配可展示阵容并标记人工绑定", () =>
{
    var engine = NewEngine(out _);
    var lines = ReadFixture("armor-combat.powerlog").ToArray();
    engine.Feed(lines[0]);
    engine.ObserveIdentity(new IdentityObservation("同名#1111", null, null, [], "manual", DateTimeOffset.UtcNow));
    foreach (var line in lines.Skip(1)) engine.Feed(line);
    engine.FinishInput();
    var status = engine.GetStatus();
    Equal(1, status.LocalPlayerId);
    var board = status.LastBattle ?? throw new Exception("缺少人工绑定阵容");
    Equal("manual_identity_binding", board.Quality);
    Equal(3, board.FriendlyBoard.Single().Attack);
    Equal(4, board.FriendlyBoard.Single().Health);
    True(status.LastCombat?.Issues.Contains("manual_identity_binding") == true, "结算应注明人工绑定");
});
Run("缺少后缀、不一致或重复 BattleTag 不人工匹配身份", () =>
{
    foreach (var tag in new[] { "同名", "同名#9999", "同名#1111" })
    {
        var engine = NewEngine(out _);
        var lines = ReadFixture("armor-combat.powerlog").ToArray();
        engine.Feed(lines[0]);
        engine.ObserveIdentity(new IdentityObservation(tag, null, null, [], "manual", DateTimeOffset.UtcNow));
        foreach (var line in lines.Skip(1)) engine.Feed(tag == "同名#1111"
            ? line with { Text = line.Text.Replace("PlayerName=同名#2222", "PlayerName=同名#1111") } : line);
        engine.FinishInput();
        Equal<int?>(null, engine.GetStatus().LocalPlayerId);
        Equal(0, engine.GetStatus().LastBattle?.FriendlyBoard.Count ?? -1);
    }
});
Run("真实酒馆日志：商店控制器不是玩家，英雄PLAYER_ID建立完整玩家列表", () =>
{
    var engine = LoadLiveController(out _);
    var status = engine.GetStatus();
    Equal(3, status.Round);
    Equal(2, status.Players.Count);
    True(status.Players.All(p => p.PlayerId != 16 && p.HeroCardId?.StartsWith("TB_BaconShopBob") != true), "旅店老板不能显示为参赛者");
    Equal(174, status.Players.Single(p => p.PlayerId == 4).HeroEntityId);
    Equal("TB_BaconShop_HERO_72", status.Players.Single(p => p.PlayerId == 4).HeroCardId);
});
Run("明确BG商店模板默认读取本机日志身份并注明来源", () =>
{
    var engine = NewEngine(out var sink);
    foreach (var line in ReadFixture("live-bg-controller.powerlog")) engine.Feed(line);
    engine.FinishInput();
    var status = engine.GetStatus();
    Equal(8, status.LocalPlayerId);
    Equal("本机#1000", status.BattleTag);
    Equal("log_local_binding", status.LastBattle?.Quality);
    True(status.LastCombat?.Issues.Contains("log_local_binding") == true, "应标明日志视角身份");
    True(sink.Events.Any(e => e.Kind == "identity_observed" && e.Data is IdentityObservation { Source: "battlegrounds_log_local" }), "应记录身份来源");
});
Run("观战标记出现在CREATE_GAME之前，观看玩家与本人身份评分分别保留", () =>
{
    var engine = NewEngine(out var sink);
    engine.ObserveIdentity(new("观战者#7777", new("9", "7"), null, [], "windows_hearthmirror_bridge",
        DateTimeOffset.UtcNow, Rating: new(6000, 7000)));
    Feed(engine, "Begin Spectating");
    foreach (var line in ReadFixture("live-bg-controller.powerlog")) engine.Feed(line);
    engine.FinishInput();
    var status = engine.GetStatus();
    Equal(true, status.Perspective?.IsSpectating);
    Equal(8, status.Perspective?.WatchedPlayerId);
    Equal("本机#1000", status.Perspective?.WatchedPlayerName);
    Equal(new AccountKey("1", "8"), status.Perspective?.WatchedAccount);
    Equal("观战者#7777", status.BattleTag);
    Equal(6000, status.Rating?.Solo);
    Equal(7000, status.Rating?.Duos);
    Equal(8, status.LastBattle?.LocalPlayerId);
    Equal(1, status.LastBattle?.FriendlyBoard.Count);
    Equal("spectator_log_perspective", status.LastBattle?.Quality);
    Equal("本机#1000", status.LastBattle?.Perspective?.WatchedPlayerName);
    Equal(true, status.LastCombat?.Perspective?.IsSpectating);
    True(!sink.Events.Any(e => e.Kind == "identity_observed" && e.Data is IdentityObservation
        { Source: "battlegrounds_log_local" }), "被观看玩家不能被登记成观战者身份");
});
Run("内存观战标记补充观看人，空读取不会抹除，结束观战清除当前视角", () =>
{
    var engine = NewEngine(out _);
    engine.ObserveIdentity(new("观战者#7777", new("9", "7"), null, [], "windows_hearthmirror_bridge", DateTimeOffset.UtcNow));
    foreach (var line in ReadFixture("live-bg-controller.powerlog")) engine.Feed(line with { Historical = false });
    Equal<int?>(null, engine.GetStatus().LocalPlayerId);
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, IsSpectating: true));
    Equal("本机#1000", engine.GetStatus().Perspective?.WatchedPlayerName);
    Equal(8, engine.GetStatus().LocalPlayerId);
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, "reader_failed"));
    Equal(true, engine.GetStatus().Perspective?.IsSpectating);
    Equal("观战者#7777", engine.GetStatus().BattleTag);
    Feed(engine, "End Spectator");
    Equal(false, engine.GetStatus().Perspective?.IsSpectating);
    Equal<string?>(null, engine.GetStatus().Perspective?.WatchedPlayerName);
    Equal<int?>(null, engine.GetStatus().LocalPlayerId);
    Equal(false, engine.GetStatus().Active);
});
Run("当前内存观战状态不会污染历史日志，历史观战标记也不被内存false覆盖", () =>
{
    var engine = NewEngine(out _);
    engine.ObserveIdentity(new("观战者#7777", new("9", "7"), null, [], "windows_hearthmirror_bridge",
        DateTimeOffset.UtcNow, IsSpectating: true));
    foreach (var line in ReadFixture("live-bg-controller.powerlog")) engine.Feed(line);
    Equal<bool?>(null, engine.GetStatus().Perspective?.IsSpectating);
    Equal<int?>(null, engine.GetStatus().LocalPlayerId);
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, IsSpectating: true));
    Equal<bool?>(null, engine.GetStatus().Perspective?.IsSpectating);
    engine.Feed(new("D 10:00:00.0000000 Begin Spectating", "history-marker", 0, DateTimeOffset.UtcNow, true));
    Equal(true, engine.GetStatus().Perspective?.IsSpectating);
    Equal("本机#1000", engine.GetStatus().Perspective?.WatchedPlayerName);
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, IsSpectating: false));
    Equal(true, engine.GetStatus().Perspective?.IsSpectating);
});
Run("内存退出观战且未读取到本人账号时不把旧观看人认作本人", () =>
{
    var engine = NewEngine(out _);
    foreach (var line in ReadFixture("live-bg-controller.powerlog")) engine.Feed(line with { Historical = false });
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, IsSpectating: true));
    Equal(8, engine.GetStatus().LocalPlayerId);
    Equal<string?>(null, engine.GetStatus().BattleTag);
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, IsSpectating: false));
    Equal(false, engine.GetStatus().Perspective?.IsSpectating);
    Equal<int?>(null, engine.GetStatus().LocalPlayerId);
    Equal<string?>(null, engine.GetStatus().BattleTag);
});
Run("观战确认会撤销已推测的日志本机身份但不伪造观战者账号", () =>
{
    var engine = NewEngine(out _);
    foreach (var line in ReadFixture("live-bg-controller.powerlog")) engine.Feed(line);
    Equal("本机#1000", engine.GetStatus().BattleTag);
    Feed(engine, "Start Spectator");
    Equal<string?>(null, engine.GetStatus().BattleTag);
    Equal("本机#1000", engine.GetStatus().Perspective?.WatchedPlayerName);
    Equal(8, engine.GetStatus().LocalPlayerId);
    Feed(engine, "End Spectator");
    Equal<string?>(null, engine.GetStatus().BattleTag);
    Equal<int?>(null, engine.GetStatus().LocalPlayerId);
});
Run("普通对战两真人账号不因BG相关标签自动选第一个账号", () =>
{
    var engine = NewEngine(out _);
    foreach (var line in ReadFixture("armor-combat.powerlog")) engine.Feed(line);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=131115");
    Equal<int?>(null, engine.GetStatus().LocalPlayerId);
});
Run("真实酒馆日志：controller16阵容归属对手真实PlayerID", () =>
{
    var engine = LoadLiveController(out _);
    var battle = engine.GetStatus().LastBattle ?? throw new Exception("缺少快照");
    Equal(2, battle.Round);
    Equal(8, battle.LocalPlayerId);
    Equal(4, battle.OpponentPlayerId);
    Equal(615, battle.FriendlyBoard.Single().EntityId);
    Equal(1013, battle.OpponentBoard.Single().EntityId);
    Equal(4, battle.OpponentBoard.Single().Controller);
    Equal("16", battle.OpponentBoard.Single().Tags["CONTROLLER"]);
    Equal(1010, battle.Players.Single(p => p.PlayerId == 4).HeroEntityId);
});
Run("真实酒馆日志：Target=0由PROPOSED_DEFENDER补全英雄扣甲结算", () =>
{
    var engine = LoadLiveController(out var sink);
    var combat = engine.GetStatus().LastCombat ?? throw new Exception("缺少结算");
    Equal(1, sink.Events.Count(e => e.Kind == "combat_result"));
    Equal("loss", combat.Outcome);
    Equal(1010, combat.AttackerEntityId);
    Equal(107, combat.DefenderEntityId);
    Equal(3, combat.DamageApplied);
    Equal(3, combat.ArmorLost);
    Equal(0, combat.HealthLost);
    Equal(4, combat.OpponentPlayerId);
});
Run("重连的延迟PlayerName和同名英雄不会把双方阵容合并为本人", () =>
{
    var engine = NewEngine(out _);
    foreach (var line in ReadFixture("live-bg-controller.powerlog"))
    {
        // Restored games emit names after all initial heroes. The opponent display name can
        // also already belong to an entity, so player-side tags must not update that hero.
        if (line.Text.Contains("DebugPrintGame()")) continue;
        if (line.Text.Contains("tag=TURN value=4"))
        {
            engine.Feed(line with { Text = "D 19:18:53.3246175 GameState.DebugPrintGame() - PlayerID=8, PlayerName=本机#1000", Offset = line.Offset - 2 });
            engine.Feed(line with { Text = "D 19:18:53.3246175 GameState.DebugPrintGame() - PlayerID=16, PlayerName=旅店老板", Offset = line.Offset - 1 });
            Feed(engine, "TAG_CHANGE Entity=[entityName=对手#2000 id=174 zone=SETASIDE zonePos=0 cardId=TB_BaconShop_HERO_72 player=16] tag=ARMOR value=12");
        }
        engine.Feed(line);
    }
    engine.FinishInput();
    var battle = engine.GetStatus().LastBattle ?? throw new Exception("缺少重连阵容");
    Equal(8, battle.LocalPlayerId);
    Equal(4, battle.OpponentPlayerId);
    Equal(1, battle.FriendlyBoard.Count);
    Equal(1, battle.OpponentBoard.Count);
    Equal("8", battle.FriendlyBoard.Single().Tags["CONTROLLER"]);
    Equal("16", battle.OpponentBoard.Single().Tags["CONTROLLER"]);
    Equal(4, battle.OpponentBoard.Single().Controller);
    Equal("loss", engine.GetStatus().LastCombat?.Outcome);
});
Run("PowerTaskList仅补实体名称，不回滚属性、不重复驱动游戏", () =>
{
    var engine = LoadLiveController(out var sink);
    var before = sink.Events.Count;
    Feed(engine, "PowerTaskList.DebugPrintPower() - FULL_ENTITY - Updating [entityName=持久英雄 id=174 zone=SETASIDE zonePos=0 cardId=TB_BaconShop_HERO_72 player=16] CardID=TB_BaconShop_HERO_72");
    Feed(engine, "PowerTaskList.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Equal(before, sink.Events.Count);
    Equal(3, engine.GetStatus().Round);
});
Run("身份桥不存在时提供诊断", () =>
{
    var result = new IdentityBridgeClient().ReadAsync(Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".exe"),
        AppContext.BaseDirectory).GetAwaiter().GetResult();
    Equal("bridge_missing", result.Diagnostic);
});
Run("战斗玩家名称按真实player id保存，零值与重复Dump不改名", () =>
{
    var engine = LoadLiveController(out var sink);
    Feed(engine, "TAG_CHANGE Entity=西门吹雪 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=4");
    Equal("对手#2000", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
    Feed(engine, "TAG_CHANGE Entity=西门吹雪#2000 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=4");
    Feed(engine, "TAG_CHANGE Entity=西门吹雪 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=4");
    Equal("西门吹雪#2000", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
    Feed(engine, "TAG_CHANGE Entity=英雄皮肤名 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=0");
    Feed(engine, "PowerTaskList.DebugPrintPower() - TAG_CHANGE Entity=过时昵称 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=4");
    Equal("西门吹雪#2000", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
    True(sink.Events.Any(e => e.Kind == "player_name_observed"), "观察到的玩家名必须本地保存");
    Feed(engine, "CREATE_GAME");
    AddLobbyHeroes(engine);
    Equal<string?>(null, engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
});
Run("大厅元数据独立补读，唯一hero映射所有昵称及账号", () =>
{
    var engine = NewEngine(out _);
    Feed(engine, "CREATE_GAME"); AddLobbyHeroes(engine);
    engine.ObserveIdentity(new("本机#1000", new("1", "1"), null, [], "windows_hearthmirror_bridge", DateTimeOffset.UtcNow));
    var participants = Enumerable.Range(1, 8).Select(id => new LobbyParticipant(null, $"昵称{id}", new("1", id.ToString()), $"HERO_{id}")).ToArray();
    engine.ObserveIdentity(new(null, null, "game-1", participants, "windows_hearthmirror_metadata", DateTimeOffset.UtcNow,
        Rating: new(12345, 6789)));
    Equal(8, engine.GetStatus().Players.Count);
    Equal("昵称4", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
    Equal("4", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Account?.Lo);
    Equal("本机#1000", engine.GetStatus().BattleTag);
    engine.ObserveIdentity(new("本机#1000", null, null, [], "manual_battletag", DateTimeOffset.UtcNow));
    Equal("昵称4", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
    Equal(12345, engine.GetStatus().Rating?.Solo);
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, "lobby_unavailable"));
    Equal(12345, engine.GetStatus().Rating?.Solo);
    Equal("昵称4", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
    engine.ObserveIdentity(new(null, null, "game-1", participants, "windows_hearthmirror_metadata", DateTimeOffset.UtcNow,
        Rating: new(0, 0)));
    Equal(0, engine.GetStatus().Rating?.Solo);
    Equal(0, engine.GetStatus().Rating?.Duos);
    engine.ObserveIdentity(new(null, null, null, [], "windows_hearthmirror_metadata", DateTimeOffset.UtcNow, "reader_failed"));
    Equal(0, engine.GetStatus().Rating?.Solo);
    engine.ObserveIdentity(new("另一个账号#2222", null, null, [], "manual_battletag", DateTimeOffset.UtcNow));
    Equal<BattlegroundsRating?>(null, engine.GetStatus().Rating);
    engine.ObserveIdentity(new(null, null, "game-1", participants, "windows_hearthmirror_metadata", DateTimeOffset.UtcNow,
        Rating: new(12345, 6789)));
    Equal<BattlegroundsRating?>(null, engine.GetStatus().Rating);
    Feed(engine, "CREATE_GAME"); AddLobbyHeroes(engine);
    Equal<string?>(null, engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
});
Run("直接读取到不同账号时不携带上一账号评分", () =>
{
    var engine = NewEngine(out _);
    engine.ObserveIdentity(new("甲#1000", new("1", "1"), null, [], "windows_hearthmirror_bridge", DateTimeOffset.UtcNow,
        Rating: new(10000, 0)));
    engine.ObserveIdentity(new("乙#2000", new("1", "2"), null, [], "windows_hearthmirror_bridge", DateTimeOffset.UtcNow));
    Equal<BattlegroundsRating?>(null, engine.GetStatus().Rating);
});
Run("重复英雄选择的大厅名字不猜测绑定", () =>
{
    var engine = NewEngine(out _); Feed(engine, "CREATE_GAME"); AddLobbyHeroes(engine);
    var participants = new LobbyParticipant[] { new(null, "同英雄甲", new("2", "3"), "HERO_4"), new(null, "同英雄乙", new("2", "4"), "HERO_4") };
    engine.ObserveIdentity(new(null, null, "game-1", participants, "windows_hearthmirror_metadata", DateTimeOffset.UtcNow));
    Equal<string?>(null, engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
});
Run("异局GameUuid元数据不覆盖当前昵称映射", () =>
{
    var engine = NewEngine(out _); Feed(engine, "CREATE_GAME"); AddLobbyHeroes(engine);
    engine.ObserveIdentity(new(null, null, "game-1", [new(null, "当前局昵称", new("2", "4"), "HERO_4")],
        "windows_hearthmirror_metadata", DateTimeOffset.UtcNow));
    engine.ObserveIdentity(new(null, null, "game-2", [new(null, "另一局昵称", new("3", "4"), "HERO_4")],
        "windows_hearthmirror_metadata", DateTimeOffset.UtcNow));
    Equal("当前局昵称", engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name);
    Equal("game-1", engine.GetStatus().GameUuid);
    True(engine.GetStatus().Diagnostics.Contains("live_game_uuid_changed"), "异局metadata应留下缺口诊断");
});
Run("实时大厅元数据不映射正在回放的旧日志", () =>
{
    var engine = LoadLiveController(out _);
    engine.ObserveIdentity(new(null, null, "live-game", [new(4, "实时对手", new("9", "4"), "TB_BaconShop_HERO_72")],
        "windows_hearthmirror_metadata", DateTimeOffset.UtcNow));
    True(engine.GetStatus().Players.Single(p => p.PlayerId == 4).Name != "实时对手", "不能把实时玩家名填给历史玩家");
});
Run("玩家初始历史等待稳定点，不截取FULL_ENTITY初始化一半", () =>
{
    var engine = NewEngine(out var sink);
    StartPlayerHistory(engine);
    True(!sink.Events.Any(e => e.Kind == "player_snapshot"), "初始化标签未结束时不得写正式初始状态");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    var initial = sink.Events.Where(e => e.Kind == "player_snapshot").Select(e => (PlayerStateFrame)e.Data)
        .Single(f => f.Boundary == "initial");
    var player = initial.Players.Single();
    Equal(38, player.Health); Equal(40, player.MaxHealth); Equal(2, player.Damage); Equal(4, player.Armor);
    Equal("observed_partial", initial.Quality);
});
Run("同回合最大血量叠加、受伤、护甲变化逐条保存before-after", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Feed(engine, "TAG_CHANGE Entity=101 tag=HEALTH value=45");
    Feed(engine, "TAG_CHANGE Entity=101 tag=DAMAGE value=5");
    Feed(engine, "TAG_CHANGE Entity=101 tag=ARMOR value=7");
    Feed(engine, "TAG_CHANGE Entity=101 tag=ARMOR value=7");
    var changes = sink.Events.Where(e => e.Kind == "player_changed").Select(e => (PlayerStateChange)e.Data).ToArray();
    Equal(3, changes.Length);
    Equal(38, changes[0].Before?.Health); Equal(43, changes[0].After.Health); Equal(45, changes[0].After.MaxHealth);
    Equal(43, changes[1].Before?.Health); Equal(40, changes[1].After.Health);
    Equal(4, changes[2].Before?.Armor); Equal(7, changes[2].After.Armor);
    Equal(3, sink.Events.Count(e => e.Kind == "player_snapshot" && e.Data is PlayerStateFrame { Boundary: "intra_round_change" }));
    True(sink.Events.Where(e => e.Kind == "player_changed").All(e => e.GameRound == 1 && e.Phase == "recruit"), "不能覆盖为后续回合");
});
Run("玩家每回合招募、战斗各自保留边界快照且不重复", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Feed(engine, "BLOCK_START BlockType=TRIGGER Entity=101 EffectCardId= Target=0"); Feed(engine, "BLOCK_END");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=2");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=3");
    engine.FinishInput();
    var boundaries = sink.Events.Where(e => e.Kind == "player_snapshot" && e.Data is PlayerStateFrame { Boundary: "round_start" }).ToArray();
    Equal(3, boundaries.Length); Equal(1, boundaries[0].GameRound); Equal("recruit", boundaries[0].Phase);
    Equal(1, boundaries[1].GameRound); Equal("combat", boundaries[1].Phase);
    Equal(2, boundaries[2].GameRound); Equal("recruit", boundaries[2].Phase);
});
Run("新建战斗英雄拷贝不重置历史玩家血量，持久英雄受伤继续记录", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    // An opponent has no declared account, so only PLAYER_ID distinguishes its persistent hero.
    Feed(engine, "FULL_ENTITY - Creating ID=102 CardID=TB_BaconShop_HERO_02");
    foreach (var tag in new[] { "CARDTYPE value=HERO", "PLAYER_ID value=2", "ZONE value=SETASIDE", "HEALTH value=40", "DAMAGE value=9", "ARMOR value=0" })
        Feed(engine, "tag=" + tag);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=2");
    var prior = sink.Events.Count(e => e.Kind == "player_changed");
    Feed(engine, "FULL_ENTITY - Creating ID=1002 CardID=TB_BaconShop_HERO_02");
    foreach (var tag in new[] { "CARDTYPE value=HERO", "PLAYER_ID value=2", "ZONE value=PLAY", "HEALTH value=40", "DAMAGE value=0", "ARMOR value=0" })
        Feed(engine, "tag=" + tag);
    Feed(engine, "BLOCK_START BlockType=TRIGGER Entity=1002 EffectCardId= Target=0"); Feed(engine, "BLOCK_END");
    Equal(prior, sink.Events.Count(e => e.Kind == "player_changed"));
    Feed(engine, "TAG_CHANGE Entity=102 tag=DAMAGE value=13");
    var change = (PlayerStateChange)sink.Events.Last(e => e.Kind == "player_changed").Data;
    Equal(2, change.PlayerId); Equal(31, change.Before?.Health); Equal(27, change.After.Health); Equal(102, change.After.HeroEntityId);
});
Run("晚到玩家名字保留为新变化，不回填或覆盖初始历史", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    var initial = (PlayerStateFrame)sink.Events.First(e => e.Kind == "player_snapshot").Data;
    engine.Feed(new("D 10:00:00.0000000 GameState.DebugPrintGame() - PlayerID=1, PlayerName=后来读到#1234",
        "inline", Interlocked.Increment(ref InlineOffsets.Value), DateTimeOffset.UtcNow));
    Equal<string?>(null, initial.Players.Single().Name);
    var change = (PlayerStateChange)sink.Events.Last(e => e.Kind == "player_changed").Data;
    Equal<string?>(null, change.Before?.Name); Equal("后来读到#1234", change.After.Name);
});
Run("观战与缺口质量不会让重复3533覆盖已保存的开战阵容", () =>
{
    foreach (var mode in new[] { "spectator", "gap", "manual" })
    {
        var engine = NewEngine(out var sink);
        if (mode == "spectator") Feed(engine, "Begin Spectating");
        if (mode == "manual") engine.ObserveIdentity(new("本机#1000", null, null, [], "manual_battletag", DateTimeOffset.UtcNow));
        foreach (var line in ReadFixture("live-bg-controller.powerlog"))
        {
            if (mode == "gap" && line.Text.Contains("tag=3533 value=0"))
                engine.NotifySourceGap("test_gap", "gap", DateTimeOffset.UtcNow);
            engine.Feed(line);
        }
        var prepared = sink.Events.Where(e => e.Kind == "board_snapshot" && e.Data is BattleSnapshot { Trigger: "combat_setup_complete" }).ToArray();
        Equal(1, prepared.Length);
        var original = (BattleSnapshot)prepared[0].Data;
        Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=4");
        Feed(engine, "TAG_CHANGE Entity=1013 tag=ATK value=999");
        Feed(engine, "TAG_CHANGE Entity=GameEntity tag=3533 value=1");
        Feed(engine, "TAG_CHANGE Entity=GameEntity tag=3533 value=0");
        Equal(1, sink.Events.Count(e => e.Kind == "board_snapshot" && e.Data is BattleSnapshot { Trigger: "combat_setup_complete" }));
        True(original.OpponentBoard.Single().Attack != 999, "已保存开战阵容不可被战斗后属性覆盖");
    }
});
Run("晚快照明确标记late_snapshot且不占准备完成快照槽", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=2"); engine.FinishInput();
    Equal("late_snapshot", ((BattleSnapshot)sink.Events.Single(e => e.Kind == "board_snapshot").Data).Trigger);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=2022 value=1");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=2022 value=0");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=3533 value=1");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=3533 value=0");
    Equal(1, sink.Events.Count(e => e.Kind == "board_snapshot" && e.Data is BattleSnapshot { Trigger: "combat_setup_complete" }));
});
Run("本人HERO_ENTITY战斗重定向不使生命重置，招募真英雄替换仍保留", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=2");
    Feed(engine, "FULL_ENTITY - Creating ID=1001 CardID=TB_BaconShop_HERO_01");
    foreach (var tag in new[] { "CARDTYPE value=HERO", "PLAYER_ID value=1", "ZONE value=PLAY", "HEALTH value=40", "DAMAGE value=0", "ARMOR value=4" }) Feed(engine, "tag=" + tag);
    Feed(engine, "TAG_CHANGE Entity=2 tag=HERO_ENTITY value=1001");
    Equal(101, engine.GetStatus().Players.Single().HeroEntityId); Equal(38, engine.GetStatus().Players.Single().Health);
    Feed(engine, "TAG_CHANGE Entity=101 tag=DAMAGE value=10");
    Equal(30, engine.GetStatus().Players.Single().Health);
    Feed(engine, "TAG_CHANGE Entity=2 tag=HERO_ENTITY value=101");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=3");
    Feed(engine, "FULL_ENTITY - Creating ID=1002 CardID=TB_BaconShop_HERO_02");
    foreach (var tag in new[] { "CARDTYPE value=HERO", "PLAYER_ID value=1", "ZONE value=PLAY", "HEALTH value=45", "DAMAGE value=10", "ARMOR value=4" }) Feed(engine, "tag=" + tag);
    Feed(engine, "TAG_CHANGE Entity=2 tag=HERO_ENTITY value=1002");
    Equal(1002, engine.GetStatus().Players.Single().HeroEntityId); Equal(35, engine.GetStatus().Players.Single().Health);
});
Run("FULL_ENTITY更新未结束期间不展示临时最大生命与伤害组合", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Feed(engine, "TAG_CHANGE Entity=101 tag=DAMAGE value=20");
    var count = sink.Events.Count(e => e.Kind == "player_changed");
    Feed(engine, "FULL_ENTITY - Updating [entityName=英雄 id=101 zone=PLAY zonePos=0 cardId=TB_BaconShop_HERO_01 player=1] CardID=TB_BaconShop_HERO_01");
    Feed(engine, "tag=HEALTH value=50");
    Equal(20, engine.GetStatus().Players.Single().Health);
    Feed(engine, "tag=DAMAGE value=30");
    Equal(20, engine.GetStatus().Players.Single().Health);
    Feed(engine, "BLOCK_START BlockType=TRIGGER Entity=101 EffectCardId= Target=0"); Feed(engine, "BLOCK_END");
    Equal(20, engine.GetStatus().Players.Single().Health);
    Equal(count + 1, sink.Events.Count(e => e.Kind == "player_changed"));
    var change = (PlayerStateChange)sink.Events.Last(e => e.Kind == "player_changed").Data;
    Equal(50, change.After.MaxHealth); Equal(30, change.After.Damage);
    Feed(engine, "TAG_CHANGE Entity=101 tag=HEALTH value=55");
    Equal(25, engine.GetStatus().Players.Single().Health);
});
Run("游戏结束保留最终玩家状态而不伪造complete回合开始", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Feed(engine, "TAG_CHANGE Entity=101 tag=DAMAGE value=40");
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"); engine.FinishInput();
    var end = sink.Events.Single(e => e.Kind == "player_snapshot" && e.Data is PlayerStateFrame { Boundary: "game_end" });
    Equal(0, ((PlayerStateFrame)end.Data).Players.Single().Health);
    True(!sink.Events.Any(e => e.Kind == "player_snapshot" && e.Phase == "complete" && e.Data is PlayerStateFrame { Boundary: "round_start" }), "complete不算回合开始");
});
Run("覆盖缺口和新CREATE_GAME在玩家历史中保留独立初始状态", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    engine.NotifySourceGap("test_gap", "inline_gap", DateTimeOffset.UtcNow);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=5");
    var first = sink.Events.First(e => e.Kind == "player_snapshot");
    Equal("coverage_gap", ((PlayerStateFrame)first.Data).Quality);
    StartPlayerHistory(engine); Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    var initials = sink.Events.Where(e => e.Kind == "player_snapshot" && e.Data is PlayerStateFrame { Boundary: "initial" }).ToArray();
    Equal(2, initials.Length); True(initials[0].SessionId != initials[1].SessionId, "不同游戏必须分开");
});
Run("身份桥 subprocess JSON 往返不丢失大整数账号与中文", () =>
{
    var result = new IdentityBridgeClient().ReadAsync(Environment.ProcessPath!, AppContext.BaseDirectory).GetAwaiter().GetResult();
    Equal("同名#1111", result.BattleTag);
    Equal("18446744073709551600", result.Account?.Hi);
    Equal("9007199254740993", result.Account?.Lo);
    Equal("9007199254740993", result.Players.Single().Account?.Lo);
});
Run("玩家回放typed与JSON保留同回合叠血，序列选择及新局重置", () =>
{
    var engine = NewEngine(out var sink); StartPlayerHistory(engine);
    Feed(engine, "TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    Feed(engine, "TAG_CHANGE Entity=101 tag=HEALTH value=48");
    var state = new ReplayState();
    var initial = sink.Events.First(e => e.Kind == "player_snapshot" && e.Data is PlayerStateFrame { Boundary: "initial" });
    foreach (var e in sink.Events.Where(e => e.Sequence <= initial.Sequence)) state.Apply(e);
    Equal(38, state.GetPlayers().Single().Health);
    var update = sink.Events.First(e => e.Kind == "player_changed");
    var jsonEvent = System.Text.Json.JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(update), CollectorJson.Options)!;
    state.Apply(jsonEvent); Equal(46, state.GetPlayers().Single().Health); Equal(48, state.GetPlayers().Single().MaxHealth);
    state.Apply(initial); Equal(46, state.GetPlayers().Single().Health);
    state.Apply(initial with { EventId = "next-game", Sequence = update.Sequence + 1, Kind = "game_started", SessionId = "next" });
    Equal(0, state.GetPlayers().Count);
    state.Reset(); Equal(0L, state.LastSequence); Equal<string?>(null, state.SessionId);
});
PartyRosterClientChecks.Run(Run);
var collectorRoot = new DirectoryInfo(AppContext.BaseDirectory);
while (collectorRoot is not null && !File.Exists(Path.Combine(collectorRoot.FullName, "Directory.Build.props")))
    collectorRoot = collectorRoot.Parent;
var bridge = collectorRoot is null ? null : Path.Combine(collectorRoot.FullName, "src", "Zoo.Collector.IdentityBridge",
    "bin", "Release", "net472", "Zoo.Collector.IdentityBridge.exe");
if (OperatingSystem.IsWindows() && bridge is not null && File.Exists(bridge)
    && System.Diagnostics.Process.GetProcessesByName("Hearthstone").Length == 0)
    Run("Windows 身份桥在游戏未运行时正常降级", () =>
    {
        var result = new IdentityBridgeClient().ReadAsync(bridge, AppContext.BaseDirectory).GetAwaiter().GetResult();
        Equal("not_running", result.Diagnostic);
        Equal<AccountKey?>(null, result.Account);
    });

Console.WriteLine($"\n{checks - failures.Count}/{checks} checks passed");
if (failures.Count > 0)
{
    foreach (var failure in failures) Console.Error.WriteLine(failure);
    return 1;
}
return 0;

void Run(string name, Action test)
{
    checks++;
    try { test(); Console.WriteLine($"PASS {name}"); }
    catch (Exception ex) { failures.Add($"FAIL {name}: {ex.Message}"); Console.WriteLine(failures[^1]); }
}
static CollectorEngine NewEngine(out MemorySink sink)
{
    sink = new MemorySink();
    return new CollectorEngine(sink);
}
static CollectorEngine Load(string fixture, out MemorySink sink)
{
    var engine = NewEngine(out sink);
    var lines = ReadFixture(fixture).ToArray();
    engine.Feed(lines[0]);
    var account = fixture == "armor-combat.powerlog"
        ? new AccountKey("18446744073709551600", "9007199254740993") : new AccountKey("1", "1");
    engine.ObserveIdentity(new IdentityObservation("同名#1111", account, "fixture-game", [],
        "fixture", DateTimeOffset.UtcNow));
    foreach (var line in lines.Skip(1)) engine.Feed(line);
    engine.FinishInput();
    return engine;
}
static CollectorEngine LoadLiveController(out MemorySink sink)
{
    var engine = NewEngine(out sink);
    engine.ObserveIdentity(new IdentityObservation("本机#1000", new AccountKey("1", "8"), null, [], "fixture", DateTimeOffset.UtcNow));
    foreach (var line in ReadFixture("live-bg-controller.powerlog")) engine.Feed(line);
    engine.FinishInput();
    return engine;
}
static void AddLobbyHeroes(CollectorEngine engine)
{
    Feed(engine, "GameEntity EntityID=1");
    Feed(engine, "Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
    foreach (var id in Enumerable.Range(1, 8))
    {
        Feed(engine, $"FULL_ENTITY - Creating ID={100 + id} CardID=HERO_{id}");
        Feed(engine, "tag=CARDTYPE value=HERO");
        Feed(engine, $"tag=PLAYER_ID value={id}");
        Feed(engine, "tag=ZONE value=PLAY");
    }
}
static void StartPlayerHistory(CollectorEngine engine)
{
    Feed(engine, "CREATE_GAME"); Feed(engine, "GameEntity EntityID=1");
    Feed(engine, "Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
    Feed(engine, "tag=HERO_ENTITY value=101");
    Feed(engine, "FULL_ENTITY - Creating ID=101 CardID=TB_BaconShop_HERO_01");
    foreach (var tag in new[] { "CARDTYPE value=HERO", "PLAYER_ID value=1", "ZONE value=PLAY", "HEALTH value=40", "DAMAGE value=2", "ARMOR value=4", "PLAYER_TECH_LEVEL value=1" })
        Feed(engine, "tag=" + tag);
}
static IEnumerable<LogInput> ReadFixture(string name)
{
    var path = Path.Combine(AppContext.BaseDirectory, "fixtures", name);
    long offset = 0;
    foreach (var line in File.ReadLines(path))
    {
        yield return new LogInput(line, name, offset, DateTimeOffset.Parse("2026-10-12T12:00:00+08:00"), true, "2026-10-12");
        offset += Encoding.UTF8.GetByteCount(line) + 1;
    }
}
static void Feed(CollectorEngine engine, string body) => engine.Feed(new LogInput(
    $"D 10:00:00.0000000 GameState.DebugPrintPower() - {body}", "inline",
    Interlocked.Increment(ref InlineOffsets.Value), DateTimeOffset.UtcNow));
static void Equal<T>(T expected, T actual)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual))
        throw new Exception($"expected={expected}, actual={actual}");
}
static void True(bool value, string message) { if (!value) throw new Exception(message); }
sealed class MemorySink : IEventSink
{
    public List<CollectorEvent> Events { get; } = [];
    public void Write(CollectorEvent value) => Events.Add(value);
}
static class InlineOffsets { public static long Value; }
