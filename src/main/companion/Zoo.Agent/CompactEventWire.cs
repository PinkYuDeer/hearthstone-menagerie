using System.Globalization;
using System.Text.Json;

namespace Zoo.Agent;

/// <summary>Versioned network encoding only. The durable journal retains its original evidence.</summary>
public static class CompactEventWire
{
    private static readonly JsonDocument Schema = JsonDocument.Parse(typeof(CompactEventWire).Assembly
        .GetManifestResourceStream("Zoo.Agent.CompactEvents.v1.json")!);
    private static readonly Dictionary<string, int> Kinds = Codes("eventKinds");
    private static readonly Dictionary<string, int> Fields = Codes("fields");
    private static readonly HashSet<string> EventFields = ["eventId", "sequence", "kind", "sessionId", "gameRound", "phase",
        "observedAt", "logTime", "sourceId", "offset", "historical", "data"];

    private static Dictionary<string, int> Codes(string key) => Schema.RootElement.GetProperty(key).EnumerateArray()
        .Select((name, index) => (Name: name.GetString()!, Code: index + 1)).ToDictionary(v => v.Name, v => v.Code, StringComparer.Ordinal);

    public static bool TryEncode(IReadOnlyList<StoredObservation> observations, out JsonElement encoded)
    {
        encoded = default;
        if (observations.Count is < 1 or > IngestV2UploadWorker.MaximumObservationBatchCount) return false;
        var contexts = new List<string?[]>();
        var indices = new Dictionary<string, int>(StringComparer.Ordinal);
        var rows = new List<(Observation Observation, JsonElement Event, int Context, int Kind)>();
        string provider = observations[0].Metadata.ProviderVersion;
        foreach (var stored in observations)
        {
            var o = stored.Metadata;
            if (o.Kind != "game_event" || o.SchemaVersion != 1 || o.ProviderVersion != provider || o.RelatedSourceWatermarks.Length != 0 ||
                !o.Payload.TryGetProperty("schemaVersion", out var version) || version.GetInt32() != 1 ||
                !o.Payload.TryGetProperty("event", out var e) || e.ValueKind != JsonValueKind.Object ||
                o.Payload.EnumerateObject().Count() is < 2 or > 4
                || o.Payload.EnumerateObject().Any(p => p.Name is not ("schemaVersion" or "event" or "visibility" or "ownerPlayerId"))
                || e.EnumerateObject().Count() != EventFields.Count ||
                e.EnumerateObject().Any(p => !EventFields.Contains(p.Name))) return false;
            if (!e.TryGetProperty("kind", out var kind) || !Kinds.TryGetValue(kind.GetString() ?? "", out int code) ||
                e.GetProperty("historical").ValueKind != JsonValueKind.False ||
                o.ObservationId != "event_" + e.GetProperty("eventId").GetString() ||
                AgentJson.Element(o).GetProperty("observedAt").GetString() != e.GetProperty("observedAt").GetString()) return false;
            var context = new[] { e.GetProperty("sessionId").GetString(), e.GetProperty("sourceId").GetString(), e.GetProperty("phase").GetString() };
            string key = JsonSerializer.Serialize(context);
            if (!indices.TryGetValue(key, out int index)) { index = contexts.Count; indices.Add(key, index); contexts.Add(context); }
            rows.Add((o, e, index, code));
        }
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject(); writer.WriteNumber("v", 1); writer.WriteString("p", provider);
            writer.WritePropertyName("c"); JsonSerializer.Serialize(writer, contexts);
            writer.WritePropertyName("e"); writer.WriteStartArray();
            foreach (var (o, e, context, kind) in rows)
            {
                writer.WriteStartArray();
                e.GetProperty("eventId").WriteTo(writer); writer.WriteStringValue(o.ControlSeq);
                e.GetProperty("sequence").WriteTo(writer); e.GetProperty("observedAt").WriteTo(writer);
                e.GetProperty("offset").WriteTo(writer); e.GetProperty("gameRound").WriteTo(writer);
                writer.WriteNumberValue(context); writer.WriteNumberValue(kind);
                WriteData(writer, e.GetProperty("data"), 0);
                if (e.TryGetProperty("logTime", out var time) && time.ValueKind != JsonValueKind.Null) time.WriteTo(writer);
                writer.WriteEndArray();
            }
            writer.WriteEndArray(); writer.WriteEndObject();
        }
        using var document = JsonDocument.Parse(stream.ToArray());
        encoded = document.RootElement.Clone(); return true;
    }

    private static void WriteData(Utf8JsonWriter writer, JsonElement value, int depth)
    {
        if (depth > 32) throw new InvalidDataException("Compact event nesting exceeds 32 levels.");
        if (value.ValueKind == JsonValueKind.Object)
        {
            writer.WriteStartObject();
            foreach (var property in value.EnumerateObject())
            {
                writer.WritePropertyName(Fields.TryGetValue(property.Name, out int code) ? code.ToString(CultureInfo.InvariantCulture) : "_" + property.Name);
                WriteData(writer, property.Value, depth + 1);
            }
            writer.WriteEndObject();
        }
        else if (value.ValueKind == JsonValueKind.Array)
        {
            writer.WriteStartArray(); foreach (var item in value.EnumerateArray()) WriteData(writer, item, depth + 1); writer.WriteEndArray();
        }
        else value.WriteTo(writer);
    }
}
