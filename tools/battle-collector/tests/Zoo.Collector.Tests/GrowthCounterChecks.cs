using System.Text.Json;
using Zoo.Collector.Core;

internal static class GrowthCounterChecks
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
        private long offset;
        public Case()
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=11]"); Feed("tag=HERO_ENTITY value=10");
            Feed("Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=22]"); Feed("tag=HERO_ENTITY value=20");
            Engine.ObserveIdentity(new("成长测试#1111", new("1", "11"), null, [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "TB_BaconShop_HERO_01", "HERO", 1); Feed("tag=PLAYER_ID value=1"); Feed("tag=HEALTH value=30");
            Card(20, "TB_BaconShop_HERO_02", "HERO", 15, "SETASIDE"); Feed("tag=PLAYER_ID value=2"); Feed("tag=HEALTH value=30");
            Card(30, "BGS_001", "MINION", 1); Feed("tag=ATK value=3"); Feed("tag=HEALTH value=4"); Feed("tag=ZONE_POSITION value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
        }
        public void Feed(string text) => Engine.Feed(new(
            "D 12:00:05.0000000 GameState.DebugPrintPower() - " + text,
            "growth-checks", ++offset, DateTimeOffset.UtcNow));
        public void Card(int id, string cardId, string type, int controller = 1, string zone = "PLAY")
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={cardId}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={controller}"); Feed($"tag=ZONE value={zone}");
        }
        public void Enchant(int id, string cardId, int attached = 30, int creator = 40, int controller = 1)
        {
            Card(id, cardId, "ENCHANTMENT", controller);
            Feed($"tag=ATTACHED value={attached}"); Feed($"tag=CREATOR value={creator}");
        }
        public void Complete() { Feed("definition_end"); Engine.FlushRecruitmentObservation(); }
        public LogObservation[] Growth(int id) => Sink.Events.Select(e => e.Data).OfType<LogObservation>()
            .Where(o => o.EntityId == id && o.Growth != null).ToArray();
        public EntitySnapshot ReplayEntity(int id, bool json = false)
        {
            var state = new ReplayState();
            foreach (var row in Sink.Events)
                state.Apply(json ? JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(row), CollectorJson.Options)! : row);
            return state.GetEntities().Single(e => e.EntityId == id);
        }
        public EntitySnapshot LiveBoardEntity(int id)
        {
            Engine.FlushRecruitmentObservation();
            return Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last().Board.Single(e => e.EntityId == id);
        }
    }
    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }
    private static AttachedEnchantmentSnapshot OnlyEnchantment(EntitySnapshot entity) => entity.Enchantments?.Single()
        ?? throw new Exception("显式附着的附魔没有出现在目标快照");

    public static void Register(Action<string, Action> run)
    {
        run("显式附魔与CREATOR来源在实时、typed和JSON回放保持一致", () =>
        {
            var f = new Case(); f.Card(40, "BGS_009", "MINION");
            f.Enchant(100, "BG_ShopBuff"); f.Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=6"); f.Feed("tag=TAG_SCRIPT_DATA_NUM_2 value=8"); f.Complete();
            foreach (var target in new[] { f.LiveBoardEntity(30), f.ReplayEntity(30), f.ReplayEntity(30, true) })
            {
                var effect = OnlyEnchantment(target);
                Require(effect.EntityId == 100 && effect.CardId == "BG_ShopBuff"
                    && effect.SourceEntityId == 40 && effect.SourceCardId == "BGS_009"
                    && effect.ScriptData["TAG_SCRIPT_DATA_NUM_1"] == "6"
                    && effect.Growth is { Attack: 6, Health: 8 }, "附魔绑定、来源、参数或属性在回放中丢失");
            }
        });
        run("未知脚本参数保留原值，不把NUM1和NUM2猜成攻血", () =>
        {
            var f = new Case(); f.Enchant(100, "TEST_UNKNOWN_ENCHANTMENT");
            f.Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=31"); f.Feed("tag=TAG_SCRIPT_DATA_NUM_2 value=42"); f.Complete();
            var effect = OnlyEnchantment(f.ReplayEntity(30, true));
            Require(effect.Growth == null && effect.ScriptData.Count == 2
                && effect.ScriptData["TAG_SCRIPT_DATA_NUM_2"] == "42", "未知脚本被错误解释或丢弃");
            Require(f.Growth(100).Length == 0 && GrowthCounterCatalog.Resolve("TEST_UNKNOWN_ENCHANTMENT", "TAG_SCRIPT_DATA_NUM_1",
                new Dictionary<string, string> { ["TAG_SCRIPT_DATA_NUM_1"] = "31" }) == null,
                "未知附魔变成了成长统计");
        });
        run("诺米饰品共用参数和野兽只加攻击按精确卡牌规则解释", () =>
        {
            var values = new Dictionary<string, string> { ["TAG_SCRIPT_DATA_NUM_1"] = "4", ["TAG_SCRIPT_DATA_NUM_2"] = "99" };
            var sticker = GrowthCounterCatalog.Resolve("BG30_MagicItem_544pe", "TAG_SCRIPT_DATA_NUM_1", values);
            var beast = GrowthCounterCatalog.Resolve("BG35_602e", "TAG_SCRIPT_DATA_NUM_1", values);
            Require(sticker is { Attack: 4, Health: 4 } && beast is { Attack: 4, Health: null }
                && !GrowthCounterCatalog.IsEnchantmentField("BG30_MagicItem_544pe", "TAG_SCRIPT_DATA_NUM_2")
                && !GrowthCounterCatalog.IsEnchantmentField("BG35_602e", "TAG_SCRIPT_DATA_NUM_2"), "脚本槽位被通用攻血规则覆盖");
        });
        run("完整成长定义合并为一条，动态变化一次且重复日志不发", () =>
        {
            var f = new Case(); f.Enchant(100, "BG_ShopBuff", 2);
            f.Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=6"); f.Feed("tag=TAG_SCRIPT_DATA_NUM_2 value=8"); f.Complete();
            var initial = f.Growth(100);
            Require(initial.Length == 1 && initial[0].Growth is { Attack: 6, Health: 8 }
                && initial[0].Evidence == "observed_growth_snapshot", "定义中间值被逐条误报或初态缺失");
            f.Feed("TAG_CHANGE Entity=100 tag=TAG_SCRIPT_DATA_NUM_1 value=7");
            f.Feed("TAG_CHANGE Entity=100 tag=TAG_SCRIPT_DATA_NUM_1 value=7");
            var all = f.Growth(100);
            Require(all.Length == 2 && all[^1].BeforeValue == "6" && all[^1].Growth is { Attack: 7, Health: 8 }
                && all[^1].Evidence == "observed_growth_change" && initial[0].Growth!.Attack == 6,
                "动态成长重复、缺失或反写了旧快照");
        });
        run("血宝石原值加一，镜像附魔不计入玩家成长", () =>
        {
            var f = new Case();
            f.Feed("TAG_CHANGE Entity=2 tag=BACON_BLOODGEMBUFFATKVALUE value=2");
            f.Feed("TAG_CHANGE Entity=2 tag=BACON_BLOODGEMBUFFHEALTHVALUE value=5");
            var counter = f.Growth(2).Last();
            Require(counter.PlayerId == 1 && counter.Growth is { Attack: 3, Health: 6 }, "血宝石未按原值加一显示");
            f.Enchant(100, "Bacon_TagTransferPlayerE", 2);
            f.Feed("tag=BACON_BLOODGEMBUFFATKVALUE value=99"); f.Feed("tag=BACON_BLOODGEMBUFFHEALTHVALUE value=99"); f.Complete();
            f.Feed("TAG_CHANGE Entity=100 tag=BACON_BLOODGEMBUFFATKVALUE value=100");
            Require(f.Growth(100).Length == 0 && f.Growth(2).Length == 2, "镜像附魔污染了玩家计数");
            var zero = GrowthCounterCatalog.Resolve(null, "BACON_BLOODGEMBUFFATKVALUE",
                new Dictionary<string, string> { ["BACON_BLOODGEMBUFFATKVALUE"] = "0" });
            Require(zero is { Attack: 1, Health: null }, "零原值或尚未观察的生命分量被错误解释");
        });
        run("甲虫仅显示额外增益且亡灵保留NUM2生命分量", () =>
        {
            var values = new Dictionary<string, string> { ["TAG_SCRIPT_DATA_NUM_1"] = "2", ["TAG_SCRIPT_DATA_NUM_2"] = "7" };
            var beetle = GrowthCounterCatalog.Resolve("BG31_808pe", "TAG_SCRIPT_DATA_NUM_1", values);
            var undead = GrowthCounterCatalog.Resolve("BG25_011pe", "TAG_SCRIPT_DATA_NUM_2", values);
            Require(beetle is { Attack: 2, Health: 7 } && beetle.Label.Contains("额外", StringComparison.Ordinal),
                "甲虫计数硬编码了初始1/1，混淆实际版本基础属性");
            Require(undead is { Attack: 2, Health: 7 }
                && GrowthCounterCatalog.IsEnchantmentField("BG25_011pe", "TAG_SCRIPT_DATA_NUM_2"), "亡灵生命分量被忽略");
        });
        run("附魔按ATTACHED目标归属，对手英雄PLAYER_ID优先于复用控制侧", () =>
        {
            var f = new Case(); f.Enchant(100, "BG_ShopBuff", 20, controller: 1);
            f.Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=6"); f.Feed("tag=TAG_SCRIPT_DATA_NUM_2 value=8"); f.Complete();
            Require(f.Growth(100).Single().PlayerId == 2
                && f.Growth(100).Single().Growth?.AttachedEntityId == 20, "把对手附着增益归给了本方控制侧");
        });
        run("明确附着但目标尚未揭示时保留未知归属", () =>
        {
            var f = new Case(); f.Enchant(100, "BG_ShopBuff", 999, controller: 1);
            f.Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=6"); f.Complete();
            Require(f.Growth(100).Single().PlayerId == null, "将尚未揭示目标的增益猜作附魔控制者所有");
            f.Card(999, "TB_BaconShop_HERO_03", "HERO", 15, "SETASIDE");
            f.Feed("tag=PLAYER_ID value=2"); f.Feed("tag=HEALTH value=30"); f.Complete();
            f.Feed("TAG_CHANGE Entity=100 tag=TAG_SCRIPT_DATA_NUM_1 value=7");
            Require(f.Growth(100).Last().PlayerId == 2, "目标揭示后没有使用明确玩家归属");
        });
        run("解除和重绑附着更新目标，移除或隐藏附魔后实时与回放一致", () =>
        {
            var f = new Case(); f.Enchant(100, "BG_ShopBuff"); f.Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=6"); f.Complete();
            f.Feed("TAG_CHANGE Entity=100 tag=ATTACHED value=20"); f.Complete();
            Require(f.LiveBoardEntity(30).Enchantments?.Count == 0 && f.ReplayEntity(30, true).Enchantments?.Count == 0
                && OnlyEnchantment(f.ReplayEntity(20)).EntityId == 100, "附着重绑留下了旧目标副本");
            f.Feed("TAG_CHANGE Entity=100 tag=ATTACHED value=0"); f.Complete();
            Require(f.ReplayEntity(20, true).Enchantments?.Count == 0, "解除附着仍残留效果");
            f.Feed("TAG_CHANGE Entity=100 tag=ATTACHED value=30"); f.Complete();
            f.Feed("TAG_CHANGE Entity=100 tag=ZONE value=REMOVEDFROMGAME"); f.Complete();
            Require(f.LiveBoardEntity(30).Enchantments?.Count == 0 && f.ReplayEntity(30, true).Enchantments?.Count == 0,
                "移除附魔仍显示在目标上");
            f.Feed("TAG_CHANGE Entity=100 tag=ZONE value=PLAY"); f.Complete();
            f.Feed("HIDE_ENTITY - Entity=100 tag=ZONE value=SETASIDE"); f.Complete();
            Require(f.LiveBoardEntity(30).Enchantments?.Count == 0 && f.ReplayEntity(30, true).Enchantments?.Count == 0,
                "隐藏附魔后仍泄漏原效果");
        });
        run("新对局复用实体编号不残留旧附魔", () =>
        {
            var f = new Case(); f.Enchant(100, "BG_ShopBuff"); f.Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=6"); f.Complete();
            Require(OnlyEnchantment(f.ReplayEntity(30)).EntityId == 100, "测试初始附着缺失");
            f.Feed("CREATE_GAME"); f.Feed("GameEntity EntityID=1");
            f.Card(30, "BGS_001", "MINION"); f.Feed("tag=ATK value=3"); f.Feed("tag=HEALTH value=4"); f.Complete();
            Require(f.ReplayEntity(30).Enchantments?.Count == 0 && f.ReplayEntity(30, true).Enchantments?.Count == 0,
                "新对局复用了之前的附魔关联");
        });
    }
}
