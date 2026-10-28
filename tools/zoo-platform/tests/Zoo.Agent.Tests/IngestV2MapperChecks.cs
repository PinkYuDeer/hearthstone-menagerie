using System.Text.Json;
using Zoo.Agent;

internal static class IngestV2MapperChecks
{
    public static Task MapsDurableEventAndEvidence()
    {
        var row = Row(Event(7, "public", null));
        var mapped = IngestV2EventMapper.Map(row, "capture-1", 1);
        if (mapped.GetProperty("seq").GetInt64() != 1 || mapped.GetProperty("kind").GetString() != "round_changed"
            || mapped.GetProperty("evidence").GetProperty("eventId").GetString() != "capture-1:1"
            || mapped.GetProperty("evidence").GetProperty("sourceSequence").GetInt64() != 7)
            throw new Exception("v2 mapper did not separate transport sequence from source evidence");
        return Task.CompletedTask;
    }

    public static Task RejectsUnprovenVisibilityAndPrivateOwner()
    {
        Reject(Row(Event(1, null, null)), "visibility");
        Reject(Row(Event(2, "private", null)), "ownerPlayerId");
        return Task.CompletedTask;
    }

    /// <summary>Control events between games have no session; they must not pause uploads.</summary>
    public static Task MapsSessionlessControlEvents()
    {
        var source = AgentJson.Element(new { eventId = "control-1", sequence = 1L, kind = "spectator_ended", sessionId = (string?)null,
            gameRound = (int?)null, phase = (string?)null, observedAt = "2026-10-28T00:00:00Z", historical = false, visibility = "public",
            ownerPlayerId = (string?)null, data = new { } });
        var mapped = IngestV2EventMapper.Map(Row(source), "capture-1", 1);
        if (mapped.GetProperty("sessionId").ValueKind != JsonValueKind.Null || mapped.GetProperty("kind").GetString() != "spectator_ended")
            throw new Exception("a sessionless control event must map with a null sessionId");
        var missingId = AgentJson.Element(new { sequence = 2L, kind = "round_changed", sessionId = "game-1", observedAt = "2026-10-28T00:00:00Z",
            historical = false, visibility = "public", data = new { } });
        Reject(Row(missingId), "eventId");
        return Task.CompletedTask;
    }

    /// <summary>Without a server plan the Agent still captures what ingest consumes.</summary>
    public static Task DefaultPlanCapturesWhatIngestConsumes()
    {
        var plan = SemanticCapturePlan.IngestV2Default();
        Zoo.Collector.Core.CollectorEvent Event(string kind, string phase = "recruit", int round = 3) =>
            new(kind + "-1", 1, kind, "game-1", round, phase, DateTimeOffset.UtcNow, null, "fixture", 1, false, new { playerId = 7 });
        foreach (var kind in new[] { "session_context", "role_changed", "selection_snapshot", "selection_picked", "board_snapshot",
            "recruitment_snapshot", "tavern_upgrade_affordability", "player_snapshot", "game_started" })
            if (!plan.Allows(Event(kind))) throw new Exception("default ingest-v2 plan drops " + kind);
        foreach (var kind in new[] { "shop_snapshot", "combat_trace", "recruitment_trace" })
            if (plan.Allows(Event(kind))) throw new Exception("default ingest-v2 plan uploads unused detail " + kind);
        return Task.CompletedTask;
    }

    /// <summary>Own-view detail rows stored without a label map as private to the observing player.</summary>
    public static Task UnlabelledOwnViewDetailMapsPrivate()
    {
        foreach (var (kind, field) in new[] { ("recruitment_snapshot", "viewPlayerId"), ("tavern_upgrade_affordability", "playerId"), ("board_snapshot", "localPlayerId") })
        {
            var data = new System.Text.Json.Nodes.JsonObject { ["round"] = 1, [field] = 4 };
            var source = AgentJson.Element(new { eventId = kind + "-1", sequence = 1L, kind, sessionId = "game-1", gameRound = 1, phase = "recruit",
                observedAt = "2026-10-28T00:00:00Z", historical = false, data });
            var mapped = IngestV2EventMapper.Map(Row(source), "capture-1", 1);
            if (mapped.GetProperty("visibility").GetString() != "owner_private" || mapped.GetProperty("evidence").GetProperty("ownerPlayerId").GetString() != "4")
                throw new Exception(kind + " without a stored label must map as owner_private to player 4");
        }
        return Task.CompletedTask;
    }

    public static Task SemanticStoreAddsProvenanceEnvelope()
    {
        using var fixture = new Fixture();
        using var store = new SpoolStore(fixture.Options);
        store.CommitSemantic(null, null, [], [new Zoo.Collector.Core.CollectorEvent("selection-1", 1, "selection_snapshot", "game-1", 1, "recruit", DateTimeOffset.UtcNow, null, "fixture", 1, false, new { playerId = 7 })]);
        var payload = store.NextSemanticObservation()!.Metadata.Payload;
        if (payload.GetProperty("visibility").GetString() != "private" || payload.GetProperty("ownerPlayerId").GetString() != "7")
            throw new Exception("semantic store did not persist proven private ownership");
        return Task.CompletedTask;
    }

    private static StoredObservation Row(JsonElement source) => new(1,
        new Observation("event-source", "9", 1, "local-semantic/1", DateTimeOffset.Parse("2026-10-26T00:00:00Z"), [], "game_event",
            AgentJson.Element(new { schemaVersion = 1, @event = source,
                visibility = source.TryGetProperty("visibility", out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null,
                ownerPlayerId = source.TryGetProperty("ownerPlayerId", out var o) && o.ValueKind == JsonValueKind.String ? o.GetString() : null })), 0, DateTimeOffset.UnixEpoch);

    private static JsonElement Event(long sequence, string? visibility, string? ownerPlayerId)
        => AgentJson.Element(new { eventId = "source-event-" + sequence, sequence, kind = "round_changed", sessionId = "game-1",
            gameRound = 2, phase = "combat", observedAt = "2026-10-26T00:00:00Z", historical = false, visibility, ownerPlayerId,
            data = new { round = 2 } });

    private static void Reject(StoredObservation row, string expected)
    {
        try { IngestV2EventMapper.Map(row, "capture-1", 1); throw new Exception("mapper accepted invalid event"); }
        catch (InvalidDataException error) when (error.Message.Contains(expected, StringComparison.Ordinal)) { }
    }
}
