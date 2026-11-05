using System.Security.Cryptography;
using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

namespace Zoo.Agent;

public sealed partial class SpoolStore
{
    // These recruitment triggers describe polling/action flushes, not a new
    // completeness boundary. Keep every other trigger, quality and identity.
    private static readonly HashSet<string> RecruitmentPollTriggers = ["before_action", "observed_boundary",
        "observation_batch_end", "live_observation_batch", "play_block_end", "outer_block_end"];

    private (string Scope, string Signature)? SnapshotSignature(CollectorEvent value, long epoch)
    {
        if (options.DiagnosticRaw || value.Kind is not ("recruitment_snapshot" or "shop_snapshot" or "board_snapshot")
            || value.GameRound is not > 0 || string.IsNullOrEmpty(value.SessionId) || string.IsNullOrEmpty(value.SourceId)) return null;
        var data = AgentJson.Element(SemanticEventProjection.Compact(value).Data);
        string playerField = value.Kind == "board_snapshot" ? "localPlayerId" : "viewPlayerId";
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(playerField, out var player)
            || player.ValueKind != JsonValueKind.Number || !player.TryGetInt32(out int playerId) || playerId <= 0) return null;
        string? perspective = data.TryGetProperty("perspective", out var view) ? Canonical(view) : null;
        string context = JsonSerializer.Serialize(new object?[] { value.SessionId, value.GameRound,
            value.Phase, value.SourceId, value.Historical, playerId, perspective });
        bool polling = value.Kind == "recruitment_snapshot" && data.TryGetProperty("trigger", out var trigger)
            && trigger.ValueKind == JsonValueKind.String && RecruitmentPollTriggers.Contains(trigger.GetString()!);
        // Retain just the immediately preceding state for each snapshot kind.
        // Returning to a former player/source/perspective must publish again.
        string scope = JsonSerializer.Serialize(new object?[] { CaptureId, epoch, value.Kind });
        return (Hash(scope), Hash(context + ":" + Canonical(data, polling)));
    }

    private static string Hash(string value) => Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(value)));
    private static string Canonical(JsonElement value, bool omitPollingTrigger = false)
    {
        using var bytes = new MemoryStream();
        using var writer = new Utf8JsonWriter(bytes);
        Write(value, omitPollingTrigger); writer.Flush();
        return System.Text.Encoding.UTF8.GetString(bytes.ToArray());

        void Write(JsonElement element, bool omitTrigger = false)
        {
            if (element.ValueKind == JsonValueKind.Object)
            {
                writer.WriteStartObject();
                foreach (var property in element.EnumerateObject().OrderBy(property => property.Name, StringComparer.Ordinal))
                {
                    if (omitTrigger && property.Name == "trigger") continue;
                    writer.WritePropertyName(property.Name); Write(property.Value);
                }
                writer.WriteEndObject();
            }
            else if (element.ValueKind == JsonValueKind.Array)
            {
                writer.WriteStartArray(); foreach (var item in element.EnumerateArray()) Write(item); writer.WriteEndArray();
            }
            else element.WriteTo(writer);
        }
    }

    public void ClearSnapshotSignatures()
    {
        lock (gate) { Reserve(16384, true); Execute("DELETE FROM semantic_snapshot_signatures;"); Checkpoint(); }
    }
}
