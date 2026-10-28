using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class MatchmakingStatusChecks
{
    public static Task RevisionDecisionsAndChanges()
    {
        MatchmakingObservation? observation = null;
        var monitor = new MatchmakingStatusMonitor(() => observation);
        int changed = 0;
        monitor.Changed += () => changed++;
        monitor.Refresh();
        if (monitor.StatusDecision().Action != PartyStatusAction.Omit || changed != 0) throw new Exception("Idle progress was not omitted initially");
        observation = new("matching", DateTimeOffset.Parse("2026-10-28T12:00:00Z"), "fake-attempt", 1);
        monitor.Refresh(); monitor.Refresh();
        string revision = MatchmakingStatusMonitor.Revision(observation)!;
        if (revision != MatchmakingStatusMonitor.Revision(observation with { Sequence = 9 }) || changed != 1
            || monitor.StatusDecision().Action != PartyStatusAction.SendRoster) throw new Exception("Stable matchmaking revision did not signal once");
        monitor.Acknowledge(AgentJson.Element(new { matchmakingRevision = revision }));
        monitor.Acknowledge(AgentJson.Element(new { }));
        if (monitor.StatusDecision().Action != PartyStatusAction.Omit) throw new Exception("Acknowledged progress was resent");
        monitor.Acknowledge(AgentJson.Element(new { matchmakingRevision = (string?)null }));
        if (monitor.StatusDecision().Action != PartyStatusAction.SendRoster) throw new Exception("Progress was not resent after the server lost its state");
        monitor.Acknowledge(AgentJson.Element(new { matchmakingRevision = revision }));
        observation = observation with { Stage = "idle" };
        monitor.Refresh(); monitor.Refresh();
        if (changed != 2 || monitor.StatusDecision().Action != PartyStatusAction.SendNull) throw new Exception("Cancellation did not send null and signal once");
        monitor.Acknowledge(AgentJson.Element(new { matchmakingRevision = (string?)null }));
        if (monitor.StatusDecision().Action != PartyStatusAction.Omit) throw new Exception("Acknowledged cancellation was resent");
        return Task.CompletedTask;
    }

    public static async Task ParsedProgressReachesIngestHeartbeat()
    {
        using var fixture = new Fixture(); fixture.PowerFile("");
        string path = Path.Combine(fixture.Directory, "GameNetLogger.log");
        File.WriteAllText(path, "");
        var bodies = new List<JsonElement>();
        string? echoed = null;
        using var handler = new Handler(async request =>
        {
            string endpoint = request.RequestUri!.AbsolutePath;
            if (endpoint.EndsWith("/sessions", StringComparison.Ordinal)) return Json(new { sessionToken = "matchmaking-session" });
            if (endpoint.EndsWith("/captures", StringComparison.Ordinal)) return Json(new { captureId = "matchmaking-capture", ack = 0 });
            if (!endpoint.EndsWith("/status", StringComparison.Ordinal)) throw new Exception("Unexpected endpoint " + endpoint);
            var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()).RootElement.Clone();
            bodies.Add(body);
            if (body.TryGetProperty("matchmaking", out var report))
                echoed = report.ValueKind == JsonValueKind.Null ? null : report.GetProperty("revision").GetString();
            return Json(new { matchmakingRevision = echoed, webState = new { state = "paired_idle" } });
        });
        await using var host = new AgentHost(fixture.Options,
            new MemoryCredentials(new DeviceCredential("matchmaking-device", "matchmaking-capture", "epoch", "profile")), handler);
        await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true }));
        await host.TickAsync();
        if (bodies[^1].TryGetProperty("matchmaking", out _)) throw new Exception("Unknown progress fabricated a queue");
        var at = DateTimeOffset.Now;
        string? attempt = null;
        foreach (var (raw, stage) in new[] { ("BNET_QUEUE_ENTERED", "matching"), ("SERVER_GAME_CONNECTING", "connecting"), ("SERVER_GAME_STARTED", "waiting_hero_selection") })
        {
            at = at.AddMilliseconds(100);
            File.AppendAllText(path, $"I {at:HH:mm:ss.fffffff} GameMgr.ChangeFindGameState() - state: {raw}, previous state: INVALID\n");
            await host.TickAsync();
            if (!bodies[^1].TryGetProperty("matchmaking", out var report) || report.ValueKind != JsonValueKind.Object
                || report.GetProperty("stage").GetString() != stage || !report.TryGetProperty("observedAt", out _)
                || !report.TryGetProperty("revision", out _)) throw new Exception("Parsed " + stage + " did not reach ingest status");
            string currentAttempt = report.GetProperty("attemptId").GetString()!;
            if (attempt is not null && attempt != currentAttempt) throw new Exception("Progress lost its attempt identity");
            attempt = currentAttempt;
            await host.TickAsync();
            if (bodies[^1].TryGetProperty("matchmaking", out _)) throw new Exception("Unchanged acknowledged progress was resent");
        }
        at = at.AddMilliseconds(100);
        File.AppendAllText(path, $"I {at:HH:mm:ss.fffffff} GameMgr.ChangeFindGameState() - state: CLIENT_CANCELED, previous state: SERVER_GAME_STARTED\n");
        await host.TickAsync();
        if (!bodies[^1].TryGetProperty("matchmaking", out var cleared) || cleared.ValueKind != JsonValueKind.Null)
            throw new Exception("Cancellation did not clear ingest status");
        await host.TickAsync();
        if (bodies[^1].TryGetProperty("matchmaking", out _)) throw new Exception("Acknowledged null was resent");
        if (bodies.Any(body => body.GetProperty("gameState").GetProperty("gameActive").GetBoolean()))
            throw new Exception("Queue progress fabricated an active game");
    }

    private static HttpResponseMessage Json(object body) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };
}
