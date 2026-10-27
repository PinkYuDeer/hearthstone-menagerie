using System.Net;
using System.Reflection;
using System.Text.Json;
using Zoo.Agent;

internal static class ExitCaptureIntentChecks
{
    public static async Task ExitPreservesReconnectAndExplicitPause()
    {
        foreach (bool paused in new[] { false, true })
        {
            using var fixture = new Fixture();
            var credentials = new MemoryCredentials(new DeviceCredential("device", "capture", "ingest-v2", "ingest-v2-semantic-v1"));
            var accounts = new MemoryAccountSessionStore();
            accounts.Save(new AccountSessionCredential("session", "owner", "player", fixture.Options.ServerUrl, AgentHost.PrivacyVersion)
                { Protocol = "ingest-v2", RememberMe = true });
            using (var spool = new SpoolStore(fixture.Options))
            {
                spool.SetSetting("nativeMode", "true");
                spool.SetSetting("nativePaused", paused ? "true" : "false");
                spool.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
                spool.SetSetting("nativePrivacyServer", fixture.Options.ServerUrl);
            }
            int requests = 0;
            using var handler = new Handler(request =>
            {
                requests++;
                object response = request.RequestUri!.AbsolutePath.EndsWith("/sessions")
                    ? new { sessionToken = "renewed", accountId = "owner" }
                    : new { webState = new { state = "in_room", playerId = "seat", accountId = "owner" },
                        context = new { roomId = "room", roomRound = 1 },
                        companionContext = new { accountId = "owner", roomId = "room", playerId = "seat", animalKey = "cat" } };
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                    { Content = new StringContent(JsonSerializer.Serialize(response)) });
            });
            await using (var host = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: accounts))
            {
                var store = Store(host);
                store.AddObservation("source_gap", new { reason = "exit-intent-fixture" });
                string pending = Pending(store);
                var stopped = await host.ExecuteAsync("stop", AgentJson.Element(new { forExit = true }));
                Require(!stopped.GetProperty("captureEnabled").GetBoolean(), "Exit did not stop capture.");
                Require(store.GetSetting("nativePaused") == (paused ? "true" : "false"), "Exit replaced the user's persistent pause choice.");
                int beforeTick = requests;
                await host.TickAsync();
                var quiescent = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
                Require(!quiescent.GetProperty("captureEnabled").GetBoolean() && requests == beforeTick,
                    "A tick between exit stop and shutdown restarted capture or network requests.");
                if (!paused)
                {
                    await host.ExecuteAsync("handshake", AgentJson.Element(new { }));
                    var resumed = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
                    var reads = (CancellationTokenSource)typeof(AgentHost).GetField("captureReads", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(host)!;
                    Require(resumed.GetProperty("captureEnabled").GetBoolean() && !reads.IsCancellationRequested,
                        "An explicit reconnect after a failed exit did not restore fresh read cancellation state.");
                    await host.ExecuteAsync("stop", AgentJson.Element(new { forExit = true }));
                }
                await host.ExecuteAsync("shutdown", AgentJson.Element(new { }));
                Require(Pending(store) == pending, "Exit changed the durable outbox.");
            }
            await using (var reopened = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: accounts))
            {
                await reopened.TickAsync();
                var status = await reopened.ExecuteAsync("getStatus", AgentJson.Element(new { }));
                Require(status.GetProperty("connectionState").GetString() == (paused ? "paused" : "waiting_game"),
                    "Remembered restart did not preserve the user's reconnect/pause choice.");
                Require(status.GetProperty("captureEnabled").GetBoolean() == !paused, "Restart failed to resume only the unpaused collector.");
                await reopened.ExecuteAsync("stop", AgentJson.Element(new { }));
                Require(Store(reopened).GetSetting("nativePaused") == "true", "An explicit user pause must remain persistent.");
            }
        }
        await LateLoginCannotRestartExit();
    }

    private static async Task LateLoginCannotRestartExit()
    {
        using var fixture = new Fixture();
        var credentials = new MemoryCredentials(new DeviceCredential("device", "capture", "ingest-v2", "ingest-v2-semantic-v1"));
        var accounts = new MemoryAccountSessionStore();
        accounts.Save(new AccountSessionCredential("session", "owner", "player", fixture.Options.ServerUrl, AgentHost.PrivacyVersion)
            { Protocol = "ingest-v2", RememberMe = true });
        using (var store = new SpoolStore(fixture.Options))
        {
            store.SetSetting("nativeMode", "true"); store.SetSetting("nativePaused", "false");
            store.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
            store.SetSetting("nativePrivacyServer", fixture.Options.ServerUrl);
        }
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        int requests = 0;
        using var handler = new Handler(async request =>
        {
            requests++;
            Require(request.RequestUri!.AbsolutePath.EndsWith("/sessions"), "A late login issued another status/upload request after exit stop.");
            entered.TrySetResult(); await release.Task;
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"sessionToken\":\"renewed\",\"accountId\":\"owner\"}") };
        });
        await using var host = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: accounts);
        var tick = host.TickAsync();
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(2));
        try { await host.ExecuteAsync("stop", AgentJson.Element(new { forExit = true })); }
        finally { release.TrySetResult(); }
        await tick;
        var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(requests == 1 && !status.GetProperty("captureEnabled").GetBoolean(), "A late login defeated exit quiescence.");
    }

    private static SpoolStore Store(AgentHost host) => (SpoolStore)typeof(AgentHost)
        .GetField("store", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(host)!;
    private static string Pending(SpoolStore store) => JsonSerializer.Serialize(store.NextObservations(now: DateTimeOffset.MaxValue));
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
}
