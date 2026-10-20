using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class HandLockTransportChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    public static Task CurrentHandLocks()
    {
        using var fixture = new Fixture();
        var minion = new EntitySnapshot(10, "minion", "BGS_004", 1, null, "HAND", 1, "MINION", 3, 4, 4,
            null, false, new Dictionary<string, string> { ["UNPLAYABLE_VISUALS"] = "1", ["RAW_DEBUG"] = "must stay local" });
        var spell = minion with { EntityId = 11, CardId = "BG36_884", CardType = "BATTLEGROUND_SPELL", Position = 2,
            Tags = new Dictionary<string, string> { ["2798"] = "2" } };
        var literal = minion with { EntityId = 12, CardId = "GAME_005", CardType = "SPELL", Position = 3,
            Tags = new Dictionary<string, string> { ["LITERALLY_UNPLAYABLE"] = "1", ["COST"] = "99", ["RESOURCES"] = "1" } };
        var cached = minion with { EntityId = 13, Tags = new Dictionary<string, string>(), KeywordFlags = "18002" };
        var hidden = minion with { EntityId = 14, CardId = null };
        var initial = new RecruitmentStateFrame(3, 1, [], [minion, spell, literal, cached, hidden], [], null, 1, "observed_entities", "fixture");
        var unlocked = initial with { Hand = [minion with { Tags = new Dictionary<string, string> { ["2798"] = "0" }, KeywordFlags = "10000" },
            spell with { Tags = new Dictionary<string, string> { ["UNPLAYABLE_VISUALS"] = "0" }, KeywordFlags = "10000" }] };
        CollectorEvent Event(int sequence, RecruitmentStateFrame data) => new("hand-lock-wire-" + sequence, sequence,
            "recruitment_snapshot", "game", 3, "recruit", DateTimeOffset.Parse("2026-10-20T08:00:00Z"), null, "fixture", sequence, false, data);
        var snapshots = new[] { Event(1, initial), Event(2, unlocked) }.Select(SemanticCapturePlan.Compact).ToArray();
        var frame = (RecruitmentStateFrame)snapshots[0].Data;
        string?[] expected = ["10000", "10000", null, "18002", null];
        Require(frame.Hand.Select(card => card.KeywordFlags).SequenceEqual(expected), "Compact projection dropped or guessed a five-digit hand-lock bitmap.");
        Require(frame.Hand.All(card => !card.Tags.Any() && card.Effects == null), "Compact projection retained raw lock/cost tags or effect descriptions.");
        Require(((RecruitmentStateFrame)snapshots[1].Data).Hand.All(card => card.KeywordFlags == null), "Explicit named/numeric zero did not clear an existing compact hand lock.");
        foreach (var snapshot in snapshots)
        {
            var restored = JsonSerializer.Deserialize<RecruitmentStateFrame>(CollectorJson.Serialize(snapshot.Data), CollectorJson.Options)!;
            var twice = SemanticCapturePlan.Compact(snapshot with { Data = restored });
            Require(CollectorJson.Serialize(twice.Data) == CollectorJson.Serialize(snapshot.Data), "JSON restore and repeated compact projection changed hand-lock evidence.");
            var replay = new ReplayState();
            replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(snapshot), CollectorJson.Options)!);
            Require(CollectorJson.Serialize(replay.Recruitment) == CollectorJson.Serialize(restored), "ReplayState lost a compact recruitment hand lock.");
        }
        string durable;
        using (var store = new SpoolStore(fixture.Options))
        {
            foreach (var snapshot in snapshots)
            {
                store.CommitSemantic(null, null, [], [snapshot]);
                store.NextObservations(true);
            }
            durable = JsonSerializer.Serialize(store.NextObservations(true).Select(row => row.Metadata), AgentJson.Options);
        }
        using (var store = new SpoolStore(fixture.Options))
        {
            var queued = store.NextObservations(true);
            Require(queued.Length == 2 && JsonSerializer.Serialize(queued.Select(row => row.Metadata), AgentJson.Options) == durable,
                "Durable reopen changed the locked or unlocked snapshot.");
            Require(CompactEventWire.TryEncode(queued, out var wire), "Five-digit hand locks could not use compact numeric-field transport.");
            using var schema = JsonDocument.Parse(typeof(CompactEventWire).Assembly.GetManifestResourceStream("Zoo.Agent.CompactEvents.v1.json")!);
            var fields = schema.RootElement.GetProperty("fields").EnumerateArray().Select(field => field.GetString()).ToArray();
            string Code(string name) => (Array.IndexOf(fields, name) + 1).ToString();
            Require(Code("keywordFlags") == "192", "Hand lock changed the existing compact keyword field ID.");
            var rows = wire.GetProperty("e");
            var first = rows[0][8].GetProperty(Code("hand"));
            Require(first[0].GetProperty("192").GetString() == "10000" && first[1].GetProperty("192").GetString() == "10000"
                && first[3].GetProperty("192").GetString() == "18002", "Numeric transport truncated five-digit lock or combined flags.");
            Require(!first[2].TryGetProperty("192", out _) && !first[4].TryGetProperty("192", out _), "Unknown/non-lockable or hidden cards gained lock flags.");
            Require(rows[1][8].GetProperty(Code("hand")).EnumerateArray().All(card => !card.TryGetProperty("192", out _)), "Numeric transport resurrected a cleared hand lock.");
            Require(!wire.GetRawText().Contains("UNPLAYABLE") && !wire.GetRawText().Contains("RAW_DEBUG") && !wire.GetRawText().Contains("keywordFlags"),
                "Raw lock tags or verbose field names escaped compact transport.");
        }
        return Task.CompletedTask;
    }
}
