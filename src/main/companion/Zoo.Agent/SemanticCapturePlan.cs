using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

namespace Zoo.Agent;

public sealed class SemanticCapturePlan
{
    public static readonly string[] BaseKinds = SemanticEventProjection.BaseKinds;
    public static readonly string[] DetailKinds = SemanticEventProjection.DetailKinds;
    private readonly HashSet<string> enabled = new(StringComparer.Ordinal);
    private readonly HashSet<string> selectionCategories = new(StringComparer.Ordinal);
    private HashSet<string>? baseKinds;
    private bool roomBasics;
    private sealed record Subscription(HashSet<string> Kinds, int FromRound, int ThroughRound,
        HashSet<int>? Players, string? Phase, HashSet<string>? Triggers, HashSet<string>? SelectionOrigins);
    private readonly List<Subscription> subscriptions = [];
    public string Revision { get; private set; } = "base";
    public string Mode { get; private set; } = "formal";
    private static bool Integer(JsonElement value, out int number)
    {
        number = 0;
        return value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out number);
    }

    /// <summary>
    /// The plan used when the server sends none (every ingest-v2 login): the detail
    /// kinds ingest extracts - hero/trinket/dark-gift selections, combat-opening
    /// boards, recruitment snapshots and upgrade affordability.
    /// </summary>
    public static SemanticCapturePlan IngestV2Default()
    {
        var plan = new SemanticCapturePlan { Revision = "ingest-v2-default" };
        foreach (var kind in new[] { "selection_snapshot", "selection_picked", "board_snapshot", "recruitment_snapshot", "tavern_upgrade_affordability" })
            plan.enabled.Add(kind);
        return plan;
    }

    public static SemanticCapturePlan Parse(JsonElement value)
    {
        var plan = new SemanticCapturePlan();
        if (value.ValueKind != JsonValueKind.Object || !value.TryGetProperty("schemaVersion", out var version)
            || version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out int schema) || schema != 1) return plan;
        if (!value.TryGetProperty("mode", out var mode) || mode.ValueKind != JsonValueKind.String || mode.GetString() is not ("test" or "formal")) return plan;
        plan.Mode = mode.GetString()!;
        plan.roomBasics = plan.Mode == "formal" && value.TryGetProperty("playerFields", out var fields) && fields.ValueKind == JsonValueKind.String && fields.GetString() == "room-basics-v1";
        if (value.TryGetProperty("baseEventKinds", out var bases) && bases.ValueKind == JsonValueKind.Array)
            plan.baseKinds = bases.EnumerateArray().Where(k => k.ValueKind == JsonValueKind.String)
                .Select(k => k.GetString()!).Where(k => BaseKinds.Contains(k, StringComparer.Ordinal)).ToHashSet(StringComparer.Ordinal);
        if (value.TryGetProperty("revision", out var revision) && revision.ValueKind == JsonValueKind.String)
            plan.Revision = revision.GetString()![..Math.Min(128, revision.GetString()!.Length)];
        if (value.TryGetProperty("eventKinds", out var kinds) && kinds.ValueKind == JsonValueKind.Array)
            foreach (var item in kinds.EnumerateArray().Take(64))
                if (item.ValueKind == JsonValueKind.String && DetailKinds.Contains(item.GetString(), StringComparer.Ordinal)) plan.enabled.Add(item.GetString()!);
        if (plan.Mode == "formal" && value.TryGetProperty("selectionCategories", out var categories)
            && categories.ValueKind == JsonValueKind.Array)
            foreach (var item in categories.EnumerateArray().Take(4))
                if (item.ValueKind == JsonValueKind.String && item.GetString() is "hero_selection" or "trinket" or "dark_gift_discover" or "quest")
                    plan.selectionCategories.Add(item.GetString()!);
        if (value.TryGetProperty("subscriptions", out var requests) && requests.ValueKind == JsonValueKind.Array)
            foreach (var item in requests.EnumerateArray().Take(64))
            {
                if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("eventKinds", out var requested)
                    || requested.ValueKind != JsonValueKind.Array) continue;
                int from, through;
                if (item.TryGetProperty("gameRound", out var round))
                {
                    if (!Integer(round, out from) || from is < 0 or > 100) continue;
                    through = from;
                }
                else if (!item.TryGetProperty("fromGameRound", out var start) || !Integer(start, out from)
                    || !item.TryGetProperty("throughGameRound", out var end) || !Integer(end, out through)
                    || from < 0 || through > 100 || through < from) continue;
                var allowed = requested.EnumerateArray().Where(k => k.ValueKind == JsonValueKind.String)
                    .Select(k => k.GetString()!).Where(k => k == "tavern_upgraded" || DetailKinds.Contains(k, StringComparer.Ordinal)).ToHashSet(StringComparer.Ordinal);
                HashSet<int>? players = null;
                if (item.TryGetProperty("playerIds", out var ids))
                {
                    if (ids.ValueKind != JsonValueKind.Array) continue;
                    players = ids.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.Number && i.TryGetInt32(out int player) && player > 0).Select(i => i.GetInt32()).Take(16).ToHashSet();
                }
                string? phase = null;
                if (item.TryGetProperty("phase", out var requiredPhase))
                {
                    if (requiredPhase.ValueKind != JsonValueKind.String || requiredPhase.GetString() is not ("combat" or "recruit" or "hero_selection")) continue;
                    phase = requiredPhase.GetString();
                }
                HashSet<string>? triggers = null;
                if (item.TryGetProperty("triggers", out var triggerValues))
                {
                    if (triggerValues.ValueKind != JsonValueKind.Array) continue;
                    triggers = triggerValues.EnumerateArray().Where(t => t.ValueKind == JsonValueKind.String)
                        .Select(t => t.GetString()!).Where(t => t.Length is > 0 and <= 80).Take(16).ToHashSet(StringComparer.Ordinal);
                }
                HashSet<string>? selectionOrigins = null;
                if (item.TryGetProperty("selectionOrigins", out var originValues))
                {
                    if (originValues.ValueKind != JsonValueKind.Array) continue;
                    selectionOrigins = originValues.EnumerateArray().Where(t => t.ValueKind == JsonValueKind.String)
                        .Select(t => t.GetString()!).Where(t => t is "active_dark_gift").ToHashSet(StringComparer.Ordinal);
                }
                plan.subscriptions.Add(new(allowed, from, through, players, phase, triggers, selectionOrigins));
            }
        return plan;
    }

    public bool Allows(CollectorEvent value)
    {
        if (roomBasics && value.Data is PlayerStateFrame { Boundary: "intra_round_change" }) return false;
        if (roomBasics && value.Data is PlayerStateChange { Before: { } before, After: var after }
            && (before.PlayerId, before.HeroEntityId, before.Name, before.Account, before.Health, before.Armor, before.Placement, before.TavernTier,
                before.HeroCardId, before.HeroPowerDbId, before.HeroPowerCardId, before.LesserTrinketDbId, before.GreaterTrinketDbId,
                before.QuestReward, before.HeroPowerQuestReward)
            == (after.PlayerId, after.HeroEntityId, after.Name, after.Account, after.Health, after.Armor, after.Placement, after.TavernTier,
                after.HeroCardId, after.HeroPowerDbId, after.HeroPowerCardId, after.LesserTrinketDbId, after.GreaterTrinketDbId,
                after.QuestReward, after.HeroPowerQuestReward)
            && (before.HeroPowers is null && after.HeroPowers is null || before.HeroPowers is not null && after.HeroPowers is not null
                && before.HeroPowers.SequenceEqual(after.HeroPowers))) return false;
        if (BaseKinds.Contains(value.Kind, StringComparer.Ordinal)) return baseKinds is null || baseKinds.Contains(value.Kind);
        if (!DetailKinds.Contains(value.Kind, StringComparer.Ordinal)) return false;
        if (enabled.Contains(value.Kind)) return true;
        if (value.Kind is "selection_snapshot" or "selection_picked" && value.Data is SelectionFrame selection
            && selectionCategories.Contains(selection.Category)
            && (selection.Category == "hero_selection" ? value.Phase == "hero_selection" && value.GameRound == 0
                // A chosen quest's progress also changes in combat.
                : (value.Phase == "recruit" || selection.Category == "quest" && value.Phase == "combat") && value.GameRound is >= 1 and <= 100)) return true;
        var data = AgentJson.Element(value.Data);
        int? Player(string name) => data.ValueKind == JsonValueKind.Object && data.TryGetProperty(name, out var property)
            && property.ValueKind == JsonValueKind.Number && property.TryGetInt32(out int id) ? id : null;
        int? player = Player("playerId") ?? Player("viewPlayerId") ?? Player("localPlayerId");
        if (player is null && value.Data is RecruitmentTrace trace) player = trace.After.ViewPlayerId;
        if (player is null && value.Data is CombatTrace combat) player = combat.After.LocalPlayerId;
        var trigger = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("trigger", out var observedTrigger)
            && observedTrigger.ValueKind == JsonValueKind.String ? observedTrigger.GetString() : null;
        var origin = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("origin", out var observedOrigin)
            && observedOrigin.ValueKind == JsonValueKind.Object && observedOrigin.TryGetProperty("kind", out var originKind)
            && originKind.ValueKind == JsonValueKind.String ? originKind.GetString() : null;
        return subscriptions.Any(s => value.GameRound >= s.FromRound && value.GameRound <= s.ThroughRound && s.Kinds.Contains(value.Kind)
            && (s.Players is null || player.HasValue && s.Players.Contains(player.Value))
            && (s.Phase is null || s.Phase == value.Phase)
            && (s.Triggers is null || trigger is not null && s.Triggers.Contains(trigger))
            && (s.SelectionOrigins is null || value.Kind == "dark_gift_opportunity"
                || origin is not null && s.SelectionOrigins.Contains(origin)));
    }

    // Only observable game fields leave the machine. Raw tags, log text, full recruitment
    // histories and power/replay diagnostics are intentionally absent from this whitelist.
    public static CollectorEvent Compact(CollectorEvent value) => SemanticEventProjection.Compact(value);

    public CollectorEvent Project(CollectorEvent value)
    {
        value = Compact(value);
        if (!roomBasics) return value;
        object Player(PlayerSnapshot p) => new { p.PlayerId, p.HeroEntityId, p.Name, p.Account, p.Health, p.Armor, p.Placement,
            p.TavernTier, p.HeroCardId, p.HeroPowerDbId, p.HeroPowerCardId, p.HeroPowers, p.LesserTrinketDbId, p.GreaterTrinketDbId,
            p.QuestReward, p.HeroPowerQuestReward };
        return value.Data switch
        {
            PlayerStateFrame frame => value with { Data = new { frame.Boundary, Players = frame.Players.Select(Player).ToArray(), frame.Perspective, frame.Quality, frame.VictimPlayerId } },
            PlayerStateChange change => value with { Data = new { change.PlayerId, Before = change.Before is null ? null : Player(change.Before),
                After = Player(change.After), change.Reason, change.Source } },
            _ => value
        };
    }
}
