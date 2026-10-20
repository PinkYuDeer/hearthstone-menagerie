namespace Zoo.Collector.Core;

public sealed record GrowthCounterSnapshot(string Kind, string Label, string Scope,
    int? Attack, int? Health, int? Count = null, int? AttachedEntityId = null,
    int? SourceEntityId = null, string? SourceCardId = null, string? SourceName = null);

// Exact card/slot rules verified against battlestream and HDT counters. Script
// slots have no universal ATK/HEALTH meaning. Values belong to this entity;
// reconnect snapshots, mirrors and combat copies must never be summed here.
public static class GrowthCounterCatalog
{
    private sealed record Rule(string Kind, string Label, string Scope, bool Attack = true,
        bool Health = true, int Base = 0, bool SharedSlot = false);
    private static readonly IReadOnlyDictionary<string, Rule> Cards = new Dictionary<string, Rule>(StringComparer.Ordinal)
    {
        ["BG_ShopBuff"] = new("shop", "酒馆全体增益", "player"),
        ["BG_ShopBuff_Elemental"] = new("nomi", "诺米元素酒馆增益", "player"),
        ["BG30_MagicItem_544pe"] = new("nomi_sticker", "诺米饰品增益", "player", SharedSlot: true),
        ["BG34_855pe"] = new("nomi_all", "时空诺米全体增益", "player"),
        ["BG34_689e2"] = new("bloodgem_barrage", "鲜血宝石弹幕增益", "player"),
        ["BG34_402pe"] = new("whelp", "雏龙增益", "player"),
        ["BG31_808pe"] = new("beetle", "甲虫额外增益", "player"),
        ["BG34_854pe"] = new("rightmost", "最右侧随从增益", "player"),
        ["BG25_011pe"] = new("undead", "亡灵增益", "player"),
        ["BG34_170e"] = new("volumizer", "音量增幅增益", "player"),
        ["BG35_602e"] = new("beast", "野兽召唤攻击增益", "minion", Health: false)
    };
    private static readonly IReadOnlyDictionary<string, (string Kind, string Label, bool Attack, int Base)> PlayerFields =
        new Dictionary<string, (string, string, bool, int)>(StringComparer.Ordinal)
        {
            ["BACON_BLOODGEMBUFFATKVALUE"] = ("bloodgem", "鲜血宝石属性", true, 1),
            ["BACON_BLOODGEMBUFFHEALTHVALUE"] = ("bloodgem", "鲜血宝石属性", false, 1),
            ["BACON_ELEMENTAL_BUFFATKVALUE"] = ("elemental", "元素额外增益", true, 0),
            ["BACON_ELEMENTAL_BUFFHEALTHVALUE"] = ("elemental", "元素额外增益", false, 0),
            ["TAVERN_SPELL_ATTACK_INCREASE"] = ("tavern_spell", "酒馆法术增益", true, 0),
            ["TAVERN_SPELL_HEALTH_INCREASE"] = ("tavern_spell", "酒馆法术增益", false, 0)
        };
    private static readonly IReadOnlyDictionary<string, (string Kind, string Label, string Scope)> Counts =
        new Dictionary<string, (string, string, string)>(StringComparer.Ordinal)
        {
            ["BG25_008pe"] = ("eternal_knight", "永恒骑士死亡计数", "player"),
            ["BG_TTN_401pe"] = ("automaton", "星元自动机召唤计数", "player"),
            ["BG26_147e"] = ("accordotron", "手风琴磁力每回合金币", "minion")
        };
    public static bool IsPlayerField(string tag) => PlayerFields.ContainsKey(tag) || tag is "3809" or "BACON_FODDERS_IN_REFRESH";
    public static bool IsEnchantmentField(string? cardId, string tag) => cardId != null &&
        (Counts.ContainsKey(cardId) && tag == "TAG_SCRIPT_DATA_NUM_1" || Cards.TryGetValue(cardId, out var rule)
            && (tag == "TAG_SCRIPT_DATA_NUM_1" && rule.Attack || tag == "TAG_SCRIPT_DATA_NUM_2" && rule.Health && !rule.SharedSlot));
    public static LogFieldDescription? Describe(string? cardId, string tag)
    {
        if (tag == "3809") return new("growth", "纳迦施法成长原始计数（3809）", "counter", true);
        if (tag == "BACON_FODDERS_IN_REFRESH") return new("recruit", "下次刷新恶魔饲料数量", "counter", true);
        if (PlayerFields.TryGetValue(tag, out var field)) return new("growth", field.Label + (field.Attack ? "攻击原值" : "生命原值"), "counter", true);
        if (!IsEnchantmentField(cardId, tag)) return null;
        if (Counts.TryGetValue(cardId!, out var count)) return new("growth", count.Label, "counter", true);
        var rule = Cards[cardId!];
        return new("growth", rule.Label + (rule.SharedSlot ? "共同增量" : tag.EndsWith("_1", StringComparison.Ordinal) ? "攻击增量" : "生命增量"), "counter", true);
    }
    public static IEnumerable<string> Fields(string? cardId, string tag) => tag is "3809" or "BACON_FODDERS_IN_REFRESH" ? [tag] : IsPlayerField(tag)
        ? PlayerFields.Where(p => PlayerFields.TryGetValue(tag, out var field) && p.Value.Kind == field.Kind).Select(p => p.Key)
            .Concat(tag == "3809" ? ["3809"] : [])
        : new[] { "TAG_SCRIPT_DATA_NUM_1", "TAG_SCRIPT_DATA_NUM_2" }.Where(t => IsEnchantmentField(cardId, t));
    public static GrowthCounterSnapshot? Resolve(string? cardId, string tag, IReadOnlyDictionary<string, string> tags)
    {
        int? Number(string key, int basis = 0) => tags.TryGetValue(key, out var value) && int.TryParse(value, out var number)
            && number >= 0 && number <= int.MaxValue - basis ? number + basis : null;
        int? Link(string key) => Number(key) is > 0 and var id ? id : null;
        if (tag == "3809") return new("naga_spells", "纳迦施法成长", "player", null, null, Number(tag));
        if (tag == "BACON_FODDERS_IN_REFRESH") return new("demon_fodder", "下次刷新恶魔饲料数量", "player", null, null, Number(tag));
        if (PlayerFields.TryGetValue(tag, out var field))
        {
            int? Component(bool attack) => PlayerFields.Where(p => p.Value.Kind == field.Kind && p.Value.Attack == attack)
                .Select(p => Number(p.Key, p.Value.Base)).FirstOrDefault();
            return new(field.Kind, field.Label, "player", Component(true), Component(false));
        }
        if (!IsEnchantmentField(cardId, tag)) return null;
        if (Counts.TryGetValue(cardId!, out var count)) return new(count.Kind, count.Label, count.Scope, null, null,
            Number("TAG_SCRIPT_DATA_NUM_1"), Link("ATTACHED"), Link("CREATOR"));
        var rule = Cards[cardId!];
        return new(rule.Kind, rule.Label, rule.Scope,
            rule.Attack ? Number("TAG_SCRIPT_DATA_NUM_1", rule.Base) : null,
            rule.Health ? Number(rule.SharedSlot ? "TAG_SCRIPT_DATA_NUM_1" : "TAG_SCRIPT_DATA_NUM_2", rule.Base) : null,
            AttachedEntityId: Link("ATTACHED"), SourceEntityId: Link("CREATOR"));
    }
    public static string EnchantmentCategory(string? cardId, string? creatorCardId = null) => cardId switch
    {
        "BG_ShopBuff_Ench" or "BG_ShopBuff_Elemental_Ench" or "BGS_104pe" => "诺米 / 酒馆增益",
        "BG31_859e" or "BG31_816e" or "BG32_846e" => "元素增益",
        "BG_Consumed" => "吞噬增益",
        _ when cardId != null && Cards.TryGetValue(cardId, out var rule) => rule.Label,
        _ when cardId != null && Counts.TryGetValue(cardId, out var count) => count.Label,
        _ when creatorCardId is "BGS_009" or "TB_BaconUps_082" => "光牙增益",
        _ => "附魔效果"
    };
}
