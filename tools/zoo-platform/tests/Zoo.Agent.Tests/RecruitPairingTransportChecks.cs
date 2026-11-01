using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

internal static class RecruitPairingTransportChecks
{
    private static string Line(string value) => "D 12:00:05.0000000 GameState.DebugPrintPower() - " + value + "\n";
    private static string Opening => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
        .Split("D 12:00:00.0000081", StringSplitOptions.None)[0];
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string? Text(JsonElement value, string key) => value.TryGetProperty(key, out var field) && field.ValueKind == JsonValueKind.String ? field.GetString() : null;
    private static JsonElement[] Drain(SpoolStore store)
    {
        var values = new List<JsonElement>();
        while (store.NextSemanticObservation() is { } item)
        {
            values.Add(item.Metadata.Payload.GetProperty("event").Clone());
            store.AcceptObservation(item, AgentJson.Element(new { status = "accepted", receiptId = "pairing-proof",
                observationId = item.Metadata.ObservationId, controlSeq = item.Metadata.ControlSeq }));
        }
        return values.ToArray();
    }
    private static JsonElement[] Pairs(SpoolStore store) => Drain(store).Where(value => Text(value, "kind") == "combat_pairing").ToArray();
    private static void ReadAll(LocalSemanticCollector collector, SpoolStore store, string path, string directory)
    {
        for (int i = 0; i < 2000; i++)
        {
            collector.Tick(directory);
            if (store.SemanticSources().Last(source => source.Path == path).Offset == new FileInfo(path).Length) return;
        }
        throw new Exception("Pairing fixture did not reach its tail.");
    }
    private static void Bind(LocalSemanticCollector collector)
    {
        var now = DateTimeOffset.UtcNow;
        Require(collector.ObserveFreshIdentity(new("同名#1111", new("18446744073709551600", "9007199254740993"), "pairing-game",
            [new(1, "同名#1111", new("18446744073709551600", "9007199254740993"), "TB_BaconShop_HERO_01"),
             new(2, "同名#2222", new("18446744073709551600", "9007199254740994"), "TB_BaconShop_HERO_02")],
            "windows_hearthmirror_bridge", now, IsSpectating: false), now), "Fixture local identity did not bind.");
    }
    private static void Append(LocalSemanticCollector collector, SpoolStore store, Fixture fixture, string path, string text)
    { File.AppendAllText(path, text); ReadAll(collector, store, path, fixture.Directory); }

    public static Task RecruitOriginAndDedup()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path, FrameBytes = 61 };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        ReadAll(collector, store, path, f.Directory); Bind(collector); Drain(store);
        Append(collector, store, f, path, Line("TAG_CHANGE Entity=2 tag=NEXT_OPPONENT_PLAYER_ID value=2"));
        var recruit = Pairs(store).Single(value => Text(value.GetProperty("data"), "pairingScope") == "scheduled_in_recruit");
        var data = recruit.GetProperty("data");
        Require(Text(recruit, "phase") == "recruit" && Text(data, "source") == "next_opponent_player_id"
            && Text(data, "boundary") == "next_opponent_observed" && data.GetProperty("localPlayerId").GetInt32() == 1
            && data.GetProperty("opponentPlayerId").GetInt32() == 2 && data.GetProperty("players").GetArrayLength() >= 2,
            "Recruit pairing lost its actual tag origin, own view or public life snapshot.");
        Append(collector, store, f, path, Line("TAG_CHANGE Entity=2 tag=NEXT_OPPONENT_PLAYER_ID value=2")
            + Line("TAG_CHANGE Entity=4 tag=ARMOR value=3"));
        Require(Pairs(store).Length == 0, "Repeated recruit tag or unrelated line duplicated the same origin.");
        Append(collector, store, f, path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=2")
            + Line("TAG_CHANGE Entity=2 tag=3533 value=1") + Line("TAG_CHANGE Entity=2 tag=3533 value=0"));
        Require(Pairs(store).All(value => Text(value.GetProperty("data"), "source") != "last_battle"),
            "LastBattle overwrote an already observed NEXT_OPPONENT source.");
        Append(collector, store, f, path, Line("TAG_CHANGE Entity=2 tag=NEXT_OPPONENT_PLAYER_ID value=2"));
        var combat = Pairs(store).Single(value => Text(value.GetProperty("data"), "source") == "next_opponent_player_id");
        Require(Text(combat, "phase") == "combat" && Text(combat.GetProperty("data"), "pairingScope") == "observed_in_combat",
            "A combat tag reused the earlier recruit scope or was swallowed by recruit dedup.");
        Append(collector, store, f, path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3")); Drain(store);
        Append(collector, store, f, path, Line("TAG_CHANGE Entity=2 tag=NEXT_OPPONENT_PLAYER_ID value=2"));
        Require(Pairs(store).Count(value => Text(value.GetProperty("data"), "pairingScope") == "scheduled_in_recruit") == 1,
            "The next recruit round inherited old scope/dedup or lost its own tag.");
        Require(store.NextFrame() is null, "Pairing proof queued raw log input.");
        return Task.CompletedTask;
    }

    public static Task FallbackCannotBecomeEarlyProof()
    {
        using var f = new Fixture();
        string opening = string.Join('\n', Opening.Split('\n').Where(line => !line.Contains("NEXT_OPPONENT_PLAYER_ID", StringComparison.Ordinal)));
        string path = f.PowerFile(opening); var options = f.Options with { FixtureInput = path, FrameBytes = 71 };
        string original;
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory); Bind(collector); Drain(store);
            Append(collector, store, f, path, Line("TAG_CHANGE Entity=3 tag=BACON_DUMMY_PLAYER value=1")
                + Line("TAG_CHANGE Entity=3 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=2")
                + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=2")
                + Line("TAG_CHANGE Entity=2 tag=3533 value=1") + Line("TAG_CHANGE Entity=2 tag=3533 value=0"));
            var pending = store.NextObservations(true);
            Require(pending.Any(item => Text(item.Metadata.Payload.GetProperty("event").GetProperty("data"), "source") == "last_battle"),
                "Fixture did not exercise LastBattle fallback.");
            var pairingBatch = pending.Where(item => Text(item.Metadata.Payload.GetProperty("event").GetProperty("data"), "source") == "last_battle").ToArray();
            Require(CompactEventWire.TryEncode(pairingBatch, out var wire), "Pairing scope did not survive compact event transport.");
            using var registry = JsonDocument.Parse(typeof(CompactEventWire).Assembly.GetManifestResourceStream("Zoo.Agent.CompactEvents.v1.json")!);
            var fields = registry.RootElement.GetProperty("fields").EnumerateArray().Select(value => value.GetString()).ToArray();
            string Code(string field) { int index = Array.IndexOf(fields, field); return index < 0 ? "_" + field : (index + 1).ToString(); }
            var encoded = wire.GetProperty("e")[0][8];
            Require(Text(encoded, Code("source")) == "last_battle" && Text(encoded, Code("pairingScope")) == "observed_battle_result"
                && Text(encoded, Code("boundary")) == "last_battle_observed", "Compact fields changed the original pairing origin.");
            var fallback = Pairs(store).Single(value => Text(value.GetProperty("data"), "source") == "last_battle");
            Require(Text(fallback.GetProperty("data"), "pairingScope") == "observed_battle_result"
                && Text(fallback.GetProperty("data"), "boundary") == "last_battle_observed",
                "LastBattle falsely acquired a recruit notification boundary.");
            Append(collector, store, f, path, Line("TAG_CHANGE Entity=2 tag=NEXT_OPPONENT_PLAYER_ID value=2"));
            var tagged = store.NextObservations(true).Where(item => Text(item.Metadata.Payload.GetProperty("event").GetProperty("data"), "source") == "next_opponent_player_id").ToArray();
            Require(tagged.Length == 1 && Text(tagged[0].Metadata.Payload.GetProperty("event").GetProperty("data"), "pairingScope") == "observed_in_combat",
                "Fallback dedup swallowed a later real tag or promoted it into recruit.");
            original = JsonSerializer.Serialize(store.NextObservations(true).Select(item => item.Metadata), AgentJson.Options);
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory);
            Require(JsonSerializer.Serialize(store.NextObservations(true).Select(item => item.Metadata), AgentJson.Options) == original,
                "Restart changed the durable pairing proof or replayed duplicate events.");
            Require(Pairs(store).All(value => Text(value.GetProperty("data"), "pairingScope") != "scheduled_in_recruit"),
                "Restart promoted a combat/fallback pairing into early recruit proof.");
        }
        return Task.CompletedTask;
    }
}
