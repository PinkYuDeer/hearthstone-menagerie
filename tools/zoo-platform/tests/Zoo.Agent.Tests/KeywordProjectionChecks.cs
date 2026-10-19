using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class KeywordProjectionChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    public static Task Projection()
    {
        var keywords = new Dictionary<string, string>
        {
            ["DIVINE_SHIELD"] = "1", ["TAUNT"] = "1", ["STEALTH"] = "1", ["WINDFURY"] = "1",
            ["BACON_RALLY"] = "1", ["DEATHRATTLE"] = "1", ["MEGA_WINDFURY"] = "1", ["REBORN"] = "1",
            ["POISONOUS"] = "1", ["VENOMOUS"] = "1", ["LIFESTEAL"] = "1", ["RAW_DEBUG"] = "never upload"
        };
        var card = new EntitySnapshot(10, "Visible minion", "MINION_TEST", 1, null, "PLAY", 1, "MINION", 3, 4, 4,
            null, false, keywords, [new("dark_gift", 30, "GIFT_TEST", "gift", "description", ["DIVINE_SHIELD"], "fixture")]);
        var unknown = card with { EntityId = 11, Tags = new Dictionary<string, string>(), KeywordFlags = null };
        var cleared = card with { EntityId = 12, Tags = new Dictionary<string, string> { ["194"] = "0" }, KeywordFlags = "1" };
        var hidden = card with { EntityId = 13, CardId = null };
        EntitySnapshot Shield(int id, int capacity, int damage) => card with { EntityId = id,
            Tags = new Dictionary<string, string> { ["194"] = capacity.ToString(), ["3859"] = damage.ToString() } };
        EntitySnapshot[] cards = [card, unknown, cleared, hidden, Shield(14, 3, 0), Shield(15, 3, 1), Shield(16, 3, 2),
            Shield(17, 3, 3), Shield(18, 1, 0) with { KeywordFlags = "2801" }];
        var expectedFlags = new Dictionary<int, string?> { [10] = "7ff", [11] = null, [12] = null, [13] = null,
            [14] = "801", [15] = "1801", [16] = "2801", [17] = null, [18] = "1" };
        var battle = new BattleSnapshot(1, "combat", 1, 2, cards, cards, [], "observed_combat");
        var recruitment = new RecruitmentStateFrame(1, 1, cards, cards, cards, null, 1, "observed_entities", "fixture");
        var selection = new SelectionFrame(1, "discover", "GENERAL", 1, "Player", card, cards, cards, 1, 1, "observed", "fixture");
        CollectorEvent Event(string kind, object data) => new("keyword-" + kind, 1, kind, "game", 1, "recruit",
            DateTimeOffset.Parse("2026-10-16T08:00:00Z"), null, "fixture", 0, false, data);
        CollectorEvent[] events = [Event("board_snapshot", battle), Event("shop_snapshot", new ShopSnapshot(1, 1, 3, cards, "observed_entities", "fixture")),
            Event("recruitment_snapshot", recruitment), Event("selection_snapshot", selection), Event("selection_picked", selection)];
        foreach (var original in events)
        {
            var compact = SemanticCapturePlan.Compact(original);
            var once = AgentJson.Element(compact.Data);
            Require(once.GetRawText() == AgentJson.Element(SemanticCapturePlan.Compact(compact).Data).GetRawText(), "Repeated compaction changed keyword flags.");
            void Check(JsonElement value)
            {
                if (value.ValueKind == JsonValueKind.Array) { foreach (var item in value.EnumerateArray()) Check(item); return; }
                if (value.ValueKind != JsonValueKind.Object) return;
                if (value.TryGetProperty("entityId", out var id))
                {
                    Require(!value.GetProperty("tags").EnumerateObject().Any() && value.GetProperty("effects").ValueKind == JsonValueKind.Null,
                        "Keyword projection restored raw tags or effect descriptions.");
                    var hasFlags = value.TryGetProperty("keywordFlags", out var flags);
                    Require(expectedFlags[id.GetInt32()] is { } expected ? hasFlags && flags.GetString() == expected : !hasFlags,
                        "Keyword projection guessed or retained inactive/unknown keywords.");
                }
                foreach (var property in value.EnumerateObject()) Check(property.Value);
            }
            Check(once);
            Require(!once.GetRawText().Contains("DIVINE_SHIELD") && !once.GetRawText().Contains("RAW_DEBUG"), "Keyword names escaped the compact bitmap.");
        }
        var consumed = card with { Tags = new Dictionary<string, string> { ["DIVINE_SHIELD"] = "0", ["TAUNT"] = "1" }, KeywordFlags = "3" };
        var after = (BattleSnapshot)SemanticCapturePlan.Compact(Event("board_snapshot", battle with { FriendlyBoard = [consumed] })).Data;
        Require(after.FriendlyBoard.Single().KeywordFlags == "2", "Consumed divine shield remained set alongside taunt.");
        return Task.CompletedTask;
    }

    public static Task ReinforcedShieldTransport()
    {
        using var fixture = new Fixture();
        CollectorEvent Event(int sequence, object data, string kind = "board_snapshot") => new("shield-wire-" + sequence,
            sequence, kind, "game", 1, "combat", DateTimeOffset.Parse("2026-10-19T08:00:00Z"), null, "fixture", sequence, false, data);
        var states = Enumerable.Range(0, 4).Select(damage => new EntitySnapshot(10, "minion", "MINION_TEST", 1, null,
            "PLAY", 1, "MINION", 3, 4, 4, null, false,
            new Dictionary<string, string> { ["DIVINE_SHIELD"] = "3", ["DIVINE_SHIELD_DAMAGE"] = damage.ToString(), ["TAUNT"] = "1" })).ToArray();
        var snapshots = states.Select((card, index) => SemanticCapturePlan.Compact(Event(index + 1,
            new BattleSnapshot(1, "combat", 1, 2, [card], [], [], "observed_combat")))).ToArray();
        string?[] expected = ["803", "1803", "2803", "2"];
        for (int index = 0; index < snapshots.Length; index++)
        {
            var restored = JsonSerializer.Deserialize<BattleSnapshot>(CollectorJson.Serialize(snapshots[index].Data), CollectorJson.Options)!;
            var twice = (BattleSnapshot)SemanticCapturePlan.Compact(snapshots[index] with { Data = restored }).Data;
            Require(twice.FriendlyBoard.Single().KeywordFlags == expected[index] && !twice.FriendlyBoard.Single().Tags.Any(),
                "JSON restore followed by compaction lost reinforced shield state or restored raw tags.");
        }
        var battle = (BattleSnapshot)snapshots[2].Data;
        var trace = new CombatTrace("attack", 10, null, "MINION_TEST", "minion", null, null, battle, battle,
            [new(10, "tag", "MINION_TEST", "minion", 1, "DIVINE_SHIELD_DAMAGE", "2", "1")], "fixture");
        var projectedTrace = AgentJson.Element(SemanticCapturePlan.Compact(Event(5, trace, "combat_trace")).Data);
        var change = projectedTrace.GetProperty("changes").EnumerateArray().Single();
        Require(change.GetProperty("field").GetString() == "divineShieldDamage" && change.GetProperty("value").GetInt32() == 2
            && change.GetProperty("previousValue").GetInt32() == 1, "Semantic trace discarded or expanded shield damage evidence.");
        string durable;
        using (var store = new SpoolStore(fixture.Options))
        {
            // A transmitted lifecycle is immutable even when the next visual
            // snapshot supersedes it. Claim each frame as a live upload would.
            foreach (var snapshot in snapshots)
            {
                store.CommitSemantic(null, null, [], [snapshot]);
                store.NextObservations(true);
            }
            durable = JsonSerializer.Serialize(store.NextObservations(true).Select(item => item.Metadata), AgentJson.Options);
        }
        using (var store = new SpoolStore(fixture.Options))
        {
            var queued = store.NextObservations(true);
            Require(JsonSerializer.Serialize(queued.Select(item => item.Metadata), AgentJson.Options) == durable,
                "Reopening spool changed reinforced shield evidence.");
            Require(CompactEventWire.TryEncode(queued, out var wire), "Reinforced shield snapshots could not use compact event transport.");
            using var schema = JsonDocument.Parse(typeof(CompactEventWire).Assembly.GetManifestResourceStream("Zoo.Agent.CompactEvents.v1.json")!);
            var fields = schema.RootElement.GetProperty("fields").EnumerateArray().Select(field => field.GetString()).ToArray();
            string Code(string field) => (Array.IndexOf(fields, field) + 1).ToString();
            var flags = wire.GetProperty("e").EnumerateArray().Select(row => row[8].GetProperty(Code("friendlyBoard"))[0]
                .GetProperty(Code("keywordFlags")).GetString()).ToArray();
            Require(flags.SequenceEqual(expected), "Compact numeric-field transport changed reinforced shield lifecycle.");
            Require(!wire.GetRawText().Contains("DIVINE_SHIELD") && !wire.GetRawText().Contains("keywordFlags"),
                "Reinforced shield transport added raw tags or verbose entity fields.");
        }
        return Task.CompletedTask;
    }
}
