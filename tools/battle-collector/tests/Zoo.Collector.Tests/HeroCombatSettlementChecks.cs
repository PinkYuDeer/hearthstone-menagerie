using Zoo.Collector.Core;

internal static class HeroCombatSettlementChecks
{
    private sealed class Sink : IEventSink
    {
        public List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Fixture()
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]");
            Feed("tag=BACON_DUMMY_PLAYER value=1"); Feed("TAG_CHANGE Entity=3 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=2");
            Engine.ObserveIdentity(new("fixture#1000", new("1", "1"), "settlement", [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "TB_BaconShop_HERO_74", "HERO", 1, "PLAY"); Feed("tag=PLAYER_ID value=1"); Feed("tag=ARMOR value=0");
            Card(20, "BG32_HERO_001", "HERO", 9, "SETASIDE"); Feed("tag=PLAYER_ID value=2"); Feed("tag=ARMOR value=5");
            Card(100, "BGS_004", "MINION", 1, "PLAY");
            Feed("TAG_CHANGE Entity=2 tag=HERO_ENTITY value=10"); Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            Start("TRIGGER", 10); Feed("BLOCK_END");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            Card(21, "BG32_HERO_001", "HERO", 9, "PLAY");
            Feed("tag=PLAYER_ID value=2"); Feed("tag=BACON_COMBAT_PHASE_HERO value=1");
            Feed("tag=COPIED_FROM_ENTITY_ID value=20"); Feed("tag=ARMOR value=5"); Feed("definition_end");
            Sink.Events.Clear();
        }
        public void Feed(string text) => Engine.Feed(new("D 17:18:36.0000000 GameState.DebugPrintPower() - " + text,
            "hero-settlement-fixture", ++offset, DateTimeOffset.UtcNow));
        private void Card(int id, string card, string type, int controller, string zone)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={controller}"); Feed($"tag=ZONE value={zone}"); Feed("tag=HEALTH value=30");
        }
        public void Start(string type, int entity, int target = 0) =>
            Feed($"BLOCK_START BlockType={type} Entity={entity} EffectCardId= EffectIndex=0 Target={target} SubOption=-1");
        public void Attack(bool immune = false, int damage = 3)
        {
            Feed("TAG_CHANGE Entity=10 tag=ATK value=8"); Start("ATTACK", 10, 21);
            if (immune) Feed("TAG_CHANGE Entity=21 tag=IMMUNE value=1");
            else { Feed("TAG_CHANGE Entity=21 tag=ARMOR value=0"); Feed($"TAG_CHANGE Entity=21 tag=DAMAGE value={damage}"); }
            Feed("BLOCK_END");
        }
        public PlayerStateChange[] Losses => Sink.Events.Select(e => e.Data).OfType<PlayerStateChange>()
            .Where(c => c.PlayerId == 2 && c.Before != null && (c.Before.Health > c.After.Health || c.Before.Armor > c.After.Armor)).ToArray();
    }
    private static void Require(bool condition) { if (!condition) throw new Exception("Hero combat settlement assertion failed"); }
    public static void Register(Action<string, Action> run)
    {
        run("临时战斗英雄致死承接到持久英雄后立即补发对应死者即时榜单", () =>
        {
            var f = new Fixture(); f.Attack(damage: 35);
            f.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=35"); f.Feed("TAG_CHANGE Entity=20 tag=ARMOR value=0");
            Require(f.Sink.Events.Select(e => e.Data).OfType<PlayerStateFrame>().Any(frame => frame.Boundary == "lethal_combat"
                && frame.VictimPlayerId == 2 && frame.Players.Single(player => player.PlayerId == 2).Health <= 0));
        });
        run("对手临时英雄攻击结果承接到持久英雄分开扣血扣甲，仅记这次真实伤害", () =>
        {
            var f = new Fixture(); f.Attack();
            var result = f.Sink.Events.Select(e => e.Data).OfType<CombatSummary>().Single();
            Require(result.Outcome == "win" && result.DamageApplied == 8 && result.HealthLost == 3 && result.ArmorLost == 5);
            f.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3"); f.Feed("TAG_CHANGE Entity=20 tag=ARMOR value=0");
            Require(f.Losses.Length == 2 && f.Losses.All(c => c.Source is { Kind: "hero_attack", ActorEntityId: 10, TargetEntityId: 21,
                Evidence: "matched_persistent_hero_attack_settlement" }));
            f.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=4"); Require(f.Losses.Last().Source == null);
        });
        run("攻击前已经打开的效果上下文不会覆盖持久英雄结算的明确攻击来源", () =>
        {
            var f = new Fixture(); f.Start("PLAY", 100); f.Attack();
            f.Feed("TAG_CHANGE Entity=20 tag=ARMOR value=0"); f.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3");
            Require(f.Losses.Length == 2 && f.Losses.All(c => c.Source?.Kind == "hero_attack")); f.Feed("BLOCK_END");
        });
        run("新的自伤效果即使恰好同伤害也保留自身来源并撤销待结算来源", () =>
        {
            var f = new Fixture(); f.Attack(); f.Start("TRIGGER", 100, 20);
            f.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3"); f.Feed("BLOCK_END");
            Require(f.Losses.Single().Source is { Kind: "block_context", ActorEntityId: 100 });
            f.Feed("TAG_CHANGE Entity=20 tag=ARMOR value=0"); Require(f.Losses.Last().Source == null);
        });
        run("同一张卡新开的同型效果块不得被误认成攻击前旧上下文", () =>
        {
            var f = new Fixture(); f.Start("TRIGGER", 100, 20); f.Attack();
            f.Start("TRIGGER", 100, 20); f.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3");
            Require(f.Losses.Single().Source is { Kind: "block_context", ActorEntityId: 100 });
            f.Feed("BLOCK_END"); f.Feed("TAG_CHANGE Entity=20 tag=ARMOR value=0");
            Require(f.Losses.Last().Source?.Kind == "block_context"); f.Feed("BLOCK_END");
        });
        run("免疫未实际入血、护甲增长和不匹配数值都不能承接攻击来源", () =>
        {
            var immune = new Fixture(); immune.Attack(true); immune.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3");
            Require(immune.Losses.Single().Source == null);
            var armor = new Fixture(); armor.Attack(); armor.Feed("TAG_CHANGE Entity=20 tag=ARMOR value=7");
            armor.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3"); Require(armor.Losses.Single().Source == null);
            var mismatch = new Fixture(); mismatch.Attack(); mismatch.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=2");
            Require(mismatch.Losses.Single().Source == null);
        });
        run("结算来源不跨招募回合和日志缺口", () =>
        {
            var next = new Fixture(); next.Attack(); next.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            next.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3"); Require(next.Losses.Single().Source == null);
            var gap = new Fixture(); gap.Attack(); gap.Engine.NotifySourceGap("fixture", "hero-settlement-fixture", DateTimeOffset.UtcNow);
            gap.Feed("TAG_CHANGE Entity=20 tag=DAMAGE value=3"); Require(gap.Losses.Single().Source == null);
        });
    }
}
