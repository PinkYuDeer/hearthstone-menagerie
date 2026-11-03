using System.Text.Json;
using System.Text.Json.Nodes;
using Zoo.Agent;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

internal static class NativeWarbandChecks
{
    private const string Kind = "native_warband_summary";
    private static readonly AccountKey Local = new("18446744073709551600", "9007199254740993");
    private static readonly DateTimeOffset At = DateTimeOffset.Parse("2026-11-03T00:00:00Z");
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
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
    private static LobbyParticipant[] Players => Enumerable.Range(1, 8).Select(id => new LobbyParticipant(id,
        "同名#" + (1110 + id), new(Local.Hi, (9007199254740992UL + (ulong)id).ToString()), "TB_BaconShop_HERO_01")).ToArray();
    private static IdentityObservation Identity(DateTimeOffset at, IReadOnlyList<NativeWarbandSummary>? summaries = null)
        => new("同名#1111", Local, "warband-game", Players, "windows_hearthmirror_bridge", at,
            IsSpectating: false, WarbandSummaries: summaries);
    private static NativeWarbandSummary[] Summaries => Enumerable.Range(1, 8).Select(id => new NativeWarbandSummary(id,
        id switch
        {
            2 => [],
            3 => [new(26, 1)],
            4 => [new(20, 2), new(24, 2)],
            5 => [new(20, 0)],
            _ => [new(20, id == 1 ? 4 : 3), new(26, 1)]
        })).ToArray();
    private static CollectorEvent Event(object data, int sequence = 1) => new("native-wire-" + sequence, sequence,
        Kind, "warband-session", 3, "recruit", At, null, "native-source", sequence, false, data);
    private static JsonObject Payload() => JsonSerializer.SerializeToNode(new
    {
        gameUuid = "warband-game", players = Summaries, evidence = "client_native_race_counts",
        quality = "supplementary", roundAssociation = "unknown", autoAdjudication = false
    }, CollectorJson.Options)!.AsObject();
    private static StoredObservation Row(object data, string? visibility = "public", string? owner = null) => new(1,
        new Observation("event-native", "1", 1, "local-semantic/1", At, [], "game_event",
            AgentJson.Element(new { schemaVersion = 1, @event = Event(data), visibility, ownerPlayerId = owner })),
        0, DateTimeOffset.UnixEpoch);
    private static void ReadAll(LocalSemanticCollector collector, SpoolStore store, string path, string directory)
    {
        for (int i = 0; i < 2000; i++)
        {
            collector.Tick(directory);
            if (store.SemanticSources().Last(s => s.Path == path).Offset == new FileInfo(path).Length) return;
        }
        throw new Exception("Native summary fixture did not reach its tail.");
    }
    private static JsonElement[] Drain(SpoolStore store)
    {
        var values = new List<JsonElement>();
        while (store.NextSemanticObservation() is { } item)
        {
            values.Add(item.Metadata.Payload.GetProperty("event").Clone());
            store.AcceptObservation(item, AgentJson.Element(new { status = "accepted", receiptId = "native-fixture",
                observationId = item.Metadata.ObservationId, controlSeq = item.Metadata.ControlSeq }));
        }
        return values.ToArray();
    }
    private static bool IsNative(JsonElement value) => value.GetProperty("kind").GetString() == Kind;
    private static void CheckMinimal(JsonElement payload)
    {
        Require(payload.EnumerateObject().Select(p => p.Name).Order().SequenceEqual(new[]
        { "gameUuid", "players", "evidence", "quality", "roundAssociation", "autoAdjudication" }.Order()),
            "Native transport copied unknown top-level memory fields.");
        foreach (var player in payload.GetProperty("players").EnumerateArray())
        {
            Require(player.EnumerateObject().Select(p => p.Name).Order().SequenceEqual(new[] { "playerId", "races" }.Order()),
                "Native transport copied a name, account or card list.");
            foreach (var race in player.GetProperty("races").EnumerateArray())
                Require(race.EnumerateObject().Select(p => p.Name).Order().SequenceEqual(new[] { "raceId", "count" }.Order()),
                    "Native transport copied raw UI or card information.");
        }
        Require(payload.GetProperty("evidence").GetString() == "client_native_race_counts"
            && payload.GetProperty("quality").GetString() == "supplementary"
            && payload.GetProperty("roundAssociation").GetString() == "unknown"
            && !payload.GetProperty("autoAdjudication").GetBoolean(), "Native provenance changed or gained a source round/verdict.");
    }

    public static Task RealCollectorDurableAndV2()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path, FrameBytes = 73 };
        var now = DateTimeOffset.UtcNow;
        string persisted;
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory); Drain(store);
            Require(collector.ObserveFreshIdentity(Identity(now), now), "Old bridge identity without summaries was rejected.");
            Require(!Drain(store).Any(IsNative), "Missing optional bridge field became an empty/native fact.");
            Require(collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(1), Summaries), now), "Native bridge identity was rejected.");
            var rows = store.NextObservations(true);
            var native = rows.Single(row => IsNative(row.Metadata.Payload.GetProperty("event")));
            var mapped = IngestV2EventMapper.Map(native, "native-capture", 7);
            Require(mapped.GetProperty("visibility").GetString() == "public"
                && mapped.GetProperty("evidence").GetProperty("ownerPlayerId").ValueKind == JsonValueKind.Null,
                "Public native summary gained private ownership.");
            Require(mapped.GetProperty("gameRound").GetInt32() == 3
                && mapped.GetProperty("observedAt").GetDateTimeOffset() == now.AddMilliseconds(1),
                "Read context or observation time was lost.");
            var data = mapped.GetProperty("payload"); CheckMinimal(data);
            Require(data.GetProperty("players").GetArrayLength() == 8
                && data.GetProperty("players")[1].GetProperty("races").GetArrayLength() == 0
                && data.GetProperty("players")[2].GetProperty("races")[0].GetProperty("raceId").GetInt32() == 26
                && data.GetProperty("players")[4].GetProperty("races")[0].GetProperty("count").GetInt32() == 0,
                "Native transport lost other players, ALL, an empty map or explicit zero.");
            Require(rows.Select(row => row.Metadata.Payload.GetProperty("event")).Where(e =>
                e.GetProperty("kind").GetString() == "identity_observed").All(e =>
                !e.GetProperty("data").TryGetProperty("warbandSummaries", out var cache) || cache.ValueKind == JsonValueKind.Null),
                "Heartbeat duplicated native memory payload.");
            Require(SemanticEventProjection.Supports(Kind) && SemanticCapturePlan.IngestV2Default().Allows(Event(Payload())),
                "Default ingest-v2 plan omitted native supplementary evidence.");
            persisted = JsonSerializer.Serialize(rows.Select(row => row.Metadata), AgentJson.Options);
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            Require(JsonSerializer.Serialize(store.NextObservations(true).Select(row => row.Metadata), AgentJson.Options) == persisted,
                "A restart changed or lost an unacknowledged native observation.");
            Require(Drain(store).Count(IsNative) == 1, "A pending native observation was missing after restart.");
            ReadAll(collector, store, path, f.Directory); Drain(store);
            var same = Summaries.Reverse().Select(summary => summary with { Races = summary.Races.Reverse().ToArray() }).ToArray();
            Require(collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(2), same), now), "Restored identity was rejected.");
            Require(!Drain(store).Any(IsNative), "Durable replay or Map order retransmitted unchanged summaries.");
            var changed = Summaries.Select(summary => summary.PlayerId == 6 ? summary with { Races = [new(24, 2)] } : summary).ToArray();
            Require(collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(3), changed), now), "Changed summary was rejected.");
            var correction = Drain(store).Single(IsNative).GetProperty("data").GetProperty("players");
            Require(correction.GetArrayLength() == 1 && correction[0].GetProperty("playerId").GetInt32() == 6,
                "A change did not emit exactly the changed remote player's native Map.");
            Require(store.NextFrame() is null, "Native evidence enabled raw log or process-memory upload.");
        }
        return Task.CompletedTask;
    }

    public static Task MinimalPayloadAndGuards()
    {
        var raw = Payload();
        raw["memoryDump"] = "DO_NOT_UPLOAD";
        raw["accountHi"] = "DO_NOT_UPLOAD";
        raw["players"]![0]!["name"] = "DO_NOT_UPLOAD";
        raw["players"]![0]!["cards"] = new JsonArray("DO_NOT_UPLOAD");
        raw["players"]![0]!["races"]![0]!["uiText"] = "DO_NOT_UPLOAD";
        var compact = SemanticCapturePlan.Compact(Event(raw));
        CheckMinimal(AgentJson.Element(compact.Data));
        var mapped = IngestV2EventMapper.Map(Row(raw), "native-capture", 1);
        CheckMinimal(mapped.GetProperty("payload"));
        Require(!mapped.GetRawText().Contains("DO_NOT_UPLOAD", StringComparison.Ordinal), "Old durable payload bypassed native upload whitelist.");

        void Reject(JsonObject data, string? visibility = "public", string? owner = null)
        {
            try { IngestV2EventMapper.Map(Row(data, visibility, owner), "native-capture", 1); }
            catch (InvalidDataException) { return; }
            throw new Exception("Native mapper accepted a malformed payload or widened its provenance.");
        }
        foreach (string label in new[] { "autoAdjudication", "quality", "roundAssociation", "evidence" })
        {
            var invalid = Payload(); invalid[label] = label == "autoAdjudication" ? JsonValue.Create(true) : JsonValue.Create("trusted");
            Reject(invalid);
        }
        var duplicatePlayer = Payload(); duplicatePlayer["players"]![1]!["playerId"] = 1; Reject(duplicatePlayer);
        var duplicateRace = Payload(); duplicateRace["players"]![0]!["races"]!.AsArray().Add(new JsonObject { ["raceId"] = 20, ["count"] = 1 }); Reject(duplicateRace);
        var tooMany = Payload(); tooMany["players"]!.AsArray().Add(JsonSerializer.SerializeToNode(new { playerId = 9, races = Array.Empty<object>() })); Reject(tooMany);
        foreach (int count in new[] { -1, 8 }) { var invalid = Payload(); invalid["players"]![0]!["races"]![0]!["count"] = count; Reject(invalid); }
        foreach (int raceId in new[] { -1, 0, 999, 1001 })
        { var invalid = Payload(); invalid["players"]![0]!["races"]![0]!["raceId"] = raceId; Reject(invalid); }
        var combinedOverflow = Payload(); combinedOverflow["players"]![0]!["races"]![0]!["count"] = 7; Reject(combinedOverflow);
        var combinedBoundary = Payload(); combinedBoundary["players"]![0]!["races"]![0]!["count"] = 6;
        CheckMinimal(IngestV2EventMapper.Map(Row(combinedBoundary), "native-capture", 1).GetProperty("payload"));
        var dualRaces = Payload(); dualRaces["players"]![0]!["races"] = new JsonArray(
            new JsonObject { ["raceId"] = 20, ["count"] = 7 }, new JsonObject { ["raceId"] = 24, ["count"] = 7 });
        CheckMinimal(IngestV2EventMapper.Map(Row(dualRaces), "native-capture", 1).GetProperty("payload"));
        var malformed = Payload(); malformed["players"]![0]!["races"] = "raw-memory"; Reject(malformed);
        Reject(Payload(), "private", "1"); Reject(Payload(), "public", "1"); Reject(Payload(), null);
        return Task.CompletedTask;
    }

    public static Task InactiveAndStaleCannotSupplement()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        ReadAll(collector, store, path, f.Directory); Drain(store); var now = DateTimeOffset.UtcNow;
        Require(collector.ObserveFreshIdentity(Identity(now), now), "Fixture identity rejected."); Drain(store);
        Require(!collector.ObserveFreshIdentity(Identity(now.AddSeconds(-6), Summaries), now), "Stale cache entered the live queue.");
        Require(!collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(1), Summaries) with { GameUuid = "another-game" }, now),
            "Other-game cache entered the live queue.");
        Require(!Drain(store).Any(IsNative), "Rejected observations left supplementary facts in the queue.");
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
        ReadAll(collector, store, path, f.Directory); Drain(store);
        Require(!collector.ObserveFreshIdentity(Identity(now.AddMilliseconds(2), Summaries), now), "Completed game native cache bypassed active game scope.");
        Require(!Drain(store).Any(IsNative), "Completed game produced a native snapshot.");
        return Task.CompletedTask;
    }
}
