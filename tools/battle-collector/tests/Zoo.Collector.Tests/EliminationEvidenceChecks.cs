using Zoo.Collector.Core;

internal static class EliminationEvidenceChecks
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
        private long line;
        public Case(int combatRound = 12, bool realShape = false)
        {
            Engine = new(Sink); Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); Feed("tag=HERO_ENTITY value=101");
            for (var id = 1; id <= 8; id++) Hero(realShape && id == 6 ? 171 : 100 + id, id);
            Feed($"TAG_CHANGE Entity=GameEntity tag=TURN value={combatRound * 2 - 1}");
            Feed($"TAG_CHANGE Entity=GameEntity tag=TURN value={combatRound * 2}");
        }
        public void Hero(int entity, int player, string? extra = null, string? omitTag = null)
        {
            Feed($"FULL_ENTITY - Creating ID={entity} CardID=TB_BaconShop_HERO_28");
            Feed("tag=CARDTYPE value=HERO"); Feed($"tag=PLAYER_ID value={player}"); Feed($"tag=CONTROLLER value={player}");
            Feed("tag=ZONE value=SETASIDE"); if (omitTag != "HEALTH") Feed("tag=HEALTH value=30"); Feed("tag=DAMAGE value=0");
            if (omitTag != "PLAYER_LEADERBOARD_PLACE") Feed($"tag=PLAYER_LEADERBOARD_PLACE value={player}");
            if (extra != null) Feed(extra); Feed("definition_end");
        }
        public void Feed(string text) => Engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
            "elimination-fixture", ++line, DateTimeOffset.UtcNow));
        public PlayerOutcome Latest(int player) => Sink.Events.Select(e => e.Data).OfType<PlayerOutcome>().Last(p => p.PlayerId == player);
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("真实致命攻击立即附带完整即时榜单，供河豚按动物规则结算", () =>
        {
            var f = new Case(10);
            f.Feed("BLOCK_START BlockType=ATTACK Entity=101 EffectCardId= EffectIndex=0 Target=102");
            f.Feed("TAG_CHANGE Entity=102 tag=DAMAGE value=35");
            f.Feed("BLOCK_END");
            var combat = f.Sink.Events.Last(e => e.Kind == "combat_result");
            Require(combat.Data is CombatSummary { Lethal: true }, "缺真实致命攻击");
            var frame = f.Sink.Events.Last(e => e.Data is PlayerStateFrame { Boundary: "lethal_combat" });
            Require(frame.Sequence > combat.Sequence && frame.Data is PlayerStateFrame { Players.Count: 8 } board
                && board.Players.Single(p => p.PlayerId == 2).Health <= 0, "即时榜单遗漏全员或仍显示河豚存活");
        });
        run("局部COMPLETE完整新鲜死者尾榜确认初始负血名次但不猜出局轮或活人名次", () =>
        {
            foreach (var mode in new[] { "complete", "missing_health", "missing_rank", "duplicate_rank" })
            {
                var f = new Case();
                f.Engine.NotifySourceGap("restored", "gap", DateTimeOffset.UtcNow);
                for (var player = 1; player <= 8; player++)
                    f.Hero(100 + player, player, player >= 4 ? "tag=DAMAGE value=35" : null,
                        player == 1 ? mode == "missing_health" ? "HEALTH" : mode == "missing_rank" ? "PLAYER_LEADERBOARD_PLACE" : null : null);
                if (mode == "duplicate_rank") f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=7");
                Require(f.Latest(4).FinalPlacement == null, "初始负血定义提前升格最终名次");
                f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
                for (var player = 4; player <= 8; player++)
                    Require(f.Latest(player).FinalPlacement == (mode == "complete" ? player : null)
                        && f.Latest(player).EliminationRound == null,
                        "局部终局负血快照证明错误：" + mode);
                for (var player = 1; player <= 3; player++)
                    Require(f.Latest(player).FinalPlacement == null, "局部终局制造活人最终名次");
                if (mode == "complete") Require(f.Latest(4).Evidence.Contains("complete_local_terminal_dead_tail"), "缺终局完整死者尾榜证据");
            }
        });
        run("局中恢复的历史缺口不永久阻挡随后连续致死和同轮名次更正", () =>
        {
            var f = new Case(11);
            // An actual source gap resets the proof generation. All eight
            // persistent heroes then receive fresh life/rank tags before death.
            f.Engine.NotifySourceGap("restored", "gap", DateTimeOffset.UtcNow);
            for (var player = 1; player <= 8; player++)
            {
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=HEALTH value=30");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=0");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
            }
            for (var player = 7; player <= 8; player++)
            {
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
            }
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=23");
            Require(f.Latest(7).EliminationRound == 11 && f.Latest(8).EliminationRound == 11,
                "历史缺口永久阻挡新连续世代出局证明");
            f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=8");
            f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=7");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            Require(f.Latest(7) is { FinalPlacement: 8, Settlement: not null }
                && f.Latest(8).FinalPlacement == 7, "历史缺口阻挡新世代完整结算更正");
            // The next combat can end the game without another recruit. Its
            // complete terminal roster may settle that same pair again.
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=24");
            for (var player = 2; player <= 6; player++)
            {
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
            }
            f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=7");
            f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=8");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            Require(f.Latest(7).FinalPlacement == 7 && f.Latest(8).FinalPlacement == 8
                && f.Latest(1).FinalPlacement == 1
                && f.Latest(7).Evidence.Contains("complete_eight_player_terminal_leaderboard"),
                "历史缺口阻挡新世代完整终局榜位更正");
        });
        run("缺口后缺失新鲜生命或榜位及局部结束均不宣布冠军且保留已证死者", () =>
        {
            foreach (var mode in new[] { "missing_health", "missing_rank", "local_complete" })
            {
                var f = new Case();
                f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=35");
                f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=8");
                Require(f.Latest(8).FinalPlacement == 8, "测试前提缺少已证死者");
                f.Engine.NotifySourceGap("restored", "gap", DateTimeOffset.UtcNow);
                for (var player = 1; player <= 8; player++)
                {
                    if (!(mode == "missing_health" && player == 1))
                        f.Feed($"TAG_CHANGE Entity={100 + player} tag=HEALTH value=30");
                    var alive = player == 1 || mode == "local_complete" && player == 2;
                    f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value={(alive ? 0 : 35)}");
                    if (!(mode == "missing_rank" && player == 1))
                        f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
                }
                f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
                Require(!f.Sink.Events.Any(e => e.Data is PlayerOutcome { PlayerId: 1, FinalPlacement: 1 }),
                    "缺口后不完整证明制造冠军：" + mode);
                Require(f.Latest(8).FinalPlacement == 8, "缺口后丢失已证死者名次：" + mode);
                if (mode == "local_complete")
                    Require(f.Latest(2).FinalPlacement == null, "局部结束制造活人最终亚军");
            }
        });
        run("历史缺口后局部COMPLETE可更正前轮死者但不确认两名活人", () =>
        {
            var f = new Case(11);
            f.Engine.NotifySourceGap("restored", "gap", DateTimeOffset.UtcNow);
            for (var player = 1; player <= 8; player++)
            {
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=HEALTH value=30");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=0");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
            }
            for (var player = 3; player <= 8; player++)
            {
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
            }
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=23");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=24");
            f.Feed("TAG_CHANGE Entity=103 tag=PLAYER_LEADERBOARD_PLACE value=6");
            f.Feed("TAG_CHANGE Entity=106 tag=PLAYER_LEADERBOARD_PLACE value=3");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            Require(f.Latest(3).FinalPlacement == 6 && f.Latest(6).FinalPlacement == 3
                && f.Latest(3).Evidence.Contains("stable_outcome_boundary:game_end_settlement"),
                "局部终局未根据完整死者榜更正前轮名次");
            Require(f.Latest(1).FinalPlacement == null && f.Latest(2).FinalPlacement == null,
                "死者结算把仍存活者榜位提升为最终名次");
        });
        run("局部COMPLETE缺新鲜生命或榜位不更正既有死者结算", () =>
        {
            foreach (var missing in new[] { "HEALTH", "PLAYER_LEADERBOARD_PLACE" })
            {
                var f = new Case(11);
                f.Engine.NotifySourceGap("restored", "gap", DateTimeOffset.UtcNow);
                for (var player = 1; player <= 8; player++)
                {
                    if (player != 1 || missing != "HEALTH")
                        f.Feed($"TAG_CHANGE Entity={100 + player} tag=HEALTH value=30");
                    f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=0");
                    if (player != 1 || missing != "PLAYER_LEADERBOARD_PLACE")
                        f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
                }
                for (var player = 3; player <= 8; player++)
                {
                    f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
                    f.Feed($"TAG_CHANGE Entity={100 + player} tag=PLAYER_LEADERBOARD_PLACE value={player}");
                }
                f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=23");
                f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=24");
                f.Feed("TAG_CHANGE Entity=103 tag=PLAYER_LEADERBOARD_PLACE value=6");
                f.Feed("TAG_CHANGE Entity=106 tag=PLAYER_LEADERBOARD_PLACE value=3");
                f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
                Require(f.Latest(3).FinalPlacement == 3 && f.Latest(6).FinalPlacement == 6,
                    "不完整新鲜终局榜错误更正已证死者：" + missing);
            }
        });
        run("唯一正血存活者遇不完整终局榜单不宣布冠军", () =>
        {
            var f = new Case();
            for (var player = 2; player <= 8; player++)
                f.Feed($"TAG_CHANGE Entity={100 + player} tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=7");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            Require(!f.Sink.Events.Any(e => e.Data is PlayerOutcome { PlayerId: 1, FinalPlacement: 1 }),
                "仅正血人数绕过完整终局榜位校验");
        });
        run("局中负血快照不锁首个榜位，后续完整招募榜确认当时名次", () =>
        {
            var f = new Case(12);
            f.Hero(106, 6, "tag=DAMAGE value=37");
            f.Hero(107, 7, "tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=106 tag=PLAYER_LEADERBOARD_PLACE value=8");
            f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=7");
            f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=6");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
            Require(f.Latest(6).FinalPlacement == null && f.Latest(7).FinalPlacement == null,
                "首次负血快照错误升格最终名次");
            f.Feed("TAG_CHANGE Entity=106 tag=PLAYER_LEADERBOARD_PLACE value=7");
            f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=8");
            Require(f.Latest(6).FinalPlacement == null && f.Latest(7).FinalPlacement == null,
                "未见后续边界先锁定晚入榜位");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=26");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=27");
            Require(f.Latest(6) is { FinalPlacement: 7, EliminationRound: null }
                && f.Latest(7) is { FinalPlacement: 8, EliminationRound: null },
                "后续完整招募未确认当前榜位，或伪造死亡回合");
            Require(f.Latest(6).Evidence.Contains("complete_later_recruit_dead_tail"), "缺少后续招募证明");
        });
        run("持久英雄第12轮致死即发淘汰事实，无名次重发也不延后到第13轮", () =>
        {
            var f = new Case(); f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=41");
            var death = f.Sink.Events.Single(e => e.Data is PlayerOutcome { PlayerId: 8, Eliminated: true });
            Require(death.GameRound == 12 && death.Data is PlayerOutcome { FinalPlacement: null, EliminationRound: null }, "致死回合或未确认名次错误");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
            Require(f.Latest(8) is { FinalPlacement: 8, Eliminated: true }, "招募边界未补充名次");
            Require(f.Latest(8) is { EliminationRound: 12, EliminationEvidence: { HealthBefore: 30, HealthAfter: -11,
                TransitionRound: 12, ConfirmationRound: 13, ConfirmationBoundary: "next_recruitment_boundary" } }, "缺少显式回合证明");
        });
        run("真实结构171英雄第11轮7到负5并于第12轮招募确认，名次5不代替轮次证据", () =>
        {
            var f = new Case(11, true);
            f.Feed("TAG_CHANGE Entity=171 tag=DAMAGE value=23");
            f.Feed("TAG_CHANGE Entity=171 tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=171 tag=PLAYER_LEADERBOARD_PLACE value=5");
            Require(f.Latest(6) is { FinalPlacement: 5, EliminationRound: null }, "下一招募前不应发布确认轮次");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=23");
            Require(f.Latest(6) is { FinalPlacement: 5, EliminationRound: 11,
                EliminationEvidence: { HeroEntityId: 171, TransitionTag: "DAMAGE", HealthBefore: 7, HealthAfter: -5,
                    TransitionRound: 11, ConfirmationRound: 12 } }, "真实结构回合证明错误");
            var proof = f.Latest(6).EliminationEvidence!;
            Require(proof.TransitionLine > 0 && proof.ConfirmationLine > proof.TransitionLine, "原始证明行缺失");
        });
        run("初始负血、致死后复活或覆盖缺口不制造确认淘汰轮次", () =>
        {
            foreach (var mode in new[] { "initial_negative", "recovered", "gap" })
            {
                var f = new Case();
                if (mode == "initial_negative") f.Hero(208, 8, "tag=DAMAGE value=35");
                else
                {
                    f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=35");
                    f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=8");
                    if (mode == "recovered") f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=0");
                    else f.Engine.NotifySourceGap("gap", "gap", DateTimeOffset.UtcNow);
                }
                f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
                Require(!f.Sink.Events.Any(e => e.Data is PlayerOutcome { EliminationRound: not null }), "无连续正到非正证明却发布回合：" + mode);
            }
        });
        run("独立淘汰轮次证明不依赖可用最终名次", () =>
        {
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=0");
            f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=35");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
            Require(f.Latest(8) is { FinalPlacement: null, Placement: null, Eliminated: true,
                EliminationRound: 12, EliminationEvidence: { ConfirmationRound: 13 } }, "缺名次不应丢失独立出局证明");
        });
        run("瞬时复制体、幽灵、免疫与未触发冰箱的零血均不发布真实淘汰", () =>
        {
            foreach (var flag in new[] { "tag=TRANSIENT_ENTITY value=1", "tag=BACON_COMBAT_PHASE_HERO value=1", "tag=BACON_IS_KEL_THUZAD value=1", "tag=COPIED_FROM_ENTITY_ID value=108" })
            {
                var f = new Case(); f.Hero(208, 8, flag); f.Feed("TAG_CHANGE Entity=208 tag=DAMAGE value=41");
                Require(!f.Sink.Events.Any(e => e.Data is PlayerOutcome { PlayerId: 8, Eliminated: true }), "复制体或幽灵误判：" + flag);
            }
            foreach (var ice in new[] { false, true })
            {
                var f = new Case();
                if (!ice) f.Feed("TAG_CHANGE Entity=108 tag=IMMUNE value=1");
                else { f.Feed("FULL_ENTITY - Creating ID=300 CardID=EX1_295"); f.Feed("tag=CONTROLLER value=8"); f.Feed("tag=ZONE value=SECRET"); f.Feed("definition_end"); }
                f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=41"); f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=29");
                Require(!f.Sink.Events.Any(e => e.Data is PlayerOutcome { PlayerId: 8, Eliminated: true }), "保护期间零血误判");
            }
        });
        run("同轮死亡的完整招募榜位置换仅更正死者，不给两名活人最终名次", () =>
        {
            var f = new Case();
            for (var p = 3; p <= 8; p++) { f.Feed($"TAG_CHANGE Entity={100 + p} tag=DAMAGE value=35"); f.Feed($"TAG_CHANGE Entity={100 + p} tag=PLAYER_LEADERBOARD_PLACE value={p}"); }
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25");
            f.Feed("TAG_CHANGE Entity=106 tag=PLAYER_LEADERBOARD_PLACE value=7");
            f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=6");
            Require(f.Latest(6).FinalPlacement == 6, "未封闭批次先行更正");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
            Require(f.Latest(6) is { FinalPlacement: 7, Settlement: not null } && f.Latest(7).FinalPlacement == 6, "完整结算未更正");
            Require(f.Latest(1).FinalPlacement == null && f.Latest(2).FinalPlacement == null, "局部结束误给活人最终1/2");
        });
        run("不同死亡轮、榜位重复或覆盖缺口不能触发结算名次更正", () =>
        {
            foreach (var mode in new[] { "different_round", "duplicate", "gap" })
            {
                var f = new Case(); f.Feed("TAG_CHANGE Entity=108 tag=DAMAGE value=35"); f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=8");
                if (mode == "different_round") { f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=25"); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=26"); }
                f.Feed("TAG_CHANGE Entity=107 tag=DAMAGE value=35"); f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=7");
                f.Feed($"TAG_CHANGE Entity=GameEntity tag=TURN value={(mode == "different_round" ? 27 : 25)}");
                if (mode == "gap") f.Engine.NotifySourceGap("gap", "gap", DateTimeOffset.UtcNow);
                f.Feed("TAG_CHANGE Entity=108 tag=PLAYER_LEADERBOARD_PLACE value=7");
                if (mode != "duplicate") f.Feed("TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=8");
                f.Feed("TAG_CHANGE Entity=GameEntity tag=1640 value=1");
                Require(f.Latest(8).FinalPlacement == 8 && f.Latest(7).FinalPlacement == 7, "不可靠结算被接受：" + mode);
            }
        });
    }
}
