using Zoo.Collector.Core;

namespace Zoo.Collector.Windows;

internal sealed record CombatProcessLine(int Order, string Kind, int? EntityId, string Side,
    string Name, string Description, long? ObservationOrder = null);

/// <summary>Describe observations in their recorded order without turning missing data into damage or rebirth.</summary>
internal static class CombatTracePresenter
{
    private static readonly IReadOnlyDictionary<string, string> Keywords = new Dictionary<string, string>
    {
        ["DIVINE_SHIELD"] = "圣盾", ["TAUNT"] = "嘲讽", ["REBORN"] = "复生词条",
        ["WINDFURY"] = "风怒", ["MEGA_WINDFURY"] = "超级风怒", ["STEALTH"] = "潜行",
        ["VENOMOUS"] = "烈毒", ["POISONOUS"] = "剧毒", ["DEATHRATTLE"] = "亡语",
        ["LIFESTEAL"] = "吸血", ["CANT_ATTACK"] = "无法攻击", ["BACON_RALLY"] = "奋战"
    };

    public static IReadOnlyList<CombatProcessLine> Describe(CombatTrace trace)
    {
        var lines = trace.Steps is { Count: > 0 } ? DescribeSteps(trace) : DescribeDeltas(trace);
        if (trace.Action != "attack") return lines;
        return new[] { new CombatProcessLine(0, "攻击碰撞", trace.ActorEntityId, "双方",
            Participant(trace, trace.ActorEntityId, trace.ActorName),
            $"攻击 {Participant(trace, trace.TargetEntityId, trace.TargetName)}；双方伤害结果见后续步骤",
            trace.Steps?.FirstOrDefault()?.Order) }.Concat(lines).ToArray();
    }

    public static IReadOnlyList<CombatProcessLine> Describe(RecruitmentTrace trace)
    {
        BattleSnapshot Battle(RecruitmentStateFrame frame) => new(frame.Round, "recruit", frame.ViewPlayerId, null,
            frame.Board, [], [], frame.Quality);
        return Describe(new CombatTrace(trace.Action, trace.ActorEntityId, trace.TargetEntityId, trace.CardId,
            trace.Name, trace.TargetCardId, trace.TargetName, Battle(trace.Before ?? trace.After), Battle(trace.After),
            trace.Changes, trace.Evidence, trace.Steps, trace.Effects));
    }

    public static string Participant(CombatTrace trace, int? entityId, string? fallbackName = null)
    {
        if (entityId is not int id) return fallbackName ?? "未知实体";
        var entity = Entities(trace).FirstOrDefault(e => e.EntityId == id);
        var name = Name(entity?.Name ?? fallbackName, entity?.CardId);
        var side = Side(trace, entity, id);
        return (side.Length > 0 ? side + " · " : "") + $"{name} [实体 {id}]";
    }

    public static string Summary(CombatTrace trace)
    {
        var lines = Describe(trace);
        var collisions = trace.Action == "attack"
            ? $"{Participant(trace, trace.ActorEntityId, trace.ActorName)} → {Participant(trace, trace.TargetEntityId, trace.TargetName)}"
            : Participant(trace, trace.ActorEntityId, trace.ActorName) + (Source(trace) is { Length: > 0 } source ? " · " + source : "");
        if (lines.Count == 0) return collisions + " · 结果未观察到";
        return collisions + " · " + string.Join(" / ", lines.GroupBy(line => line.Kind).Select(group => $"{group.Key} {group.Count()}"));
    }

    public static string Source(CombatTrace trace) => EvidenceText(trace.Evidence);

    private static IReadOnlyList<CombatProcessLine> DescribeSteps(CombatTrace trace)
    {
        var result = new List<CombatProcessLine>();
        foreach (var step in trace.Steps!.OrderBy(step => step.Order))
        {
            var before = step.Before;
            var after = step.After;
            var kind = step.Kind switch
            {
                "damage" => "掉血", "healing" => "恢复生命", "shield_lost" => "圣盾消失",
                "death" => "死亡", "left_board" => "离场", "summoned" => "召唤 / 入场",
                "reborn" => "复生", "stat_change" => "属性变化", "keyword_change" => "词条变化",
                _ => "状态变化"
            };
            var text = step.Kind switch
            {
                "damage" => Loss(before?.Health, after.Health, "本次掉血") + Life(before, after),
                "healing" => Gain(before?.Health, after.Health, "本次恢复") + Life(before, after),
                "shield_lost" => "圣盾：有 → 无" + Life(before, after),
                "death" => "死亡" + ZoneChange(before, after) + Life(before, after),
                "left_board" => "离开战场" + ZoneChange(before, after) + Life(before, after),
                "reborn" => $"日志确认复生；生命 {Number(after.Health)}" + Related(trace, step),
                "summoned" => $"新实体进入战场；攻击 {Number(after.Attack)} / 生命 {Number(after.Health)}" + Related(trace, step),
                _ => StateChanges(before, after)
            };
            var source = string.Join(" ", new[] { TimingText(step.Timing), ContextText(trace, step.Context) }.Where(part => part.Length > 0));
            result.Add(new(result.Count + 1, kind, after.EntityId, Side(trace, after, after.EntityId),
                $"{Name(after.Name, after.CardId)} [实体 {after.EntityId}]", text + (source.Length > 0 ? "；来源：" + source : ""), step.Order));
        }
        return result;
    }
    private static string TimingText(string? timing) => timing switch
    { "deathrattle" => "【亡语】", "battlecry" => "【战吼】", "battlecry_play" => "【打出战吼随从】",
        "start_of_combat" => "【战斗开始】", "start_of_turn" => "【回合开始】", "end_of_turn" => "【回合结束】",
        "rally" => "【奋战】", "avenge" => "【复仇】", "attack" => "【攻击碰撞】", "deaths" => "【死亡结算】",
        "reborn" => "【复生】", _ => "" };
    private static string ContextText(CombatTrace trace, IReadOnlyList<ReplayBlock>? context)
    {
        var block = context?.LastOrDefault(b => b.ActorEntityId is > 0 && b.BlockType != "DEATHS");
        return block == null ? "" : $"{Participant(trace, block.ActorEntityId, block.ActorName ?? CardNameCatalog.Resolve(block.ActorCardId))} · {block.BlockType}"
            + (block.TriggerKeyword is null or "TAG_NOT_SET" ? "" : " / " + block.TriggerKeyword);
    }

    private static string Related(CombatTrace trace, CombatStep step)
    {
        if (step.RelatedEntityId is not int id) return "";
        if (step.SourceName is not { } sourceName) return "；关联来源 " + Participant(trace, id);
        var side = step.SourcePlayerId != null && step.SourcePlayerId == trace.Before.LocalPlayerId ? "己方"
            : step.SourcePlayerId != null && step.SourcePlayerId == trace.Before.OpponentPlayerId ? "对手" : "";
        return "；关联来源 " + (side.Length > 0 ? side + " · " : "") + $"{sourceName} [实体 {id}]";
    }
    private static string Life(EntitySnapshot? before, EntitySnapshot after)
    {
        var parts = new List<string>();
        if (before?.Health != null || after.Health != null) parts.Add(Change("生命", before?.Health, after.Health));
        if (after.MaxHealth is int max) parts.Add($"上限 {max}");
        var damage = TagNumber(after, "DAMAGE") ?? (after.MaxHealth is int maximum && after.Health is int health ? maximum - health : (int?)null);
        if (damage is int amount) parts.Add($"累计受伤 {amount}");
        return parts.Count == 0 ? "" : "；" + string.Join("，", parts);
    }
    private static string ZoneChange(EntitySnapshot? before, EntitySnapshot after) =>
        before?.Zone != null || after.Zone != null ? "；" + Change("区域", before?.Zone, after.Zone) : "";
    private static string Change(string label, int? before, int? after) => Change(label, before?.ToString(), after?.ToString());
    private static string Change(string label, string? before, string? after) =>
        before == null ? $"{label} {after ?? "未记录"}" : $"{label} {before} → {after ?? "未记录"}";
    private static string StateChanges(EntitySnapshot? before, EntitySnapshot after)
    {
        var changes = new List<string>();
        if (before?.Attack != after.Attack) changes.Add(Change("攻击", before?.Attack, after.Attack));
        if (before?.MaxHealth != after.MaxHealth) changes.Add(Change("生命上限", before?.MaxHealth, after.MaxHealth));
        if (before?.Health != after.Health) changes.Add(Change("生命", before?.Health, after.Health));
        if (before?.Armor != after.Armor) changes.Add(Change("护甲", before?.Armor, after.Armor));
        foreach (var keyword in Keywords)
        {
            var oldValue = KeywordValue(before, keyword.Key);
            var newValue = KeywordValue(after, keyword.Key);
            if (oldValue != newValue) changes.Add(Change(keyword.Value, oldValue == null ? null : Flag(oldValue), newValue == null ? null : Flag(newValue)));
        }
        return changes.Count == 0 ? "状态更新" : string.Join("；", changes);
    }

    private sealed class EntityState(EntitySnapshot? before)
    {
        public readonly Dictionary<string, string> Tags = before is null ? [] : new(before.Tags);
        public int? MaxHealth = before?.MaxHealth;
        public int? CurrentHealth = before?.Health;
        public int? Damage = before is null ? null : TagNumber(before, "DAMAGE") ??
            (before.MaxHealth is int max && before.Health is int hp ? max - hp : null);
        public int? Health => MaxHealth is int max && Damage is int damage ? max - damage : CurrentHealth;
    }

    private static IReadOnlyList<CombatProcessLine> DescribeDeltas(CombatTrace trace)
    {
        var before = trace.Before.FriendlyBoard.Concat(trace.Before.OpponentBoard).ToDictionary(e => e.EntityId);
        var states = before.Values.Concat(HeroEntities(trace.Before)).GroupBy(entity => entity.EntityId)
            .ToDictionary(group => group.Key, group => new EntityState(group.First()));
        var metadata = Entities(trace).GroupBy(e => e.EntityId).ToDictionary(group => group.Key, group => group.First());
        var lines = new List<CombatProcessLine>();
        var moved = new HashSet<int>();
        void Add(string kind, int id, string? name, string? cardId, string text)
        {
            metadata.TryGetValue(id, out var entity);
            lines.Add(new(lines.Count + 1, kind, id, Side(trace, entity, id),
                $"{Name(name ?? entity?.Name, cardId ?? entity?.CardId)} [实体 {id}]", text));
        }
        foreach (var delta in trace.Changes)
        {
            if (!states.TryGetValue(delta.EntityId, out var state)) states[delta.EntityId] = state = new(null);
            if (delta.Tag is not { } tag) continue;
            var previous = state.Tags.GetValueOrDefault(tag) ?? delta.PreviousValue;
            var oldNumber = Parse(previous);
            var nextNumber = Parse(delta.Value);
            var oldHealth = state.Health;
            if (tag == "DAMAGE" && state.Damage is null) state.Damage = oldNumber;
            if (tag == "HEALTH" && state.MaxHealth is null) state.MaxHealth = oldNumber;
            if (tag == "DAMAGE") oldNumber ??= state.Damage;
            oldHealth = state.Health;
            if (tag == "DAMAGE" && oldHealth is int currentHealth && oldNumber is int oldDamage && nextNumber is int newDamage)
                state.CurrentHealth = currentHealth - (newDamage - oldDamage);
            if (tag == "HEALTH" && oldHealth is int health && state.MaxHealth is int oldMaximum && nextNumber is int newMaximum)
                state.CurrentHealth = health + (newMaximum - oldMaximum);
            if (delta.Value is { } value) state.Tags[tag] = value;
            if (tag == "DAMAGE") state.Damage = nextNumber;
            if (tag == "HEALTH") state.MaxHealth = nextNumber;
            if (previous == delta.Value) continue;
            if (tag == "DAMAGE")
            {
                var amount = oldNumber is int old && nextNumber is int next ? next - old : (int?)null;
                var kind = amount is > 0 ? "掉血" : amount is < 0 ? "恢复生命" : "伤害状态";
                var text = amount is > 0 ? $"本次掉血 {amount}" : amount is < 0 ? $"本次恢复 {-amount}" : "本次变化 未记录";
                var life = oldHealth != null || state.Health != null ? "；" + Change("生命", oldHealth, state.Health) : "";
                Add(kind, delta.EntityId, delta.Name, delta.CardId, $"{text}{life}；{Change("累计受伤", oldNumber, nextNumber)}");
            }
            else if (tag == "HEALTH")
                Add("生命上限变化", delta.EntityId, delta.Name, delta.CardId, Change("生命上限", previous, delta.Value)
                    + (oldHealth != null || state.Health != null ? "；" + Change("当前生命", oldHealth, state.Health) : ""));
            else if (tag == "ZONE")
            {
                moved.Add(delta.EntityId);
                var zone = Zone(delta.Value);
                var kind = zone == "GRAVEYARD" ? "进入墓地" : zone == "PLAY" ? "入场" : "离场";
                Add(kind, delta.EntityId, delta.Name, delta.CardId, Change("区域", previous == null ? null : Zone(previous), zone));
            }
            else if (tag == "HAS_BEEN_REBORN" && nextNumber == 1)
                Add("复生", delta.EntityId, delta.Name, delta.CardId, $"复生；生命 {Number(state.Health)}");
            else if (tag == "ATK" || tag == "ARMOR")
                Add(tag == "ATK" ? "攻击变化" : "护甲变化", delta.EntityId, delta.Name, delta.CardId, Change(tag == "ATK" ? "攻击" : "护甲", previous, delta.Value));
            else if (Keywords.TryGetValue(tag, out var keyword))
                Add(tag == "DIVINE_SHIELD" && oldNumber is > 0 && nextNumber == 0 ? "圣盾消失" : "词条变化",
                    delta.EntityId, delta.Name, delta.CardId, Change(keyword, previous == null ? null : Flag(previous), delta.Value == null ? null : Flag(delta.Value)));
        }
        var afterIds = trace.After.FriendlyBoard.Concat(trace.After.OpponentBoard).Select(e => e.EntityId).ToHashSet();
        foreach (var entity in before.Values.Where(e => !afterIds.Contains(e.EntityId) && !moved.Contains(e.EntityId)))
            Add("离场", entity.EntityId, entity.Name, entity.CardId, "离开战场");
        foreach (var entity in trace.After.FriendlyBoard.Concat(trace.After.OpponentBoard).Where(e => !before.ContainsKey(e.EntityId) && !moved.Contains(e.EntityId)))
            Add("新出现", entity.EntityId, entity.Name, entity.CardId, $"进入战场；生命 {Number(entity.Health)}");
        return lines;
    }

    private static IEnumerable<EntitySnapshot> Entities(CombatTrace trace) => trace.Before.FriendlyBoard
        .Concat(trace.Before.OpponentBoard).Concat(trace.After.FriendlyBoard).Concat(trace.After.OpponentBoard)
        .Concat(trace.Steps?.Select(step => step.After) ?? []).Concat(HeroEntities(trace.Before)).Concat(HeroEntities(trace.After));
    private static IEnumerable<EntitySnapshot> HeroEntities(BattleSnapshot snapshot)
    {
        foreach (var player in snapshot.Players.Where(player => player.HeroEntityId is > 0))
        {
            var tags = new Dictionary<string, string>();
            var max = player.MaxHealth ?? (player.Health is int hp && player.Damage is int hurt ? hp + hurt : (int?)null);
            var damage = player.Damage ?? (max is int maximum && player.Health is int current ? maximum - current : (int?)null);
            if (max is int recordedMax) tags["HEALTH"] = recordedMax.ToString();
            if (damage is int recordedDamage) tags["DAMAGE"] = recordedDamage.ToString();
            if (player.Armor is int armor) tags["ARMOR"] = armor.ToString();
            yield return new(player.HeroEntityId!.Value, CardNameCatalog.Resolve(player.HeroCardId) ?? player.Name,
                player.HeroCardId, player.PlayerId, player.PlayerId, null, null, "HERO", null, player.Health,
                max, player.Armor, null, tags);
        }
    }
    private static string Side(CombatTrace trace, EntitySnapshot? entity, int id)
    {
        if (trace.Before.FriendlyBoard.Any(e => e.EntityId == id) || trace.After.FriendlyBoard.Any(e => e.EntityId == id)) return "己方";
        if (trace.Before.OpponentBoard.Any(e => e.EntityId == id) || trace.After.OpponentBoard.Any(e => e.EntityId == id)) return "对手";
        if (entity?.Controller is int owner)
        {
            if (owner == trace.Before.LocalPlayerId) return "己方";
            if (owner == trace.Before.OpponentPlayerId) return "对手";
        }
        return "";
    }
    private static string EvidenceText(string evidence)
    {
        var parts = new List<string>();
        if (evidence.Contains("start_of_combat", StringComparison.OrdinalIgnoreCase)) parts.Add("战斗开始");
        if (evidence.Contains("deathrattle", StringComparison.OrdinalIgnoreCase)) parts.Add("亡语");
        if (evidence.Contains("battlecry", StringComparison.OrdinalIgnoreCase)) parts.Add("战吼");
        if (evidence.Contains("end_of_turn", StringComparison.OrdinalIgnoreCase) || evidence.Contains("turn_end", StringComparison.OrdinalIgnoreCase)) parts.Add("回合结束");
        if (evidence.Contains("reborn", StringComparison.OrdinalIgnoreCase)) parts.Add("复生");
        if (evidence.Contains("deaths", StringComparison.OrdinalIgnoreCase)) parts.Add("死亡处理");
        if (evidence.Contains("attack", StringComparison.OrdinalIgnoreCase)) parts.Add("攻击碰撞");
        return string.Join(" / ", parts.Distinct());
    }
    private static string Name(string? name, string? cardId) => !string.IsNullOrWhiteSpace(name) ? name
        : CardNameCatalog.Resolve(cardId) ?? cardId ?? "名称未记录";
    private static int? TagNumber(EntitySnapshot entity, string tag) => Parse(entity.Tags.GetValueOrDefault(tag));
    private static string? KeywordValue(EntitySnapshot? entity, string tag) => entity?.Tags.GetValueOrDefault(tag)
        ?? (entity?.DefinitionComplete == true ? "0" : null);
    private static int? Parse(string? value) => int.TryParse(value, out var number) ? number : null;
    private static string Number(int? value) => value?.ToString() ?? "未记录";
    private static string Flag(string? value) => Parse(value) is int number ? number == 0 ? "无" : "有" : "未记录";
    private static string Zone(string? value) => value switch { "1" => "PLAY", "4" => "GRAVEYARD", "5" => "REMOVEDFROMGAME", "6" => "SETASIDE", _ => value ?? "未记录" };
    private static string Loss(int? before, int? after, string label) => before is int old && after is int current && old > current
        ? $"{label} {old - current}" : "本次掉血 未记录";
    private static string Gain(int? before, int? after, string label) => before is int old && after is int current && current > old
        ? $"{label} {current - old}" : "本次恢复 未记录";
}
