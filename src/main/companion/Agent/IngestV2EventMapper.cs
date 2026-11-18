using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Zoo.Collector.Core;

namespace Zoo.Agent;

/// <summary>Maps one durable semantic observation to the v2 event contract.</summary>
public static class IngestV2EventMapper
{
    public static JsonElement Map(StoredObservation stored, string captureId, long transportSequence)
    {
        if (stored is null) throw new ArgumentNullException(nameof(stored));
        if (string.IsNullOrWhiteSpace(captureId)) throw new ArgumentException("captureId is required.", nameof(captureId));
        if (transportSequence < 1) throw new ArgumentOutOfRangeException(nameof(transportSequence));
        var metadata = stored.Metadata;
        if (metadata.Kind != "game_event" || metadata.SchemaVersion != 1
            || !metadata.Payload.TryGetProperty("schemaVersion", out var schema) || schema.GetInt32() != 1
            || !metadata.Payload.TryGetProperty("event", out var source) || source.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("ingest-v2 requires a schema-v1 game event observation.");
        string kind = RequiredString(source, "kind");
        if (!ProtocolEvents.Fields.TryGetValue(kind, out var fields))
            throw new InvalidDataException("ingest-v2 event kind is not in the protocol table.");
        string eventId = RequiredString(source, "eventId");
        long sourceSequence = RequiredPositiveInt64(source, "sequence");
        // Control events between games (perspective_changed, spectator_ended…)
        // legitimately have no game session; ingest does not require one.
        string? sessionId = source.TryGetProperty("sessionId", out var session) && session.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(session.GetString()) ? session.GetString() : null;
        string observedAt = RequiredString(source, "observedAt");
        if (!source.TryGetProperty("historical", out var historical) || historical.ValueKind != JsonValueKind.False)
            throw new InvalidDataException("ingest-v2 rejects historical or unmarked events.");
        if (!source.TryGetProperty("data", out var data)) throw new InvalidDataException("ingest-v2 event data is missing.");
        string? ownerPlayerId = metadata.Payload.TryGetProperty("ownerPlayerId", out var owner) && owner.ValueKind == JsonValueKind.String ? owner.GetString() : null;
        string? storedVisibility = metadata.Payload.TryGetProperty("visibility", out var storedValue) && storedValue.ValueKind == JsonValueKind.String
            ? storedValue.GetString() : null;
        if (kind == "native_warband_summary")
        {
            data = AgentJson.Element(Zoo.Collector.Transport.NativeWarbandTransport.Compact(data));
            if (storedVisibility != "public" || ownerPlayerId is not null)
                throw new InvalidDataException("ingest-v2 native summary must be public supplementary evidence.");
        }
        if (kind == "coin_cap_snapshot")
        {
            var coinCap = Zoo.Collector.Transport.SemanticEventProjection.CompactCoinCap(data);
            data = AgentJson.Element(coinCap);
            var expectedOwner = coinCap.PlayerId.ToString(CultureInfo.InvariantCulture);
            if (ownerPlayerId is not null && ownerPlayerId != expectedOwner)
                throw new InvalidDataException("ingest-v2 coin cap ownerPlayerId mismatch.");
            storedVisibility = "private"; ownerPlayerId = expectedOwner;
        }
        // Rows stored before own-view detail kinds were labelled get the same rule now.
        if (storedVisibility is null && ProtocolEvents.OwnerKinds.Contains(kind) && source.TryGetProperty("data", out var ownData)
            && OwnPlayer(ownData) is int ownPlayer)
        { storedVisibility = "private"; ownerPlayerId = ownPlayer.ToString(CultureInfo.InvariantCulture); }
        string visibility = storedVisibility ?? throw new InvalidDataException("ingest-v2 event visibility is missing.");
        if (visibility is not ("public" or "private")) throw new InvalidDataException("ingest-v2 visibility is invalid.");
        if (visibility == "private" && string.IsNullOrWhiteSpace(ownerPlayerId))
            throw new InvalidDataException("ingest-v2 private event ownerPlayerId is missing.");
        int? gameRound = source.TryGetProperty("gameRound", out var round) && round.ValueKind == JsonValueKind.Number
            && round.TryGetInt32(out var roundValue)
            && roundValue is >= 1 and <= 100 ? roundValue : null;
        string phase = source.TryGetProperty("phase", out var phaseValue) && phaseValue.ValueKind == JsonValueKind.String
            ? phaseValue.GetString() switch
            {
                "hero_selection" or "hero_select" => "hero_select",
                "shop" or "recruit" => "recruit",
                "combat" => "combat",
                "complete" or "game_over" => "complete",
                _ => "unknown"
            }
            : "unknown";
        data = TableFields(data, fields);
        var mapped = AgentJson.Element(new
        {
            eventId,
            seq = transportSequence,
            kind,
            sessionId,
            gameRound,
            phase,
            observedAt,
            visibility = visibility == "private" ? "owner_private" : visibility,
            payload = data,
            evidence = new
            {
                eventId = captureId + ":" + transportSequence.ToString(CultureInfo.InvariantCulture),
                sourceEventId = eventId,
                sourceSequence,
                ownerPlayerId
            }
        });
        if (kind != "coin_cap_snapshot") return mapped;
        var result = JsonSerializer.SerializeToNode(mapped)!.AsObject();
        result["subjectPlayerId"] = ownerPlayerId;
        return AgentJson.Element(result);
    }

    /// <summary>A queued game event whose visibility cannot be decided (an
    /// own-view read before the viewer's seat was known). Nobody can be shown
    /// it, so it is dropped locally rather than pausing every upload behind it.</summary>
    public static bool Unattributed(StoredObservation stored)
    {
        var payload = stored.Metadata.Payload;
        if (stored.Metadata.Kind != "game_event" || payload.TryGetProperty("visibility", out _)
            || !payload.TryGetProperty("event", out var source) || source.ValueKind != JsonValueKind.Object
            || !source.TryGetProperty("kind", out var kind) || kind.ValueKind != JsonValueKind.String) return false;
        return !(ProtocolEvents.OwnerKinds.Contains(kind.GetString()!) && source.TryGetProperty("data", out var data) && OwnPlayer(data) is not null);
    }

    /// <summary>Uploads only the payload fields the protocol table declares for this kind.</summary>
    private static JsonElement TableFields(JsonElement data, IReadOnlySet<string> fields)
    {
        if (data.ValueKind != JsonValueKind.Object) throw new InvalidDataException("ingest-v2 event data must be an object.");
        var result = new JsonObject();
        foreach (var property in data.EnumerateObject())
            if (fields.Contains(property.Name)) result[property.Name] = JsonNode.Parse(property.Value.GetRawText());
        return AgentJson.Element(result);
    }

    private static int? OwnPlayer(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object) return null;
        foreach (var name in new[] { "playerId", "viewPlayerId", "localPlayerId" })
            if (data.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out int id) && id > 0) return id;
        return null;
    }

    private static string RequiredString(JsonElement source, string property)
        => source.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(value.GetString())
            ? value.GetString()! : throw new InvalidDataException("ingest-v2 event " + property + " is missing.");

    private static long RequiredPositiveInt64(JsonElement source, string property)
        => source.TryGetProperty(property, out var value) && value.TryGetInt64(out long result) && result > 0
            ? result : throw new InvalidDataException("ingest-v2 event " + property + " is invalid.");
}
