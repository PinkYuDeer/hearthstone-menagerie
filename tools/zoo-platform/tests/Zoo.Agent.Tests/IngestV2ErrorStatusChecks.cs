using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class IngestV2ErrorStatusChecks
{
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static readonly DeviceCredential Auth = new("error-device", "error-capture", "epoch", "profile");
    private static T Field<T>(AgentHost host, string name) => (T)typeof(AgentHost)
        .GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(host)!;
    private static void Set(AgentHost host, string name, object value) => typeof(AgentHost)
        .GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(host, value);
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static HttpResponseMessage Json(object body, HttpStatusCode status = HttpStatusCode.OK) => new(status)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };

    public static async Task UploadErrorsSurviveHandshakeAndClearWithoutLosingCommitErrors()
    {
        using var fixture = new Fixture();
        string path = fixture.PowerFile("");
        var options = fixture.Options with { FixtureInput = path };
        using (var seed = new SpoolStore(options))
        {
            seed.BindCapture(Auth);
            seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
            seed.SetSetting("nativePrivacyServer", options.ServerUrl);
        }
        var accounts = new MemoryAccountSessionStore();
        accounts.Save(new("account-session", "error-account", "fixture#1000", options.ServerUrl, AgentHost.PrivacyVersion));
        bool failUpload = true; int handshakes = 0, frames = 0;
        using var handler = new Handler(request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/handshake", StringComparison.Ordinal))
            {
                handshakes++;
                return Task.FromResult(Json(new { status = "ready", accountId = "error-account", binding = new {
                    deviceToken = Auth.DeviceToken, captureId = Auth.CaptureId, roomId = "error-room", playerId = "error-seat",
                    profileDigest = Auth.ProfileDigest, serverRecoveryEpoch = Auth.ServerRecoveryEpoch } }));
            }
            if (route.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json(new { sessionToken = "ingest-session" }));
            if (route.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json(new { captureId = Auth.CaptureId, ack = 0 }));
            if (route.EndsWith("/status", StringComparison.Ordinal)) return Task.FromResult(Json(new { webState = new { state = "in_room" } }));
            Require(route.EndsWith("/frames", StringComparison.Ordinal), "Unexpected endpoint " + route);
            frames++;
            return Task.FromResult(failUpload ? Json(new { error = "request_rejected" }, HttpStatusCode.ServiceUnavailable)
                : Json(new { ack = 1 }));
        });
        await using var host = new AgentHost(options, new MemoryCredentials(Auth), handler, accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        var semantic = Field<LocalSemanticCollector>(host, "collector");
        // Keep input and game eligibility independent of this transport/status check.
        Set(host, "collector", new IdleCollector());
        var worker = new IngestV2UploadWorker(store, Field<IngestV2Session>(host, "ingestV2Session"), () => Auth,
            () => IngestV2CaptureGate.Decide("in_room", true, true), requireServerState: true);
        Set(host, "ingestV2Uploader", worker);
        store.CommitSemantic(null, null, [], [new CollectorEvent("error-status-event", 1, "round_changed", "error-game", 1,
            "recruit", DateTimeOffset.UtcNow, null, "error-source", 1, false, new { round = 1 })]);
        await host.TickAsync();
        var failed = await host.ExecuteAsync("getStatus", Empty);
        string uploadError = worker.LastError ?? throw new Exception("Fixture upload did not fail.");
        Require(frames == 1 && failed.GetProperty("uploadState").GetString() == "error"
            && failed.GetProperty("lastError").GetString() == uploadError && store.PendingSemantic().Count == 1,
            "A failed upload lost its cause or durable queue in AgentHost status.");

        await host.ExecuteAsync("handshake", Empty);
        var handshaken = await host.ExecuteAsync("getStatus", Empty);
        Require(handshakes == 2 && Field<string?>(host, "lastError") is null
            && handshaken.GetProperty("uploadState").GetString() == "error"
            && handshaken.GetProperty("lastError").GetString() == uploadError,
            "A successful native handshake concealed the outstanding upload error.");

        // Paused capture still drains its durable queue. Fail once more while
        // paused so neither a handshake nor a collector tick can clear a
        // cached copy of the worker error before successful delivery.
        await host.ExecuteAsync("stop", Empty);
        ReadyRetry(store);
        await host.TickAsync();
        Require(frames == 2 && handshakes == 2 && worker.LastError is not null,
            "Paused capture did not retry its retained upload queue.");
        failUpload = false;
        ReadyRetry(store);
        await host.TickAsync();
        var recovered = await host.ExecuteAsync("getStatus", Empty);
        Require(frames == 3 && handshakes == 2 && store.IsDrained
            && recovered.GetProperty("uploadState").GetString() == "idle"
            && recovered.GetProperty("lastError").ValueKind == JsonValueKind.Null,
            "Successful delivery left a cached upload error in AgentHost status.");

        // Retain the actual collector's pending-commit state while a separate upload fails and recovers.
        Set(host, "collector", semantic);
        bool failCommit = true;
        const string commitError = "fixture local storage is full";
        Action commit = () => { if (failCommit) throw new SpoolCapacityException(commitError); };
        try
        {
            typeof(LocalSemanticCollector).GetMethod("CommitOrHold", BindingFlags.Instance | BindingFlags.NonPublic)!
                .Invoke(semantic, [commit, Array.Empty<CollectorEvent>(), Array.Empty<SemanticJournalEntry>(), null, null]);
            throw new Exception("Fixture commit did not pause.");
        }
        catch (TargetInvocationException error) when (error.InnerException is SpoolCapacityException) { }
        // An independent status failure occurs before reading/claiming any observations.
        using var unavailable = new Handler(_ => Task.FromResult(Json(new { error = "request_rejected" }, HttpStatusCode.ServiceUnavailable)));
        using var failedClient = new IngestV2Client(options.ServerUrl, unavailable);
        using var failedSession = new IngestV2Session(failedClient, Auth.DeviceToken);
        var commitWorker = new IngestV2UploadWorker(store, failedSession, () => Auth);
        Set(host, "ingestV2Uploader", commitWorker);
        await host.TickAsync();
        var both = await host.ExecuteAsync("getStatus", Empty);
        string message = both.GetProperty("lastError").GetString() ?? "";
        Require(semantic.HasPendingCommit && message.Contains(commitError, StringComparison.Ordinal)
            && message.Contains(commitWorker.LastError!, StringComparison.Ordinal)
            && both.GetProperty("uploadState").GetString() == "error",
            "Concurrent upload failure hid the pending local commit error.");
        Set(host, "ingestV2Uploader", worker);
        await host.TickAsync();
        var localOnly = await host.ExecuteAsync("getStatus", Empty);
        Require(localOnly.GetProperty("uploadState").GetString() != "error"
            && localOnly.GetProperty("lastError").GetString()!.Contains(commitError, StringComparison.Ordinal)
            && !localOnly.GetProperty("lastError").GetString()!.Contains(uploadError, StringComparison.Ordinal),
            "Upload recovery removed an independent local commit error or retained the old upload error.");
        failCommit = false;
        await host.TickAsync();
        Require(!semantic.HasPendingCommit && (await host.ExecuteAsync("getStatus", Empty)).GetProperty("lastError").ValueKind == JsonValueKind.Null,
            "Local commit recovery did not clear its own error.");
    }

    public static async Task HealthyIdleHeartbeatClearsOnlyCompletedDeliveryErrors()
    {
        foreach (string branch in new[] { "gate_closed", "no_rows", "outside_room" })
        foreach (string pending in new[] { "none", "retry", "archive" })
        {
            using var fixture = new Fixture();
            using var store = new SpoolStore(fixture.Options);
            store.BindCapture(Auth);
            if (pending == "retry")
            {
                store.CommitSemantic(null, null, [], [new CollectorEvent("delayed-retry", 1, "round_changed", "error-game", 1,
                    "recruit", DateTimeOffset.UtcNow, null, "error-source", 1, false, new { round = 1 })]);
                store.RetryObservations(store.NextObservations(semanticOnly: true), DateTimeOffset.UtcNow.AddHours(1));
                Require(store.NextObservations(semanticOnly: true).Length == 0 && store.PendingSemantic().Count == 1,
                    "The retry fixture did not retain a durable observation in backoff.");
            }
            bool failStatus = true; int statuses = 0;
            using var handler = new Handler(request =>
            {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json(new { sessionToken = "ingest-session" }));
                if (route.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json(new { captureId = Auth.CaptureId, ack = 0 }));
                Require(route.EndsWith("/status", StringComparison.Ordinal), "Idle recovery attempted an evidence or archive post.");
                statuses++;
                return Task.FromResult(failStatus ? Json(new { error = "fixture outage" }, HttpStatusCode.ServiceUnavailable)
                    : Json(new { webState = new { state = branch == "outside_room" ? "paired_idle" : "in_room" } }));
            });
            using var client = new IngestV2Client(fixture.Options.ServerUrl, handler);
            using var session = new IngestV2Session(client, Auth.DeviceToken);
            var worker = new IngestV2UploadWorker(store, session, () => Auth,
                () => IngestV2CaptureGate.Decide("in_room", branch != "gate_closed", true), requireServerState: true);
            if (pending == "archive") worker.EnqueueArchive(new GameArchiveBoundary("pending-source", "source-epoch", "error-game", 0, 1, DateTimeOffset.UtcNow));
            Require(!await worker.TickAsync() && worker.LastError is not null,
                "The idle heartbeat fixture did not expose its transport failure.");
            string error = worker.LastError!;
            failStatus = false;
            Require(!await worker.TickAsync() && statuses == 2,
                "Idle recovery did not complete the real status heartbeat.");
            Require(pending == "none" ? worker.LastError is null : worker.LastError == error,
                "Healthy " + branch + " heartbeat mishandled the " + pending + " delivery error.");
            Require(store.PendingSemantic().Count == (pending == "retry" ? 1 : 0),
                "Idle recovery changed the retained delivery queue.");
        }
    }

    private static void ReadyRetry(SpoolStore store) => store.RetryObservations(
        store.NextObservations(semanticOnly: true, now: DateTimeOffset.MaxValue), DateTimeOffset.MinValue);
    private sealed class IdleCollector : ILocalCollector
    { public void Tick(string? directory) { } public void Stop() { } public void Dispose() { } }
}
