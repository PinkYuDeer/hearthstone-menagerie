using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class RememberMeChecks
{
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private const string Account = "remember-account", Name = "记住我#1000", Password = "PASSWORD_MUST_NEVER_REACH_DISK";
    private const string Device = "remember-device", Capture = "remember-capture", Room = "remember-room";
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json") };
    private static JsonElement Login(bool? remember = null, string name = Name) => remember is bool value
        ? AgentJson.Element(new { name, password = Password, rememberMe = value, privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion })
        : AgentJson.Element(new { name, password = Password, privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion });
    private static async Task Rejected(Func<Task> action)
    {
        try { await action(); } catch (InvalidOperationException) { return; }
        throw new Exception("Native device action succeeded before account login.");
    }

    public static async Task CompatibilityAndChoices()
    {
        var old = JsonSerializer.Deserialize<AccountSessionCredential>("{\"sessionToken\":\"old-session\",\"accountId\":\"remember-account\",\"accountName\":\"fixture\",\"serverUrl\":\"http://127.0.0.1:4180\",\"privacyVersion\":\"2026-10-16\"}", AgentJson.Options)!;
        Require(old.RememberMe, "A saved session from before rememberMe stopped remembering login.");
        if (OperatingSystem.IsWindows())
        {
            using var encrypted = new Fixture();
            var dpapi = new DpapiAccountSessionStore(encrypted.Directory); dpapi.Save(old);
            Require(dpapi.Load() == old, "Remembered account credential did not survive encrypted persistence.");
            File.Copy(Path.Combine(encrypted.Directory, "account.dpapi"), Path.Combine(encrypted.Directory, "account.dpapi.tmp"));
            dpapi.Clear();
            Require(dpapi.Load() is null && !File.Exists(Path.Combine(encrypted.Directory, "account.dpapi.tmp")), "Clearing saved login retained the staging credential.");
        }
        using (var legacy = new Fixture())
        {
            using (var seed = new SpoolStore(legacy.Options))
            { seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", legacy.Options.ServerUrl); }
            var saved = new TrackingSessions(); saved.Save(old); int handshakes = 0;
            using var handler = new Handler(_ => { handshakes++; return Task.FromResult(Json(new { status = "waiting_room", accountId = Account })); });
            await using var restored = new AgentHost(legacy.Options, new MemoryCredentials(), handler, accountSessionStore: saved);
            var status = await restored.ExecuteAsync("getStatus", Empty);
            Require(status.GetProperty("rememberMe").GetBoolean() && status.GetProperty("accountId").GetString() == Account, "Old credentials were not restored.");
            await restored.TickAsync(); Require(handshakes == 1, "Old remembered credentials no longer reconnect automatically.");
        }

        using var f = new Fixture(); var sessions = new TrackingSessions(); int logins = 0, requests = 0;
        using var api = new Handler(async request =>
        {
            requests++;
            if (request.RequestUri!.AbsolutePath.EndsWith("/login", StringComparison.Ordinal))
            {
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                Require(!body.RootElement.TryGetProperty("rememberMe", out _), "Local persistence preference escaped into the website login contract.");
                Require(!body.RootElement.TryGetProperty("resumeDeviceToken", out _), "An active account sent both recovery credentials.");
                if (logins > 0) Require(request.Headers.Authorization?.Parameter == "ACCOUNT_BEARER_" + logins, "In-process relogin lost its account session.");
                return Json(new { sessionToken = "ACCOUNT_BEARER_" + ++logins, account = new { id = Account, name = Name } });
            }
            return Json(new { status = "waiting_room", accountId = Account });
        });
        await using (var host = new AgentHost(f.Options, new MemoryCredentials(), api, accountSessionStore: sessions))
        {
            Require((await host.ExecuteAsync("getStatus", Empty)).GetProperty("rememberMe").GetBoolean(), "First launch did not default to remember me.");
            var remembered = await host.ExecuteAsync("login", Login());
            Require(remembered.GetProperty("rememberMe").GetBoolean() && sessions.Load()?.RememberMe == true && sessions.Saves == 1, "A legacy login request did not save the session.");
            var temporary = await host.ExecuteAsync("login", Login(false));
            Require(!temporary.GetProperty("rememberMe").GetBoolean() && temporary.GetProperty("accountId").GetString() == Account,
                "Unremembered login did not remain authenticated in the current process.");
            Require(sessions.Load() is null && sessions.Saves == 1 && sessions.Clears == 1, "Unchecking remember me retained or rewrote the previous account bearer.");
            await host.ExecuteAsync("handshake", Empty);
            Require((await host.ExecuteAsync("getStatus", Empty)).GetProperty("accountId").GetString() == Account, "An ordinary in-process reconnect forgot the temporary session.");
        }
        int beforeRestart = requests;
        await using (var restarted = new AgentHost(f.Options, new MemoryCredentials(), api, accountSessionStore: sessions))
        {
            var status = await restarted.ExecuteAsync("getStatus", Empty);
            Require(status.GetProperty("accountId").ValueKind == JsonValueKind.Null && !status.GetProperty("rememberMe").GetBoolean()
                && status.GetProperty("privacyAccepted").GetBoolean() && status.GetProperty("connectionState").GetString() == "login_required",
                "Restart restored an unremembered account or lost privacy consent/preferences.");
            await restarted.TickAsync(); Require(requests == beforeRestart, "Restart contacted the server using a temporary account session.");
        }
        AssertNoAccountSecrets(f.Directory, "ACCOUNT_BEARER_1", "ACCOUNT_BEARER_2");
    }

    public static async Task RestartQueueRecovery()
    {
        using var f = new Fixture(); string path = f.PowerFile("");
        var options = f.Options with { FixtureInput = path, PersistSemanticJournal = false, StartFromEnd = true };
        var sessions = new TrackingSessions(); var credentials = new MemoryCredentials();
        bool acceptUploads = false; int logins = 0, requests = 0; string? originalGame = null;
        var delivered = new Dictionary<string, string>();
        using var handler = new Handler(async request =>
        {
            requests++; string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/login", StringComparison.Ordinal))
            {
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                bool resuming = body.RootElement.TryGetProperty("resumeDeviceToken", out var device);
                Require(request.Headers.Authorization is null, "A restarted temporary login secretly retained its account bearer.");
                Require(logins == 0 ? !resuming : resuming && device.GetString() == Device, "Password recovery omitted or changed the original device credential.");
                logins++;
                return Json(new { sessionToken = "TEMP_ACCOUNT_BEARER_" + logins,
                    account = new { id = body.RootElement.GetProperty("name").GetString() == Name ? Account : "another-account", name = Name } });
            }
            if (route.EndsWith("/handshake", StringComparison.Ordinal))
            {
                Require(request.Headers.Authorization?.Parameter == "TEMP_ACCOUNT_BEARER_" + logins, "Handshake did not use the new in-memory account bearer.");
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                if (body.RootElement.TryGetProperty("gameSessionId", out var game))
                {
                    if (originalGame is null) originalGame = game.GetString();
                    else Require(game.GetString() == originalGame, "Restart replaced the pending game's original binding.");
                }
                if (logins > 1)
                    Require(body.RootElement.GetProperty("previousGameSessionId").GetString() == originalGame, "Device recovery forgot the previous game scope.");
                return Json(new { status = "ready", accountId = Account,
                    binding = new { deviceToken = Device, captureId = Capture, roomId = Room, profileDigest = "profile", serverRecoveryEpoch = "epoch" } });
            }
            if (route.EndsWith("/logout", StringComparison.Ordinal)) return Json(new { loggedOut = true });
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" });
            Require(route.Contains("/captures/" + Capture + "/", StringComparison.Ordinal), "Queued events entered another capture.");
            if (!acceptUploads) throw new HttpRequestException("fixture offline before receipt");
            var items = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
            foreach (var item in items) delivered[item.ObservationId] = JsonSerializer.Serialize(item, AgentJson.Options);
            return BatchChecks.Response(items, route.EndsWith("/batch", StringComparison.Ordinal), captureId: Capture);
        });
        await using (var host = new AgentHost(options, credentials, handler, accountSessionStore: sessions))
        {
            await host.ExecuteAsync("login", Login(false)); await host.TickAsync();
            File.AppendAllText(path, Game);
            for (int i = 0; i < 8; i++) await host.TickAsync();
            Require((await host.ExecuteAsync("getStatus", Empty)).GetProperty("pendingFrames").GetInt32() > 0 && originalGame is not null, "Fixture did not retain a bound game's pending evidence.");
        }
        Dictionary<string, string> pending;
        using (var spool = new SpoolStore(options))
        {
            pending = spool.NextObservations(true, now: DateTimeOffset.MaxValue).ToDictionary(item => item.Metadata.ObservationId, item => JsonSerializer.Serialize(item.Metadata, AgentJson.Options));
            foreach (var item in spool.NextObservations(true, now: DateTimeOffset.MaxValue)) spool.RetryObservation(item.Id, item.Attempts, DateTimeOffset.MinValue);
            spool.SaveCommand(Guid.NewGuid().ToString(), AgentJson.Element(new { taskId = "old-account-task" }));
            Require(spool.GetSetting("nativeAccountId") == Account && spool.GetSetting("nativeGameSessionId") == originalGame && spool.CaptureId == Capture,
                "Temporary logout/restart lost durable account, game or capture ownership.");
        }
        int beforeRestart = requests;
        await using (var restarted = new AgentHost(options, credentials, handler, accountSessionStore: sessions))
        {
            var before = await restarted.ExecuteAsync("getStatus", Empty);
            await restarted.TickAsync(); await restarted.ExecuteAsync("handshake", Empty);
            var tasks = await restarted.ExecuteAsync("getTasks", Empty);
            Require((await restarted.ExecuteAsync("getPendingCommands", Empty)).GetArrayLength() == 0, "Restart exposed account tasks before login.");
            await Rejected(() => restarted.ExecuteAsync("start", AgentJson.Element(new { authorized = true })));
            await Rejected(() => restarted.ExecuteAsync("retryAuthorization", Empty));
            await Rejected(() => restarted.ExecuteAsync("submitCommand", Empty));
            await Rejected(() => restarted.ExecuteAsync("getCommand", Empty));
            await Rejected(() => restarted.ExecuteAsync("pair", Empty));
            Require(requests == beforeRestart && tasks.GetProperty("tasks").GetArrayLength() == 0 && !before.GetProperty("captureEnabled").GetBoolean()
                && before.GetProperty("pendingFrames").GetInt32() == pending.Count, "Device credentials bypassed login or restart changed the queued events.");
            await Rejected(() => restarted.ExecuteAsync("login", Login(false, "另一个账号#1000")));
            var rejected = await restarted.ExecuteAsync("getStatus", Empty);
            Require(rejected.GetProperty("accountId").ValueKind == JsonValueKind.Null && rejected.GetProperty("pendingFrames").GetInt32() == pending.Count,
                "A mismatched account acquired or discarded the pending queue.");
            var recovered = await restarted.ExecuteAsync("login", Login(false));
            Require(recovered.GetProperty("accountId").GetString() == Account && recovered.GetProperty("roomId").GetString() == Room
                && recovered.GetProperty("captureId").GetString() == Capture && recovered.GetProperty("pendingFrames").GetInt32() == pending.Count,
                "Password recovery rebound or discarded the original queue.");
            Require((await restarted.ExecuteAsync("getPendingCommands", Empty)).GetArrayLength() == 1, "Temporary restart discarded a pending command.");
            acceptUploads = true;
            for (int i = 0; i < 8; i++) await restarted.TickAsync();
            Require(pending.All(item => delivered.TryGetValue(item.Key, out var value) && value == item.Value), "Recovery changed or failed to deliver immutable pending observations.");
            await restarted.ExecuteAsync("logout", AgentJson.Element(new { discardPending = true }));
            int afterLogout = requests; await restarted.TickAsync();
            var status = await restarted.ExecuteAsync("getStatus", Empty);
            Require(status.GetProperty("privacyAccepted").GetBoolean() && status.GetProperty("pendingFrames").GetInt32() == 0
                && requests == afterLogout && credentials.Load() is null && sessions.Load() is null, "Explicit logout retained authorization or lost consent.");
        }
        Require(sessions.Saves == 0, "A temporary login persisted an account bearer.");
        AssertNoAccountSecrets(f.Directory, "TEMP_ACCOUNT_BEARER_1", "TEMP_ACCOUNT_BEARER_2", "TEMP_ACCOUNT_BEARER_3");
    }

    private static void AssertNoAccountSecrets(string directory, params string[] tokens)
    {
        foreach (string file in Directory.EnumerateFiles(directory, "*", SearchOption.AllDirectories))
        {
            string contents = Encoding.UTF8.GetString(File.ReadAllBytes(file));
            Require(!contents.Contains(Password, StringComparison.Ordinal) && tokens.All(token => !contents.Contains(token, StringComparison.Ordinal)), "Account bearer or password reached the fixture data directory.");
        }
    }
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1") + Line("    tag=STATE value=RUNNING")
        + Line("    tag=TURN value=1") + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("    tag=CARDTYPE value=PLAYER") + Line("    tag=HERO_ENTITY value=107")
        + Line("FULL_ENTITY - Creating ID=107 CardID=HERO_01") + Line("    tag=CARDTYPE value=HERO")
        + Line("    tag=CONTROLLER value=8") + Line("    tag=HEALTH value=30")
        + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");

    private sealed class TrackingSessions : IAccountSessionStore
    {
        private AccountSessionCredential? value;
        public int Saves { get; private set; }
        public int Clears { get; private set; }
        public AccountSessionCredential? Load() => value;
        public void Save(AccountSessionCredential session) { Saves++; value = session; }
        public void Clear() { Clears++; value = null; }
    }
}
