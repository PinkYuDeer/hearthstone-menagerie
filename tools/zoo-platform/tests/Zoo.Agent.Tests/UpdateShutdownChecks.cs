using System.Net;
using System.Reflection;
using System.Text.Json;
using Zoo.Agent;

internal static class UpdateShutdownChecks
{
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static T Field<T>(AgentHost host, string name) => (T)typeof(AgentHost).GetField(name, BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(host)!;
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static HttpResponseMessage Json(object body, HttpStatusCode status = HttpStatusCode.OK) => new(status)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options)) };
    private static object Ready(string accountId = "account") => new { status = "ready", accountId,
        binding = new { deviceToken = "device", captureId = "same-capture", roomId = "room", playerId = "seat", profileDigest = "profile", serverRecoveryEpoch = "epoch" } };
    private static JsonElement Login => AgentJson.Element(new { name = "local#1111", password = "fixture-password", rememberMe = true,
        privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion });

    public static async Task OfflineActiveGameAndRestart()
    {
        using var fixture = new Fixture(); string power = fixture.PowerFile("");
        string network = Path.Combine(fixture.Directory, "GameNetLogger.log");
        var options = fixture.Options with { PersistSemanticJournal = false };
        var accounts = new MemoryAccountSessionStore(); var credentials = new MemoryCredentials();
        DateTimeOffset clock = DateTimeOffset.UtcNow;
        bool online = false; int uploads = 0, recovered = 0; string? originalSession = null, originalKey = null;
        var accepted = new List<string>();
        Handler NewHandler() => new(async request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/login")) return Json(new { sessionToken = "account-token", account = new { id = "account", name = "local#1111" } });
            if (route.EndsWith("/handshake"))
            {
                var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()).RootElement;
                if (body.TryGetProperty("gameSessionId", out var session))
                {
                    originalSession ??= session.GetString();
                    if (body.TryGetProperty("gameConnectionKey", out var key))
                    { originalKey ??= key.GetString(); Require(key.GetString() == originalKey, "Update changed same-game connection proof."); }
                    if (session.GetString() != originalSession) { recovered++; Require(originalKey is not null && body.GetProperty("gameConnectionKey").GetString() == originalKey, "Cold update lost same-game proof."); }
                }
                return Json(Ready());
            }
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>() });
            uploads++;
            if (!online) throw new HttpRequestException("offline fixture");
            var rows = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
            accepted.AddRange(rows.Select(row => JsonSerializer.Serialize(row, AgentJson.Options)));
            return BatchChecks.Response(rows, route.EndsWith("/batch"), captureId: "same-capture");
        });
        string queue; string? paused, skip; string[] queuedIds;
        using (var handler = NewHandler())
        await using (var host = new AgentHost(options, credentials, handler, accountSessionStore: accounts, nativeSessionClock: () => clock))
        {
            await host.ExecuteAsync("login", Login);
            File.WriteAllText(network, "I 11:59:59.0000000 Network.GotoGameServe() - address= 192.0.2.45:3724, game=5842, client=987654321, spectateKey=fixture reconnecting=False\n");
            string opening = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
                .Split("D 12:00:00.0000080", StringSplitOptions.None)[0];
            File.AppendAllText(power, opening);
            for (int i = 0; i < 50 && uploads == 0; i++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
            var store = Field<SpoolStore>(host, "store"); var collector = Field<LocalSemanticCollector>(host, "collector");
            Require(collector.CurrentStatus.Active && originalKey is not null && !store.IsDrained, "Fixture did not reach an active native game with an offline queue.");
            queue = JsonSerializer.Serialize(store.NextObservations(true, 64, now: DateTimeOffset.MaxValue).Select(row => row.Metadata), AgentJson.Options);
            queuedIds = store.NextObservations(true, 64, now: DateTimeOffset.MaxValue).Select(row => JsonSerializer.Serialize(row.Metadata, AgentJson.Options)).ToArray();
            paused = store.GetSetting("nativePaused"); skip = store.GetSetting("semanticSkipResume");
            int requests = uploads; long offset = collector.ConsumedInputBytes;
            var result = await host.ExecuteAsync("shutdownForUpdate", Empty).WaitAsync(TimeSpan.FromSeconds(1));
            Require(result.GetProperty("shuttingDown").GetBoolean() && !result.GetProperty("captureEnabled").GetBoolean(), "Update failed to acknowledge local quiescence.");
            File.AppendAllText(power, "D 12:00:01.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=3\n");
            await host.TickAsync();
            Require(uploads == requests && collector.ConsumedInputBytes == offset, "Update read or uploaded more input after its local shutdown fence.");
            Require(store.GetSetting("nativePaused") == paused && store.GetSetting("semanticSkipResume") == skip
                && queue == JsonSerializer.Serialize(store.NextObservations(true, 64, now: DateTimeOffset.MaxValue).Select(row => row.Metadata), AgentJson.Options), "Update paused capture intent or changed offline evidence.");
        }
        using (var handler = NewHandler())
        await using (var host = new AgentHost(options, credentials, handler, accountSessionStore: accounts, nativeSessionClock: () => clock))
        {
            var store = Field<SpoolStore>(host, "store");
            Require(store.GetSetting("nativePaused") == paused && queue == JsonSerializer.Serialize(store.NextObservations(true, 64, now: DateTimeOffset.MaxValue).Select(row => row.Metadata), AgentJson.Options), "Reopen changed the original pending observation IDs or payloads.");
            foreach (var row in store.NextObservations(true, 64, now: DateTimeOffset.MaxValue)) store.RetryObservation(row.Id, 0, DateTimeOffset.UnixEpoch);
            online = true;
            for (int i = 0; i < 80; i++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
            var status = await host.ExecuteAsync("getStatus", Empty);
            Require(status.GetProperty("captureEnabled").GetBoolean() && recovered > 0 && credentials.Load()?.CaptureId == "same-capture",
                "Remembered update did not reconnect and resume the original room with same-game proof: " + JsonSerializer.Serialize(new { recovered, capture = credentials.Load()?.CaptureId, state = status.GetProperty("connectionState").GetString(), error = status.GetProperty("lastError").ToString(), pending = status.GetProperty("pendingFrames").ToString(), active = status.GetProperty("captureEnabled").ToString(), hasKey = originalKey is not null }));
            Require(queuedIds.All(old => accepted.Contains(old)) && store.IsDrained, "Update did not resume identical offline observations after reconnect.");
            Require(store.SemanticJournal().Length == 0 && store.NextFrame() is null, "Update recovery created a raw log cache.");
        }
    }

    public static async Task InFlightHandshakeCannotUndoExit()
    {
        foreach (string outcome in new[] { "ready", "wrong_account", "unauthorized", "membership" })
        {
            using var fixture = new Fixture(); string power = fixture.PowerFile("");
            var accounts = new MemoryAccountSessionStore(); var credentials = new MemoryCredentials();
            var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            bool hold = false; DateTimeOffset clock = DateTimeOffset.UtcNow;
            using var handler = new Handler(async request =>
            {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/login")) return Json(new { sessionToken = "account-token", account = new { id = "account", name = "local#1111" } });
                if (route.EndsWith("/handshake"))
                {
                    if (!hold) return Json(Ready());
                    entered.TrySetResult(); await release.Task;
                    return outcome switch
                    {
                        "unauthorized" => Json(new { code = "session_revoked" }, HttpStatusCode.Unauthorized),
                        "membership" => Json(new { code = "active_player_membership_required" }, HttpStatusCode.Forbidden),
                        "wrong_account" => Json(Ready("different")),
                        _ => Json(Ready())
                    };
                }
                return Json(new { tasks = Array.Empty<object>() });
            });
            await using var host = new AgentHost(fixture.Options with { FixtureInput = power, PersistSemanticJournal = false }, credentials, handler, accountSessionStore: accounts, nativeSessionClock: () => clock);
            await host.ExecuteAsync("login", Login);
            var store = Field<SpoolStore>(host, "store");
            var keys = new[] { "nativePaused", "nativeGameSessionId", "semanticSkipResume", "captureEnabled", "nativeReauthenticationRequired" };
            var before = keys.Select(store.GetSetting).ToArray();
            hold = true; clock = clock.AddSeconds(6); Task tick = host.TickAsync();
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(2));
            try { await host.ExecuteAsync("shutdownForUpdate", Empty).WaitAsync(TimeSpan.FromSeconds(1)); }
            finally { release.TrySetResult(); }
            await tick;
            Require(before.SequenceEqual(keys.Select(store.GetSetting)), $"In-flight {outcome} rewrote persistent capture intent after update acknowledgement.");
            Require(!Field<LocalSemanticCollector>(host, "collector").HasPendingCommit, "Handshake created unsaved events after update.");
        }
    }
}
