using System.Text.Json;
using Zoo.Agent;

internal static class IngestV2MapperChecks
{
    public static Task MapsDurableEventAndEvidence()
    {
        var row = Row(Event(7, "public", null));
        var mapped = IngestV2EventMapper.Map(row, "capture-1");
        if (mapped.GetProperty("sequence").GetInt64() != 7 || mapped.GetProperty("kind").GetString() != "round_changed"
            || mapped.GetProperty("evidence").GetProperty("eventId").GetString() != "capture-1:7")
            throw new Exception("v2 mapper did not preserve durable sequence or evidence id");
        return Task.CompletedTask;
    }

    public static Task RejectsUnprovenVisibilityAndPrivateOwner()
    {
        Reject(Row(Event(1, null, null)), "visibility");
        Reject(Row(Event(2, "private", null)), "ownerPlayerId");
        return Task.CompletedTask;
    }

    private static StoredObservation Row(JsonElement source) => new(1,
        new Observation("event-source", "9", 1, "local-semantic/1", DateTimeOffset.Parse("2026-10-26T00:00:00Z"), [], "game_event",
            AgentJson.Element(new { schemaVersion = 1, @event = source })), 0, DateTimeOffset.UnixEpoch);

    private static JsonElement Event(long sequence, string? visibility, string? ownerPlayerId)
        => AgentJson.Element(new { eventId = "source-event-" + sequence, sequence, kind = "round_changed", sessionId = "game-1",
            gameRound = 2, phase = "combat", observedAt = "2026-10-26T00:00:00Z", historical = false, visibility, ownerPlayerId,
            data = new { round = 2 } });

    private static void Reject(StoredObservation row, string expected)
    {
        try { IngestV2EventMapper.Map(row, "capture-1"); throw new Exception("mapper accepted invalid event"); }
        catch (InvalidDataException error) when (error.Message.Contains(expected, StringComparison.Ordinal)) { }
    }
}
