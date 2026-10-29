using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class NativeTaskBindingChecks
{
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static readonly DeviceCredential Old = new("old-device", "old-capture", "epoch", "profile");
    private static readonly DeviceCredential Next = new("new-device", "new-capture", "epoch", "profile");
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static HttpResponseMessage Json(object body, HttpStatusCode code = HttpStatusCode.OK) => new(code)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };
    private static HttpResponseMessage Ready(DeviceCredential auth) => Json(new { status = "ready", accountId = "account",
        binding = new { deviceToken = auth.DeviceToken, captureId = auth.CaptureId, roomId = auth == Old ? "old-room" : "new-room",
            profileDigest = auth.ProfileDigest, serverRecoveryEpoch = auth.ServerRecoveryEpoch } });
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1")
        + Line("    tag=STATE value=RUNNING") + Line("    tag=TURN value=1")
        + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    private static JsonElement Login => AgentJson.Element(new { name = "fixture#1000", password = "fixture-password",
        privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion });

    public static async Task TaskRejectionAndRecovery()
    {
        using var f = new Fixture(); string input = f.PowerFile("");
        var sessions = new MemoryAccountSessionStore(); var credentials = new MemoryCredentials();
        bool waiting = false; string? taskError = null; int handshakes = 0, taskCalls = 0;
        using var handler = new Handler(request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/login", StringComparison.Ordinal)) return Task.FromResult(Json(new { sessionToken = "account-token", account = new { id = "account", name = "fixture#1000" } }));
            if (route.EndsWith("/handshake", StringComparison.Ordinal))
            {
                handshakes++;
                return Task.FromResult(waiting ? Json(new { status = "waiting_room", accountId = "account" }) : Ready(Old));
            }
            // Routine ingest heartbeats are independent of task authority;
            // keep them healthy while forbidding evidence and command posts.
            if (route.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json(new { sessionToken = "ingest-session", accountId = "account" }));
            if (route.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json(new { captureId = Old.CaptureId, ack = 0 }));
            if (route.EndsWith("/status", StringComparison.Ordinal)) return Task.FromResult(Json(new { webState = new { state = waiting ? "waiting_room" : "in_room" } }));
            Require(request.Method == HttpMethod.Get, "A task-only recovery posted evidence or a command.");
            taskCalls++;
            return Task.FromResult(taskError is null ? Json(new { tasks = new[] { new { taskId = "current-task" } } })
                : Json(new { code = taskError, error = "fixture rejection" }, HttpStatusCode.Forbidden));
        });
        await using var host = new AgentHost(f.Options with { FixtureInput = input, PersistSemanticJournal = false }, credentials, handler, accountSessionStore: sessions);
        await host.ExecuteAsync("login", Login);
        Require((await host.ExecuteAsync("getTasks", Empty)).GetProperty("tasks").GetArrayLength() == 1, "Confirmed room did not return its task.");
        taskError = "active_player_membership_required"; waiting = true;
        var rejected = await host.ExecuteAsync("getTasks", Empty);
        var status = await host.ExecuteAsync("getStatus", Empty);
        Require(rejected.GetProperty("roomBindingRequired").GetBoolean() && rejected.GetProperty("tasks").GetArrayLength() == 0
            && status.GetProperty("accountId").GetString() == "account" && !status.GetProperty("taskBindingReady").GetBoolean()
            && status.GetProperty("roomId").ValueKind == JsonValueKind.Null && status.GetProperty("connectionState").GetString() == "connecting",
            "Membership rejection either exposed old tasks or revoked the account instead of the room binding.");
        int before = taskCalls;
        await host.ExecuteAsync("getTasks", Empty);
        Require(taskCalls == before && credentials.Load() == Old && sessions.Load() is not null, "Repeated task polling reused or erased the old credential.");
        bool commandBlocked = false;
        try { await host.ExecuteAsync("submitCommand", Empty); } catch (InvalidOperationException) { commandBlocked = true; }
        Require(commandBlocked, "A stale task command reached the network during membership recovery.");
        await host.TickAsync();
        Require(handshakes == 2 && taskCalls == before && (await host.ExecuteAsync("getStatus", Empty)).GetProperty("connectionState").GetString() == "waiting_room",
            "The next tick failed to re-handshake or still queried the old receiver while waiting.");
        waiting = false; taskError = null;
        await host.ExecuteAsync("handshake", Empty);
        Require((await host.ExecuteAsync("getTasks", Empty)).GetProperty("tasks").GetArrayLength() == 1
            && (await host.ExecuteAsync("getStatus", Empty)).GetProperty("lastError").ValueKind == JsonValueKind.Null,
            "A fresh valid same-room handshake could not recover the task feed.");
        taskError = "device_revoked";
        bool realRejectionVisible = false;
        try { await host.ExecuteAsync("getTasks", Empty); }
        catch (HttpRequestException error) { realRejectionVisible = error.StatusCode == HttpStatusCode.Forbidden && error.Data["platformCode"] is "device_revoked"; }
        Require(realRejectionVisible, "A real authorization rejection was swallowed as a membership wait.");
    }

    public static async Task DepartedReceiverCannotPinOrLeakGame()
    {
        foreach (bool ended in new[] { false, true })
        foreach (bool replacement in new[] { false, true })
        {
            using var f = new Fixture(); string input = f.PowerFile("");
            var credentials = new MemoryCredentials(); var sessions = new MemoryAccountSessionStore();
            bool departed = false; string? originalGame = null; int discoveries = 0;
            var uploaded = new List<(string Capture, string Session, string Kind)>();
            using var handler = new Handler(async request =>
            {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/login", StringComparison.Ordinal)) return Json(new { sessionToken = "account-token", account = new { id = "account", name = "fixture#1000" } });
                if (route.EndsWith("/handshake", StringComparison.Ordinal))
                {
                    using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                    string? game = body.RootElement.TryGetProperty("gameSessionId", out var value) ? value.GetString() : null;
                    if (!departed) { originalGame ??= game; return Ready(Old); }
                    if (game == originalGame) return Json(new { status = "waiting_room", reason = "saved_membership_unavailable", accountId = "account" });
                    if (game is null)
                    {
                        discoveries++;
                        Require(!body.RootElement.GetProperty("gameActive").GetBoolean(), "The rejected old active game leaked into new-room discovery.");
                    }
                    return Ready(Next);
                }
                if (request.Method == HttpMethod.Get)
                    return departed && request.Headers.Authorization?.Parameter == Old.DeviceToken
                        ? Json(new { code = "active_player_membership_required" }, HttpStatusCode.Forbidden)
                        : Json(new { tasks = Array.Empty<object>() });
                string capture = route.Split('/')[4];
                var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
                foreach (var item in observations)
                    if (item.Payload.TryGetProperty("event", out var e) && e.TryGetProperty("sessionId", out var id) && id.ValueKind == JsonValueKind.String)
                        uploaded.Add((capture, id.GetString()!, e.GetProperty("kind").GetString()!));
                return BatchChecks.Response(observations, route.EndsWith("/batch", StringComparison.Ordinal), captureId: capture);
            });
            await using var host = new AgentHost(f.Options with { FixtureInput = input, PersistSemanticJournal = false }, credentials, handler, accountSessionStore: sessions);
            await host.ExecuteAsync("login", Login); await host.TickAsync();
            File.AppendAllText(input, Game);
            for (int i = 0; i < 12; i++) await host.TickAsync();
            Require(originalGame is not null && uploaded.Any(item => item.Session == originalGame), "Fixture never bound and delivered the old parser game.");
            if (ended)
            {
                File.AppendAllText(input, Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
                for (int i = 0; i < 4; i++) await host.TickAsync();
            }
            Require((await host.ExecuteAsync("getStatus", Empty)).GetProperty("pendingFrames").GetInt32() == 0, "Fixture old evidence did not drain.");
            departed = true;
            await host.ExecuteAsync("getTasks", Empty);
            await host.TickAsync(); // first prove the pinned seat is unavailable
            Require(discoveries == 0 && credentials.Load() == Old, "One task 403 eagerly abandoned the old receiver before the authority checked it.");
            if (replacement)
            {
                File.Move(input, input + ".departed");
                File.WriteAllText(input, Game);
            }
            else
            {
                // The paused old receiver has not classified these bytes. Its
                // remaining turn is stale, but the following new start must
                // still reach a fresh handshake after room discovery succeeds.
                File.AppendAllText(input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=9") + Game);
            }
            await host.TickAsync(); // then discover without the rejected game pin
            Require(discoveries == 1 && credentials.Load() == Next && (await host.ExecuteAsync("getStatus", Empty)).GetProperty("roomId").GetString() == "new-room",
                "A departed, drained receiver permanently pinned new room discovery.");
            for (int i = 0; i < 12; i++) await host.TickAsync();
            Require(uploaded.Count(item => item.Capture == Next.CaptureId && item.Kind == "game_started") == 1
                && uploaded.All(item => item.Capture != Next.CaptureId || item.Session != originalGame)
                && uploaded.All(item => item.Capture != Old.CaptureId || item.Session == originalGame),
                $"An unread fresh start was skipped/duplicated, or evidence crossed receivers: ended={ended}, replacement={replacement}.");
        }
    }

    public static async Task PendingEvidenceKeepsOriginalScope()
    {
        using var f = new Fixture(); string input = f.PowerFile("");
        var options = f.Options with { FixtureInput = input, PersistSemanticJournal = false };
        string immutable;
        using (var seed = new SpoolStore(options))
        {
            seed.BindCapture(Old);
            seed.SetSetting("nativeMode", "true"); seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
            seed.SetSetting("nativePrivacyServer", options.ServerUrl); seed.SetSetting("nativeRoomId", "old-room"); seed.SetSetting("nativeGameSessionId", "old-game");
            var source = seed.OpenSource("power", "power-log", "fixture-source", "fixture-fingerprint", 0, "from_start");
            seed.AppendFrame(source, "immutable old evidence"u8);
            seed.CommitSemantic(null, null, [], [new CollectorEvent("immutable-event", 0, "game_started", "old-game", null,
                "unknown", DateTimeOffset.UtcNow, null, "fixture-source", 0, false, new { identityPending = true })]);
            immutable = JsonSerializer.Serialize(seed.NextSemanticObservation()!.Metadata, AgentJson.Options);
        }
        var sessions = new MemoryAccountSessionStore(); sessions.Save(new("account-token", "account", "fixture#1000", options.ServerUrl, AgentHost.PrivacyVersion));
        var credentials = new MemoryCredentials(Old); bool offerNew = false; int taskRequests = 0, uploads = 0;
        using var handler = new Handler(request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/handshake", StringComparison.Ordinal)) return Task.FromResult(offerNew ? Ready(Next)
                : Json(new { status = "waiting_room", accountId = "account", reason = "saved_membership_unavailable" }));
            if (request.Method == HttpMethod.Get) { taskRequests++; return Task.FromResult(Json(new { code = "active_player_membership_required" }, HttpStatusCode.Forbidden)); }
            uploads++; Require(request.Headers.Authorization?.Parameter == Old.DeviceToken && route.Contains(Old.CaptureId), "An old queued event used new room authority.");
            return Task.FromResult(Json(new { code = "active_player_membership_required" }, HttpStatusCode.Forbidden));
        });
        await using (var host = new AgentHost(options, credentials, handler, accountSessionStore: sessions))
        {
            await host.ExecuteAsync("handshake", Empty); offerNew = true;
            await host.ExecuteAsync("handshake", Empty);
            var state = await host.ExecuteAsync("getStatus", Empty);
            Require(state.GetProperty("accountId").GetString() == "account" && state.GetProperty("roomId").ValueKind == JsonValueKind.Null
                && state.GetProperty("captureId").GetString() == Old.CaptureId && !state.GetProperty("taskBindingReady").GetBoolean()
                && state.GetProperty("lastError").GetString()!.Contains("待同步"), "Pending old evidence was relabeled or failed to expose the recovery block.");
            await host.ExecuteAsync("getTasks", Empty); await host.TickAsync();
            Require(taskRequests == 0 && uploads == 1 && credentials.Load() == Old, "Recovery reused the departed task scope or bypassed an upload rejection.");
        }
        using var preserved = new SpoolStore(options);
        Require(preserved.CaptureId == Old.CaptureId && !preserved.IsDrained
            && JsonSerializer.Serialize(preserved.NextSemanticObservation()!.Metadata, AgentJson.Options) == immutable
            && preserved.Pending().Frames == 1
            && preserved.GetSetting("uploadPausedReason")!.StartsWith("authorization_required", StringComparison.Ordinal),
            "Membership recovery discarded, changed, moved or silently unpaused rejected old evidence.");
    }
}
