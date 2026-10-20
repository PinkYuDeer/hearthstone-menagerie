using Zoo.Collector.Core;
using Zoo.Collector.Windows;

internal static class BattlestreamDisplayChecks
{
    public static void Run(Action<bool, string> check)
    {
        var gems = Fields("BACON_BLOODGEMBUFFATKVALUE=1", "BACON_BLOODGEMBUFFHEALTHVALUE=11");
        var gemDetail = Detail(null, "BACON_BLOODGEMBUFFATKVALUE", gems);
        check(gemDetail.Contains("攻击 +2") && gemDetail.Contains("生命 +12"),
            "鲜血宝石展示有效加成，原始1/11对应2/12");
        check(gemDetail.Contains("原值 1 / 11") && !gemDetail.Contains("当前档"),
            "鲜血宝石保留原始数值，不附加纳迦成长档位");

        var beetles = Fields("TAG_SCRIPT_DATA_NUM_1=298", "TAG_SCRIPT_DATA_NUM_2=100");
        var beetleDetail = Detail("BG31_808pe", "TAG_SCRIPT_DATA_NUM_1", beetles);
        check(beetleDetail.Contains("甲虫额外增益") && beetleDetail.Contains("攻击 +298")
            && beetleDetail.Contains("生命 +100") && beetleDetail.Contains("原值 298 / 100"),
            "甲虫只展示脚本记录的额外增益，不套用过期基础身材");
        check(!beetleDetail.Contains("攻击 +299") && !beetleDetail.Contains("攻击 +300")
            && !beetleDetail.Contains("最终") && !beetleDetail.Contains("总身材"),
            "甲虫额外增益不冒充最终身材");

        var undead = Fields("TAG_SCRIPT_DATA_NUM_1=8", "TAG_SCRIPT_DATA_NUM_2=6");
        var undeadDetail = Detail("BG25_011pe", "TAG_SCRIPT_DATA_NUM_2", undead);
        check(undeadDetail.Contains("亡灵增益") && undeadDetail.Contains("攻击 +8")
            && undeadDetail.Contains("生命 +6"), "亡灵计数包含SD2生命增益");
        var undeadObservation = Observation("BG25_011pe", "TAG_SCRIPT_DATA_NUM_2", undead);
        check(LogObservationPresenter.FieldLabel(undeadObservation, "TAG_SCRIPT_DATA_NUM_2") == "亡灵增益生命增量",
            "已验证亡灵脚本槽显示专用生命标签");

        var nagaDetail = Detail(null, "3809", Fields("3809=8"));
        check(nagaDetail.Contains("计数 8") && nagaDetail.Contains("当前档 3")
            && nagaDetail.Contains("下一档进度 2/3") && nagaDetail.Contains("原值 8"),
            "纳迦成长展示HDT明确的档位和下一档进度，并保留原值");
        var zeroNaga = Detail(null, "3809", Fields("3809=0"));
        check(zeroNaga.Contains("计数 0") && zeroNaga.Contains("当前档 1")
            && zeroNaga.Contains("下一档进度 0/3"), "纳迦零计数仍有第一档且没有负进度");

        foreach (var cardId in new[] { "BG25_008pe", "BG_TTN_401pe", "BG26_147e" })
        {
            var detail = Detail(cardId, "TAG_SCRIPT_DATA_NUM_1", Fields("TAG_SCRIPT_DATA_NUM_1=8"));
            check(detail.Contains("计数 8") && detail.Contains("原值 8")
                && !detail.Contains("当前档") && !detail.Contains("下一档")
                && !detail.Contains("攻击 +") && !detail.Contains("生命 +"),
                cardId + "的死亡/召唤/金币计数不套用纳迦档位或攻击生命含义");
        }

        var fodderDetail = Detail(null, "BACON_FODDERS_IN_REFRESH", Fields("BACON_FODDERS_IN_REFRESH=2"));
        check(fodderDetail.Contains("下次刷新恶魔饲料数量") && fodderDetail.Contains("计数 2")
            && !fodderDetail.Contains("当前档"), "恶魔饲料数量只作为刷新计数展示");

        // Unknown enchantment slots retain their source and raw values. A nearby
        // known creator does not prove that SD1 and SD2 encode attack and health.
        var creator = Entity(40, "BGS_009", "光牙来源", "MINION", Fields());
        var enchantment = Entity(50, "UNVERIFIED_ENCHANTMENT", "待解释附魔", "ENCHANTMENT",
            Fields("ATTACHED=90", "CREATOR=40", "TAG_SCRIPT_DATA_NUM_1=7", "TAG_SCRIPT_DATA_NUM_2=11"));
        var attached = AttachedEnchantmentResolver.Resolve(enchantment, creator)
            ?? throw new InvalidOperationException("附魔解析结果缺失");
        var observation = new LogObservation("enchantment", 50, 1, attached.Name, "TAG_SCRIPT_DATA_NUM_1", null, "7",
            enchantment.Tags, "fixture", enchantment.CardId, Enchantment: attached);
        var attachedDetail = LogObservationPresenter.Detail(observation);
        check(attached.Growth == null && attachedDetail.Contains("光牙增益")
            && attachedDetail.Contains("附着实体 90")
            && attachedDetail.Contains("来源 " + (CardNameCatalog.Resolve("BGS_009") ?? "光牙来源")),
            "附魔保留目标、明确来源和来源分类");
        check(attachedDetail.Contains("脚本数值 1 7") && attachedDetail.Contains("脚本数值 2 11")
            && !attachedDetail.Contains("攻击 +7") && !attachedDetail.Contains("生命 +11")
            && !attachedDetail.Contains("当前档"), "未知附魔脚本槽保留原值，不猜作攻血或成长档位");
        check(LogObservationPresenter.FieldLabel(observation, "TAG_SCRIPT_DATA_NUM_1") == "脚本数值 1"
            && GrowthCounterCatalog.Describe("UNVERIFIED_ENCHANTMENT", "TAG_SCRIPT_DATA_NUM_1") == null,
            "未知附魔没有继承其他卡牌的脚本槽语义");
    }

    private static Dictionary<string, string> Fields(params string[] values) => values
        .Select(value => value.Split('=', 2)).ToDictionary(pair => pair[0], pair => pair[1], StringComparer.Ordinal);

    private static LogObservation Observation(string? cardId, string tag, IReadOnlyDictionary<string, string> fields) =>
        new("growth", 50, 1, null, tag, null, fields[tag], fields, "fixture", cardId,
            GrowthCounterCatalog.Resolve(cardId, tag, fields) ?? throw new InvalidOperationException("缺少已验证的成长规则"));

    private static string Detail(string? cardId, string tag, IReadOnlyDictionary<string, string> fields) =>
        LogObservationPresenter.Detail(Observation(cardId, tag, fields));

    private static EntitySnapshot Entity(int id, string cardId, string name, string cardType,
        IReadOnlyDictionary<string, string> tags) =>
        new(id, name, cardId, 1, 1, "PLAY", null, cardType, null, null, null, null, null, tags, DefinitionComplete: true);
}
