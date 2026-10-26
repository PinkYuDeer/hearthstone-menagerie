using System.Globalization;
using System.Text.Json;

namespace Zoo.Agent;

/// <summary>Maps one durable semantic observation to the v2 event contract.</summary>
public static class IngestV2EventMapper
{
    public static JsonElement Map(StoredObservation stored, string captureId)
    {
        if (stored is null) throw new ArgumentNullException(nameof(stored));
        if (string.IsNullOrWhiteSpace(captureId)) throw new ArgumentException("captureId is required.", nameof(captureId));
        var metadata = stored.Metadata;
        if (metadata.Kind != "game_event" || metadata.SchemaVersion != 1
            || !metadata.Payload.TryGetProperty("schemaVersion", out var schema) || schema.GetInt32() != 1
            || !metadata.Payload.TryGetProperty("event", out var source) || source.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("ingest-v2 requires a schema-v1 game event observation.");
        string kind = RequiredString(source, "kind");
        string eventId = RequiredString(source, "eventId");
        long sequence = RequiredPositiveInt64(source, "sequence");
        string sessionId = RequiredString(source, "sessionId");
        string observedAt = RequiredString(source, "observedAt");
        if (!source.TryGetProperty("historical", out var historical) || historical.ValueKind != JsonValueKind.False)
            throw new InvalidDataException("ingest-v2 rejects historical or unmarked events.");
        string visibility = RequiredString(metadata.Payload, "visibility");
        string? ownerPlayerId = metadata.Payload.TryGetProperty("ownerPlayerId", out var owner) && owner.ValueKind == JsonValueKind.String ? owner.GetString() : null;
        if (visibility is not ("public" or "private")) throw new InvalidDataException("ingest-v2 visibility is invalid.");
        if (visibility == "private" && string.IsNullOrWhiteSpace(ownerPlayerId))
            throw new InvalidDataException("ingest-v2 private event ownerPlayerId is missing.");
        if (!source.TryGetProperty("data", out var data)) throw new InvalidDataException("ingest-v2 event data is missing.");
        return AgentJson.Element(new
        {
            eventId,
            sequence,
            kind,
            sessionId,
            gameRound = source.TryGetProperty("gameRound", out var round) ? round : (JsonElement?)null,
            phase = source.TryGetProperty("phase", out var phase) ? phase : (JsonElement?)null,
            observedAt,
            visibility,
            ownerPlayerId,
            data,
            evidence = new { eventId = captureId + ":" + sequence.ToString(CultureInfo.InvariantCulture) }
        });
    }

    private static string RequiredString(JsonElement source, string property)
        => source.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(value.GetString())
            ? value.GetString()! : throw new InvalidDataException("ingest-v2 event " + property + " is missing.");

    private static long RequiredPositiveInt64(JsonElement source, string property)
        => source.TryGetProperty(property, out var value) && value.TryGetInt64(out long result) && result > 0
            ? result : throw new InvalidDataException("ingest-v2 event " + property + " is invalid.");
}
