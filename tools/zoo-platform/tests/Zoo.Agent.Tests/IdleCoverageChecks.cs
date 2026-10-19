using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class IdleCoverageChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static CollectorEvent Gap(string id, string? session, string reason) => new(id, 0, "coverage_gap", session, null,
        "unknown", DateTimeOffset.UtcNow, null, "local-state", 0, false, new { reason });

    public static Task IdleAndScopedEvidence()
    {
        using var fixture = new Fixture();
        using var store = new SpoolStore(fixture.Options);
        store.CommitSemantic(null, null, [], [Gap("idle-null", null, "authorization_resumed_from_now"),
            Gap("idle-empty", "", "local_parser_state_lost_waiting_for_new_game"),
            Gap("scoped", "real-session", "authorization_resumed_from_now")]);
        var queued = store.NextSemanticObservation()!;
        Require(store.PendingSemantic().Count == 1 && queued.Metadata.ObservationId == "event_scoped" &&
            queued.Metadata.ControlSeq == "1", "Idle diagnostics escaped into transport or consumed a game sequence.");
        Require(store.IdleCoverageDiagnostics.GetProperty("count").GetInt32() == 2,
            "Idle diagnostic summary was not retained locally.");
        store.AcceptObservation(queued, BatchChecks.Receipt(queued.Metadata));
        Require(store.IsDrained, "Local-only diagnostics prevent a new simulation.");
        return Task.CompletedTask;
    }

    public static Task UpgradeBlockedQueue()
    {
        foreach (bool unrelatedPause in new[] { false, true })
        {
            using var fixture = new Fixture();
            var options = fixture.Options with { PersistSemanticJournal = false };
            using (var store = new SpoolStore(options))
                store.SetSetting("uploadPausedReason", unrelatedPause ? "authorization_required：expired" :
                    "protocol_conflict：服务器拒绝事件或帧；上传已暂停。 事件 event_idle-0，controlSeq=1。 服务器返回 400：{\"code\":\"invalid_sessionId\"}");
            using (var connection = new SqliteConnection("Data Source=" + Path.Combine(fixture.Directory, "spool", "spool.db") + ";Pooling=False"))
            {
                connection.Open();
                for (int i = 0; i < 5; i++)
                {
                    var value = i < 3 ? Gap("idle-" + i, i == 0 ? "" : null,
                        i == 0 ? "local_parser_state_lost_waiting_for_new_game" : "authorization_resumed_from_now")
                        : Gap("preserve-" + i, i == 3 ? "real-session" : null, "unknown_failure");
                    var observation = new Observation("event_" + value.EventId, (i + 1).ToString(), 1, "local-semantic/1",
                        value.ObservedAt, [], "game_event", AgentJson.Element(new { schemaVersion = 1, @event = value }));
                    using var command = connection.CreateCommand();
                    command.CommandText = "INSERT INTO observations(observation_id,seq,metadata) VALUES($i,$s,$m)";
                    command.Parameters.AddWithValue("$i", observation.ObservationId); command.Parameters.AddWithValue("$s", i + 1);
                    command.Parameters.AddWithValue("$m", JsonSerializer.Serialize(observation, AgentJson.Options)); command.ExecuteNonQuery();
                }
            }
            using (var reopened = new SpoolStore(options))
            {
                Require(reopened.PendingSemantic().Count == 2 && reopened.IdleCoverageDiagnostics.GetProperty("count").GetInt32() == 3,
                    "Upgrade did not quarantine exactly the three known idle diagnostics.");
                Require(reopened.NextSemanticObservation()!.Metadata.ObservationId == "event_preserve-3",
                    "Upgrade discarded valid scoped evidence or reordered it.");
                Require(reopened.GetSetting("uploadPausedReason") == (unrelatedPause ? "authorization_required：expired" : ""),
                    "Upgrade cleared an unrelated authorization/protocol pause.");
            }
            using var again = new SpoolStore(options);
            Require(again.IdleCoverageDiagnostics.GetProperty("count").GetInt32() == 3 && again.PendingSemantic().Count == 2,
                "Repeated upgrade changed preserved evidence or accumulated diagnostics.");
        }
        return Task.CompletedTask;
    }
}
