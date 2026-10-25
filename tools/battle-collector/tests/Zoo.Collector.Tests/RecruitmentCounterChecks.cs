using System.Text.Json;
using Zoo.Collector.Core;

internal static class RecruitmentCounterChecks
{
    private sealed class Sink(bool countersOnly = false) : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value)
        {
            if (!countersOnly || value.Kind == "recruitment_counters") Events.Add(value);
        }
    }

    // These are actual Power.log grammar records, fed through the parser and
    // trace reducer rather than calling the counter implementation directly.
    private sealed class Fixture
    {
        public readonly Sink Sink;
        public readonly CollectorEngine Engine;
        public readonly List<LogInput> Lines = [];
        private long offset;
        private readonly int localPlayerId;
        public Fixture(bool countersOnly = false, bool start = true, int playerId = 1)
        {
            localPlayerId = playerId;
            Sink = new(countersOnly); Engine = new(Sink);
            if (start) StartGame();
        }

        public void StartGame(int? used = null)
        {
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed($"Player EntityID=2 PlayerID={localPlayerId} GameAccountId=[hi=1 lo=1]");
            Feed("tag=RESOURCES value=10");
            if (used is int initial) Feed($"tag=RESOURCES_USED value={initial}");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]");
            Feed("tag=BACON_DUMMY_PLAYER value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=TB_BaconShopBob");
            Raw($"D 12:00:00.0000000 GameState.DebugPrintGame() - PlayerID={localPlayerId}, PlayerName=测试玩家#1000");
            Card(100, "TB_BaconShop_8p_Reroll_Button", "GAME_MODE_BUTTON", localPlayerId);
            Feed("tag=COST value=1"); Turn(1);
        }
        public void Feed(string body) => Raw("D 12:00:00.0000000 GameState.DebugPrintPower() - " + body);
        public void Raw(string text)
        {
            var line = new LogInput(text, "recruitment-counter-fixture", ++offset,
                DateTimeOffset.Parse("2026-10-12T12:00:00+08:00"), true);
            Lines.Add(line); Engine.Feed(line);
        }
        public void Turn(int turn) => Feed($"TAG_CHANGE Entity=GameEntity tag=TURN value={turn}");
        public void Used(int used, int entity = 2) => Feed($"TAG_CHANGE Entity={entity} tag=RESOURCES_USED value={used}");
        public void Temp(int temporary) => Feed($"TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value={temporary}");
        public void Resources(int resources) => Feed($"TAG_CHANGE Entity=2 tag=RESOURCES value={resources}");
        public void Spent(int spent) => Feed($"TAG_CHANGE Entity=2 tag=NUM_RESOURCES_SPENT_THIS_GAME value={spent}");
        public void BeginPayment() => Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button", localPlayerId);
        public void EndPayment() => Feed("BLOCK_END");
        public void Card(int id, string card, string type, int owner)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={owner}"); Feed("tag=ZONE value=PLAY"); Feed("tag=ZONE_POSITION value=1");
        }
        public void Block(string type, int id, string card, int owner = 1) => Feed(
            $"BLOCK_START BlockType={type} Entity=[entityName=测试实体 id={id} zone=PLAY zonePos=0 cardId={card} player={owner}] EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
        public void Refresh()
        {
            Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button");
            Block("POWER", 100, "TB_BaconShop_8p_Reroll_Button"); Feed("BLOCK_END"); Feed("BLOCK_END");
        }
        public RecruitmentCounters Last(int player = 1, AccountKey? observer = null) => Sink.Events.Select(e => e.Data)
            .OfType<RecruitmentCounters>().Last(c => c.PlayerId == player && (observer == null || c.ObserverAccountId == observer));
        public void Flush() { Feed("counter_fixture_boundary"); Engine.FlushRecruitmentObservation(); }
    }

    public static void Register(Action<string, Action> run)
    {
        run("招募计数真实刷新fixture只计一次trace，不叠加shop_action和POWER", () =>
        {
            var f = NewFixture();
            foreach (var line in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "fixtures", "real-shop-refresh.powerlog"))) f.Raw(line);
            f.Flush();
            Require(f.Sink.Events.Count(e => e.Kind == "shop_action" && e.Data is RecruitmentAction { Action: "refresh_shop" }) == 1);
            Require(f.Sink.Events.Count(e => e.Data is RecruitmentTrace { Action: "refresh_shop" }) == 1);
            Require(f.Last() is { RefreshesThisRound: 1, RefreshesThisGame: 1, CoinsSpentThisRound: 8, CoinsSpentThisGame: 8 });
            var before = f.Last(); f.Engine.FlushRecruitmentObservation(); f.Engine.FinishInput();
            Require(f.Last().RefreshesThisGame == before.RefreshesThisGame);
        });
        run("招募币数排除非Player和退款，无支付上下文的临时币下降只降级不猜花费", () =>
        {
            var f = NewFixture();
            Require(f.Last() is { CoinsSpentThisGame: 0, RoundComplete: true, GameComplete: true });
            f.Used(3); f.Used(3);
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=6");
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=1");
            f.Feed("TAG_CHANGE Entity=2 tag=TEMP_RESOURCES value=0");
            f.Used(2); f.Used(4);
            f.Used(100, 3); // The synthetic bartender is never a real player.
            f.Card(101, "BGS_004", "MINION", 1); f.Flush(); f.Used(50, 101);
            Require(f.Last() is { CoinsSpentThisRound: 5, CoinsSpentThisGame: 5, GameComplete: false });
            Require(f.Last().Evidence.Contains("round:unconfirmed_temporary_resource_decrease"));
        });
        run("招募真实临时币支付fixture包含混合支付和纯临时币，缺省NUM仍得相同结论", () =>
        {
            foreach (var reported in new[] { true, false })
            foreach (var sample in new[]
            {
                (File: "real-temp-mixed-payment.powerlog", Player: 2, Resources: 4, Temporary: 1, Spent: 3, Expected: 4),
                (File: "real-temp-only-payment.powerlog", Player: 6, Resources: 8, Temporary: 10, Spent: 26, Expected: 7)
            })
            {
                var f = NewFixture(playerId: sample.Player);
                f.Resources(sample.Resources); f.Temp(sample.Temporary);
                if (reported) f.Spent(sample.Spent);
                foreach (var line in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "fixtures", sample.File)))
                    if (reported || !line.Contains("NUM_RESOURCES_SPENT_THIS_GAME", StringComparison.Ordinal)) f.Raw(line);
                f.Flush();
                Require(f.Last(sample.Player).CoinsSpentThisRound == sample.Expected,
                    $"{sample.File}, reported={reported}: temporary payment was omitted or double counted");
                Require(f.Last(sample.Player) is { RoundComplete: true, GameComplete: true });
                var before = f.Last(sample.Player).CoinsSpentThisGame;
                f.Engine.FlushRecruitmentObservation(); f.Engine.FinishInput(); f.Engine.FinishInput();
                Require(f.Last(sample.Player).CoinsSpentThisGame == before);
            }
        });
        run("招募无NUM时纯临时币和混合支付在本地累计，临时币获得不计花费", () =>
        {
            var f = NewFixture(countersOnly: true); f.Temp(6);
            Require(f.Last().CoinsSpentThisGame == 0);
            f.BeginPayment(); f.Temp(3); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisRound: 3, CoinsSpentThisGame: 3, GameComplete: true });
            f.BeginPayment(); f.Temp(0); f.Used(2); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisRound: 8, CoinsSpentThisGame: 8, GameComplete: true });
            f.Temp(5); f.Used(-1); // Gains/refunds only establish the next baseline.
            Require(f.Last().CoinsSpentThisGame == 8);
            Require(f.Sink.Events.All(e => e.Kind == "recruitment_counters"));
        });
        run("招募支付段内T与R或signed U重排按不同字段顺序均不误计", () =>
        {
            foreach (var reversed in new[] { false, true })
            foreach (var target in new[] { "resources", "negative_used", "temporary_gain" })
            {
                var f = NewFixture();
                if (target != "temporary_gain") f.Temp(6);
                f.BeginPayment();
                Action temporary = () => f.Temp(target == "temporary_gain" ? 6 : 0);
                Action other = target switch
                {
                    "resources" => () => f.Resources(16),
                    "negative_used" => () => f.Used(-6),
                    _ => () => f.Used(6)
                };
                if (reversed) { other(); temporary(); } else { temporary(); other(); }
                f.EndPayment();
                Require(f.Last() is { CoinsSpentThisGame: 0, GameComplete: true },
                    $"Resource redistribution counted as spending: {target}, reversed={reversed}");
            }
        });
        run("招募回合临时币到期和R上限下降不计花费，下一次支付独立计入", () =>
        {
            var f = NewFixture(); f.Temp(6); f.Turn(2); f.Turn(3); f.Temp(0); f.Used(0);
            Require(f.Last() is { CoinsSpentThisRound: 0, CoinsSpentThisGame: 0, GameComplete: true });
            f.BeginPayment(); f.Resources(8); f.EndPayment();
            Require(f.Last().CoinsSpentThisGame == 0);
            f.Temp(2); f.BeginPayment(); f.Temp(0); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisRound: 2, CoinsSpentThisGame: 2, GameComplete: true });
        });
        run("招募已知NUM支付精确覆盖同段U和T，退款效果不减累计，NUM跨回合保留", () =>
        {
            var f = NewFixture(); f.Temp(3); f.Spent(10);
            f.BeginPayment(); f.Temp(0); f.Used(3); f.Spent(16); f.Spent(16);
            f.Block("POWER", 100, "TB_BaconShop_8p_Reroll_Button"); f.Used(1);
            f.Feed("BLOCK_END"); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisRound: 6, CoinsSpentThisGame: 6, GameComplete: true });
            f.Turn(2); f.Used(0); f.Turn(3); f.Temp(2);
            f.BeginPayment(); f.Temp(0); f.Spent(18); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisRound: 2, CoinsSpentThisGame: 8, GameComplete: true });
        });
        run("招募初见NUM累计值只作基线，不能把此前未见消费补进当前回合", () =>
        {
            var f = NewFixture(); f.Temp(3);
            f.BeginPayment(); f.Temp(0); f.Spent(103); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisRound: 3, CoinsSpentThisGame: 3 });
            f.Temp(2); f.BeginPayment(); f.Temp(0); f.Spent(105); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisRound: 5, CoinsSpentThisGame: 5 });
        });
        run("招募NUM缺席后恢复不能把已用资源计过的消费再累计一次", () =>
        {
            var f = NewFixture(); f.Spent(10); f.Temp(3);
            f.BeginPayment(); f.Temp(0); f.EndPayment(); // Three coins were counted without NUM.
            f.Temp(2); f.BeginPayment(); f.Temp(0); f.Spent(15); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisGame: 5, GameComplete: true });
            f.Used(1); // Standalone U changes also invalidate a stale cumulative baseline.
            f.Temp(1); f.BeginPayment(); f.Temp(0); f.Spent(17); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisGame: 7, GameComplete: true });
        });
        run("招募新回合临时币旧值未重置时遇到PLAY下降不能冒充支付", () =>
        {
            var f = NewFixture(); f.Temp(6); f.Turn(2); f.Turn(3);
            f.BeginPayment(); f.Temp(0); f.Used(0); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisGame: 0, RoundComplete: false, GameComplete: false });
            f.Temp(2); f.BeginPayment(); f.Temp(0); f.EndPayment();
            Require(f.Last().CoinsSpentThisGame == 2);
        });
        run("招募跨批flush不能把重排中间T下降提前提交，完整支付边界后只计一次", () =>
        {
            var f = NewFixture(); f.Temp(6); f.BeginPayment(); f.Temp(0);
            f.Engine.FlushRecruitmentObservation();
            Require(f.Last() is { CoinsSpentThisGame: 0, GameComplete: false });
            f.Used(-6); f.EndPayment(); f.Engine.FlushRecruitmentObservation();
            Require(f.Last() is { CoinsSpentThisGame: 0, GameComplete: true });
            f.Temp(3); f.BeginPayment(); f.Temp(0); f.Engine.FlushRecruitmentObservation();
            Require(f.Last().CoinsSpentThisGame == 0);
            f.EndPayment(); f.Engine.FlushRecruitmentObservation();
            Require(f.Last() is { CoinsSpentThisGame: 3, GameComplete: true });
        });
        run("招募EOF截断未知支付只给下界，已知NUM确认消费可保留且重复finish不重复计数", () =>
        {
            foreach (var reported in new[] { false, true })
            {
                var f = NewFixture(); f.Temp(6);
                if (reported) f.Spent(10);
                f.BeginPayment(); f.Temp(0);
                if (reported) f.Spent(16);
                f.Engine.FinishInput(); f.Engine.FinishInput();
                Require(f.Last().CoinsSpentThisGame == (reported ? 6 : 0));
                if (!reported)
                {
                    Require(f.Last() is { RoundComplete: false, GameComplete: false });
                    Require(f.Last().Evidence.Contains("round:incomplete_resource_payment"));
                }
            }
        });
        run("招募缺口后的T和NUM不得复用旧基线，重新观察后仅计新支付", () =>
        {
            var f = NewFixture(); f.Temp(6); f.Spent(10);
            f.Engine.NotifySourceGap("fixture_truncation", "temp-counter-gap", DateTimeOffset.UtcNow);
            f.Used(0); f.Resources(10);
            f.BeginPayment(); f.Temp(3); f.Spent(15); f.EndPayment();
            Require(f.Last().CoinsSpentThisGame == 0);
            f.BeginPayment(); f.Temp(1); f.Spent(17); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisGame: 2, RoundComplete: false, GameComplete: false });
        });
        run("招募Player重定义省略NUM不能复活旧累计基线跨缺口虚增消费", () =>
        {
            foreach (var gap in new[] { false, true })
            foreach (var truncated in new[] { false, true })
            {
                var f = NewFixture(); f.Spent(10); f.Temp(3);
                f.BeginPayment(); f.Temp(0); f.Spent(13); f.EndPayment();
                Require(f.Last().CoinsSpentThisGame == 3);
                if (gap) f.Engine.NotifySourceGap("fixture_truncation", "redefined-spent-counter-gap", DateTimeOffset.UtcNow);
                f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
                f.Feed("tag=RESOURCES value=10"); f.Feed("tag=RESOURCES_USED value=0");
                f.Feed("tag=TEMP_RESOURCES value=4"); // The replacement definition intentionally omits NUM.
                if (truncated) f.Engine.FinishInput(); else f.Flush();
                f.BeginPayment(); f.Temp(2); f.Spent(105); f.EndPayment();
                Require(f.Last().CoinsSpentThisGame == 5,
                    $"A retained NUM=13 was reused after replacement: gap={gap}, truncated={truncated}");
                Require(f.Last() is { RoundComplete: false, GameComplete: false });
                // NUM=105 is now a fresh baseline, so the next payment can use it.
                f.BeginPayment(); f.Temp(0); f.Spent(107); f.EndPayment();
                Require(f.Last().CoinsSpentThisGame == 7);
            }
        });
        run("招募Player重定义显式NUM建立新基线，值与旧定义相同也属于新观测", () =>
        {
            foreach (var baseline in new[] { 10, 100 })
            {
                var f = NewFixture(); f.Spent(10);
                f.Engine.NotifySourceGap("fixture_truncation", "explicit-spent-counter-gap", DateTimeOffset.UtcNow);
                f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
                f.Feed("tag=RESOURCES value=10"); f.Feed("tag=RESOURCES_USED value=0");
                f.Feed("tag=TEMP_RESOURCES value=4");
                f.Feed($"tag=NUM_RESOURCES_SPENT_THIS_GAME value={baseline}"); f.Flush();
                f.BeginPayment(); f.Temp(2); f.Spent(baseline + 2); f.EndPayment();
                Require(f.Last().CoinsSpentThisGame == 2);
                var replaySink = new Sink(); var restored = new CollectorEngine(replaySink);
                foreach (var line in f.Lines) restored.Feed(line);
                Require(replaySink.Events.Select(e => e.Data).OfType<RecruitmentCounters>().Last().CoinsSpentThisGame == 2);
            }
        });
        run("招募缺口中断未闭合Player定义后新定义仍需丢弃旧NUM", () =>
        {
            var f = NewFixture();
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=10"); f.Feed("tag=NUM_RESOURCES_SPENT_THIS_GAME value=13");
            f.Engine.NotifySourceGap("definition_interrupted", "interrupted-player-counter-gap", DateTimeOffset.UtcNow);
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=10"); f.Feed("tag=RESOURCES_USED value=0");
            f.Feed("tag=TEMP_RESOURCES value=4"); f.Flush();
            f.BeginPayment(); f.Temp(2); f.Spent(105); f.EndPayment();
            Require(f.Last() is { CoinsSpentThisGame: 2, GameComplete: false });
        });
        run("招募Player定义中的负数或非数字NUM不能变成下一支付的差额基线", () =>
        {
            foreach (var invalid in new[] { "-5", "unknown" })
            {
                var f = NewFixture();
                f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
                f.Feed("tag=RESOURCES value=10"); f.Feed("tag=RESOURCES_USED value=0");
                f.Feed("tag=TEMP_RESOURCES value=4");
                f.Feed($"tag=NUM_RESOURCES_SPENT_THIS_GAME value={invalid}"); f.Flush();
                f.BeginPayment(); f.Temp(2); f.Spent(105); f.EndPayment();
                Require(f.Last() is { CoinsSpentThisGame: 2, GameComplete: false });
                Require(f.Last().Evidence.Contains("game:invalid_reported_resources_spent"));
            }
        });
        run("招募主动免费刷新和实际效果刷新均计数，法术和免费次数不猜币", () =>
        {
            var f = NewFixture();
            f.Feed("TAG_CHANGE Entity=100 tag=COST value=0"); f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=2");
            f.Refresh();
            f.Card(770, "BG24_Reward_313", "BATTLEGROUND_QUEST_REWARD", 1); f.Flush();
            f.Block("TRIGGER", 770, "BG24_Reward_313"); f.Block("POWER", 100, "TB_BaconShop_8p_Reroll_Button");
            f.Card(771, "BGS_004", "MINION", 9); f.Feed("BLOCK_END"); f.Feed("BLOCK_END"); f.Flush();
            Require(f.Sink.Events.Any(e => e.Data is RecruitmentTrace { Action: "refresh_shop_effect" }));
            Require(f.Last() is { RefreshesThisGame: 2, CoinsSpentThisGame: 0 });
        });
        run("招募signed U退款基线保留，负值到正值计真实差额，跨回合归零不算消费", () =>
        {
            var f = NewFixture();
            f.Used(-2); f.Used(1);
            Require(f.Last() is { CoinsSpentThisRound: 3, CoinsSpentThisGame: 3, GameComplete: true });
            f.Used(-2); f.Turn(2); f.Turn(3); f.Used(0);
            Require(f.Last() is { Round: 2, CoinsSpentThisRound: 0, CoinsSpentThisGame: 3, GameComplete: true });
            f.Used(-2); f.Used(1);
            Require(f.Last() is { CoinsSpentThisRound: 3, CoinsSpentThisGame: 6 });
        });
        run("招募回合和新局隔离，战斗期U变化不计招募花费", () =>
        {
            var f = NewFixture(); f.Refresh(); f.Used(3);
            var first = f.Last(); var firstSession = f.Sink.Events.Last(e => e.Kind == "recruitment_counters").SessionId;
            f.Turn(2); f.Used(0); f.Used(2); f.Turn(3); f.Used(4); f.Refresh();
            Require(f.Last() is { Round: 2, RefreshesThisRound: 1, RefreshesThisGame: 2,
                CoinsSpentThisRound: 2, CoinsSpentThisGame: 5, RoundComplete: true, GameComplete: true });
            Require(first is { Round: 1, RefreshesThisRound: 1, CoinsSpentThisGame: 3 });
            f.StartGame();
            Require(f.Last() is { Round: 1, RefreshesThisGame: 0, CoinsSpentThisGame: 0, GameComplete: true });
            Require(f.Sink.Events.Last(e => e.Kind == "recruitment_counters").SessionId != firstSession);
        });
        run("招募覆盖缺口后首个U只建基线，新回合恢复局部完整性但不伪造整局总数", () =>
        {
            var f = NewFixture(); f.Used(3); f.Refresh();
            f.Engine.NotifySourceGap("fixture_truncation", "counter-gap", DateTimeOffset.UtcNow);
            f.Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=8"); f.Turn(2); f.Turn(3);
            // A round-start economy snapshot must not silently reuse pre-gap U=3.
            f.Used(8); f.Used(10); f.Refresh();
            Require(f.Last() is { CoinsSpentThisGame: 5, CoinsSpentThisRound: 2,
                RefreshesThisGame: 2, GameComplete: false, RoundComplete: false, Quality: "partial" });
            f.Turn(4); f.Used(0); f.Temp(0); f.Turn(5); f.Used(1);
            Require(f.Last() is { Round: 3, CoinsSpentThisRound: 1, CoinsSpentThisGame: 6,
                RoundComplete: true, GameComplete: false, Quality: "partial" });
            Require(f.Last().Evidence.Contains("game:coverage_gap"));
        });
        run("招募跳TURN不发送信封与载荷回合不一致的旧结论", () =>
        {
            var f = NewFixture(); f.Used(3); f.Refresh(); f.Turn(5);
            var rows = f.Sink.Events.Where(e => e.Data is RecruitmentCounters).ToArray();
            Require(rows.All(e => e.GameRound == ((RecruitmentCounters)e.Data).Round),
                "Counter payload round did not match the transport envelope.");
            Require(f.Last() is { Round: 3, GameComplete: false, RoundComplete: false,
                CoinsSpentThisGame: 3, RefreshesThisGame: 1 });
            Require(f.Last().Evidence.Contains("game:missing_round_boundary"));
        });
        run("招募中途启动和恢复快照显式U不冒充从零消费", () =>
        {
            var f = NewFixture(start: false);
            f.Feed("GameEntity EntityID=1"); f.Feed("tag=STATE value=RUNNING"); f.Feed("tag=TURN value=11");
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            f.Feed("tag=RESOURCES value=10"); f.Feed("tag=RESOURCES_USED value=7");
            f.Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]"); f.Feed("tag=BACON_DUMMY_PLAYER value=1");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=TB_BaconShopBob");
            f.Used(9);
            Require(f.Last() is { Round: 6, CoinsSpentThisGame: 2, CoinsSpentThisRound: 2,
                GameComplete: false, RoundComplete: false, Quality: "partial" });
        });
        run("招募Player定义截断不能给缺失U授予零默认值", () =>
        {
            var f = NewFixture(start: false);
            f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1"); f.Turn(1);
            f.Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); f.Feed("tag=RESOURCES value=10");
            f.Engine.FinishInput(); f.Used(4); f.Used(5);
            Require(f.Last() is { CoinsSpentThisGame: 1, CoinsSpentThisRound: 1, GameComplete: false, RoundComplete: false });
        });
        run("招募视角切换按player保留独立下界，切回后不跨盲区推算消费", () =>
        {
            var f = NewFixture(); f.Used(3); f.Refresh();
            f.Feed("Player EntityID=4 PlayerID=2 GameAccountId=[hi=2 lo=2]"); f.Feed("tag=RESOURCES value=10"); f.Flush();
            f.Engine.ObserveIdentity(new("另一玩家#2000", new("2", "2"), null, [], "fixture", DateTimeOffset.UtcNow));
            f.Used(6, 4); f.Used(7, 4);
            Require(f.Last(2, new("2", "2")) is { RefreshesThisGame: 0, CoinsSpentThisGame: 1, GameComplete: false });
            Require(f.Last(1, new("2", "2")) is { RefreshesThisGame: 0, CoinsSpentThisGame: 0 });
            f.Engine.ObserveIdentity(new("测试玩家#1000", new("1", "1"), null, [], "fixture", DateTimeOffset.UtcNow));
            f.Used(9); f.Used(10); f.Refresh();
            Require(f.Last() is { RefreshesThisGame: 2, CoinsSpentThisGame: 4, GameComplete: false, RoundComplete: false });
            Require(f.Last(2, new("2", "2")).CoinsSpentThisGame == 1);
            Require(f.Last().ObserverAccountId == new AccountKey("1", "1") && f.Last().PlayerAccountId == new AccountKey("1", "1"));
        });
        run("招募详情关闭仍在Core累计，日志恢复和JSON保持相同totals与单调序列", () =>
        {
            var f = NewFixture(countersOnly: true); f.Refresh(); f.Used(2); f.Refresh();
            Require(f.Sink.Events.All(e => e.Kind == "recruitment_counters"));
            Require(f.Last() is { RefreshesThisGame: 2, CoinsSpentThisGame: 2 });
            var replaySink = new Sink(); var restored = new CollectorEngine(replaySink);
            foreach (var line in f.Lines) { restored.Feed(line); restored.Feed(line); }
            var latest = replaySink.Events.Select(e => e.Data).OfType<RecruitmentCounters>().Last();
            Require(CollectorJson.Serialize(f.Last()) == CollectorJson.Serialize(latest));
            var json = JsonSerializer.Deserialize<RecruitmentCounters>(CollectorJson.Serialize(latest), CollectorJson.Options)!;
            Require(json.RefreshesThisGame == 2 && json.CoinsSpentThisGame == 2);
            Require(replaySink.Events.Zip(replaySink.Events.Skip(1)).All(pair => pair.First.Sequence < pair.Second.Sequence));
        });
    }

    private static Fixture NewFixture(bool countersOnly = false, bool start = true, int playerId = 1)
    {
        return new Fixture(countersOnly, start, playerId);
    }
    private static void Require(bool result, string message = "招募累计计数断言失败")
    { if (!result) throw new Exception(message); }
}
