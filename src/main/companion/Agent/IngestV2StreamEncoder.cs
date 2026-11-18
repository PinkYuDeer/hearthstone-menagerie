using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Zoo.Agent;

public sealed record IngestV2EncodedChunk(string Epoch, int Chunk, bool Reset, byte[] Body,
    JsonElement BaselinePlayers, JsonElement Frame);

/// <summary>One continuous Brotli q6 epoch plus state-delta-v1 baselines.</summary>
public sealed class IngestV2StreamEncoder : IDisposable
{
    private readonly MemoryStream output = new();
    private readonly BrotliStream brotli;
    private readonly Dictionary<string, JsonObject> players = new(StringComparer.Ordinal);
    private long emitted;
    public string Epoch { get; }
    public int Chunk { get; private set; }

    public IngestV2StreamEncoder(JsonElement baselinePlayers)
    {
        Epoch = Convert.ToHexStringLower(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16));
        if (baselinePlayers.ValueKind == JsonValueKind.Array)
            foreach (var player in baselinePlayers.EnumerateArray())
                if (PlayerKey(player) is string key && JsonNode.Parse(player.GetRawText()) is JsonObject value)
                    players[key] = value;
        brotli = new BrotliStream(output, new BrotliCompressionOptions { Quality = 6 }, true);
    }

    public async Task<IngestV2EncodedChunk> EncodeAsync(string captureId, long firstSeq,
        IReadOnlyList<JsonElement> events, CancellationToken ct)
    {
        if (Chunk >= 64) throw new InvalidOperationException("br-stream-v1 epoch is complete.");
        bool reset = Chunk == 0;
        var preFrameBaseline = Snapshot();
        var transformed = events.Select(Delta).ToArray();
        var postFrameBaseline = Snapshot();
        var frame = new JsonObject
        {
            ["protocol"] = Zoo.Collector.Core.ProtocolEvents.Version,
            ["captureId"] = captureId,
            ["firstSeq"] = firstSeq,
            ["lastSeq"] = checked(firstSeq + events.Count - 1),
            ["stateEncoding"] = "state-delta-v1",
            ["events"] = JsonNode.Parse(JsonSerializer.Serialize(transformed, AgentJson.Options))
        };
        if (reset)
            frame["stateBaselines"] = new JsonObject
            {
                ["players"] = JsonNode.Parse(preFrameBaseline.GetRawText())
            };
        byte[] json = JsonSerializer.SerializeToUtf8Bytes(frame, AgentJson.Options);
        await brotli.WriteAsync(json, ct);
        await brotli.FlushAsync(ct);
        byte[] all = output.ToArray();
        if (all.LongLength <= emitted) throw new InvalidDataException("Brotli stream emitted no chunk bytes.");
        byte[] body = all.AsSpan(checked((int)emitted)).ToArray();
        emitted = all.LongLength;
        var result = new IngestV2EncodedChunk(Epoch, Chunk, reset, body, postFrameBaseline,
            JsonSerializer.Deserialize<JsonElement>(frame.ToJsonString(), AgentJson.Options));
        Chunk++;
        return result;
    }

    public JsonElement Snapshot() => AgentJson.Element(players.OrderBy(pair => pair.Key, StringComparer.Ordinal)
        .Select(pair => JsonSerializer.Deserialize<JsonElement>(pair.Value.ToJsonString(), AgentJson.Options)).ToArray());

    private JsonElement Delta(JsonElement source)
    {
        // A new game's players replace the previous game's. The server expands
        // every snapshot to its whole baseline, so a kept baseline would show
        // the last game's heroes, health and trinkets in the new game.
        if (source.TryGetProperty("kind", out var started) && started.GetString() == "game_started")
        {
            players.Clear();
            return source.Clone();
        }
        if (!source.TryGetProperty("kind", out var kind) || kind.GetString() != "player_snapshot"
            || !source.TryGetProperty("payload", out var payload) || payload.ValueKind != JsonValueKind.Object
            || !payload.TryGetProperty("players", out var sourcePlayers) || sourcePlayers.ValueKind != JsonValueKind.Array)
            return source.Clone();
        var currentPlayers = sourcePlayers.EnumerateArray().Select(player =>
        {
            string key = PlayerKey(player) ?? throw new InvalidDataException("player_snapshot playerId is missing.");
            var value = JsonNode.Parse(player.GetRawText()) as JsonObject
                ?? throw new InvalidDataException("player_snapshot player is invalid.");
            return (Key: key, Value: value);
        }).ToArray();
        bool full = currentPlayers.Any(player => !players.ContainsKey(player.Key));
        if (full)
        {
            foreach (var player in currentPlayers) players[player.Key] = (JsonObject)player.Value.DeepClone();
            var complete = new JsonArray();
            foreach (var pair in players.OrderBy(pair => pair.Key, StringComparer.Ordinal))
            {
                var set = new JsonObject();
                foreach (var property in pair.Value)
                    if (property.Key != "playerId") set[property.Key] = property.Value?.DeepClone();
                complete.Add(new JsonObject
                {
                    ["playerId"] = pair.Value["playerId"]?.DeepClone(),
                    ["set"] = set,
                    ["unset"] = new JsonArray()
                });
            }
            return DeltaEvent(source, payload, complete, true);
        }
        var deltas = new JsonArray();
        foreach (var currentPlayer in currentPlayers)
        {
            string key = currentPlayer.Key;
            var current = currentPlayer.Value;
            players.TryGetValue(key, out var previous);
            var set = new JsonObject();
            foreach (var property in current)
            {
                if (property.Key == "playerId") continue;
                if (previous is null || !JsonNode.DeepEquals(previous[property.Key], property.Value))
                    set[property.Key] = property.Value?.DeepClone();
            }
            var unset = new JsonArray();
            if (previous is not null)
                foreach (var property in previous)
                    if (property.Key != "playerId" && !current.ContainsKey(property.Key)) unset.Add(property.Key);
            var id = current["playerId"]?.DeepClone();
            deltas.Add(new JsonObject { ["playerId"] = id, ["set"] = set, ["unset"] = unset });
            players[key] = (JsonObject)current.DeepClone();
        }
        return DeltaEvent(source, payload, deltas, false);
    }

    private static JsonElement DeltaEvent(JsonElement source, JsonElement payload, JsonArray deltas, bool full)
    {
        var nextPayload = new JsonObject();
        foreach (var property in payload.EnumerateObject())
            if (property.Name != "players") nextPayload[property.Name] = JsonNode.Parse(property.Value.GetRawText());
        nextPayload["stateDelta"] = new JsonObject
        {
            ["key"] = "players",
            ["full"] = full,
            ["players"] = deltas
        };
        var nextEvent = JsonNode.Parse(source.GetRawText())!.AsObject();
        nextEvent["payload"] = nextPayload;
        return JsonSerializer.Deserialize<JsonElement>(nextEvent.ToJsonString(), AgentJson.Options);
    }

    private static string? PlayerKey(JsonElement player)
    {
        if (player.ValueKind != JsonValueKind.Object || !player.TryGetProperty("playerId", out var id)) return null;
        return id.ValueKind switch
        {
            JsonValueKind.String when !string.IsNullOrWhiteSpace(id.GetString()) => "s:" + id.GetString(),
            JsonValueKind.Number => "n:" + id.GetRawText(),
            _ => null
        };
    }

    public void Dispose() { brotli.Dispose(); output.Dispose(); }
}
