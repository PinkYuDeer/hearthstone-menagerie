using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class NativeChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string value) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + value + "\n";
    private static string Game(int turn = 1) => Line("CREATE_GAME") + Line("GameEntity EntityID=1")
        + Line("    tag=CARDTYPE value=GAME") + Line("    tag=STATE value=RUNNING") + Line("    tag=TURN value=" + turn)
        + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("    tag=CARDTYPE value=PLAYER") + Line("    tag=HERO_ENTITY value=107")
        + Line("FULL_ENTITY - Creating ID=107 CardID=HERO_01") + Line("    tag=CARDTYPE value=HERO")
        + Line("    tag=CONTROLLER value=8") + Line("    tag=HEALTH value=30")
        + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=" + turn);
    private static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json") };
    private static List<Observation> Drain(SpoolStore store)
    {
        var all = new List<Observation>();
        while (store.NextSemanticObservation() is { } item)
        { all.Add(item.Metadata); store.AcceptObservation(item, BatchChecks.Receipt(item.Metadata)); }
        return all;
    }
    private static string Kind(Observation item) => item.Payload.GetProperty("event").GetProperty("kind").GetString()!;

    public static async Task LoginAndRooms()
    {
        using var f = new Fixture(); string path = f.PowerFile("");
        var options = f.Options with { FixtureInput = path, PersistSemanticJournal = false };
        var sessions = new MemoryAccountSessionStore(); int logins = 0, requests = 0; bool updateDenied = false;
        var gameScopes = new Dictionary<string, string>(); var uploaded = new List<(string Capture, string Session, string Kind)>();
        string currentCapture = "capture-1";
        using var handler = new Handler(async request =>
        {
            requests++; string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/sessions/update-access", StringComparison.Ordinal))
            {
                Require(request.Headers.Authorization?.Parameter == "session-token", "Update access omitted the private native session credential.");
                Require(await request.Content!.ReadAsStringAsync() == "{}", "Update access forwarded account or room fields.");
                if (updateDenied) return new HttpResponseMessage(HttpStatusCode.Unauthorized)
                    { Content = new StringContent("{\"code\":\"native_session_invalid\"}", Encoding.UTF8, "application/json") };
                return Json(new { token = "zupdate_fixture-download-only", expiresAt = DateTimeOffset.UtcNow.AddMinutes(10).ToString("O") });
            }
            if (route.EndsWith("/sessions/login", StringComparison.Ordinal))
            {
                logins++; using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                Require(body.RootElement.GetProperty("password").GetString() == "test-password", "Login changed the website password.");
                return Json(new { sessionToken = "session-token", account = new { id = "account-1", name = "本机#1000" }, privacyVersion = AgentHost.PrivacyVersion });
            }
            if (route.EndsWith("/sessions/handshake", StringComparison.Ordinal))
            {
                Require(request.Headers.Authorization?.Parameter == "session-token", "Handshake omitted the native session credential.");
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                Require(body.RootElement.GetProperty("accountId").GetString() == "account-1", "Handshake borrowed an unauthenticated account ID.");
                if (body.RootElement.TryGetProperty("gameSessionId", out var game))
                {
                    Require(game.ValueKind == JsonValueKind.String, "Optional handshake IDs must be omitted rather than null.");
                    if (!gameScopes.TryGetValue(game.GetString()!, out currentCapture!))
                    { currentCapture = "capture-" + (gameScopes.Count + 1); gameScopes[game.GetString()!] = currentCapture; }
                }
                return Json(new { status = "ready", accountId = "account-1", accountName = "本机#1000",
                    binding = new { deviceToken = "device-token", captureId = currentCapture, roomId = "room-" + currentCapture,
                        playerId = "seat-1", profileDigest = "profile", serverRecoveryEpoch = "epoch" },
                    capturePlan = new { schemaVersion = 1, mode = "test", eventKinds = SemanticCapturePlan.DetailKinds } });
            }
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" });
            var items = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
            string capture = route.Split('/')[4];
            foreach (var item in items)
            {
                var e = item.Payload.GetProperty("event");
                uploaded.Add((capture, e.GetProperty("sessionId").GetString()!, e.GetProperty("kind").GetString()!));
            }
            return BatchChecks.Response(items, route.EndsWith("/batch", StringComparison.Ordinal), captureId: capture);
        });
        await using var host = new AgentHost(options, new MemoryCredentials(), handler, accountSessionStore: sessions);
        Require(!(await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("captureEnabled").GetBoolean(), "First launch read before consent.");
        bool rejected = false;
        try { await host.ExecuteAsync("login", AgentJson.Element(new { name = "本机#1000", password = "test-password" })); } catch (InvalidOperationException) { rejected = true; }
        Require(rejected && requests == 0, "No-consent login contacted the website.");
        rejected = false;
        try { await host.ExecuteAsync("getUpdateAccess", AgentJson.Element(new { })); } catch (InvalidOperationException) { rejected = true; }
        Require(rejected && requests == 0, "Logged-out update access contacted the website.");
        await host.ExecuteAsync("login", AgentJson.Element(new { name = "本机#1000", password = "test-password", privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion }));
        Require(logins == 1 && sessions.Load()?.AccountId == "account-1", "Native login was not remembered.");
        var access = await host.ExecuteAsync("getUpdateAccess", AgentJson.Element(new { }));
        Require(access.GetProperty("token").GetString() == "zupdate_fixture-download-only" && !access.GetRawText().Contains("session-token"),
            "Update IPC exposed the account session instead of a scoped download capability.");
        Require(!access.TryGetProperty("accountProof", out _) && !access.TryGetProperty("accountId", out _), "Update IPC returned account authority.");
        Require((await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("captureEnabled").GetBoolean(), "Authenticated room did not start capture automatically.");
        await host.TickAsync();
        File.AppendAllText(path, Game(1));
        for (int i = 0; i < 8; i++) await host.TickAsync();
        Require(gameScopes.Count == 1 && uploaded.Any(e => e.Kind == "game_started"), "Initial game did not bind and upload.");
        File.AppendAllText(path, Game(1));
        for (int i = 0; i < 12; i++) await host.TickAsync();
        Require(gameScopes.Count == 2, "A later game silently retained the old room binding.");
        Require(uploaded.Where(e => e.Kind != "session_interrupted").All(e => !gameScopes.TryGetValue(e.Session, out string? scope) || scope == e.Capture), "A new game's events entered the old receiver.");
        Require(uploaded.Any(e => e.Kind == "session_interrupted" && e.Capture == "capture-1"), "Old-room interruption evidence was discarded.");
        await host.ExecuteAsync("stop", AgentJson.Element(new { }));
        for (int i = 0; i < 2; i++) await host.TickAsync();
        Require(!(await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("captureEnabled").GetBoolean(), "Automatic handshake undid a pause.");
        updateDenied = true; rejected = false;
        try { await host.ExecuteAsync("getUpdateAccess", AgentJson.Element(new { })); } catch (InvalidOperationException) { rejected = true; }
        var expiredUpdate = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(rejected && expiredUpdate.GetProperty("connectionState").GetString() == "authorization_required"
            && !expiredUpdate.GetProperty("captureEnabled").GetBoolean(), "Expired update authority trapped the user behind the update page instead of requiring login.");
    }

    public static Task SplitRestoration()
    {
        using var f = new Fixture(); string path = f.PowerFile(Game());
        var options = f.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options);
        store.BindCapture(new("token", "capture", "epoch", "profile"));
        using var collector = new LocalSemanticCollector(store, options); collector.EnableNativeRouting();
        collector.Tick(f.Directory); string first = collector.PendingGameSessionId!;
        Require(first is not null, "Complete initial GameEntity did not classify the game.");
        collector.CommitNativeSession(first!); Drain(store);
        File.AppendAllText(path, Line("CREATE_GAME") + Line("GameEntity EntityID=1") + Line("    tag=STATE value=RUNNING"));
        collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is null, "A partial restore definition prematurely requested a new room.");
        var old = Drain(store);
        Require(old.Any(o => Kind(o) == "session_interrupted"), "Restoration lost the original-session interruption.");
        File.AppendAllText(path, Line("    tag=TURN value=21") + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]"));
        collector.Tick(f.Directory);
        Require(collector.PendingGameSessionId is not null && collector.PendingRestoredSnapshot, "Cross-write restore classification was lost.");
        collector.CommitNativeSession(collector.PendingGameSessionId!);
        Require(Drain(store).Any(o => Kind(o) == "coverage_gap"), "Restoration did not retain its incomplete coverage.");
        Require(store.SemanticJournal().Length == 0, "Normal collection created a raw replay journal.");
        return Task.CompletedTask;
    }

    public static async Task AuthenticationBoundaries()
    {
        using (var legacy = new Fixture())
        {
            legacy.PowerFile(Game()); var options = legacy.Options with { PersistSemanticJournal = false };
            using (var seeded = new SpoolStore(options)) seeded.SetSetting("captureEnabled", "true");
            int calls = 0; using var offline = new Handler(_ => { calls++; throw new HttpRequestException("must not connect before consent"); });
            await using var old = new AgentHost(options, new MemoryCredentials(new("old-device", "old-capture", "epoch", "profile")), offline);
            await old.TickAsync();
            Require(calls == 0 && !(await old.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("captureEnabled").GetBoolean(), "Legacy migration contacted the server or read before consent/login.");
        }
        using var f = new Fixture(); string path = f.PowerFile("");
        var sessions = new MemoryAccountSessionStore(); int requests = 0, logins = 0;
        using var handler = new Handler(async request =>
        {
            requests++; string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/sessions/login", StringComparison.Ordinal))
            {
                if (++logins > 1) Require(request.Headers.Authorization?.Parameter == "session-token", "Same-account recovery lost its native resume proof.");
                return Json(new { sessionToken = "session-token", account = new { id = "account-1", name = "本机#1000" } });
            }
            if (route.EndsWith("/sessions/handshake", StringComparison.Ordinal)) return Json(new { status = "ready", accountId = "account-1",
                binding = new { deviceToken = "device", captureId = "capture", roomId = "room", profileDigest = "profile", serverRecoveryEpoch = "epoch" } });
            if (route.EndsWith("/sessions/logout", StringComparison.Ordinal)) throw new HttpRequestException("offline logout");
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" });
            await request.Content!.ReadAsStringAsync();
            return new(HttpStatusCode.Unauthorized) { Content = new StringContent("{}") };
        });
        await using var host = new AgentHost(f.Options with { FixtureInput = path, PersistSemanticJournal = false }, new MemoryCredentials(), handler, accountSessionStore: sessions);
        var login = AgentJson.Element(new { name = "本机#1000", password = "test-password", privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion });
        await host.ExecuteAsync("login", login); await host.TickAsync(); File.AppendAllText(path, Game());
        for (int i = 0; i < 5; i++) await host.TickAsync();
        Require((await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("pendingFrames").GetInt32() > 0, "Rejected upload did not retain pending events.");
        await host.ExecuteAsync("login", login);
        Require(logins == 2 && (await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("pendingFrames").GetInt32() > 0, "Same-account recovery was blocked or discarded its queue.");
        bool refused = false; try { await host.ExecuteAsync("logout", AgentJson.Element(new { })); } catch (InvalidOperationException) { refused = true; }
        Require(refused && sessions.Load() is not null, "Unconfirmed logout discarded pending evidence.");
        await host.ExecuteAsync("logout", AgentJson.Element(new { discardPending = true })); int afterLogout = requests;
        await host.TickAsync(); await host.TickAsync();
        var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(sessions.Load() is null && requests == afterLogout && status.GetProperty("pendingFrames").GetInt32() == 0,
            "Offline logout retained upload capability or failed to clear explicitly discarded events.");
    }

    public static Task NoRawCacheAndFailClosed()
    {
        using var f = new Fixture(); string path = f.PowerFile(Game());
        var options = f.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        collector.Tick(f.Directory); Drain(store);
        Require(collector.CurrentStatus.Active, "Fixture did not create an active parser.");
        using var db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = Path.Combine(f.Directory, "spool", "spool.db"), Pooling = false }.ToString()); db.Open();
        using (var trigger = db.CreateCommand()) { trigger.CommandText = "CREATE TRIGGER fail_native_insert BEFORE INSERT ON observations BEGIN SELECT RAISE(ABORT,'injected write failure'); END"; trigger.ExecuteNonQuery(); }
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3"));
        bool failed = false; try { collector.Tick(f.Directory); } catch (SqliteException) { failed = true; }
        Require(failed, "Injected storage failure did not happen.");
        using (var trigger = db.CreateCommand()) { trigger.CommandText = "DROP TRIGGER fail_native_insert"; trigger.ExecuteNonQuery(); }
        collector.Tick(f.Directory);
        Require(!collector.CurrentStatus.Active && Drain(store).Any(o => Kind(o) == "coverage_gap"), "Failed commit continued a partial parser without explicit coverage loss.");
        File.AppendAllText(path, Game()); collector.Tick(f.Directory); Drain(store);
        Require(collector.CurrentStatus.Active, "Parser did not recover at a fresh verified game start.");
        File.AppendAllText(path, string.Concat(Enumerable.Repeat(Line("RAW_CACHE_MARKER ignored fixture line"), 3000)));
        for (int i = 0; i < 6; i++) collector.Tick(f.Directory);
        Drain(store);
        Require(store.SemanticJournal().Length == 0 && store.DiskBytes < 2 * 1024 * 1024, "Raw input accumulated in the local data cache.");
        return Task.CompletedTask;
    }
}
