using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class DarkGiftTransportChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static Task CurrentIdentities()
    {
        using var fixture = new Fixture();
        string[] ids = ["BG36_MidGameEffect_000t13", "BG36_MidGameEffect_000t74", "BG36_MidGameEffect_000t13"];
        var card = new EntitySnapshot(10, "minion", "MINION_TEST", 1, null, "PLAY", 1, "MINION", 3, 4, 4,
            null, false, new Dictionary<string, string> { ["HAS_DARK_GIFT"] = "1", ["RAW_DEBUG"] = "never upload" });
        EntitySnapshot[] cards = [card, card with { EntityId = 11, DarkGifts = ids },
            card with { EntityId = 12, Tags = new Dictionary<string, string> { ["HAS_DARK_GIFT"] = "0" }, DarkGifts = ids, KeywordFlags = "4000" },
            card with { EntityId = 13, CardId = null, DarkGifts = ids, KeywordFlags = "4000" }];
        CollectorEvent Event(int sequence, string kind, object data) => new("gift-wire-" + sequence, sequence,
            kind, "game", 1, "recruit", DateTimeOffset.Parse("2026-10-19T08:00:00Z"), null, "fixture", sequence, false, data);
        var selection = new SelectionFrame(1, "discover", "GENERAL", 1, "Player", cards[1], cards, cards, 1, 1, "observed", "fixture");
        CollectorEvent[] events = [Event(1, "board_snapshot", new BattleSnapshot(1, "combat", 1, 2, cards, [], [], "observed_combat")),
            Event(2, "shop_snapshot", new ShopSnapshot(1, 1, 9, cards, "observed_entities", "fixture")),
            Event(3, "recruitment_snapshot", new RecruitmentStateFrame(1, 1, cards, cards, cards, null, 1, "observed_entities", "fixture")),
            Event(4, "selection_snapshot", selection), Event(5, "selection_picked", selection)];
        var projected = events.Select(SemanticCapturePlan.Compact).ToArray();
        foreach (var item in projected)
        {
            var json = AgentJson.Element(item.Data);
            Require(json.GetRawText() == AgentJson.Element(SemanticCapturePlan.Compact(item).Data).GetRawText(), "Repeated compaction changed gift identities.");
            Check(json);
            Require(!json.GetRawText().Contains("RAW_DEBUG") && !json.GetRawText().Contains("HAS_DARK_GIFT"), "Gift projection retained raw tags.");
        }
        string durable;
        using (var store = new SpoolStore(fixture.Options))
        {
            store.CommitSemantic(null, null, [], projected);
            durable = JsonSerializer.Serialize(store.NextObservations(true).Select(row => row.Metadata), AgentJson.Options);
        }
        using (var store = new SpoolStore(fixture.Options))
        {
            var queued = store.NextObservations(true);
            Require(JsonSerializer.Serialize(queued.Select(row => row.Metadata), AgentJson.Options) == durable, "Reopen changed durable gift identities.");
            Require(CompactEventWire.TryEncode(queued, out var wire), "Gift snapshots could not use compact event transport.");
            using var schema = JsonDocument.Parse(typeof(CompactEventWire).Assembly.GetManifestResourceStream("Zoo.Agent.CompactEvents.v1.json")!);
            var fields = schema.RootElement.GetProperty("fields").EnumerateArray().Select(field => field.GetString()).ToArray();
            Require(Array.IndexOf(fields, "keywordFlags") + 1 == 192 && Array.IndexOf(fields, "darkGifts") + 1 == 202, "Adding gifts moved existing compact field IDs.");
            string Code(string field) => (Array.IndexOf(fields, field) + 1).ToString();
            var transported = wire.GetProperty("e")[0][8].GetProperty(Code("friendlyBoard"))[1];
            Require(transported.GetProperty(Code("darkGifts")).EnumerateArray().Select(v => v.GetString()).SequenceEqual(ids), "Compact transport lost multiple/repeated gifts.");
            Require(transported.GetProperty(Code("keywordFlags")).GetString() == "4000", "Compact transport lost gift presence.");
            Require(!wire.GetRawText().Contains("darkGifts") && !wire.GetRawText().Contains("HAS_DARK_GIFT"), "Gift transport used verbose field names or raw tags.");
        }
        var oversized = card with { DarkGifts = Enumerable.Repeat(ids[0], 1000).ToArray() };
        var bounded = (BattleSnapshot)SemanticCapturePlan.Compact(Event(6, "board_snapshot",
            new BattleSnapshot(1, "combat", 1, 2, [oversized], [], [], "observed_combat"))).Data;
        Require(bounded.FriendlyBoard.Single().DarkGifts?.Count == 32, "Unbounded gift list inflated snapshot traffic.");
        Require(CollectorJson.Serialize(bounded).Length < 2000, "Bounded gifts added excessive snapshot bytes.");
        return Task.CompletedTask;

        void Check(JsonElement value)
        {
            if (value.ValueKind == JsonValueKind.Array) { foreach (var item in value.EnumerateArray()) Check(item); return; }
            if (value.ValueKind != JsonValueKind.Object) return;
            if (value.TryGetProperty("entityId", out var id))
            {
                bool active = id.GetInt32() is 10 or 11;
                Require(value.TryGetProperty("keywordFlags", out var flags) == active && (!active || flags.GetString() == "4000"), "Unknown, cleared or hidden gift presence was guessed/retained.");
                bool identified = id.GetInt32() == 11;
                Require(value.TryGetProperty("darkGifts", out var gifts) == identified
                    && (!identified || gifts.EnumerateArray().Select(v => v.GetString()).SequenceEqual(ids)), "Gift identity count or clear state changed.");
                Require(!value.GetProperty("tags").EnumerateObject().Any(), "Gift snapshot retained raw entity tags.");
            }
            foreach (var property in value.EnumerateObject()) Check(property.Value);
        }
    }
}
