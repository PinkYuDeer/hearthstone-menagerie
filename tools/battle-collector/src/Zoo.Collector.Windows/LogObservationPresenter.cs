using System.Text.RegularExpressions;
using Zoo.Collector.Core;

namespace Zoo.Collector.Windows;

internal static class LogObservationPresenter
{
    public static string Label(string category) => category switch
    {
        "quest" => "任务进度", "objective" => "神明唤醒进度", "resources" => "金币状态", "hero_power" => "英雄技能状态",
        "hero_power_progress" => "英雄技能进度", "trinket_progress" => "饰品进度",
        "damage_cap" => "战斗伤害上限", "next_opponent" => "下轮对手", _ => LogFieldCatalog.CategoryLabel(category)
    };
    public static string Detail(LogObservation observation, Func<int, string>? playerLabel = null)
    {
        var fields = observation.Fields;
        if (observation.Enchantment is { } enchantment)
            return $"{enchantment.Name ?? enchantment.CardId} · {enchantment.Category} · 附着实体 {fields.GetValueOrDefault("ATTACHED")}"
                + ((enchantment.SourceName ?? enchantment.SourceCardId ?? enchantment.SourceEntityId?.ToString()) is { } sourceName ? " · 来源 " + sourceName : "")
                + (enchantment.ScriptData.Count > 0 ? " · " + string.Join(" / ", enchantment.ScriptData.Select(p => LogFieldCatalog.Describe(p.Key).Label + " " + p.Value)) : "");
        if (observation.Growth is { } growth)
        {
            var parts = new List<string>();
            if (growth.Attack is int attack) parts.Add("攻击 +" + attack);
            if (growth.Health is int health) parts.Add("生命 +" + health);
            if (growth.Count is int count) parts.Add(growth.Kind == "naga_spells"
                ? $"计数 {count} · 当前档 {1 + count / 3} · 下一档进度 {count % 3}/3" : "计数 " + count);
            if (growth.AttachedEntityId is int target) parts.Add("附着实体 " + target);
            if ((growth.SourceName ?? growth.SourceCardId ?? growth.SourceEntityId?.ToString()) is { } source) parts.Add("来源 " + source);
            parts.Add("原值 " + string.Join(" / ", fields.Values));
            return growth.Label + (parts.Count > 0 ? "：" + string.Join(" · ", parts) : "")
                + (growth.Scope == "minion" ? " · 单个随从附魔" : " · 玩家计数快照");
        }
        if (observation.Category is "hero_power_progress" or "trinket_progress")
        {
            var progressValues = fields.Keys.Select(tag => Field(tag, fields[tag])).ToArray();
            var kind = observation.Category == "hero_power_progress" ? "英雄技能进度" : "饰品进度";
            return (observation.Name ?? $"实体 {observation.EntityId}") + "：" + kind
                + (progressValues.Length > 0 ? " · " + string.Join(" · ", progressValues) : " · " + Field(observation.Tag, observation.Value));
        }
        if (observation.Category is "quest" or "objective" &&
            (fields.ContainsKey("QUEST_PROGRESS") || fields.ContainsKey("QUEST_PROGRESS_TOTAL")))
        {
            var progress = fields.GetValueOrDefault("QUEST_PROGRESS");
            var total = fields.GetValueOrDefault("QUEST_PROGRESS_TOTAL");
            var parts = new List<string>();
            if (progress != null) parts.Add(total == null ? "进度 " + progress : progress + " / " + total);
            else if (total != null) parts.Add("目标 " + total);
            if (int.TryParse(progress, out var current) && int.TryParse(total, out var goal) && goal > 0 && current >= 0)
                parts.Add(current >= goal ? "已完成" : $"剩余 {goal - current}");
            return (observation.Name ?? (observation.Category == "objective" ? "神明" : "任务")) + "："
                + (parts.Count > 0 ? string.Join(" · ", parts) : Field(observation.Tag, observation.Value));
        }
        if (observation.Category == "next_opponent")
            return int.TryParse(observation.Value, out var player) && player > 0
                ? playerLabel?.Invoke(player) ?? $"玩家 {player}" : "当前无下轮对手";
        var selected = observation.Category switch
        {
            "resources" => new[] { "RESOURCES", "RESOURCES_USED", "TEMP_RESOURCES", "3148", "BACON_MAX_GOLD",
                "MAXRESOURCES" },
            "damage_cap" => new[] { "BACON_COMBAT_DAMAGE_CAP", "BACON_COMBAT_DAMAGE_CAP_ENABLED" },
            _ => fields.Keys.ToArray()
        };
        var values = selected.Where(fields.ContainsKey).Select(tag => Field(tag, fields[tag])).ToArray();
        return values.Length > 0 ? string.Join(" · ", values) : Field(observation.Tag, observation.Value);
    }
    private static string Field(string tag, string value) => LogFieldCatalog.Describe(tag).Label + " " + LogFieldCatalog.FormatValue(tag, value);
    public static string FieldLabel(LogObservation observation, string tag) =>
        GrowthCounterCatalog.Describe(observation.CardId, tag)?.Label ?? LogFieldCatalog.Describe(tag).Label;
    public static string Transition(string tag, string? before, string? after) => before == null
        ? LogFieldCatalog.FormatValue(tag, after) : LogFieldCatalog.FormatValue(tag, before) + " → " + LogFieldCatalog.FormatValue(tag, after);

    public static string EntryName(UnusedLogEntry entry) => CardNameCatalog.Resolve(entry.CardId) ?? entry.Name ?? "";
    public static string Summary(UnusedLogEntry entry)
    {
        if (entry.Tag != null) return LogFieldCatalog.Describe(entry).Label + " " + LogFieldCatalog.FormatValue(entry.Tag, entry.Value);
        if (Match(entry.RawText, @"\bMeta=(\w+)") is { } meta)
        {
            var label = meta switch
            {
                "DAMAGE" => "伤害元数据", "HEALING" => "治疗元数据", "HISTORY_TARGET" => "历史目标",
                "HISTORY_TARGET_DONT_DUPLICATE_UNTIL_END" => "历史目标去重", "TARGET" => "效果目标", "EFFECT_TIMING" => "效果时序参数",
                "CONTROLLER_AND_ZONE_CHANGE" => "控制侧 / 区域变化", "OVERRIDE_HISTORY" => "历史展示覆盖", "SHOW_BIG_CARD" => "大卡展示",
                "ARTIFICIAL_HISTORY_INTERRUPT" => "历史展示中断", "ARTIFICIAL_PAUSE" => "表现暂停参数", "SLUSH_TIME" => "表现缓冲时间", _ => meta
            };
            var data = Match(entry.RawText, @"\bData=(\S+)");
            var count = Match(entry.RawText, @"\bInfoCount=(\d+)");
            return label + (data == null ? "" : " · 参数 " + data) + (count == null ? "" : " · 关联条目 " + count);
        }
        if (entry.RawText.Contains("DebugPrintOptions()", StringComparison.Ordinal))
        {
            var parts = new List<string>();
            var type = Match(entry.RawText, @"\btype=(\w+)");
            if (type != null) parts.Add(type switch { "POWER" => "使用卡牌 / 按钮", "ATTACK" => "攻击", "END_TURN" => "结束回合", _ => type });
            var cardId = Match(entry.RawText, @"\bcardId=(\w+)");
            var id = Match(entry.RawText, @"\bid=(\d+)");
            if (cardId != null) parts.Add(CardNameCatalog.Resolve(cardId) ?? cardId);
            if (id != null) parts.Add("实体 " + id);
            var error = Match(entry.RawText, @"\berror=(\w+)");
            if (error != null) parts.Add(error == "NONE" ? "可用" : "限制 " + error);
            return parts.Count > 0 ? string.Join(" · ", parts) : Payload(entry.RawText);
        }
        if (entry.Operation is "Source" or "Targets" || entry.Category == "metadata" && entry.RawText.Contains("Info[", StringComparison.Ordinal))
        {
            var card = Match(entry.RawText, @"\bcardId=(\w+)"); var id = Match(entry.RawText, @"\bid=(\d+)");
            if (card != null || id != null)
                return (entry.Operation == "Source" ? "效果来源" : entry.Operation == "Targets" ? "效果目标" : "元数据关联实体")
                    + (card == null ? "" : " · " + (CardNameCatalog.Resolve(card) ?? card)) + (id == null ? "" : " · 实体 " + id);
        }
        return Payload(entry.RawText);
    }
    private static string? Match(string text, string pattern)
    {
        var match = Regex.Match(text, pattern, RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
        return match.Success ? match.Groups[1].Value : null;
    }
    private static string Payload(string text)
    {
        var start = text.LastIndexOf("() - ", StringComparison.Ordinal);
        return start >= 0 ? text[(start + 5)..].Trim() : text;
    }
}
