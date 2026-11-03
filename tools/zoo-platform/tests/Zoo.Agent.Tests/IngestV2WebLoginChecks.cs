using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class IngestV2WebLoginChecks
{
    private const string PairingId = "c770ed92-8ba1-4ac7-b1ad-632d6bfb5442";
    private const string DeviceId = "cb38b72f-5356-4478-944b-a645ad470802";
    private const string DeviceToken = "private-v2-device-capability-must-not-reach-desktop";
    private const string SessionToken = "private-v2-session-capability-must-not-reach-desktop";
    private const string AccountId = "v2-web-account", AccountName = "网页玩家#2026";
    private static readonly JsonElement Empty = AgentJson.Element(new { });

    public static async Task BrowserLoginUsesV2AndPreservesBoundaries()
    {
        var old = JsonSerializer.Deserialize<AccountSessionCredential>("{\"sessionToken\":\"old-session\",\"accountId\":\"old-account\",\"accountName\":\"fixture\",\"serverUrl\":\"http://127.0.0.1:4180\",\"privacyVersion\":\"2026-10-16\"}", AgentJson.Options)!;
        Require(AgentJson.Element(old).GetProperty("protocol").GetString() == "legacy", "A saved credential without a protocol marker was reinterpreted as v2.");
        await PrivacyBeforeNetwork();
        foreach (bool remember in new[] { true, false }) await ApprovalAndRestart(remember);
        await ApprovalAndRestart(remember: true, paused: true);
        await ColdNetworkFailureKeepsLoginRestorePending();
        await MissingDisplayNameUsesAccountId();
        await ExpiredRequestCannotCreateSession();
        await CancelledRequestCannotPoll();
        await DelayedApprovalCannotDefeatCancellation();
        await ColdWrongOwnerCannotRecoverIntoAnotherAccount();
        await ExpiredSessionRevalidatesDeviceWithoutBrowserPairing();
    }

    private static JsonElement Args(bool remember = true) => AgentJson.Element(new {
        privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion, rememberMe = remember
    });
    private static HttpResponseMessage Json(HttpStatusCode status, object value) => new(status) {
        Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json")
    };
    private static object Pairing(string id = PairingId, DateTimeOffset? expires = null) => new {
        pairingId = id, code = "ABCDEF123456", deviceId = DeviceId, deviceToken = DeviceToken,
        expiresAt = (expires ?? DateTimeOffset.UtcNow.AddMinutes(5)).ToUnixTimeMilliseconds()
    };
    private static object Approved(bool withName = true) => withName
        ? new { sessionToken = SessionToken, sessionId = "fixture-session", deviceId = DeviceId,
            accountId = AccountId, accountName = AccountName, expiresAt = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeMilliseconds() }
        : (object)new { sessionToken = SessionToken, sessionId = "fixture-session", deviceId = DeviceId,
            accountId = AccountId, expiresAt = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeMilliseconds() };
    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }
    private static async Task Rejects(Func<Task> action)
    {
        try { await action(); }
        catch (InvalidOperationException) { return; }
        throw new Exception("A cancelled or unconsented browser request was accepted.");
    }
    private static void NoCapabilities(JsonElement value)
    {
        string json = value.GetRawText();
        Require(!json.Contains(DeviceToken, StringComparison.Ordinal) && !json.Contains(SessionToken, StringComparison.Ordinal)
            && !value.TryGetProperty("pollToken", out _) && !value.TryGetProperty("deviceToken", out _)
            && !value.TryGetProperty("sessionToken", out _), "Desktop IPC exposed a private login capability.");
    }
    private static void AccountReady(JsonElement status, bool remember, string name = AccountName)
    {
        Require(status.GetProperty("accountId").GetString() == AccountId, "Approved v2 account identity did not reach Desktop status.");
        Require(status.GetProperty("accountName").GetString() == name, "Approved v2 account display name was lost.");
        Require(status.GetProperty("privacyAccepted").GetBoolean(), "Approved v2 login lost accepted privacy consent.");
        Require(status.GetProperty("rememberMe").GetBoolean() == remember, "V2 login lost the local remember-me preference.");
        Require(!status.GetProperty("loginRestorePending").GetBoolean(), "A verified account still reports pending login restoration.");
        Require(status.GetProperty("connectionState").GetString() is not ("login_required" or "consent_required" or "authorization_required"),
            "Approved v2 login still blocks the Desktop workspace.");
        NoCapabilities(status);
    }
    private static async Task ValidateLoginBody(HttpRequestMessage request)
    {
        Require(request.Method == HttpMethod.Post && request.Headers.Authorization is null,
            "V2 pairing poll reused an old native account bearer.");
        using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
        Require(body.RootElement.GetProperty("deviceToken").GetString() == DeviceToken,
            "V2 browser polling lost its private device capability.");
        Require(body.RootElement.EnumerateObject().Count() == 1, "V2 polling sent unexpected account credentials or preferences.");
    }
    private static void Route(HttpRequestMessage request, List<string> calls)
    {
        string path = request.RequestUri!.AbsolutePath;
        calls.Add(path);
        Require(path.StartsWith("/ingest/v2/", StringComparison.Ordinal), "Browser login called a retired collector/v1 endpoint: " + path);
    }

    private static async Task PrivacyBeforeNetwork()
    {
        using var fixture = new WebFixture();
        int requests = 0;
        using var handler = new Handler(_ => {
            requests++; throw new Exception("Privacy rejection contacted the server.");
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler);
        await Rejects(() => host.ExecuteAsync("beginWebLogin", Empty));
        await Rejects(() => host.ExecuteAsync("beginWebLogin", AgentJson.Element(new {
            privacyAccepted = true, privacyVersion = "outdated-privacy", rememberMe = true
        })));
        Require(requests == 0, "Browser login sent a request before the current privacy agreement.");
    }

    private static async Task ApprovalAndRestart(bool remember, bool paused = false)
    {
        using var fixture = new WebFixture();
        var sessions = new MemoryAccountSessionStore();
        var credentials = new MemoryCredentials();
        var calls = new List<string>(); int polls = 0;
        using var handler = new Handler(async request => {
            Route(request, calls);
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/ingest/v2/pairings":
                    Require(request.Method == HttpMethod.Post && request.Headers.Authorization is null,
                        "Pairing creation depended on a retired native session.");
                    using (var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()))
                        Require(!body.RootElement.TryGetProperty("password", out _), "Browser pairing forwarded a password.");
                    return Json(HttpStatusCode.Created, Pairing());
                case "/ingest/v2/sessions":
                    await ValidateLoginBody(request);
                    return ++polls == 1 ? Json(HttpStatusCode.Unauthorized, new { error = "invalid_device" })
                        : Json(HttpStatusCode.Created, Approved());
                case "/ingest/v2/status":
                    Require(request.Headers.Authorization?.Parameter == SessionToken, "V2 status omitted its session bearer.");
                    return Json(HttpStatusCode.OK, new { webState = new { state = "paired_idle", accountId = AccountId } });
                case "/ingest/v2/update-access":
                    Require(request.Headers.Authorization?.Parameter == SessionToken, "Update ticket did not reuse the logged-in session.");
                    return Json(HttpStatusCode.OK, new { token = "zupdate_fixture_download", expiresAt = DateTimeOffset.UtcNow.AddMinutes(10).ToString("O") });
                case "/ingest/v2/captures" when paused:
                    return Json(HttpStatusCode.OK, new { ack = 0,
                        webState = new { state = "paired_idle", accountId = AccountId } });
                default: throw new Exception("Unexpected browser login request: " + request.RequestUri.AbsolutePath);
            }
        });
        await using (var host = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: sessions))
        {
            var started = await host.ExecuteAsync("beginWebLogin", Args(remember));
            Require(started.GetProperty("status").GetString() == "web_authorization_required"
                && started.GetProperty("authorizationId").GetString() == PairingId, "V2 pairing did not preserve the Desktop browser-login response.");
            Require(started.GetProperty("verificationUri").GetString() == fixture.Options.ServerUrl + "/collector-pairing.html?code=ABCDEF123456",
                "Browser login did not open the current website pairing page.");
            Require(started.GetProperty("expiresAt").GetDateTimeOffset() > DateTimeOffset.UtcNow, "Pairing expiry was not returned as an ISO date.");
            NoCapabilities(started);
            Require(sessions.Load() is null && credentials.Load() is null, "Unapproved pairing created durable credentials.");
            var pending = await host.ExecuteAsync("pollWebLogin", Empty);
            Require(pending.GetProperty("status").GetString() == "pending", "Unapproved v2 401 did not remain pending.");
            Require(sessions.Load() is null && credentials.Load() is null, "Pending v2 pairing created credentials.");
            NoCapabilities(pending);
            var approved = await host.ExecuteAsync("pollWebLogin", Empty);
            AccountReady(approved, remember);
            int approvedLogins = polls;
            int approvedPairings = calls.Count(path => path == "/ingest/v2/pairings");
            var update = await host.ExecuteAsync("getUpdateAccess", Empty);
            Require(update.GetProperty("token").GetString() == "zupdate_fixture_download"
                && polls <= approvedLogins + 1 && calls.Count(path => path == "/ingest/v2/pairings") == approvedPairings,
                "An already logged-in account had to pair again or repeatedly renew its device for an update ticket.");
            AccountReady(await host.ExecuteAsync("getStatus", Empty), remember);
            Require(credentials.Load() is not null || !remember, "Remembered v2 login did not persist device credentials.");
            Require((sessions.Load() is not null) == remember, "Temporary v2 login retained a saved account session.");
            if (remember)
            {
                var saved = AgentJson.Element(sessions.Load()!);
                Require(saved.GetProperty("protocol").GetString() == "ingest-v2", "Saved v2 login has no explicit protocol marker.");
            }
            if (paused) await host.ExecuteAsync("stop", Empty);
        }
        int beforeRestart = calls.Count, sessionsBeforeRestart = polls;
        await using (var restarted = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: sessions))
        {
            var initial = await restarted.ExecuteAsync("getStatus", Empty);
            Require(initial.GetProperty("accountId").ValueKind == JsonValueKind.Null
                && initial.GetProperty("loginRestorePending").GetBoolean() == remember
                && calls.Count == beforeRestart, "Cold startup did not distinguish remembered login restoration from a temporary signed-out session.");
            NoCapabilities(initial);
            if (paused) await restarted.TickAsync();
            else await restarted.ExecuteAsync("handshake", Empty);
            var status = await restarted.ExecuteAsync("getStatus", Empty);
            if (remember)
            {
                AccountReady(status, true);
                Require(polls > sessionsBeforeRestart, "Cold remembered login trusted cached identity without v2 device revalidation.");
                int verifiedLogins = polls;
                var update = await restarted.ExecuteAsync("getUpdateAccess", Empty);
                Require(update.GetProperty("token").GetString() == "zupdate_fixture_download" && polls == verifiedLogins,
                    "Restored login required another login to download an update.");
                if (paused)
                {
                    Require(status.GetProperty("connectionState").GetString() == "paused"
                        && !status.GetProperty("captureEnabled").GetBoolean() && !status.GetProperty("captureReady").GetBoolean()
                        && status.GetProperty("sources").GetArrayLength() == 0
                        && calls.Skip(beforeRestart).Count(path => path == "/ingest/v2/sessions") == 1,
                        "Paused cold startup failed to verify its owner while leaving collection paused: "
                        + status.GetProperty("connectionState").GetString() + "; capture=" + status.GetProperty("captureEnabled")
                        + "; ready=" + status.GetProperty("captureReady") + "; routes=" + string.Join(",", calls.Skip(beforeRestart)));
                    await restarted.TickAsync();
                    var stillPaused = await restarted.ExecuteAsync("getStatus", Empty);
                    Require(polls == sessionsBeforeRestart + 1 && !stillPaused.GetProperty("captureEnabled").GetBoolean()
                        && stillPaused.GetProperty("connectionState").GetString() == "paused",
                        "A verified paused account resumed collection or repeated device login on the next tick.");
                }
            }
            else
            {
                Require(status.GetProperty("accountId").ValueKind == JsonValueKind.Null
                    && !status.GetProperty("rememberMe").GetBoolean(), "A cold restart restored a temporary account login.");
                Require(calls.Count == beforeRestart, "Cold restart reused temporary device credentials to log in automatically.");
            }
        }
        Require(calls.All(path => path.StartsWith("/ingest/v2/", StringComparison.Ordinal)), "V2 browser flow contacted a legacy endpoint.");
    }

    private static async Task ColdNetworkFailureKeepsLoginRestorePending()
    {
        using var fixture = new WebFixture();
        var sessions = new MemoryAccountSessionStore(); var credentials = new MemoryCredentials();
        bool failRestore = false; int pairings = 0, logins = 0, statuses = 0;
        using var handler = new Handler(request => {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/ingest/v2/pairings": pairings++; return Task.FromResult(Json(HttpStatusCode.Created, Pairing()));
                case "/ingest/v2/sessions":
                    logins++;
                    if (failRestore) throw new HttpRequestException("Isolated cold-login network failure.");
                    return Task.FromResult(Json(HttpStatusCode.Created, Approved()));
                case "/ingest/v2/status":
                    statuses++;
                    return Task.FromResult(Json(HttpStatusCode.OK, new { webState = new { state = "paired_idle", accountId = AccountId } }));
                default: throw new Exception("Unexpected network-recovery request: " + request.RequestUri.AbsolutePath);
            }
        });
        await using (var host = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: sessions))
        {
            await host.ExecuteAsync("beginWebLogin", Args());
            AccountReady(await host.ExecuteAsync("pollWebLogin", Empty), true);
        }
        var savedAccount = sessions.Load(); var savedDevice = credentials.Load();
        failRestore = true;
        await using var restarted = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: sessions);
        Require((await restarted.ExecuteAsync("getStatus", Empty)).GetProperty("loginRestorePending").GetBoolean(),
            "Remembered cold startup did not report pending identity verification.");
        await restarted.ExecuteAsync("handshake", Empty);
        var offline = await restarted.ExecuteAsync("getStatus", Empty);
        Require(offline.GetProperty("loginRestorePending").GetBoolean()
            && offline.GetProperty("accountId").ValueKind == JsonValueKind.Null
            && offline.GetProperty("connectionState").GetString() == "offline"
            && !offline.GetProperty("captureEnabled").GetBoolean() && statuses == 0
            && sessions.Load() == savedAccount && credentials.Load() == savedDevice,
            "A temporary cold-login network failure became logged-out state, enabled capture or changed saved ownership.");
        NoCapabilities(offline);
        failRestore = false;
        await restarted.ExecuteAsync("handshake", Empty);
        AccountReady(await restarted.ExecuteAsync("getStatus", Empty), true);
        Require(pairings == 1 && logins == 3 && statuses == 1,
            "Cold-login retry did not recover the saved device directly without another browser pairing.");
    }

    private static async Task MissingDisplayNameUsesAccountId()
    {
        using var fixture = new WebFixture();
        using var handler = new Handler(request => {
            string route = request.RequestUri!.AbsolutePath;
            Require(route.StartsWith("/ingest/v2/", StringComparison.Ordinal), "Fallback-name login called a retired endpoint.");
            return Task.FromResult(route switch {
                "/ingest/v2/pairings" => Json(HttpStatusCode.Created, Pairing()),
                "/ingest/v2/sessions" => Json(HttpStatusCode.Created, Approved(false)),
                "/ingest/v2/status" => Json(HttpStatusCode.OK, new { webState = new { state = "paired_idle" } }),
                _ => throw new Exception("Unexpected name-fallback request: " + route)
            });
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler);
        await host.ExecuteAsync("beginWebLogin", Args());
        AccountReady(await host.ExecuteAsync("pollWebLogin", Empty), true, AccountId);
    }

    private static async Task ExpiredRequestCannotCreateSession()
    {
        using var fixture = new WebFixture();
        var sessions = new MemoryAccountSessionStore(); int polls = 0;
        using var handler = new Handler(request => {
            Require(request.RequestUri!.AbsolutePath == "/ingest/v2/pairings", "Expired pairing sent a session request.");
            polls++;
            return Task.FromResult(Json(HttpStatusCode.Created, Pairing(expires: DateTimeOffset.UtcNow.AddMilliseconds(200))));
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler, accountSessionStore: sessions);
        var started = await host.ExecuteAsync("beginWebLogin", Args());
        var remaining = started.GetProperty("expiresAt").GetDateTimeOffset() - DateTimeOffset.UtcNow;
        await Task.Delay(remaining > TimeSpan.Zero ? remaining + TimeSpan.FromMilliseconds(25) : TimeSpan.FromMilliseconds(25));
        var expired = await host.ExecuteAsync("pollWebLogin", Empty);
        Require(expired.GetProperty("status").GetString() == "expired" && polls == 1 && sessions.Load() is null,
            "Expired v2 browser request created or polled an account session.");
    }

    private static async Task CancelledRequestCannotPoll()
    {
        using var fixture = new WebFixture(); int requests = 0;
        using var handler = new Handler(request => {
            requests++;
            Require(request.RequestUri!.AbsolutePath == "/ingest/v2/pairings", "Cancelled request retained its device poll capability.");
            return Task.FromResult(Json(HttpStatusCode.Created, Pairing()));
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler);
        await host.ExecuteAsync("beginWebLogin", Args());
        await host.ExecuteAsync("cancelWebLogin", AgentJson.Element(new { authorizationId = PairingId }));
        await Rejects(() => host.ExecuteAsync("pollWebLogin", Empty));
        Require(requests == 1, "Cancelled pairing contacted the server again.");
    }

    private static async Task DelayedApprovalCannotDefeatCancellation()
    {
        using var fixture = new WebFixture();
        var sessions = new MemoryAccountSessionStore(); var credentials = new MemoryCredentials();
        var pollStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releasePoll = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        const string nextId = "c770ed92-8ba1-4ac7-b1ad-632d6bfb5443";
        int creates = 0, polls = 0; var calls = new List<string>();
        using var handler = new Handler(async request => {
            Route(request, calls);
            if (request.RequestUri!.AbsolutePath == "/ingest/v2/pairings")
                return Json(HttpStatusCode.Created, Pairing(++creates == 1 ? PairingId : nextId));
            Require(request.RequestUri.AbsolutePath == "/ingest/v2/sessions", "Cancelled response started another network operation.");
            if (++polls > 1) return Json(HttpStatusCode.Unauthorized, new { error = "invalid_device" });
            pollStarted.SetResult(); await releasePoll.Task;
            return Json(HttpStatusCode.Created, Approved());
        });
        await using var host = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: sessions);
        await host.ExecuteAsync("beginWebLogin", Args());
        var pendingPoll = host.ExecuteAsync("pollWebLogin", Empty);
        try
        {
            await pollStarted.Task.WaitAsync(TimeSpan.FromSeconds(3));
            await host.ExecuteAsync("cancelWebLogin", AgentJson.Element(new { authorizationId = PairingId })).WaitAsync(TimeSpan.FromSeconds(3));
        }
        finally { releasePoll.TrySetResult(); }
        var cancelled = await pendingPoll.WaitAsync(TimeSpan.FromSeconds(3));
        Require(cancelled.GetProperty("status").GetString() == "cancelled" && sessions.Load() is null && credentials.Load() is null,
            "A delayed approved pairing stored credentials after cancellation.");
        Require((await host.ExecuteAsync("getStatus", Empty)).GetProperty("accountId").ValueKind == JsonValueKind.Null,
            "A cancelled approved response logged in the Desktop.");
        await host.ExecuteAsync("beginWebLogin", Args());
        await host.ExecuteAsync("cancelWebLogin", AgentJson.Element(new { authorizationId = PairingId }));
        var stillPending = await host.ExecuteAsync("pollWebLogin", Empty);
        Require(stillPending.GetProperty("status").GetString() == "pending", "An old cancel cleared the replacement browser login.");
    }

    private static async Task ColdWrongOwnerCannotRecoverIntoAnotherAccount()
    {
        using var fixture = new WebFixture();
        var sessions = new MemoryAccountSessionStore();
        var saved = new AccountSessionCredential("saved-original-account-session", AccountId, AccountName,
            fixture.Options.ServerUrl, AgentHost.PrivacyVersion) { Protocol = "ingest-v2" };
        sessions.Save(saved);
        var device = new DeviceCredential(DeviceToken, PairingId, "ingest-v2", "ingest-v2-semantic-v1");
        var credentials = new MemoryCredentials(device);
        using (var seed = new SpoolStore(fixture.Options))
        {
            seed.SetSetting("serverUrl", fixture.Options.ServerUrl);
            seed.SetSetting("nativeMode", "true"); seed.SetSetting("nativeAccountId", AccountId);
            seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
            seed.SetSetting("nativePrivacyServer", fixture.Options.ServerUrl);
        }
        int logins = 0, otherRequests = 0;
        using var handler = new Handler(request => {
            if (request.RequestUri!.AbsolutePath == "/ingest/v2/sessions")
            {
                logins++;
                return Task.FromResult(Json(HttpStatusCode.Created, new { sessionToken = "another-account-session",
                    accountId = "another-account", deviceId = DeviceId,
                    expiresAt = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeMilliseconds() }));
            }
            otherRequests++;
            return Task.FromResult(Json(HttpStatusCode.OK, new { ack = 0,
                webState = new { state = "in_room", accountId = "another-account" },
                context = new { roomId = "another-account-room", roomRound = 1 } }));
        });
        await using var host = new AgentHost(fixture.Options, credentials, handler, accountSessionStore: sessions);
        var initial = await host.ExecuteAsync("getStatus", Empty);
        Require(initial.GetProperty("accountId").ValueKind == JsonValueKind.Null
            && initial.GetProperty("loginRestorePending").GetBoolean(),
            "Cold v2 startup trusted the saved account without device verification.");
        for (int i = 0; i < 3; i++)
        {
            await host.ExecuteAsync("handshake", Empty);
            await host.TickAsync();
            var status = await host.ExecuteAsync("getStatus", Empty);
            Require(status.GetProperty("accountId").ValueKind == JsonValueKind.Null
                && !status.GetProperty("loginRestorePending").GetBoolean()
                && !status.GetProperty("captureEnabled").GetBoolean() && !status.GetProperty("captureReady").GetBoolean()
                && status.GetProperty("connectionState").GetString() == "authorization_required",
                "A later tick promoted the wrong device owner into an authenticated workspace or capture.");
        }
        Require(logins == 1 && otherRequests == 0, "A wrong-owner session performed room lookup, capture creation or upload after rejection.");
        Require(sessions.Load() == saved && credentials.Load() == device,
            "Wrong-owner cold verification rewrote the original account or device credentials.");
    }

    private static async Task ExpiredSessionRevalidatesDeviceWithoutBrowserPairing()
    {
        using var fixture = new WebFixture();
        int pairings = 0, logins = 0, statuses = 0; var routes = new List<string>();
        using var handler = new Handler(async request => {
            Route(request, routes);
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/ingest/v2/pairings": pairings++; return Json(HttpStatusCode.Created, Pairing());
                case "/ingest/v2/sessions": await ValidateLoginBody(request); logins++; return Json(HttpStatusCode.Created, Approved());
                case "/ingest/v2/status":
                    if (++statuses == 1) return Json(HttpStatusCode.Unauthorized, new { error = "invalid_session" });
                    return Json(HttpStatusCode.OK, new { webState = new { state = "in_room", accountId = AccountId },
                        context = new { roomId = "restored-v2-room", roomRound = 1 } });
                default: throw new Exception("Expired-session recovery attempted an unrelated endpoint.");
            }
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler);
        await host.ExecuteAsync("beginWebLogin", Args()); await host.ExecuteAsync("pollWebLogin", Empty);
        await host.ExecuteAsync("handshake", Empty);
        var expired = await host.ExecuteAsync("getStatus", Empty);
        Require(!expired.GetProperty("captureEnabled").GetBoolean() && !expired.GetProperty("ingestV2SessionReady").GetBoolean()
            && expired.GetProperty("connectionState").GetString() != "authorization_required",
            "Short-lived session expiry required browser login or retained its rejected bearer.");
        await host.ExecuteAsync("handshake", Empty);
        var recovered = await host.ExecuteAsync("getStatus", Empty); AccountReady(recovered, true);
        Require(pairings == 1 && logins == 3 && statuses == 2 && recovered.GetProperty("roomId").GetString() == "restored-v2-room"
            && recovered.GetProperty("connectionState").GetString() == "waiting_game" && recovered.GetProperty("captureEnabled").GetBoolean(),
            "Session expiry did not revalidate the same device owner and restore its room without a new pairing.");
    }

    private sealed class WebFixture : IDisposable
    {
        private readonly string directory = Path.Combine(Environment.GetEnvironmentVariable("ZOO_WORK_ROOT")
            ?? "C:/Users/pinky/Documents/ChatGPT/zoo-work", "tests", "ingest-v2-web-login", Guid.NewGuid().ToString("N"));
        public AgentOptions Options => new() { DataDirectory = directory, LogDirectory = directory,
            PollInterval = TimeSpan.FromMilliseconds(20), PersistSemanticJournal = true };
        public WebFixture() => Directory.CreateDirectory(directory);
        public void Dispose() { try { Directory.Delete(directory, true); } catch (IOException) { } }
    }
}
