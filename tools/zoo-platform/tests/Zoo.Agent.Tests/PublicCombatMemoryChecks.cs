using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

internal static class PublicCombatMemoryChecks
{
    // [x] Compact optional evidence survives durable journal replay without resending.
    // [x] Terminal allowance is restricted to a previously known exact game UUID.
    // [x] Unknown/null fields, provenance and cache-free identity heartbeats survive transport.
    private static readonly AccountKey Local = new("18446744073709551600", "9007199254740993");
    private static readonly AccountKey Remote = new("18446744073709551600", "9007199254740994");
    private static string Line(string text) => "D 12:00:05.0000000 GameState.DebugPrintPower() - " + text + "\n";
    private static string Opening
    {
        get
        {
            string text = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
            return text[..text.IndexOf("D 12:00:00.0000081", StringComparison.Ordinal)]
                + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=6");
        }
    }
    private static IdentityObservation Identity(DateTimeOffset at, IReadOnlyList<MemoryCombatCacheEntry>? cache = null)
        => new("同名#1111", Local, "memory-game",
            [new(1, "同名#1111", Local, "TB_BaconShop_HERO_01"), new(2, "同名#2222", Remote, "TB_BaconShop_HERO_02")],
            "windows_hearthmirror_bridge", at, IsSpectating: false, CombatCache: cache);
    private static MemoryCombatCacheEntry Entry(int ordinal = 0, int? damage = null, bool? defeated = true)
        => new(1, 2, ordinal, damage, null, defeated);
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static void ReadAll(LocalSemanticCollector collector, SpoolStore store, string path, string directory)
    {
        for (int i = 0; i < 2000; i++)
        {
            collector.Tick(directory);
            if (store.SemanticSources().Last(s => s.Path == path).Offset == new FileInfo(path).Length) return;
        }
        throw new Exception("Memory cache fixture did not reach its tail.");
    }
    private static JsonElement[] Drain(SpoolStore store)
    {
        var values = new List<JsonElement>();
        while (store.NextSemanticObservation() is { } item)
        {
            values.Add(item.Metadata.Payload.GetProperty("event").Clone());
            store.AcceptObservation(item, AgentJson.Element(new { status = "accepted", receiptId = "memory-fixture",
                observationId = item.Metadata.ObservationId, controlSeq = item.Metadata.ControlSeq }));
        }
        return values.ToArray();
    }
    private static JsonElement[] Memory(IEnumerable<JsonElement> events)
        => events.Where(e => e.GetProperty("kind").GetString() == "public_combat_memory").ToArray();

    public static Task CompactAndDurable()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path, FrameBytes = 73 };
        var now = DateTimeOffset.UtcNow;
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory); Drain(store);
            Require(collector.ObserveFreshIdentity(Identity(now), now), "Normal identity did not establish the current game."); Drain(store);
            Require(collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(1), [Entry(), Entry(1, 0, null)]), now), "Memory observation rejected.");
            Require(CompactEventWire.TryEncode(store.NextObservations(true), out _), "Memory event was omitted from compact transport.");
            var events = Drain(store); var memory = Memory(events).Single(); var data = memory.GetProperty("data");
            Require(memory.GetProperty("gameRound").GetInt32() == 3
                && data.GetProperty("gameUuid").GetString() == "memory-game"
                && data.GetProperty("gameBinding").GetString() == "observed_current_game"
                && data.GetProperty("roundAssociation").GetString() == "list_ordinal_unverified"
                && !data.GetProperty("autoAdjudication").GetBoolean()
                && data.GetProperty("entries")[0].GetProperty("damage").ValueKind == JsonValueKind.Null
                && data.GetProperty("entries")[1].GetProperty("isDefeated").ValueKind == JsonValueKind.Null,
                "Compact event lost observation scope, provenance or explicit unknown fields.");
            Require(events.Where(e => e.GetProperty("kind").GetString() == "identity_observed")
                .All(e => !e.GetProperty("data").TryGetProperty("combatCache", out var cache) || cache.ValueKind == JsonValueKind.Null),
                "Identity heartbeat copied the cache.");
            Require(!events.Any(e => e.GetProperty("kind").GetString() is "public_combat_history" or "player_outcome" or "combat_result"),
                "Optional defeat cache became an automatic combat/death fact.");
            Require(SemanticEventProjection.Supports("public_combat_memory") && SemanticCapturePlan.BaseKinds.Contains("public_combat_memory"),
                "Shared base projection dropped the optional event.");
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory); Drain(store);
            Require(collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(2), [Entry(1, 0, null), Entry()]), now), "Restored identity was rejected.");
            Require(Memory(Drain(store)).Length == 0, "Durable restart retransmitted the unchanged cache.");
            Require(collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(3), [Entry(), Entry(1, 7, false)]), now), "Correction was rejected.");
            var changed = Memory(Drain(store)).Single().GetProperty("data").GetProperty("entries");
            Require(changed.GetArrayLength() == 1 && changed[0].GetProperty("damage").GetInt32() == 7, "Correction lost entry dedup.");
            Require(store.NextFrame() is null, "Optional cache enabled raw log upload.");
        }
        return Task.CompletedTask;
    }

    public static Task TerminalAndBoundaries()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        ReadAll(collector, store, path, f.Directory); Drain(store); var now = DateTimeOffset.UtcNow;
        Require(collector.ObserveFreshIdentity(Identity(now), now), "Fixture identity rejected."); Drain(store);
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
        ReadAll(collector, store, path, f.Directory); Drain(store);
        Require(collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(1), [Entry()]), now)
            && Memory(Drain(store)).Length == 1, "Known same-game terminal cache was discarded.");
        Require(!collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(2), [Entry(1)]) with { GameUuid = "other-game" }, now),
            "Different terminal UUID was accepted.");
        Require(!collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(3)), now), "Inactive ordinary heartbeat bypassed the terminal guard.");
        Require(!collector.ObserveFreshIdentity(Identity(now.AddSeconds(-6), [Entry(1)]), now), "Stale cache bypassed freshness.");
        Require(!collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(4), [Entry(1)]) with { Source = "fixture" }, now),
            "Untrusted source bypassed the terminal guard.");
        return Task.CompletedTask;
    }
}
