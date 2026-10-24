using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class NativeHandshakeWaitChecks
{
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static readonly JsonElement Login = AgentJson.Element(new { name = "wait#1000", password = "fixture-password",
        privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion });
    private static readonly DeviceCredential Old = new("old-device", "old-capture", "epoch", "profile");
    private static readonly DeviceCredential Next = new("next-device", "next-capture", "epoch", "profile");
    private const string RoundWait = "当前房间仍绑定上一场对局，等待裁判重开本局或进入下一局；本场尚未同步。";
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static T Field<T>(AgentHost host, string name) => (T)typeof(AgentHost).GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(host)!;
    private static HttpResponseMessage Json(object body) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };
    private static HttpResponseMessage Ready(DeviceCredential auth) => Json(new { status = "ready", accountId = "account",
        binding = new { deviceToken = auth.DeviceToken, captureId = auth.CaptureId, roomId = "room", playerId = "seat",
            profileDigest = auth.ProfileDigest, serverRecoveryEpoch = auth.ServerRecoveryEpoch } });
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1")
        + Line("    tag=STATE value=RUNNING") + Line("    tag=TURN value=1")
        + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");

    public static async Task PendingGameRetainedAndApproved()
    {
        foreach (string reason in new[] { "another_game_in_round", "different_game_in_round" })
        {
            using var f = new Fixture(); string input = f.PowerFile("");
            var credentials = new MemoryCredentials(); var sessions = new MemoryAccountSessionStore();
            bool approve = false; string? original = null, pending = null;
            var requestedGames = new List<string>(); var uploaded = new List<(string Capture, string Session, string Kind)>();
            using var handler = new Handler(async request =>
            {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/login", StringComparison.Ordinal)) return Json(new { sessionToken = "account-token", account = new { id = "account", name = "wait#1000" } });
                if (route.EndsWith("/handshake", StringComparison.Ordinal))
                {
                    using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                    if (!document.RootElement.TryGetProperty("gameSessionId", out var id)) return Ready(Old);
                    string game = id.GetString()!; requestedGames.Add(game); original ??= game;
                    if (game == original) return Ready(Old);
                    pending ??= game;
                    Require(game == pending, "Retry replaced the pending game identity.");
                    return approve ? Ready(Next) : Json(new { status = "waiting_room", reason, accountId = "account",
                        error = "private-response-must-not-appear", roomId = "foreign-room-must-not-appear" });
                }
                if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>() });
                var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
                string capture = route.Split('/')[4];
                foreach (var item in observations)
                {
                    var e = item.Payload.GetProperty("event");
                    uploaded.Add((capture, e.GetProperty("sessionId").GetString()!, e.GetProperty("kind").GetString()!));
                }
                return BatchChecks.Response(observations, route.EndsWith("/batch", StringComparison.Ordinal), captureId: capture);
            });
            await using var host = new AgentHost(f.Options with { FixtureInput = input, PersistSemanticJournal = false }, credentials, handler, accountSessionStore: sessions);
            await host.ExecuteAsync("login", Login); await host.TickAsync(); File.AppendAllText(input, Game);
            for (int i = 0; i < 10; i++) await host.TickAsync();
            Require(original is not null && uploaded.Any(e => e.Session == original && e.Kind == "game_started"), "Original game fixture never bound.");
            File.AppendAllText(input, Game);
            for (int i = 0; i < 10 && pending is null; i++) await host.TickAsync();
            var collector = Field<LocalSemanticCollector>(host, "collector"); var store = Field<SpoolStore>(host, "store");
            var state = await host.ExecuteAsync("getStatus", Empty);
            Require(pending is not null && collector.PendingGameSessionId == pending && collector.BoundNativeSessionId == original,
                "Rejected new game was discarded or committed to the old receiver.");
            Require(state.GetProperty("connectionState").GetString() == "paused" && state.GetProperty("lastError").GetString() == RoundWait
                && !state.GetProperty("captureEnabled").GetBoolean() && !state.GetProperty("taskBindingReady").GetBoolean()
                && !state.GetProperty("captureReady").GetBoolean(), "Round conflict silently appeared as no room or ready capture.");
            Require(credentials.Load() == Old && store.GetSetting("nativeRoomId") == "room"
                && store.GetSetting("nativeGameSessionId") == original && !state.GetRawText().Contains("must-not-appear", StringComparison.Ordinal),
                "Waiting relabeled the old receiver, removed its room scope or exposed the response body.");
            Require((await host.ExecuteAsync("getTasks", Empty)).GetProperty("message").GetString() == RoundWait,
                "Task status contradicted the blocked handshake reason.");
            long offset = collector.ConsumedInputBytes;
            File.AppendAllText(input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3"));
            for (int i = 0; i < 4; i++) await host.TickAsync();
            Require(collector.PendingGameSessionId == pending && collector.ConsumedInputBytes == offset
                && uploaded.All(e => e.Session != pending), "Waiting read ahead, dropped the pending game or uploaded it into the old capture.");
            Require(uploaded.Any(e => e.Session == original && e.Kind == "session_interrupted"), "Old-game interruption evidence was dropped.");
            approve = true; await host.ExecuteAsync("handshake", Empty);
            for (int i = 0; i < 8; i++) await host.TickAsync();
            state = await host.ExecuteAsync("getStatus", Empty);
            Require(collector.PendingGameSessionId is null && collector.BoundNativeSessionId == pending
                && credentials.Load() == Next && state.GetProperty("taskBindingReady").GetBoolean()
                && state.GetProperty("captureEnabled").GetBoolean() && state.GetProperty("lastError").ValueKind == JsonValueKind.Null,
                "Approval failed to resume the same pending game or clear the owned waiting message.");
            Require(uploaded.Count(e => e.Session == pending && e.Kind == "game_started") == 1
                && uploaded.All(e => e.Session != pending || e.Capture == Next.CaptureId)
                && uploaded.All(e => e.Session != original || e.Capture == Old.CaptureId)
                && store.PendingSemantic().Count == 0 && collector.CurrentStatus.Round == 2,
                "Recovery lost or duplicated staged evidence, crossed capture scope or skipped the paused input tail.");
        }
    }

    public static async Task QueuedReceiverUnchanged()
    {
        using var f = new Fixture(); string input = f.PowerFile("");
        var options = f.Options with { FixtureInput = input, PersistSemanticJournal = false };
        using (var seed = new SpoolStore(options))
        {
            seed.BindCapture(Old); seed.SetSetting("nativeMode", "true");
            seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", options.ServerUrl);
            seed.SetSetting("nativeRoomId", "room"); seed.SetSetting("nativeGameSessionId", "original-game");
            seed.CommitSemantic(null, null, [], [new CollectorEvent("immutable-event", 0, "session_interrupted", "original-game", null,
                "unknown", DateTimeOffset.UtcNow, null, "fixture-source", 0, false, new { reason = "fixture" })]);
        }
        var accounts = new MemoryAccountSessionStore(); accounts.Save(new("account-token", "account", "wait#1000", options.ServerUrl, AgentHost.PrivacyVersion));
        var credentials = new MemoryCredentials(Old); int handshakes = 0;
        using var handler = new Handler(request =>
        {
            Require(request.RequestUri!.AbsolutePath.EndsWith("/handshake", StringComparison.Ordinal), "Waiting test unexpectedly sent queued evidence or read tasks.");
            handshakes++; return Task.FromResult(Json(new { status = "waiting_room", reason = "another_game_in_round", accountId = "account" }));
        });
        await using var host = new AgentHost(options, credentials, handler, accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        string Snapshot() => JsonSerializer.Serialize(store.NextObservations(true, 64).Select(row => row.Metadata), AgentJson.Options);
        string before = Snapshot();
        await host.ExecuteAsync("handshake", Empty); await host.ExecuteAsync("handshake", Empty);
        var status = await host.ExecuteAsync("getStatus", Empty);
        Require(handshakes == 2 && Snapshot() == before && store.PendingSemantic().Count == 1 && credentials.Load() == Old
            && store.GetSetting("nativeRoomId") == "room" && store.GetSetting("nativeGameSessionId") == "original-game"
            && status.GetProperty("lastError").GetString() == RoundWait && !status.GetProperty("captureEnabled").GetBoolean(),
            "Non-ready presentation changed, acknowledged or reassigned immutable queued evidence.");
    }

    public static async Task DistinctSafeReasons()
    {
        using var f = new Fixture(); string input = f.PowerFile("");
        string state = "waiting_room"; object? reason = null;
        using var handler = new Handler(request => Task.FromResult(request.RequestUri!.AbsolutePath.EndsWith("/login", StringComparison.Ordinal)
            ? Json(new { sessionToken = "account-token", account = new { id = "account", name = "wait#1000" } })
            : Json(new { status = state, reason, accountId = "account", error = "secret-response" })));
        await using var host = new AgentHost(f.Options with { FixtureInput = input, PersistSemanticJournal = false }, new MemoryCredentials(), handler);
        await host.ExecuteAsync("login", Login);
        foreach (var item in new[] {
            ("waiting_room", (object?)null, "waiting_room", "入座房间"),
            ("waiting_room", (object?)"saved_game_closed", "paused", "已关闭"),
            ("waiting_room", (object?)"game_started_before_membership", "paused", "开始于入座之前"),
            ("ambiguous_room", (object?)null, "ambiguous_room", "多个房间"),
            ("ambiguous_room", (object?)"game_without_unique_membership", "ambiguous_room", "多个房间"),
            ("waiting_room", (object?)"game_without_unique_membership", "waiting_room", "入座房间"),
            ("waiting_room", (object?)"unknown-private-room-token", "waiting_room", "暂未确认"),
            ("waiting_room", (object?)new { token = "secret-token" }, "waiting_room", "入座房间") })
        {
            (state, reason) = (item.Item1, item.Item2);
            var status = await host.ExecuteAsync("handshake", Empty);
            string message = status.GetProperty("lastError").GetString()!;
            Require(status.GetProperty("connectionState").GetString() == item.Item3 && message.Contains(item.Item4, StringComparison.Ordinal)
                && !message.Contains("secret", StringComparison.Ordinal) && !message.Contains("private", StringComparison.Ordinal)
                && !status.GetProperty("captureEnabled").GetBoolean(), "Wait reason was misleading, unsafe or left capture enabled.");
        }
    }
}
