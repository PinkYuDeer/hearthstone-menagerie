using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class IngestV2UploadChecks
{
    public static async Task ServerWebStateFailsClosed()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("state-device", "state-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth); Add(store, 1, "round_changed");
        using var handler = new Handler(request =>
        {
            string body = request.RequestUri!.AbsolutePath.EndsWith("/sessions", StringComparison.Ordinal) ? "{\"sessionToken\":\"s\"}"
                : request.RequestUri.AbsolutePath.EndsWith("/captures", StringComparison.Ordinal) ? "{\"captureId\":\"state-capture\",\"ack\":0}" : "{\"webState\":{\"state\":\"paired_idle\"}}";
            return Task.FromResult(Json(body));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth,
            () => IngestV2CaptureGate.Decide("in_room", true, false), true);
        if (await worker.TickAsync() || store.NextSemanticObservation() is null || worker.LastError is null)
            throw new Exception("stale/non-room server state was not fail-closed");
    }

    public static async Task CaptureGateStopsIdleAndBackfillsOnEntry()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("gate-device", "gate-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth); Add(store, 1, "round_changed");
        int calls = 0; var decision = IngestV2CaptureGate.Decide("paired_idle", true, false);
        using var handler = new Handler(request => { calls++; string body = request.RequestUri!.AbsolutePath.EndsWith("/sessions", StringComparison.Ordinal) ? "{\"sessionToken\":\"s\"}" : request.RequestUri.AbsolutePath.EndsWith("/captures", StringComparison.Ordinal) ? "{\"captureId\":\"gate-capture\",\"ack\":0}" : "{\"ack\":1}"; return Task.FromResult(Json(body)); });
        using var client = new IngestV2Client("https://example.test", handler);
        var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth, () => decision);
        if (await worker.TickAsync() || calls != 0) throw new Exception("v2 gate uploaded while outside room");
        decision = IngestV2CaptureGate.Decide("in_room", false, false);
        if (await worker.TickAsync() || calls != 0) throw new Exception("v2 gate uploaded while waiting for game");
        decision = IngestV2CaptureGate.Decide("in_room", true, false);
        if (!await worker.TickAsync() || calls == 0 || !store.IsDrained) throw new Exception("v2 gate did not backfill on room/game entry");
        Add(store, 2, "round_changed"); int beforeLeave = calls;
        decision = IngestV2CaptureGate.Decide("paired_idle", true, true);
        if (await worker.TickAsync() || calls != beforeLeave || !store.NextSemanticObservation()!.Metadata.Payload.GetProperty("event").GetProperty("kind").GetString()!.Equals("round_changed", StringComparison.Ordinal))
            throw new Exception("v2 gate uploaded after leaving the room");
    }

    public static async Task HostExposesOptInV2State()
    {
        using var fixture = new Fixture();
        var paths = new List<string>();
        using var handler = new Handler(request => { paths.Add(request.RequestUri!.AbsolutePath); return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}", Encoding.UTF8, "application/json") }); });
        await using var host = new AgentHost(fixture.Options with { UseIngestV2 = true }, new MemoryCredentials(new DeviceCredential("device", "capture", "epoch", "profile")), handler, logLocator: () => null);
        var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        if (!status.GetProperty("ingestV2Enabled").GetBoolean() || status.GetProperty("ingestV2SessionReady").GetBoolean())
            throw new Exception("AgentHost did not preserve explicit v2 opt-in state");
        await host.TickAsync();
        if (paths.Any(path => path.Contains("/tasks", StringComparison.Ordinal))) throw new Exception("v2 mode still polled legacy capturePlan tasks");
        if (paths.Any(path => path.Contains("/observations", StringComparison.Ordinal)
            || path.Contains("/frames", StringComparison.Ordinal)
            || path.Contains("/events", StringComparison.Ordinal)))
            throw new Exception("v2 mode still used a legacy upload endpoint");
    }

    public static async Task UploadsLegalFrameAndResumesAfterRestart()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("v2-device", "v2-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options);
        store.BindCapture(auth);
        Add(store, 1, "round_changed");
        var frames = new List<JsonElement>(); var captureAck = 0L;
        using var handler = new Handler(request =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json("{\"sessionToken\":\"session\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json("{\"captureId\":\"v2-capture\",\"ack\":" + captureAck + "}"));
            using var doc = JsonDocument.Parse(request.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            frames.Add(doc.RootElement.Clone()); captureAck = doc.RootElement.GetProperty("lastSeq").GetInt64();
            return Task.FromResult(Json("{\"ack\":" + captureAck + "}"));
        });
        using (var client = new IngestV2Client("https://example.test", handler))
        {
            var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth);
            if (!await worker.TickAsync() || frames.Count != 1) throw new Exception("v2 worker did not upload first event");
        }
        var frame = frames[0];
        var eventValue = frame.GetProperty("events")[0];
        if (frame.GetProperty("schema").GetInt32() != 2 || frame.GetProperty("firstSeq").GetInt64() != 1 || eventValue.GetProperty("kind").GetString() != "round_changed"
            || eventValue.GetProperty("visibility").GetString() != "public" || eventValue.GetProperty("evidence").GetProperty("eventId").GetString() != "v2-capture:1")
            throw new Exception("v2 frame did not contain a legal mapped event");
        Add(store, 2, "round_changed");
        using var restartedClient = new IngestV2Client("https://example.test", handler);
        var restarted = new IngestV2UploadWorker(store, new IngestV2Session(restartedClient, auth.DeviceToken), () => auth);
        if (!await restarted.TickAsync() || frames.Count != 2 || frames[1].GetProperty("firstSeq").GetInt64() != 2) throw new Exception("v2 restart did not resume at capture ack+1");
        if (!store.IsDrained) throw new Exception("v2 worker did not reclaim accepted observations");
    }

    public static async Task UploadsQueuedArchiveAfterSemanticDrain()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("archive-device", "archive-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth);
        string source = fixture.PowerFile("CREATE_GAME|game-archive|GAME_END");
        var boundary = new GameArchiveBoundary(source, "source-archive", "game-archive", 0, new FileInfo(source).Length, DateTimeOffset.UtcNow);
        var paths = new List<string>();
        using var handler = new Handler(request =>
        {
            paths.Add(request.RequestUri!.AbsolutePath);
            string path = request.RequestUri.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json("{\"sessionToken\":\"archive-session\",\"accountId\":\"account-archive\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json("{\"captureId\":\"archive-capture\",\"ack\":0,\"gameUuid\":\"game-archive\",\"context\":{\"roomId\":\"room-archive\",\"roomRound\":2},\"archive\":{\"enabled\":true}}"));
            if (path == "/ingest/v2/archives") return Task.FromResult(Json("{\"uploadId\":\"archive-upload\",\"nextOffset\":0}"));
            if (path.EndsWith("/complete", StringComparison.Ordinal)) return Task.FromResult(Json("{\"archiveId\":\"archive-upload\",\"state\":\"complete\"}"));
            return Task.FromResult(Json("{\"nextOffset\":0}"));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var coordinator = new GameArchiveCoordinator(Path.Combine(fixture.Directory, "archives"), new GameArchiveUploader(client, "archive-session"));
        var session = new IngestV2Session(client, auth.DeviceToken);
        var worker = new IngestV2UploadWorker(store, session, () => auth, archiveCoordinator: coordinator);
        worker.EnqueueArchive(boundary);
        if (!await worker.TickAsync() || !paths.Contains("/ingest/v2/archives/archive-upload/chunks", StringComparer.Ordinal) || !paths.Any(path => path.EndsWith("/complete", StringComparison.Ordinal)))
            throw new Exception("v2 worker did not upload queued archive after semantic drain");
        if (Directory.GetFiles(Path.Combine(fixture.Directory, "archives"), "*.complete").Length != 1) throw new Exception("completed archive package was not retained");
    }

    private static void Add(SpoolStore store, long sequence, string kind)
        => store.CommitSemantic(null, null, [], [new Zoo.Collector.Core.CollectorEvent("event-" + sequence, sequence, kind,
            "game-1", 1, "combat", DateTimeOffset.Parse("2026-10-26T00:00:00Z"), null, "fixture", sequence, false,
            new { round = sequence })]);

    private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
}
