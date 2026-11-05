using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed partial class SpoolStore
{
    private const string IdleDiagnosticsKey = "idleCoverageDiagnostics";

    private static bool IsIdleCoverageGap(CollectorEvent value) => value.Kind == "coverage_gap" && string.IsNullOrWhiteSpace(value.SessionId);

    // An idle source can be reopened without there ever having been a game.
    // Preserve one bounded diagnostic summary, never invent a game identifier.
    private void RecordIdleDiagnostics(int count, string reason, DateTimeOffset observedAt, SqliteTransaction transaction)
    {
        if (count == 0) return;
        long previous = 0;
        if (GetSetting(IdleDiagnosticsKey) is { } saved)
        {
            using var document = JsonDocument.Parse(saved);
            if (document.RootElement.TryGetProperty("count", out var value) && value.TryGetInt64(out long number)) previous = Math.Clamp(number, 0, int.MaxValue);
        }
        var summary = AgentJson.Element(new { count = Math.Min(int.MaxValue, previous + count),
            lastReason = reason.Length <= 100 ? reason : reason[..100], observedAt });
        Set(IdleDiagnosticsKey, summary.GetRawText(), transaction);
    }

    public JsonElement IdleCoverageDiagnostics
    {
        get
        {
            if (GetSetting(IdleDiagnosticsKey) is not { } value) return AgentJson.Element(new { count = 0 });
            using var document = JsonDocument.Parse(value);
            return document.RootElement.Clone();
        }
    }

    private void MigrateIdleCoverageDiagnostics()
    {
        if (options.DiagnosticRaw) return;
        var idle = new List<(long Id, string ObservationId, string Reason, DateTimeOffset At)>();
        using (var query = Command("SELECT id,metadata FROM observations WHERE json_extract(metadata,'$.kind')='game_event' AND json_extract(metadata,'$.providerVersion')='local-semantic/1' AND json_extract(metadata,'$.payload.event.kind')='coverage_gap' AND (json_type(metadata,'$.payload.event.sessionId') IS NULL OR json_type(metadata,'$.payload.event.sessionId')='null' OR trim(json_extract(metadata,'$.payload.event.sessionId'))='')"))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                var observation = JsonSerializer.Deserialize<Observation>(reader.GetString(1), AgentJson.Options)!;
                var item = observation.Payload.GetProperty("event");
                string reason = item.GetProperty("data").TryGetProperty("reason", out var value) ? value.GetString() ?? "" : "";
                // Upgrade only the two known idle diagnostics. Unknown protocol
                // failures and all scoped game evidence remain immutable.
                if (reason is "authorization_resumed_from_now" or "local_parser_state_lost_waiting_for_new_game")
                    idle.Add((reader.GetInt64(0), observation.ObservationId, reason, observation.ObservedAt));
            }
        }
        if (idle.Count == 0) return;
        using var transaction = db.BeginTransaction();
        foreach (var item in idle)
        {
            using var remove = Command("DELETE FROM observations WHERE id=$i", ("$i", item.Id));
            remove.Transaction = transaction; remove.ExecuteNonQuery();
        }
        var last = idle.OrderBy(item => item.At).Last();
        RecordIdleDiagnostics(idle.Count, last.Reason, last.At, transaction);
        var paused = GetSetting("uploadPausedReason");
        if (paused?.StartsWith("protocol_conflict：", StringComparison.Ordinal) == true &&
            paused.Contains("\"code\":\"invalid_sessionId\"", StringComparison.Ordinal) &&
            idle.Any(item => paused.Contains($" 事件 {item.ObservationId}，controlSeq=", StringComparison.Ordinal)))
            Set("uploadPausedReason", "", transaction);
        transaction.Commit();
    }
}
