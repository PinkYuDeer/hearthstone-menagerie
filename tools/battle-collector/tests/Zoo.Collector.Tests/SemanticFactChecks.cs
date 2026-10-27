using Zoo.Collector.Core;

internal static class SemanticFactChecks
{
    private sealed class Sink : IEventSink
    {
        public List<CollectorEvent> Events { get; } = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Case
    {
        public Sink Sink { get; } = new();
        public CollectorEngine Engine { get; }
        private long offset;
        public Case(bool lobby = false)
        {
            Engine = new(Sink);
            if (!lobby) { Feed("CREATE_GAME"); Feed("GameEntity EntityID=1"); return; }
            foreach (var line in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "fixtures", "armor-combat.powerlog"))
                .TakeWhile(line => !line.Contains("tag=TURN value=1")))
                Engine.Feed(new(line, "semantic-facts", ++offset, DateTimeOffset.UtcNow));
            Feed("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1");
            Feed("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
        }
        public void Feed(string text) => Engine.Feed(new("D 12:00:05.0000000 GameState.DebugPrintPower() - " + text,
            "semantic-facts", ++offset, DateTimeOffset.UtcNow));
        public EntitySnapshot Entity(int id)
        {
            var replay = new ReplayState();
            foreach (var observation in Sink.Events) replay.Apply(observation);
            return replay.GetEntities().Single(entity => entity.EntityId == id);
        }
        public T[] Facts<T>() => Sink.Events.Select(observation => observation.Data).OfType<T>().ToArray();
    }
    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }

    private static Case EightRankedPlayers()
    {
        var f = new Case(true);
        f.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=1");
        f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=2");
        for (var player = 3; player <= 8; player++)
        {
            f.Feed($"FULL_ENTITY - Creating ID={100 + player} CardID=TB_BaconShop_HERO_28");
            f.Feed("tag=CARDTYPE value=HERO"); f.Feed($"tag=PLAYER_ID value={player}");
            f.Feed("tag=CONTROLLER value=14"); f.Feed("tag=ZONE value=SETASIDE");
            f.Feed("tag=HEALTH value=30"); f.Feed("tag=DAMAGE value=0");
            f.Feed($"tag=PLAYER_LEADERBOARD_PLACE value={player}"); f.Feed("definition_end");
        }
        f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
        foreach (var player in new[] { 8, 7 })
        {
            f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
            f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
        }
        return f;
    }

    public static void Register(Action<string, Action> run)
    {
        run("经济事实区分3148铸币上限和通用上限，推导服务端账面金币", () =>
        {
            var f = new Case();
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=10"); f.Feed("tag=RESOURCES_USED value=3");
            f.Feed("tag=TEMP_RESOURCES value=2"); f.Feed("tag=MAXRESOURCES value=99"); f.Feed("tag=3148 value=18");
            f.Feed("definition_end");
            var initial = f.Facts<EconomySnapshot>().Single();
            Require(initial.Resources == 10 && initial.ResourcesUsed == 3 && initial.TempResources == 2
                && initial.ResourceCapRule == 99 && initial.CoinCap == 18 && initial.AvailableCoins == 9
                && initial.CoinCapEvidence == "battlegrounds_gold_cap:3148", "丢失资源原值或混淆两种上限");
            Require(f.Facts<EconomyChange>().Length == 0, "初始化被当成真实资源操作");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=4");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=4");
            var changed = f.Facts<EconomyChange>().Single();
            Require(changed.BeforeValue == "3" && changed.Value == "4" && changed.After.ResourcesUsed == 4,
                "资源变化未保留明确前后值或重复记录");
            f.Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]");
            f.Feed("tag=BACON_DUMMY_PLAYER value=1"); f.Feed("tag=RESOURCES value=99");
            f.Feed("definition_end"); f.Feed("TAG_CHANGE Entity=3 tag=RESOURCES_USED value=1");
            Require(f.Facts<EconomySnapshot>().All(e => e.PlayerId != 9)
                && f.Facts<EconomyChange>().All(e => e.PlayerId != 9), "虚拟商店控制者被当成玩家经济");
        });
        run("金币缺省零只来自完整Player定义，临时金币可超过铸币上限", () =>
        {
            var f = new Case();
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); f.Feed("definition_end");
            f.Feed("TAG_CHANGE Entity=2 tag=3148 value=10");
            f.Feed("TAG_CHANGE Entity=2 tag=MAXRESOURCES value=99");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=3");
            var first = f.Facts<EconomyChange>().Last().After;
            Require(first.AvailableCoins == 3 && first.ResourcesUsed == null && first.TempResources == null
                && first.Evidence.Contains("absent_temp_resources_default_zero"), "未记录默认零依据或伪造原始标签");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=10");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=5");
            Require(f.Facts<EconomyChange>().Last().After is { AvailableCoins: 15, CoinCap: 10 }, "临时金币被按上限截断");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=20");
            Require(f.Facts<EconomyChange>().Last().After.AvailableCoins == 0, "负余额未按客户端规则归零");
            f.Feed("TAG_CHANGE Entity=2 tag=3148 value=0");
            Require(f.Facts<EconomyChange>().Last().After.CoinCap == null, "清理零上限被认作有效上限");
        });
        run("日志缺口和EOF不补资源零，恢复定义重建当前经济，新局不继承旧状态", () =>
        {
            var f = new Case();
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=10"); f.Engine.FinishInput();
            Require(f.Facts<EconomySnapshot>().Last().AvailableCoins == null, "EOF不完整定义被补零");
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); f.Feed("definition_end");
            f.Feed("TAG_CHANGE Entity=2 tag=3148 value=18");
            f.Engine.NotifySourceGap("fixture_gap", "semantic-facts", DateTimeOffset.UtcNow);
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=5");
            Require(f.Facts<EconomyChange>().Last().After is { CoinCap: null, AvailableCoins: null, StateQuality: "post_gap_partial" },
                "缺口前资源值被冒充当前已确认余额");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=1");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=0");
            Require(f.Facts<EconomyChange>().Last().After.AvailableCoins == 4, "缺口后三个显式值未恢复账面计算");
            f.Feed("TAG_CHANGE Entity=2 tag=3148 value=18");
            Require(f.Facts<EconomyChange>().Last().After.CoinCap == 18, "缺口后同值标签未恢复明确上限");
            f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1");
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=MAXRESOURCES value=99"); f.Feed("definition_end");
            Require(f.Facts<EconomySnapshot>().Last() is { CoinCap: null, AvailableCoins: 0 }, "新局继承旧铸币上限/缺口状态");
        });
        run("重复Player定义替换旧经济，残缺定义不沿用旧默认零许可", () =>
        {
            var f = new Case();
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=10"); f.Feed("tag=RESOURCES_USED value=4");
            f.Feed("tag=TEMP_RESOURCES value=2"); f.Feed("tag=3148 value=18"); f.Feed("definition_end");
            f.Engine.NotifySourceGap("fixture_gap", "semantic-facts", DateTimeOffset.UtcNow);
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=5"); f.Feed("definition_end");
            Require(f.Facts<EconomySnapshot>().Last() is { AvailableCoins: 5, CoinCap: null, ResourcesUsed: null, TempResources: null },
                "恢复Player定义继承了旧消费、临时金币或上限");
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=7"); f.Engine.FinishInput();
            Require(f.Facts<EconomySnapshot>().Last().AvailableCoins == null,
                "残缺Player定义沿用了上次完整定义的默认零许可");
            f.Engine.NotifySourceGap("fixture_gap", "semantic-facts", DateTimeOffset.UtcNow);
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=5"); f.Feed("tag=RESOURCES_USED value=1"); f.Feed("tag=TEMP_RESOURCES value=0");
            f.Engine.FinishInput();
            Require(f.Facts<EconomySnapshot>().Last() is { Resources: 5, ResourcesUsed: 1, TempResources: 0, AvailableCoins: 4 },
                "缺口后残尾定义丢弃了三个已明确观察的新值");
        });
        run("获得和消费临时金币使用同一余额，别名冲突不伪造铸币上限", () =>
        {
            var f = new Case();
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=10"); f.Feed("definition_end");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=6");
            Require(f.Facts<EconomyChange>().Last().After is { AvailableCoins: 16, TempResources: 6 }, "临时金币未计入同一余额");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=2");
            Require(f.Facts<EconomyChange>().Last().After is { AvailableCoins: 12, TempResources: 2 }, "未反映临时金币变化");
            f.Feed("TAG_CHANGE Entity=2 tag=3148 value=10");
            f.Feed("TAG_CHANGE Entity=2 tag=BACON_MAX_GOLD value=18");
            Require(f.Facts<EconomyChange>().Last().After.CoinCap == null, "冲突别名被选中一个值");
        });
        run("战斗开始保留伤害保护显式值，相关饰品只说明冰箱可能存在", () =>
        {
            var f = new Case(true);
            f.Feed("TAG_CHANGE Entity=4 tag=IMMUNE value=0");
            f.Feed("TAG_CHANGE Entity=5 tag=BACON_FIRST_TRINKET_DATABASE_ID value=130838");
            f.Feed("FULL_ENTITY - Creating ID=80 CardID=TB_Bacon_Secrets_12");
            f.Feed("tag=CARDTYPE value=SPELL"); f.Feed("tag=CONTROLLER value=1");
            f.Feed("tag=ZONE value=SECRET");
            f.Feed("FULL_ENTITY - Creating ID=81 CardID=");
            f.Feed("tag=CARDTYPE value=SPELL"); f.Feed("tag=CONTROLLER value=2");
            f.Feed("tag=ZONE value=SECRET");
            f.Feed("FULL_ENTITY - Creating ID=82 CardID=EX1_295");
            f.Feed("tag=CARDTYPE value=SPELL"); f.Feed("tag=CONTROLLER value=2");
            f.Feed("tag=ZONE value=GRAVEYARD");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=2 tag=3533 value=1"); f.Feed("TAG_CHANGE Entity=2 tag=3533 value=0");
            var start = f.Facts<CombatStartProtection>().Single(e => e.Trigger == "combat_setup_complete");
            var friendly = start.Players.Single(player => player.PlayerId == 1);
            var opponent = start.Players.Single(player => player.PlayerId == 2);
            Require(friendly.Health == 40 && friendly.Armor == 0 && friendly.DamageCap == 15
                && friendly.DamageCapEnabled == true && friendly.Immune == false
                && friendly.IceBlock == true && friendly.IceBlockEntityIds.SequenceEqual([80]),
                "未保留开始生命、明确保护标签或公开冰箱证据");
            Require(opponent.IceBlock == null && opponent.Immune == null
                && opponent.IceBlockEntityIds.Count == 0, "隐藏奥秘或过期冰箱被推成不存在/仍存在");
        });
        run("卡牌元数据保留标签证据，变形和隐藏不会借用旧种族费用", () =>
        {
            var f = new Case();
            f.Feed("FULL_ENTITY - Creating ID=40 CardID=BGS_001");
            f.Feed("tag=CARDTYPE value=MINION"); f.Feed("tag=CONTROLLER value=1");
            f.Feed("tag=CARDRACE value=MECHANICAL"); f.Feed("tag=TECH_LEVEL value=3");
            f.Feed("tag=COST value=2"); f.Feed("tag=INTERACTABLE_OBJECT_COST value=4");
            f.Feed("tag=BACON_SELL_VALUE value=1"); f.Feed("definition_end");
            var metadata = f.Entity(40).Metadata;
            Require(metadata is { Race: "MECHANICAL", TavernTier: 3, Cost: 2, BuyCost: 4, SellValue: 1 }
                && metadata.Evidence.Contains("TECH_LEVEL"), "未保留带标签依据的卡牌元数据");
            f.Feed("CHANGE_ENTITY - Updating Entity=[entityName=测试 id=40 zone=PLAY zonePos=1 cardId=BGS_001 player=1] CardID=BGS_002");
            f.Feed("definition_end");
            Require(f.Entity(40).Metadata is { Race: "DEMON", TavernTier: 3, Cost: null, BuyCost: null, SellValue: null,
                RaceSource: "catalog", CatalogVersionStatus: "game_build_unverified" }, "变形应使用新卡固定版本定义，并清除旧费用标签");
            f.Feed("TAG_CHANGE Entity=40 tag=CARDRACE value=DEMON");
            f.Feed("HIDE_ENTITY - Entity=40 tag=ZONE value=HAND");
            Require(f.Entity(40).Metadata == null, "隐藏卡牌泄漏旧元数据");
        });
        run("玩家终局保留具名状态证据，不把掉线、零血或榜位推成已证实淘汰名次", () =>
        {
            var f = new Case(true);
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=6");
            var ranked = f.Facts<PlayerOutcome>().Last();
            Require(ranked.Placement == 6 && ranked.PlacementStatus == "observed_leaderboard"
                && ranked.Eliminated == null, "实时榜位被误当出局或最终名次");
            f.Feed("TAG_CHANGE Entity=3 tag=PLAYSTATE value=DISCONNECTED");
            Require(f.Facts<PlayerOutcome>().Last().Eliminated == null, "掉线被当成已淘汰");
            f.Feed("TAG_CHANGE Entity=5 tag=HEALTH value=0");
            Require(f.Facts<PlayerOutcome>().Last().Eliminated == null, "零血被当成终局证明");
            f.Feed("TAG_CHANGE Entity=3 tag=PLAYSTATE value=LOST");
            f.Feed("TAG_CHANGE Entity=3 tag=PLAYSTATE value=LOST");
            var lost = f.Facts<PlayerOutcome>().Last();
            Require(lost.PlayerId == 2 && lost.Eliminated == true && lost.Placement == 6
                && lost.PlacementStatus == "leaderboard_with_terminal_playstate"
                && lost.Evidence.Contains("entity:3:PLAYSTATE"), "未保留具名终局状态与关联榜位证据");
            Require(f.Facts<PlayerOutcome>().Count(outcome => outcome.PlayState == "LOST") == 1,
                "重复终局状态被重复记录");
            f.Feed("TAG_CHANGE Entity=2 tag=PLAYSTATE value=3");
            Require(f.Facts<PlayerOutcome>().Last().PlayState == "3"
                && f.Facts<PlayerOutcome>().Last().Eliminated == null, "数字枚举被跨版本猜测成终局语义");
        });
        run("出局时新的榜位记录即确认最终名次，不把伤害更新时的旧榜位当结果", () =>
        {
            var f = new Case(true);
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=1");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=DAMAGE value=45");
            f.Feed("TAG_CHANGE Entity=3 tag=PLAYSTATE value=LOST");
            Require(f.Facts<PlayerOutcome>().Last().FinalPlacement == null, "旧第一名榜位被确认为最终结果");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=6");
            var final = f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2);
            Require(final is { FinalPlacement: 6, PlacementStatus: "final", Eliminated: true }
                && final.Evidence.Contains("stable_outcome_boundary:elimination_rank"), "淘汰榜位已更新仍等待下一回合");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=5");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=4");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=5");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2) is { Placement: 5, FinalPlacement: 6 },
                "实时榜位覆盖了已确认的最终名次");
        });
        run("没有Player账号声明的持久榜单英雄也可确认出局，局部对局结束不宣布仍存活玩家的最终名次", () =>
        {
            var f = new Case(true);
            f.Feed("FULL_ENTITY - Creating ID=70 CardID=TB_BaconShop_HERO_28");
            f.Feed("tag=CARDTYPE value=HERO"); f.Feed("tag=PLAYER_ID value=3");
            f.Feed("tag=CONTROLLER value=14"); f.Feed("tag=ZONE value=SETASIDE");
            f.Feed("tag=HEALTH value=30"); f.Feed("tag=PLAYER_LEADERBOARD_PLACE value=1");
            f.Feed("definition_end");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=70 tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=70 tag=PLAYER_LEADERBOARD_PLACE value=8");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 3) is { FinalPlacement: 8, Eliminated: true, PlayState: null },
                "淘汰时未确认只有持久英雄、没有Player账号的出局者");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            f.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=5");
            f.Feed("TAG_CHANGE Entity=2 tag=PLAYSTATE value=LOST");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=1");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 1).FinalPlacement == 5,
                "本机结束未确认最终第五名");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2).FinalPlacement == null,
                "本机第五名结束时，仍存活对手的实时第一名被当成最终第一");
        });
        run("最终两人结束可从八人持久名单的唯一存活者确认冠军，不借用虚拟控制者的胜负", () =>
        {
            var f = new Case(true);
            for (var id = 3; id <= 8; id++)
            {
                f.Feed($"FULL_ENTITY - Creating ID={70 + id} CardID=TB_BaconShop_HERO_28");
                f.Feed("tag=CARDTYPE value=HERO"); f.Feed($"tag=PLAYER_ID value={id}");
                f.Feed("tag=CONTROLLER value=14"); f.Feed("tag=ZONE value=SETASIDE");
                f.Feed("tag=HEALTH value=30"); f.Feed("tag=DAMAGE value=40");
                f.Feed($"tag=PLAYER_LEADERBOARD_PLACE value={id}"); f.Feed("definition_end");
            }
            f.Feed("TAG_CHANGE Entity=4 tag=DAMAGE value=45");
            f.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=1");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            var winners = f.Facts<PlayerOutcome>().Where(o => o.FinalPlacement == 1).ToArray();
            Require(winners.Length == 1 && winners[0].PlayerId == 2 && winners[0].Eliminated == false
                && winners[0].Evidence.Contains("complete_eight_player_roster_sole_survivor"), "未确认唯一存活冠军");
        });
        run("淘汰最终榜位与原榜位相同也即时确认，同回合多人各自取实际名次且重复日志不重复发送", () =>
        {
            var f = new Case(true);
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=DAMAGE value=45");
            Require(!f.Facts<PlayerOutcome>().Any(o => o.FinalPlacement != null), "只有旧榜位被提升为最终名次");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2).FinalPlacement == 8, "相同榜位的新记录被丢弃");
            f.Feed("TAG_CHANGE Entity=4 tag=DAMAGE value=45");
            f.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=7");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 1).FinalPlacement == 7, "同回合第二名出局者未独立确认");
            var count = f.Facts<PlayerOutcome>().Length;
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8");
            f.Feed("PowerTaskList.DebugPrintPower() - TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8");
            Require(f.Facts<PlayerOutcome>().Length == count, "重复榜位或Dump重复发送淘汰结论");
        });
        run("死者榜位未重发时，完整八人排行榜批次收敛后立即确认同回合双淘汰", () =>
        {
            var f = EightRankedPlayers();
            f.Feed("TAG_CHANGE Entity=106 tag=DAMAGE value=36");
            f.Feed("TAG_CHANGE Entity=105 tag=DAMAGE value=32");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            Require(!f.Facts<PlayerOutcome>().Any(o => o.PlayerId is 5 or 6 && o.FinalPlacement != null),
                "致死时恰好完整的旧排行榜被当成新最终结果");
            f.Feed("BLOCK_START BlockType=TRIGGER Entity=GameEntity EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
            f.Feed("TAG_CHANGE Entity=104 tag=PLAYER_LEADERBOARD_PLACE value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=4");
            Require(!f.Facts<PlayerOutcome>().Any(o => o.PlayerId is 5 or 6 && o.FinalPlacement != null),
                "排行榜批次尚未结束便永久确认");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            foreach (var player in new[] { 5, 6 })
            {
                var final = f.Sink.Events.Last(e => e.Data is PlayerOutcome o && o.PlayerId == player);
                Require(final.Data is PlayerOutcome { PlacementStatus: "final" } outcome
                    && outcome.FinalPlacement == player && outcome.Evidence.Contains("complete_eight_player_leaderboard_dead_tail")
                    && final.GameRound == 1 && final.Phase == "combat", "未在本轮战斗内确认未重发榜位的死者");
            }
        });
        run("排行榜缺项、重复、缺口或截断时不推断淘汰最终名次", () =>
        {
            var partial = new Case(true);
            partial.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            partial.Feed("TAG_CHANGE Entity=5 tag=DAMAGE value=45");
            partial.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=1");
            partial.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            Require(!partial.Facts<PlayerOutcome>().Any(o => o.FinalPlacement != null), "部分名单被当作完整排行榜");

            var duplicate = EightRankedPlayers();
            duplicate.Feed("TAG_CHANGE Entity=106 tag=DAMAGE value=36");
            duplicate.Feed("TAG_CHANGE Entity=104 tag=PLAYER_LEADERBOARD_PLACE value=2");
            duplicate.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            Require(!duplicate.Facts<PlayerOutcome>().Any(o => o.PlayerId == 6 && o.FinalPlacement != null), "重复榜位未收敛便确认");

            var truncated = EightRankedPlayers();
            truncated.Feed("TAG_CHANGE Entity=106 tag=DAMAGE value=36");
            truncated.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=1");
            truncated.Engine.FinishInput();
            Require(!truncated.Facts<PlayerOutcome>().Any(o => o.PlayerId == 6 && o.FinalPlacement != null), "截断EOF被当作排行批次结束");
            truncated.Engine.NotifySourceGap("outcome_gap", "gap", DateTimeOffset.UtcNow);
            truncated.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=1");
            truncated.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            Require(!truncated.Facts<PlayerOutcome>().Any(o => o.PlayerId == 6 && o.FinalPlacement != null), "缺口前的全局排行用于推断");
        });
        run("本机已进入招募时，远端玩家的淘汰排行榜仍可在当前回合立即确认", () =>
        {
            var f = EightRankedPlayers();
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            f.Feed("TAG_CHANGE Entity=106 tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=104 tag=PLAYER_LEADERBOARD_PLACE value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=4");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            var final = f.Sink.Events.Last(e => e.Data is PlayerOutcome o && o.PlayerId == 6);
            Require(final.Data is PlayerOutcome { FinalPlacement: 6 } && final.GameRound == 2 && final.Phase == "recruit",
                "远端淘汰被本机招募阶段挡住，等待了下一回合");
        });
        run("排行批次后直接进入下一回合时，最终名次保留原出局回合", () =>
        {
            var f = EightRankedPlayers();
            f.Feed("TAG_CHANGE Entity=106 tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=104 tag=PLAYER_LEADERBOARD_PLACE value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=4");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            var final = f.Sink.Events.First(e => e.Data is PlayerOutcome { PlayerId: 6, FinalPlacement: 6 });
            Require(final.GameRound == 1 && final.Phase == "combat", "排行批次被下一回合TURN改写为下一回合出局");
        });
        run("完整终局榜位允许更正同回合出局者的名次，保留此前独立观测", () =>
        {
            var f = EightRankedPlayers();
            foreach (var player in Enumerable.Range(3, 4))
            {
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
            }
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            f.Feed("TAG_CHANGE Entity=103 tag=PLAYER_LEADERBOARD_PLACE value=4");
            f.Feed("TAG_CHANGE Entity=104 tag=PLAYER_LEADERBOARD_PLACE value=3");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 3).FinalPlacement == 3,
                "未完整终局时单条实时榜位改写已登记结果");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=4");
            f.Feed("TAG_CHANGE Entity=5 tag=DAMAGE value=45");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=2");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            var latest = f.Facts<PlayerOutcome>().GroupBy(o => o.PlayerId).Select(g => g.Last()).ToArray();
            Require(latest.Length == 8 && latest.All(o => o.Evidence.Contains("complete_eight_player_terminal_leaderboard"))
                && latest.Single(o => o.PlayerId == 3).FinalPlacement == 4
                && latest.Single(o => o.PlayerId == 4).FinalPlacement == 3,
                "同回合三四名终局交换未整组更正");
            Require(f.Facts<PlayerOutcome>().Any(o => o.PlayerId == 3 && o.FinalPlacement == 3),
                "终局更正删除了出局当时的事实记录");
        });
        run("不完整、重复榜位或有缺口的终局不能更正已登记名次", () =>
        {
            foreach (var mode in new[] { "living", "duplicate", "gap" })
            {
                var f = EightRankedPlayers();
                foreach (var player in Enumerable.Range(3, 4))
                {
                    f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
                    f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
                }
                f.Feed("TAG_CHANGE Entity=103 tag=PLAYER_LEADERBOARD_PLACE value=4");
                f.Feed("TAG_CHANGE Entity=104 tag=PLAYER_LEADERBOARD_PLACE value=3");
                if (mode != "living")
                {
                    f.Feed("TAG_CHANGE Entity=5 tag=DAMAGE value=45");
                    f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=2");
                }
                if (mode == "duplicate") f.Feed("TAG_CHANGE Entity=104 tag=PLAYER_LEADERBOARD_PLACE value=4");
                if (mode == "gap") f.Engine.NotifySourceGap("terminal_gap", "gap", DateTimeOffset.UtcNow);
                f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
                Require(!f.Facts<PlayerOutcome>().Any(o => o.Evidence.Contains("complete_eight_player_terminal_leaderboard"))
                    && f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 3).FinalPlacement == 3,
                    "不可靠终局更正了名次：" + mode);
            }
        });
        run("采集缺口前未确认的伤害和旧榜位不能拼成最终名次，完整新证据可恢复判断", () =>
        {
            var f = new Case(true);
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=6");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Feed("TAG_CHANGE Entity=5 tag=DAMAGE value=45");
            f.Engine.NotifySourceGap("outcome_gap", "gap", DateTimeOffset.UtcNow);
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2).FinalPlacement == null,
                "缺口前未确认旧榜位被提升为最终名次");
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8");
            f.Feed("TAG_CHANGE Entity=5 tag=HEALTH value=40");
            f.Feed("TAG_CHANGE Entity=5 tag=DAMAGE value=45");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=4");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=5");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2).FinalPlacement == null,
                "缺口后的初始负血快照被提升为最终名次");
            f.Feed("TAG_CHANGE Entity=4 tag=HEALTH value=40");
            f.Feed("TAG_CHANGE Entity=4 tag=DAMAGE value=0");
            f.Feed("TAG_CHANGE Entity=4 tag=PLAYER_LEADERBOARD_PLACE value=7");
            for (var player = 3; player <= 8; player++)
            {
                f.Feed($"FULL_ENTITY - Creating ID={100 + player} CardID=TB_BaconShop_HERO_28");
                f.Feed("tag=CARDTYPE value=HERO"); f.Feed($"tag=PLAYER_ID value={player}");
                f.Feed("tag=CONTROLLER value=14"); f.Feed("tag=ZONE value=SETASIDE");
                f.Feed("tag=HEALTH value=30"); f.Feed("tag=DAMAGE value=0");
                f.Feed($"tag=PLAYER_LEADERBOARD_PLACE value={player - 2}"); f.Feed("definition_end");
            }
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=7");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2).FinalPlacement == null,
                "首次完整缺口后榜单不应跳过后续边界确认");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=8");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=9");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2).FinalPlacement == 8,
                "缺口后完整新伤害和榜位不能恢复最终名次判断");
            f.Engine.NotifySourceGap("later_gap", "gap", DateTimeOffset.UtcNow);
            f.Feed("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=7");
            Require(f.Facts<PlayerOutcome>().Last(o => o.PlayerId == 2).FinalPlacement == 8,
                "后续缺口清掉了已证实的最终名次");
        });
    }
}
