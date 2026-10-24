using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class UpgradeBoundaryTransportChecks
{
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }

    public static Task DecisionEvidence()
    {
        using var fixture = new Fixture();
        var card = new EntitySnapshot(30, "Minion", "BGS_004", 1, null, "PLAY", 1, "MINION", 3, 4, 4, 0, false,
            new Dictionary<string, string> { ["RAW_DEBUG"] = "omit" }, DefinitionComplete: true);
        var locked = card with { EntityId = 31, Zone = "HAND", KeywordFlags = "10000",
            Tags = new Dictionary<string, string> { ["2798"] = "1" } };
        var coin = card with { EntityId = 32, Zone = "HAND", CardId = "BG28_810", CardType = "BATTLEGROUND_SPELL" };
        TavernUpgradeAffordability Fact(int? cost, int? coins, bool complete, int tier = 3, int maximum = 6)
            => TavernUpgradeAffordabilityCalculator.Calculate(6, 1, "trinket_selection_completed", cost, coins,
                [card], [locked, coin], complete, complete, playerAccountId: new("1", "1"),
                tavernTier: tier, maximumTavernTier: maximum);
        CollectorEvent Event(int sequence, string kind, object data) => new("upgrade-boundary-" + sequence, sequence,
            kind, "game", 6, kind == "combat_start_protection" ? "combat" : "recruit",
            DateTimeOffset.Parse("2026-10-22T08:00:00Z"), null, "fixture", sequence, false, data);
        CollectorEvent[] events = [Event(1, "tavern_upgrade_affordability", Fact(7, 1, true)),
            Event(2, "tavern_upgrade_affordability", Fact(null, 1, false)),
            Event(3, "tavern_upgrade_affordability", Fact(1, 1, true)),
            Event(4, "tavern_upgrade_affordability", Fact(null, null, false, tier: 6)),
            Event(5, "combat_start_protection", new CombatStartProtection(6, "combat_setup_complete", "observed_setup_boundary",
                [new(1, 10, 30, 0, 15, true, false, false, [], [], TavernTier: 4)]))];
        var plan = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal", playerFields = "room-basics-v1",
            subscriptions = new[] { new { gameRound = 6, playerIds = new[] { 1 }, eventKinds = new[] { "tavern_upgrade_affordability" } } } }));
        Require(events.All(plan.Allows) && !plan.Allows(events[0] with { GameRound = 7 }), "Upgrade evidence escaped the round subscription.");
        var projected = events.Select(plan.Project).ToArray();
        var cannot = AgentJson.Element(projected[0].Data);
        Require(cannot.GetProperty("canUpgrade").GetBoolean() == false && cannot.GetProperty("shortfall").GetInt32() == 3
            && cannot.GetProperty("board").GetArrayLength() == 1 && cannot.GetProperty("hand").GetArrayLength() == 2,
            "Cannot-upgrade verdict lost the count formula or review snapshots.");
        Require(cannot.GetProperty("hand")[0].GetProperty("keywordFlags").GetString() == "10000"
            && !cannot.GetProperty("board")[0].GetProperty("tags").EnumerateObject().Any(), "Review snapshots lost locked state or uploaded raw tags.");
        Require(AgentJson.Element(projected[1].Data).GetProperty("canUpgrade").ValueKind == JsonValueKind.Null,
            "Unknown affordability became false or disappeared.");
        var can = AgentJson.Element(projected[2].Data);
        Require(can.GetProperty("canUpgrade").GetBoolean() && can.GetProperty("tavernTier").GetInt32() == 3
            && can.GetProperty("maximumTavernTier").GetInt32() == 6 && !can.TryGetProperty("board", out _) && !can.TryGetProperty("hand", out _),
            "Positive verdict lost the start tier or retained unnecessary snapshots.");
        using (var store = new SpoolStore(fixture.Options)) store.CommitSemantic(null, null, [], projected);
        using (var store = new SpoolStore(fixture.Options))
        {
            var queued = store.NextObservations(true);
            Require(queued.Length == events.Length, "Durable upgrade evidence was lost.");
            Require(CompactEventWire.TryEncode(queued, out var wire), "Durable upgrade evidence failed compact encoding.");
            // Read the production registry rather than relying on local field names.
            using var schema = JsonDocument.Parse(typeof(CompactEventWire).Assembly.GetManifestResourceStream("Zoo.Agent.CompactEvents.v1.json")!);
            var fields = schema.RootElement.GetProperty("fields").EnumerateArray().Select(v => v.GetString()).ToArray();
            string Code(string field) { var index = Array.IndexOf(fields, field); Require(index >= 0, "Missing compact field: " + field); return (index + 1).ToString(); }
            var rows = wire.GetProperty("e");
            Require(rows[0][8].GetProperty(Code("canUpgrade")).GetBoolean() == false
                && rows[0][8].GetProperty(Code("board"))[0].GetProperty(Code("entityId")).GetInt32() == 30
                && rows[0][8].GetProperty(Code("hand"))[0].GetProperty(Code("keywordFlags")).GetString() == "10000",
                "Compact false verdict lost its immutable review snapshot.");
            Require(rows[1][8].GetProperty(Code("canUpgrade")).ValueKind == JsonValueKind.Null,
                "Compact transport collapsed unknown into false.");
            Require(rows[2][8].GetProperty(Code("tavernTier")).GetInt32() == 3
                && rows[2][8].GetProperty(Code("maximumTavernTier")).GetInt32() == 6,
                "Compact positive verdict lost recruitment start tier or observed maximum.");
            Require(rows[3][8].GetProperty(Code("canUpgrade")).GetBoolean() == false
                && rows[3][8].GetProperty(Code("upgradeCost")).ValueKind == JsonValueKind.Null
                && rows[3][8].GetProperty(Code("maximumTavernTier")).GetInt32() == 6
                && rows[3][8].GetProperty(Code("quality")).GetString() == "observed_maximum_tier"
                && !rows[3][8].GetProperty(Code("boardComplete")).GetBoolean()
                && !rows[3][8].GetProperty(Code("handComplete")).GetBoolean(),
                "Explicit maximum-tier exception did not survive durable compact transport.");
            Require(rows[4][8].GetProperty(Code("players"))[0].GetProperty(Code("tavernTier")).GetInt32() == 4,
                "Combat start tier was stripped from the protection event.");
        }
        return Task.CompletedTask;
    }
}
