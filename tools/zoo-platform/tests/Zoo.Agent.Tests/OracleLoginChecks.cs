using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class OracleLoginChecks
{
    public static async Task VerificationDoesNotCreateSession()
    {
        foreach (var (status, code) in new[] { ((HttpStatusCode)428, "ORACLE_REQUIRED"), (HttpStatusCode.TooManyRequests, "ORACLE_COOLDOWN") })
        {
            using var fixture = new Fixture();
            var sessions = new MemoryAccountSessionStore();
            int requests = 0;
            using var handler = new Handler(request =>
            {
                requests++;
                if (!request.RequestUri!.AbsolutePath.EndsWith("/sessions/login", StringComparison.Ordinal))
                    throw new Exception("A rejected login must not proceed to handshake or upload.");
                return Task.FromResult(new HttpResponseMessage(status) {
                    Content = new StringContent(JsonSerializer.Serialize(new { code, error = "untrusted details", retryAfter = 600,
                        oracle = new { native = true, level = 2, webLoginUrl = "/auth", pairingUrl = "/collector-pairing.html" } }), Encoding.UTF8, "application/json") });
            });
            using var api = new CollectorApi(fixture.Options.ServerUrl, handler);
            HttpRequestException? rejected = null;
            try { await api.LoginAsync(new { name = "本机#1000", password = "private-password" }, default); }
            catch (HttpRequestException error) { rejected = error; }
            if (rejected is null || rejected.StatusCode != status || !Equals(rejected.Data["platformCode"], code)
                || !Equals(rejected.Data["retryAfter"], 600)) throw new Exception("Oracle response lost its HTTP status or machine-readable reason.");
            if (!rejected.Message.Contains("网站") || !rejected.Message.Contains("网页验证并登录") || !rejected.Message.Contains("本地待同步记录已保留")
                || rejected.Message.Contains("untrusted details") || rejected.Message.Contains("webLoginUrl"))
                throw new Exception("Oracle login did not provide clear website verification and pairing instructions.");
            if (sessions.Load() is not null || requests != 1)
                throw new Exception("Oracle rejection created a session, authorized reads, or retried credentials.");
        }
        foreach (bool remember in new[] { true, false }) await BrowserApproval(remember);
        await CancellationAndExpiry();
        await PrivacyAndForeignOrigin();
        await RetryableFailures();
        await DelayedApprovalCannotDefeatCancellation();
    }

    private static HttpResponseMessage Json(HttpStatusCode status, object value) => new(status) {
        Content = new StringContent(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json") };
    private static JsonElement Args(bool remember = true) => AgentJson.Element(new { name = "本机#1000", password = "private-password",
        privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion, rememberMe = remember });
    private const string AuthorizationId = "541f4949-de75-4071-a72c-02c0170ff10e";
    private static object Pending() => new { authorizationId = AuthorizationId, pollToken = "private-poll-capability",
        verificationUri = "http://127.0.0.1:4180/companion-authorize.html?code=ABCD1234", expiresAt = DateTimeOffset.UtcNow.AddMinutes(5) };
    private static object Approved() => new { status = "approved", sessionToken = "zsession_browser-approved", account = new { id = "web-account", name = "本机#1000" },
        privacyVersion = AgentHost.PrivacyVersion, serverRecoveryEpoch = "web-login-test" };

    private static async Task BrowserApproval(bool remember)
    {
        using var fixture = new Fixture();
        var sessions = new MemoryAccountSessionStore(); int logins = 0, polls = 0, handshakes = 0;
        using var handler = new Handler(async request => {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/sessions/login")) { logins++; return Json((HttpStatusCode)428, new { code = "ORACLE_REQUIRED" }); }
            if (route.EndsWith("/authorizations")) {
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                if (body.RootElement.TryGetProperty("password", out _) || body.RootElement.GetProperty("privacyVersion").GetString() != AgentHost.PrivacyVersion)
                    throw new Exception("Browser authorization forwarded a password or lost consent version.");
                return Json(HttpStatusCode.Created, Pending());
            }
            if (route.EndsWith("/authorizations/" + AuthorizationId + "/token")) {
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                if (body.RootElement.GetProperty("pollToken").GetString() != "private-poll-capability") throw new Exception("Polling lost its private capability.");
                return ++polls == 1 ? Json(HttpStatusCode.Accepted, new { status = "pending" }) : Json(HttpStatusCode.OK, Approved());
            }
            if (route.EndsWith("/sessions/handshake")) {
                handshakes++;
                if (request.Headers.Authorization?.Parameter != "zsession_browser-approved") throw new Exception("Browser session was not used for native handshake.");
                return Json(HttpStatusCode.OK, new { status = "waiting_room", accountId = "web-account", accountName = "本机#1000" });
            }
            throw new Exception("Unexpected browser login request: " + route);
        });
        await using (var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler, accountSessionStore: sessions)) {
            var started = await host.ExecuteAsync("login", Args(remember));
            if (started.GetProperty("status").GetString() != "web_authorization_required" || started.TryGetProperty("pollToken", out _)
                || started.TryGetProperty("sessionToken", out _) || sessions.Load() is not null || logins != 1 || handshakes != 0)
                throw new Exception("A gated password login did not safely start browser approval.");
            var pending = await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
            if (pending.GetProperty("status").GetString() != "pending" || sessions.Load() is not null || handshakes != 0)
                throw new Exception("Pending approval created native credentials or started a handshake.");
            var ready = await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
            if (ready.GetProperty("accountId").GetString() != "web-account" || handshakes != 1 || logins != 1
                || ready.GetProperty("rememberMe").GetBoolean() != remember || ready.GetProperty("captureEnabled").GetBoolean()
                || (sessions.Load() is not null) != remember)
                throw new Exception("Browser approval lost native session, remember-me, room or capture safety semantics.");
        }
        await using var restarted = new AgentHost(fixture.Options, new MemoryCredentials(), handler, accountSessionStore: sessions);
        var restored = await restarted.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        if ((restored.GetProperty("accountId").ValueKind == JsonValueKind.String) != remember)
            throw new Exception("Browser login did not preserve remembered versus temporary session behavior.");
    }

    private static async Task CancellationAndExpiry()
    {
        using var fixture = new Fixture(); var sessions = new MemoryAccountSessionStore(); int polls = 0;
        using var handler = new Handler(request => {
            if (request.RequestUri!.AbsolutePath.EndsWith("/authorizations")) return Task.FromResult(Json(HttpStatusCode.Created, Pending()));
            polls++; return Task.FromResult(Json(HttpStatusCode.Gone, new { status = "expired" }));
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler, accountSessionStore: sessions);
        await host.ExecuteAsync("beginWebLogin", Args());
        await host.ExecuteAsync("cancelWebLogin", AgentJson.Element(new { authorizationId = AuthorizationId }));
        try { await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { })); throw new Exception("Cancelled authorization remained pollable."); }
        catch (InvalidOperationException) { }
        if (polls != 0) throw new Exception("Cancellation sent the discarded poll capability.");
        await host.ExecuteAsync("beginWebLogin", Args());
        var expired = await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
        if (expired.GetProperty("status").GetString() != "expired" || sessions.Load() is not null) throw new Exception("Expired authorization created an account session.");
    }

    private static async Task PrivacyAndForeignOrigin()
    {
        using var fixture = new Fixture(); int requests = 0;
        using var handler = new Handler(request => {
            requests++; return Task.FromResult(Json(HttpStatusCode.Created, new { authorizationId = AuthorizationId, pollToken = "private-poll-capability",
                verificationUri = "https://foreign.invalid/companion-authorize.html", expiresAt = DateTimeOffset.UtcNow.AddMinutes(5) }));
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler);
        try { await host.ExecuteAsync("beginWebLogin", AgentJson.Element(new { })); throw new Exception("Missing consent was accepted."); }
        catch (InvalidOperationException) { }
        if (requests != 0) throw new Exception("Browser login contacted the server before privacy consent.");
        try { await host.ExecuteAsync("beginWebLogin", Args()); throw new Exception("Foreign browser authorization URL was accepted."); }
        catch (InvalidDataException) { }
    }

    private sealed class RetrySessionStore : IAccountSessionStore
    {
        private AccountSessionCredential? saved;
        internal int Saves;
        public AccountSessionCredential? Load() => saved;
        public void Save(AccountSessionCredential session) { if (++Saves == 1) throw new IOException("untrusted private storage details"); saved = session; }
        public void Clear() => saved = null;
    }

    private static async Task RetryableFailures()
    {
        using var fixture = new Fixture(); var sessions = new RetrySessionStore(); int polls = 0, handshakes = 0;
        using var handler = new Handler(request => {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/authorizations")) return Task.FromResult(Json(HttpStatusCode.Created, Pending()));
            if (route.EndsWith("/token")) {
                if (++polls == 1) {
                    var limited = Json(HttpStatusCode.TooManyRequests, new { code = "native_authorization_rate_limit", error = "untrusted private rate details" });
                    limited.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromSeconds(17));
                    return Task.FromResult(limited);
                }
                return Task.FromResult(Json(HttpStatusCode.OK, Approved()));
            }
            handshakes++; return Task.FromResult(Json(HttpStatusCode.OK, new { status = "waiting_room", accountId = "web-account", accountName = "本机#1000" }));
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler, accountSessionStore: sessions);
        await host.ExecuteAsync("beginWebLogin", Args());
        var rate = await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
        if (rate.GetProperty("status").GetString() != "retry" || rate.GetProperty("retryAfterSeconds").GetInt32() != 17 || handshakes != 0)
            throw new Exception("Retry-After was lost or transient polling created a session.");
        var disk = await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
        if (disk.GetProperty("status").GetString() != "retry" || sessions.Load() is not null || handshakes != 0 || disk.GetRawText().Contains("untrusted"))
            throw new Exception("Credential save failure discarded authorization or leaked private error details.");
        var ready = await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
        if (ready.GetProperty("accountId").GetString() != "web-account" || sessions.Saves != 2 || handshakes != 1 || polls != 3)
            throw new Exception("The same approved authorization could not recover from rate limiting and a failed credential save.");
    }

    private static async Task DelayedApprovalCannotDefeatCancellation()
    {
        using var fixture = new Fixture(); var sessions = new MemoryAccountSessionStore();
        var pollStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releasePoll = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        int creates = 0, handshakes = 0;
        const string laterId = "541f4949-de75-4071-a72c-02c0170ff10f";
        using var handler = new Handler(async request => {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/authorizations")) {
                if (++creates == 1) return Json(HttpStatusCode.Created, Pending());
                return Json(HttpStatusCode.Created, new { authorizationId = laterId, pollToken = "second-private-poll-capability",
                    verificationUri = "http://127.0.0.1:4180/companion-authorize.html?code=EFGH1234", expiresAt = DateTimeOffset.UtcNow.AddMinutes(5) });
            }
            if (route.Contains("/" + AuthorizationId + "/token")) {
                pollStarted.SetResult(); await releasePoll.Task;
                return Json(HttpStatusCode.OK, Approved());
            }
            if (route.Contains("/" + laterId + "/token")) return Json(HttpStatusCode.Accepted, new { status = "pending" });
            handshakes++; throw new Exception("Cancelled approval must never start a native handshake.");
        });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(), handler, accountSessionStore: sessions);
        await host.ExecuteAsync("beginWebLogin", Args());
        var poll = host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
        await pollStarted.Task.WaitAsync(TimeSpan.FromSeconds(2));
        await host.ExecuteAsync("cancelWebLogin", AgentJson.Element(new { authorizationId = AuthorizationId })).WaitAsync(TimeSpan.FromSeconds(2));
        releasePoll.SetResult();
        var cancelled = await poll;
        if (cancelled.GetProperty("status").GetString() != "cancelled" || sessions.Load() is not null || handshakes != 0)
            throw new Exception("A delayed approved response stored credentials after local cancellation.");
        await host.ExecuteAsync("beginWebLogin", Args());
        await host.ExecuteAsync("cancelWebLogin", AgentJson.Element(new { authorizationId = AuthorizationId }));
        var later = await host.ExecuteAsync("pollWebLogin", AgentJson.Element(new { }));
        if (later.GetProperty("status").GetString() != "pending") throw new Exception("An old cancel cleared a newer browser authorization.");
    }
}
