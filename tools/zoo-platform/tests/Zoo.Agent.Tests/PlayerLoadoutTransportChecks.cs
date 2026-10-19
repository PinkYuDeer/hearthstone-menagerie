using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class PlayerLoadoutTransportChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static Task CurrentLoadouts()
    {
        using var fixture = new Fixture();
        var initial = new PlayerSnapshot(1, "Player", null, 4, "TB_BaconShop_HERO_01", 30, 0, 1, 1,
            HeroPowerDbId: 60218, LesserTrinketDbId: 0, GreaterTrinketDbId: 0);
        var selected = initial with { HeroPowerDbId = 120363, LesserTrinketDbId = 130838, GreaterTrinketDbId = 113103 };
        var unknown = selected with { HeroPowerDbId = null, HeroPowerCardId = "UNKNOWN_FUTURE_POWER", LesserTrinketDbId = null, GreaterTrinketDbId = null };
        CollectorEvent Event(int sequence, string kind, object data) => new("loadout-wire-" + sequence, sequence,
            kind, "game", 4, "recruit", DateTimeOffset.Parse("2026-10-19T08:00:00Z"), null, "fixture", sequence, false, data);
        CollectorEvent[] events = [Event(1, "player_snapshot", new PlayerStateFrame("initial", [initial], null, "observed")),
            Event(2, "player_changed", new PlayerStateChange(1, initial, selected, "log_state_change")),
            Event(3, "player_changed", new PlayerStateChange(1, selected, unknown, "coverage_gap")),
            Event(4, "combat_start_protection", new CombatStartProtection(4, "combat_phase_start", "observed_phase_boundary",
                [new(1, 4, 30, 0, 15, true, false, false, [], ["no_ice_block_granting_trinket"])]))];
        var plan = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal", revision = "base" }));
        Require(events.All(plan.Allows), "Loadouts require a detail subscription.");
        var projected = events.Select(SemanticCapturePlan.Compact).ToArray();
        var json = AgentJson.Element(projected[2].Data).GetProperty("after");
        Require(json.GetProperty("heroPowerDbId").ValueKind == JsonValueKind.Null
            && json.GetProperty("lesserTrinketDbId").ValueKind == JsonValueKind.Null
            && json.GetProperty("greaterTrinketDbId").ValueKind == JsonValueKind.Null
            && json.GetProperty("heroPowerCardId").GetString() == "UNKNOWN_FUTURE_POWER", "Projection lost unknown-state clears or transformed skill.");
        string durable;
        using (var store = new SpoolStore(fixture.Options))
        {
            store.CommitSemantic(null, null, [], projected);
            durable = JsonSerializer.Serialize(store.NextObservations(true).Select(row => row.Metadata), AgentJson.Options);
        }
        using (var store = new SpoolStore(fixture.Options))
        {
            var queued = store.NextObservations(true);
            Require(JsonSerializer.Serialize(queued.Select(row => row.Metadata), AgentJson.Options) == durable, "Durable reopen changed loadouts.");
            Require(CompactEventWire.TryEncode(queued, out var wire), "Loadouts failed compact encoding.");
            using var schema = JsonDocument.Parse(typeof(CompactEventWire).Assembly.GetManifestResourceStream("Zoo.Agent.CompactEvents.v1.json")!);
            var fields = schema.RootElement.GetProperty("fields").EnumerateArray().Select(v => v.GetString()).ToArray();
            foreach (var (field, code) in new[] { ("darkGifts", 202), ("heroPowerDbId", 203), ("lesserTrinketDbId", 204), ("greaterTrinketDbId", 205), ("heroPowerCardId", 206) })
                Require(Array.IndexOf(fields, field) + 1 == code, "Loadouts changed compact field IDs.");
            var rows = wire.GetProperty("e");
            var first = rows[0][8].GetProperty("23")[0];
            Require(first.GetProperty("203").GetInt32() == 60218 && first.GetProperty("204").GetInt32() == 0, "Initial DBF/empty-slot values changed.");
            var last = rows[2][8].GetProperty("40");
            Require(last.GetProperty("204").ValueKind == JsonValueKind.Null && last.GetProperty("206").GetString() == "UNKNOWN_FUTURE_POWER", "Compact unknown-state clear changed.");
            Require(!wire.GetRawText().Contains("heroPowerDbId") && !wire.GetRawText().Contains("BACON_FIRST_TRINKET_DATABASE_ID")
                && !wire.GetRawText().Contains("安全徽章"), "Loadout transport includes field text, raw tags or card names.");
        }
        return Task.CompletedTask;
    }
}
