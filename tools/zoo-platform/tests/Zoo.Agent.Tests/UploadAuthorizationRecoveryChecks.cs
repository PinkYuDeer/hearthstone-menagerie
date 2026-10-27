using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class UploadAuthorizationRecoveryChecks
{
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static readonly JsonElement Login = AgentJson.Element(new { name = "recovery#1000", password = "fixture-password",
        privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion });
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1")
        + Line("    tag=STATE value=RUNNING") + Line("    tag=TURN value=1")
        + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]") + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    private static HttpResponseMessage Json(object body, HttpStatusCode status = HttpStatusCode.OK) => new(status)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };
    private sealed class Session : IAsyncDisposable
    {
        internal readonly Fixture Fixture = new();
        internal readonly MemoryCredentials Credentials = new();
        internal readonly MemoryAccountSessionStore Accounts = new();
        internal DateTimeOffset Now = DateTimeOffset.UtcNow;
        internal readonly string Input;
        internal AgentHost Host;
        internal readonly Handler Handler;
        internal string Capture = "capture", Epoch = "epoch", Room = "room", Player = "player", Account = "account";
        internal string? Reject = "device_token_invalid", HandshakeReject;
        internal HttpStatusCode RejectStatus = HttpStatusCode.Unauthorized;
        internal int Uploads, Handshakes;
        internal readonly List<Observation> Accepted = [];
        internal readonly List<(string Capture, Observation Observation)> AcceptedScopes = [];
        internal readonly List<string> Captures = [];
        internal readonly List<JsonElement> HandshakeBodies = [];
        internal Action<JsonElement>? BeforeReady;
        internal SpoolStore Store => (SpoolStore)typeof(AgentHost).GetField("store", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(Host)!;
        internal LocalSemanticCollector Collector => (LocalSemanticCollector)typeof(AgentHost).GetField("collector", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(Host)!;
        internal Session()
        {
            Input = Fixture.PowerFile("");
            Handler = new Handler(async request =>
            {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/login", StringComparison.Ordinal)) return Json(new { sessionToken = "account-token", account = new { id = Account, name = "recovery#1000" } });
                if (route.EndsWith("/update-access", StringComparison.Ordinal)) return Json(new { token = "zupdate_fixture", expiresAt = DateTimeOffset.UtcNow.AddMinutes(5) });
                if (route.EndsWith("/handshake", StringComparison.Ordinal))
                {
                    Handshakes++;
                    var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()).RootElement.Clone();
                    HandshakeBodies.Add(body); BeforeReady?.Invoke(body);
                    if (HandshakeReject is not null) return Json(new { code = HandshakeReject }, HttpStatusCode.Unauthorized);
                    return Json(new { status = "ready", accountId = Account,
                        binding = new { deviceToken = "device-token", captureId = Capture, serverRecoveryEpoch = Epoch, profileDigest = "profile", roomId = Room, playerId = Player },
                        capturePlan = new { schemaVersion = 1, mode = "test", eventKinds = SemanticCapturePlan.DetailKinds } });
                }
                if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = Epoch });
                Uploads++;
                if (Reject is not null) return Json(new { code = Reject, error = "must-not-persist-sensitive-response", token = "must-not-persist-token" }, RejectStatus);
                var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
                Accepted.AddRange(observations); Captures.Add(route.Split('/')[4]);
                AcceptedScopes.AddRange(observations.Select(item => (route.Split('/')[4], item)));
                return BatchChecks.Response(observations, route.EndsWith("/batch", StringComparison.Ordinal), captureId: Capture);
            });
            Host = CreateHost();
        }
        private AgentHost CreateHost() => new(Fixture.Options with { FixtureInput = Input, PersistSemanticJournal = false },
            Credentials, Handler, accountSessionStore: Accounts, nativeSessionClock: () => Now);
        internal async Task Restart() { await Host.DisposeAsync(); Host = CreateHost(); }
        internal async Task StartAndReject()
        {
            await Host.ExecuteAsync("login", Login); await Host.TickAsync();
            File.AppendAllText(Input, Game);
            for (int i = 0; i < 8 && Uploads == 0; i++) await Host.TickAsync();
            Require(Uploads == 1 && Store.PendingSemantic().Count > 0, "Fixture did not retain an authorization-refused queue.");
            Require(!(await Status()).GetProperty("captureEnabled").GetBoolean(), "Upload refusal left collection enabled.");
        }
        internal Task<JsonElement> Status() => Host.ExecuteAsync("getStatus", Empty);
        internal string Queue => JsonSerializer.Serialize(Store.NextObservations(true, 64).Select(item => item.Metadata), AgentJson.Options);
        public async ValueTask DisposeAsync() { await Host.DisposeAsync(); Handler.Dispose(); Fixture.Dispose(); }
    }

    public static async Task SameScopeResumesCursorAndQueue()
    {
        await using var s = new Session(); await s.StartAndReject();
        long pausedOffset = s.Collector.ConsumedInputBytes;
        var before = s.Store.NextObservations(true, 64).Select(item => item.Metadata).ToArray();
        string session = s.Collector.CurrentStatus.SessionId!;
        string diagnostics = s.Store.GetSetting("uploadAuthorizationFailure")!;
        Require(diagnostics.Contains("device_token_invalid", StringComparison.Ordinal) && diagnostics.Contains("401", StringComparison.Ordinal)
            && !diagnostics.Contains("must-not-persist", StringComparison.Ordinal) && !s.Store.GetSetting("uploadPausedReason")!.Contains("must-not-persist", StringComparison.Ordinal),
            "Authorization diagnostics leaked the HTTP response or omitted its safe reason.");
        Require(s.Collector.CurrentStatus.Active && s.Store.GetSetting("semanticSkipResume") != "true", "Temporary refusal discarded the live parser.");
        File.AppendAllText(s.Input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3"));
        int handshakeCount = s.Handshakes;
        for (int i = 0; i < 30; i++) await s.Host.TickAsync();
        Require(s.Uploads == 1 && s.Handshakes == handshakeCount && s.Collector.ConsumedInputBytes == pausedOffset,
            "Paused input advanced or authentication retried in a busy loop.");
        s.Reject = null; s.Now = s.Now.AddSeconds(5);
        for (int i = 0; i < 8; i++) await s.Host.TickAsync();
        Require((await s.Status()).GetProperty("captureEnabled").GetBoolean() && s.Store.PendingSemantic().Count == 0,
            "Fresh same-scope ready handshake did not resume delivery.");
        Require(s.Collector.CurrentStatus.SessionId == session && s.Collector.CurrentStatus.Round == 2
            && s.Collector.ConsumedInputBytes == new FileInfo(s.Input).Length, "Resume lost the original game or skipped its unread tail.");
        Require(before.All(old => s.Accepted.Any(item => JsonSerializer.Serialize(item, AgentJson.Options) == JsonSerializer.Serialize(old, AgentJson.Options)))
            && s.Captures.All(capture => capture == "capture"), "Recovery changed queued observations or receiver scope.");
    }

    public static async Task RepeatedRefusalIsThrottled()
    {
        await using var s = new Session(); await s.StartAndReject();
        string queue = s.Queue;
        for (int cycle = 0; cycle < 3; cycle++)
        {
            int uploads = s.Uploads, handshakes = s.Handshakes;
            s.Now = s.Now.AddSeconds(4);
            for (int i = 0; i < 20; i++) await s.Host.TickAsync();
            Require(s.Uploads == uploads && s.Handshakes == handshakes, "Authentication rejection bypassed the five-second floor.");
            s.Now = s.Now.AddSeconds(1); await s.Host.TickAsync();
            Require(s.Uploads == uploads + 1 && s.Handshakes == handshakes + 1 && s.Queue == queue,
                "Due authentication retry duplicated, skipped, or altered queued evidence.");
        }
    }

    public static async Task RecoveryCannotCrossBoundaries()
    {
        foreach (string boundary in new[] { "device_revoked", "account_authorization_revoked", "native_account_mismatch", "capture", "room", "player", "missing_player", "account", "epoch", "recovery", "protocol", "manual_stop", "expired_login" })
        {
            await using var s = new Session();
            if (boundary is "device_revoked" or "account_authorization_revoked" or "native_account_mismatch") { s.Reject = boundary; s.RejectStatus = HttpStatusCode.Forbidden; }
            if (boundary == "protocol") { s.Reject = "observation_key_conflict"; s.RejectStatus = HttpStatusCode.Conflict; }
            // A protocol batch splits until its poison head is isolated.
            if (boundary == "protocol")
            {
                await s.Host.ExecuteAsync("login", Login); await s.Host.TickAsync(); File.AppendAllText(s.Input, Game);
                for (int i = 0; i < 8 && s.Uploads == 0; i++) await s.Host.TickAsync();
            }
            else await s.StartAndReject();
            string queue = s.Queue; int uploads = s.Uploads;
            if (boundary == "capture") s.Capture = "another-capture";
            if (boundary == "room") s.Room = "another-room";
            if (boundary == "player") s.Player = "another-player";
            if (boundary == "missing_player") s.Store.SetSetting("uploadAuthorizationFailure", s.Store.GetSetting("uploadAuthorizationFailure")!.Replace("\"playerId\":\"player\"", "\"playerId\":\"\"", StringComparison.Ordinal));
            if (boundary == "account") s.Account = "another-account";
            if (boundary == "epoch") s.Epoch = "restored-server";
            if (boundary == "recovery") s.Store.SetSetting("recoveryRequired", "true");
            if (boundary == "manual_stop") await s.Host.ExecuteAsync("stop", Empty);
            if (boundary == "expired_login") s.HandshakeReject = "native_session_invalid";
            s.Reject = null; s.Now = s.Now.AddSeconds(6);
            for (int i = 0; i < 5; i++) await s.Host.TickAsync();
            s.HandshakeReject = null; s.Now = s.Now.AddSeconds(6);
            await s.Host.TickAsync();
            Require(s.Uploads == uploads && s.Queue == queue && !(await s.Status()).GetProperty("captureEnabled").GetBoolean()
                && s.Credentials.Load()!.CaptureId == "capture", "Recovery bypassed " + boundary + " or changed old evidence.");
            if (boundary == "expired_login")
            {
                await s.Host.ExecuteAsync("login", Login);
                for (int i = 0; i < 4; i++) await s.Host.TickAsync();
                Require(s.Store.PendingSemantic().Count == 0 && s.Uploads > uploads, "Fresh same-account login could not restore its refused queue.");
            }
            if (boundary == "manual_stop")
            {
                await s.Restart(); await s.Host.TickAsync();
                Require(s.Uploads == uploads && !(await s.Status()).GetProperty("captureEnabled").GetBoolean(), "Restart undid an explicit stop.");
            }
            if (boundary is "protocol" or "recovery" or "manual_stop" or "device_revoked")
            {
                await s.Host.ExecuteAsync("login", Login); await s.Host.TickAsync();
                Require(s.Uploads == uploads && !string.IsNullOrEmpty(s.Store.GetSetting("uploadPausedReason"))
                    && !(await s.Status()).GetProperty("captureEnabled").GetBoolean(), "Login cleared the " + boundary + " boundary.");
            }
        }
    }

    public static async Task LegacyPauseRestoresOnlyItsQueue()
    {
        await using var s = new Session(); await s.StartAndReject();
        var pending = s.Store.NextObservations(true, 64).Select(item => item.Metadata).ToArray();
        s.Store.SetSetting("uploadAuthorizationFailure", ""); s.Store.SetSetting("nativePlayerId", "");
        s.Store.SetSetting("uploadPausedReason", "authorization_required：设备授权失效或被撤销；旧版本未记录具体码。");
        s.Reject = null; await s.Restart();
        for (int i = 0; i < 8; i++) await s.Host.TickAsync();
        Require(s.Store.PendingSemantic().Count == 0 && pending.All(old => s.Accepted.Any(item => item.ObservationId == old.ObservationId
            && JsonSerializer.Serialize(item, AgentJson.Options) == JsonSerializer.Serialize(old, AgentJson.Options)))
            && s.Captures.All(capture => capture == "capture"), "Legacy recovery lost or re-scoped its persisted queue.");
    }

    public static async Task FreshLoginSeparatesAccountFromRevokedQueue()
    {
        foreach (bool browser in new[] { false, true })
        foreach (bool revoked in new[] { false, true })
        {
            using var fixture = new Fixture(); string input = fixture.PowerFile("");
            var options = fixture.Options with { FixtureInput = input, PersistSemanticJournal = true };
            var original = new DeviceCredential("private-original-device", "original-capture", "original-epoch", "original-profile");
            var credentials = new MemoryCredentials(original); var accounts = new MemoryAccountSessionStore();
            var saved = new AccountSessionCredential("original-account-session", "account", "recovery#1000", options.ServerUrl, AgentHost.PrivacyVersion);
            accounts.Save(saved); DateTimeOffset now = DateTimeOffset.UtcNow;
            using (var seed = new SpoolStore(options))
            {
                seed.BindCapture(original); seed.SetSetting("serverUrl", options.ServerUrl);
                seed.SetSetting("nativeMode", "true"); seed.SetSetting("nativeAccountId", "account");
                seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", options.ServerUrl);
                seed.SetSetting("nativeRoomId", "original-room"); seed.SetSetting("nativePlayerId", "original-player");
                seed.SetSetting("nativeGameSessionId", "original-game");
                seed.SetSetting("uploadPausedReason", "authorization_required：原设备待同步记录已暂停。");
                seed.SetSetting("uploadAuthorizationFailure", JsonSerializer.Serialize(new {
                    code = revoked ? "device_revoked" : "device_token_invalid", httpStatus = 403,
                    accountId = "account", serverUrl = options.ServerUrl, captureId = original.CaptureId,
                    serverRecoveryEpoch = original.ServerRecoveryEpoch, profileDigest = original.ProfileDigest,
                    roomId = "original-room", playerId = "original-player", retryNotBefore = now.AddSeconds(5)
                }, AgentJson.Options));
                seed.CommitSemantic(null, null, [], [new CollectorEvent("retained-queued-event", 0, "session_interrupted", "original-game", null,
                    "unknown", now, null, "fixture-source", 0, false, new { reason = "authorization_fixture" })]);
            }
            int newPairings = 0, uploads = 0;
            using var handler = new Handler(request => {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/sessions/login", StringComparison.Ordinal))
                    return Task.FromResult(Json(new { sessionToken = "fresh-account-session", account = new { id = "account", name = "recovery#1000" } }));
                if (route.EndsWith("/update-access", StringComparison.Ordinal)) return Task.FromResult(Json(new { token = "zupdate_fixture", expiresAt = now.AddMinutes(5) }));
                if (route.EndsWith("/sessions/handshake", StringComparison.Ordinal))
                    return Task.FromResult(Json(new { status = "ready", accountId = "account", binding = new {
                        deviceToken = original.DeviceToken, captureId = original.CaptureId, serverRecoveryEpoch = original.ServerRecoveryEpoch,
                        profileDigest = original.ProfileDigest, roomId = revoked ? "original-room" : "different-room", playerId = "original-player" } }));
                if (route == "/ingest/v2/pairings") newPairings++; else uploads++;
                throw new Exception("An undrained legacy capture attempted v2 re-pairing or upload.");
            });
            await using var host = new AgentHost(options, credentials, handler, accountSessionStore: accounts, nativeSessionClock: () => now);
            var store = (SpoolStore)typeof(AgentHost).GetField("store", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(host)!;
            string Snapshot() => JsonSerializer.Serialize(store.NextObservations(true, 64).Select(item => item.Metadata), AgentJson.Options);
            string queue = Snapshot(); Require(store.PendingSemantic().Count == 1, "Queue-preservation fixture contains no durable evidence.");
            if (browser)
            {
                bool rejected = false;
                try { await host.ExecuteAsync("beginWebLogin", Login); }
                catch (InvalidOperationException error) { rejected = error.Message.Contains("待同步", StringComparison.Ordinal); }
                Require(rejected && newPairings == 0 && credentials.Load() == original && accounts.Load() == saved
                    && Snapshot() == queue && store.GetSetting("nativeAccountId") == "account",
                    "V2 browser re-pairing discarded or reassigned the old account's undrained capture.");
                var status = await host.ExecuteAsync("getStatus", Empty);
                Require(status.GetProperty("accountId").GetString() == "account" && !status.GetProperty("captureEnabled").GetBoolean(),
                    "Rejected browser re-pairing changed the account or resumed a revoked receiver.");
            }
            else
            {
                var status = await host.ExecuteAsync("login", Login);
                Require(status.GetProperty("accountId").GetString() == "account" && status.GetProperty("connectionState").GetString() == "paused"
                    && !status.GetProperty("captureEnabled").GetBoolean() && !status.GetProperty("taskBindingReady").GetBoolean(),
                    "Fresh approved login still looked expired or silently reauthorized a revoked receiver.");
            }
            var access = await host.ExecuteAsync("getUpdateAccess", Empty);
            Require(access.GetProperty("token").GetString() == "zupdate_fixture", "Fresh account could not obtain its update-only capability.");
            now = now.AddSeconds(30);
            for (int i = 0; i < 3; i++) await host.TickAsync();
            var after = await host.ExecuteAsync("getStatus", Empty);
            Require(uploads == 0 && newPairings == 0 && Snapshot() == queue && credentials.Load() == original
                && store.GetSetting("nativeRoomId") == "original-room" && store.GetSetting("nativeAccountId") == "account"
                && !string.IsNullOrEmpty(store.GetSetting("uploadPausedReason"))
                && !after.GetProperty("captureEnabled").GetBoolean() && !after.GetProperty("captureReady").GetBoolean(),
                "Later tick released revoked evidence, changed its receiver or resumed collection without same-scope authority.");
        }
    }

    public static async Task PendingNextGameDoesNotBlockOldQueueRecovery()
    {
        await using var s = new Session { Reject = null };
        await s.Host.ExecuteAsync("login", Login); await s.Host.TickAsync(); File.AppendAllText(s.Input, Game);
        for (int i = 0; i < 8; i++) await s.Host.TickAsync();
        string oldGame = s.Collector.CurrentStatus.SessionId!;
        Require(s.Store.PendingSemantic().Count == 0, "Original receiver did not drain before the next-game fixture.");
        s.Reject = "device_token_invalid"; File.AppendAllText(s.Input, Game);
        for (int i = 0; i < 8 && s.Store.GetSetting("uploadPausedReason")?.StartsWith("authorization_required", StringComparison.Ordinal) != true; i++) await s.Host.TickAsync();
        string nextGame = s.Collector.PendingGameSessionId!;
        var oldQueue = s.Store.NextObservations(true, 64).Select(item => item.Metadata).ToArray();
        Require(nextGame is not null && nextGame != oldGame && oldQueue.Length > 0, "Fixture did not stage a new game while its old queue was refused.");
        int firstRecoveryRequest = s.HandshakeBodies.Count;
        s.BeforeReady = body =>
        {
            if (body.TryGetProperty("gameSessionId", out var game) && game.GetString() == nextGame) { s.Capture = "next-capture"; s.Room = "next-room"; }
        };
        s.Reject = null; s.Now = s.Now.AddSeconds(5);
        for (int i = 0; i < 12; i++) await s.Host.TickAsync();
        var recovery = s.HandshakeBodies[firstRecoveryRequest];
        Require(recovery.GetProperty("gameSessionId").GetString() == oldGame && !recovery.GetProperty("gameActive").GetBoolean()
            && !recovery.TryGetProperty("gameUuid", out _) && !recovery.TryGetProperty("restoredGameSnapshot", out _)
            && !recovery.TryGetProperty("joinedInProgress", out _) && !recovery.TryGetProperty("matchmaking", out _),
            "Old-receiver recovery carried the pending game's binding context.");
        Require(oldQueue.All(old => s.Accepted.Any(item => item.ObservationId == old.ObservationId))
            && s.Store.PendingSemantic().Count == 0 && s.Credentials.Load()!.CaptureId == "next-capture"
            && s.Collector.BoundNativeSessionId == nextGame, "Pending game deadlocked recovery or never obtained its separate receiver.");
        Require(s.AcceptedScopes.Where(item => item.Observation.Payload.TryGetProperty("event", out _)).All(item =>
            item.Observation.Payload.GetProperty("event").GetProperty("sessionId").GetString() != nextGame || item.Capture == "next-capture"),
            "The new game leaked into the old capture.");
    }
}
