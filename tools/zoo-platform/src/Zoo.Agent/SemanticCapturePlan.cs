using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

namespace Zoo.Agent;

public sealed class SemanticCapturePlan
{
    public static readonly string[] BaseKinds = SemanticEventProjection.BaseKinds;
    public static readonly string[] DetailKinds = SemanticEventProjection.DetailKinds;
    private readonly HashSet<string> enabled = new(StringComparer.Ordinal);
    private readonly List<(HashSet<string> Kinds, int Round, HashSet<int>? Players)> subscriptions = [];
    public string Revision { get; private set; } = "base";
    public string Mode { get; private set; } = "formal";

    public static SemanticCapturePlan Parse(JsonElement value)
    {
        var plan = new SemanticCapturePlan();
        if (value.ValueKind != JsonValueKind.Object || !value.TryGetProperty("schemaVersion", out var version)
            || version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out int schema) || schema != 1) return plan;
        if (!value.TryGetProperty("mode", out var mode) || mode.ValueKind != JsonValueKind.String || mode.GetString() is not ("test" or "formal")) return plan;
        plan.Mode = mode.GetString()!;
        if (value.TryGetProperty("revision", out var revision) && revision.ValueKind == JsonValueKind.String)
            plan.Revision = revision.GetString()![..Math.Min(128, revision.GetString()!.Length)];
        if (value.TryGetProperty("eventKinds", out var kinds) && kinds.ValueKind == JsonValueKind.Array)
            foreach (var item in kinds.EnumerateArray().Take(64))
                if (item.ValueKind == JsonValueKind.String && DetailKinds.Contains(item.GetString(), StringComparer.Ordinal)) plan.enabled.Add(item.GetString()!);
        if (value.TryGetProperty("subscriptions", out var requests) && requests.ValueKind == JsonValueKind.Array)
            foreach (var item in requests.EnumerateArray().Take(64))
            {
                if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("gameRound", out var round)
                    || round.ValueKind != JsonValueKind.Number || !round.TryGetInt32(out int number) || number < 0 || !item.TryGetProperty("eventKinds", out var requested)
                    || requested.ValueKind != JsonValueKind.Array) continue;
                var allowed = requested.EnumerateArray().Where(k => k.ValueKind == JsonValueKind.String)
                    .Select(k => k.GetString()!).Where(k => k == "tavern_upgraded" || DetailKinds.Contains(k, StringComparer.Ordinal)).ToHashSet(StringComparer.Ordinal);
                HashSet<int>? players = null;
                if (item.TryGetProperty("playerIds", out var ids) && ids.ValueKind == JsonValueKind.Array)
                    players = ids.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.Number && i.TryGetInt32(out int player) && player > 0).Select(i => i.GetInt32()).Take(16).ToHashSet();
                plan.subscriptions.Add((allowed, number, players));
            }
        return plan;
    }

    public bool Allows(CollectorEvent value)
    {
        if (BaseKinds.Contains(value.Kind, StringComparer.Ordinal)) return true;
        if (!DetailKinds.Contains(value.Kind, StringComparer.Ordinal)) return false;
        if (enabled.Contains(value.Kind)) return true;
        var data = AgentJson.Element(value.Data);
        int? Player(string name) => data.ValueKind == JsonValueKind.Object && data.TryGetProperty(name, out var property)
            && property.ValueKind == JsonValueKind.Number && property.TryGetInt32(out int id) ? id : null;
        int? player = Player("playerId") ?? Player("viewPlayerId") ?? Player("localPlayerId");
        if (player is null && value.Data is RecruitmentTrace trace) player = trace.After.ViewPlayerId;
        if (player is null && value.Data is CombatTrace combat) player = combat.After.LocalPlayerId;
        return subscriptions.Any(s => s.Round == value.GameRound && s.Kinds.Contains(value.Kind)
            && (s.Players is null || s.Players.Count == 0 || player.HasValue && s.Players.Contains(player.Value)));
    }

    // Only observable game fields leave the machine. Raw tags, log text, full recruitment
    // histories and power/replay diagnostics are intentionally absent from this whitelist.
    public static CollectorEvent Compact(CollectorEvent value) => SemanticEventProjection.Compact(value);
}
