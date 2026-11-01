using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class IngestV2UploadChecks
{
    public static async Task PufferfishStopsOnlyCurrentGame()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("blast-device", "blast-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth);
        Add(store, 1, "round_changed");
        bool stopped = true; int frameRequests = 0, roomRound = 1; string physicalGame = "game-1";
        using var handler = new Handler(request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json("{\"sessionToken\":\"s\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json("{\"captureId\":\"blast-capture\",\"ack\":0}"));
            if (path.EndsWith("/status", StringComparison.Ordinal)) return Task.FromResult(Json("{\"ack\":" + frameRequests + ",\"webState\":{\"state\":\"in_room\",\"uploadRequired\":"
                + (stopped ? "false" : "true") + "},\"context\":{\"roomId\":\"room\",\"roomRound\":" + roomRound + ",\"attemptId\":\"same-attempt\"}}"));
            frameRequests++;
            return Task.FromResult(Json("{\"ack\":" + frameRequests + "}"));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var session = new IngestV2Session(client, auth.DeviceToken);
        var worker = new IngestV2UploadWorker(store, session, () => auth,
            () => IngestV2CaptureGate.Decide("in_room", true, true), true, gameSessionId: () => physicalGame);
        if (await worker.TickAsync() || frameRequests != 0 || store.PendingSemantic().Count != 0
            || session.WebState != "in_room" || session.RoomId != "room" || worker.LastError is not null)
            throw new Exception("pufferfish stop discarded room context or retained the queue");
        Add(store, 2, "round_changed"); Add(store, 3, "combat_started");
        if (store.PendingSemantic().Count != 0) throw new Exception("the ended physical game kept growing its upload queue");
        if (await worker.TickAsync() || store.GetSetting("ingestStoppedGameSession") != physicalGame)
            throw new Exception("a repeated stop heartbeat cleared its current-game suppression");
        Add(store, 4, "round_changed");
        if (store.PendingSemantic().Count != 0) throw new Exception("a repeated stop heartbeat reopened the queue");
        // A corrected skunk target can restore multiple survivors within this
        // exact room/round/attempt and physical game, without a new capture.
        stopped = false;
        if (await worker.TickAsync() || store.GetSetting("ingestStoppedGameSession") is { Length: > 0 })
            throw new Exception("an authoritative same-scope correction did not reopen capture");
        Add(store, 5, "round_changed");
        if (store.PendingSemantic().Count != 1 || !await worker.TickAsync() || frameRequests != 1 || !store.IsDrained)
            throw new Exception("corrected survivors' events did not enqueue and upload in the same physical game");
        stopped = true;
        if (await worker.TickAsync()) throw new Exception("a later blast failed to stop the corrected game");
        Add(store, 6, "combat_started");
        if (store.PendingSemantic().Count != 0) throw new Exception("a later blast did not suppress the queue again");
        stopped = false; physicalGame = "game-2"; roomRound = 2;
        store.CommitSemantic(null, null, [], [new Zoo.Collector.Core.CollectorEvent("new-game", 7, "round_changed", physicalGame,
            1, "recruit", DateTimeOffset.UtcNow, null, "fixture", 7, false, new { round = 1 })]);
        if (!await worker.TickAsync() || frameRequests != 2 || !store.IsDrained || session.RoomRound != 2)
            throw new Exception("the same capture did not resume at the next website round and physical game");
        if (store.GetSetting("ingestStoppedGameSession") is { Length: > 0 })
            throw new Exception("a later room-round retained the prior upload-stop scope");
    }

    public static async Task ServerWebStateFailsClosed()
    {
        foreach (string state in new[] { "paired_idle", "missing", "unavailable", "unauthorized" })
            await CheckServerState(state);
    }

    private static async Task CheckServerState(string state)
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("state-device", "state-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth); Add(store, 1, "round_changed");
        int frameRequests = 0;
        using var handler = new Handler(request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/frames", StringComparison.Ordinal)) frameRequests++;
            if (path.EndsWith("/status", StringComparison.Ordinal) && state is "unavailable" or "unauthorized")
                return Task.FromResult(new HttpResponseMessage(state == "unavailable" ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.Unauthorized));
            string body = path.EndsWith("/sessions", StringComparison.Ordinal) ? "{\"sessionToken\":\"s\"}"
                : path.EndsWith("/captures", StringComparison.Ordinal) ? "{\"captureId\":\"state-capture\",\"ack\":0,\"webState\":{\"state\":\"in_room\"}}"
                : state == "missing" ? "{}" : "{\"webState\":{\"state\":\"paired_idle\"}}";
            return Task.FromResult(Json(body));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var session = new IngestV2Session(client, auth.DeviceToken);
        var worker = new IngestV2UploadWorker(store, session, () => auth,
            () => IngestV2CaptureGate.Decide("in_room", true, false), true);
        var pending = store.PendingSemantic();
        string observation = JsonSerializer.Serialize(store.NextSemanticObservation(), AgentJson.Options);
        if (await worker.TickAsync() || frameRequests != 0
            || store.PendingSemantic() != pending
            || JsonSerializer.Serialize(store.NextSemanticObservation(), AgentJson.Options) != observation)
            throw new Exception("stale/non-room server state was not fail-closed");
        bool failed = state is "unavailable" or "unauthorized";
        if (failed != (worker.LastError is not null))
            throw new Exception("Normal waiting-room state and network failures were conflated.");
        if (failed && session.CaptureId is not null || state == "unauthorized" && session.SessionToken is not null)
            throw new Exception("Failed server-state validation retained expired capture or session authority.");
    }

    public static async Task ResetRequiredResyncsAtOnce()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("resync-device", "resync-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth); Add(store, 1, "round_changed");
        int refusals = 1, ack = 0; var resets = new List<bool>();
        using var handler = new Handler(request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json("{\"sessionToken\":\"s\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json($"{{\"captureId\":\"resync-capture\",\"ack\":{ack}}}"));
            resets.Add(request.Headers.Contains("x-ingest-reset"));
            if (refusals-- > 0) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Conflict)
                { Content = new StringContent("{\"error\":\"reset_required\",\"resetRequired\":true}", Encoding.UTF8, "application/json") });
            return Task.FromResult(Json($"{{\"ack\":{++ack}}}"));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth);
        // The server lost the compression stream (idle expiry or restart): a fresh
        // epoch goes out on the very next tick, with no backoff and no error.
        if (!await worker.TickAsync() || worker.LastError is not null || store.IsDrained)
            throw new Exception("reset_required was reported as an upload failure");
        if (!await worker.TickAsync() || !store.IsDrained || resets.Count != 2 || !resets.All(reset => reset))
            throw new Exception("reset_required did not resend at once on a fresh epoch");
        // A stream that keeps refusing still falls back to the usual error and backoff.
        Add(store, 2, "round_changed"); refusals = 100;
        for (int tick = 0; tick < 3; tick++) await worker.TickAsync();
        if (worker.LastError is not null) throw new Exception("immediate resyncs ended early");
        if (await worker.TickAsync() || worker.LastError is null || store.NextObservations(true, 64, 512 * 1024).Length != 0)
            throw new Exception("a server that keeps refusing was retried without backoff");
    }

    public static async Task UnattributedOwnViewNeverBlocksUploads()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("view-device", "view-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth);
        // An own-view read before the seat was known, already numbered by an
        // earlier attempt that failed to map it.
        Add(store, 2, "round_changed"); Snapshot(store, 3, 1); Add(store, 4, "round_changed");
        using (var db = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=" + Path.Combine(fixture.Directory, "spool", "spool.db") + ";Pooling=False"))
        {
            db.Open();
            using var strip = db.CreateCommand();
            strip.CommandText = "UPDATE observations SET metadata=json_remove(json_set(metadata,'$.payload.event.data.viewPlayerId',json('null')),'$.payload.visibility','$.payload.ownerPlayerId') WHERE metadata LIKE '%recruitment_snapshot%';"
                + "UPDATE observations SET ingest_seq=id,ingest_capture='view-capture';";
            strip.ExecuteNonQuery();
        }
        var frames = 0;
        using var handler = new Handler(request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json("{\"sessionToken\":\"s\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json("{\"captureId\":\"view-capture\",\"ack\":0}"));
            frames++;
            return Task.FromResult(Json("{\"ack\":2}"));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth);
        for (int tick = 0; tick < 3 && !store.IsDrained; tick++) await worker.TickAsync();
        if (!store.IsDrained || frames != 1 || worker.LastError is not null || !string.IsNullOrEmpty(store.GetSetting("uploadPausedReason")))
            throw new Exception("an unattributed queued event still blocked the rest of the queue");
    }

    private static void Snapshot(SpoolStore store, long sequence, int? viewPlayerId)
        => store.CommitSemantic(null, null, [], [new Zoo.Collector.Core.CollectorEvent("view-" + sequence, sequence, "recruitment_snapshot",
            "game-1", 1, "recruit", DateTimeOffset.Parse("2026-10-26T00:00:00Z"), null, "fixture", sequence, false,
            new { round = 1, viewPlayerId, board = Array.Empty<object>() })]);

    public static async Task CaptureGateStopsIdleAndBackfillsOnEntry()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("gate-device", "gate-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth); Add(store, 1, "round_changed");
        int calls = 0; var decision = IngestV2CaptureGate.Decide("paired_idle", true, false);
        using var handler = new Handler(request => { calls++; string body = request.RequestUri!.AbsolutePath.EndsWith("/sessions", StringComparison.Ordinal) ? "{\"sessionToken\":\"s\"}" : request.RequestUri.AbsolutePath.EndsWith("/captures", StringComparison.Ordinal) ? "{\"captureId\":\"gate-capture\",\"ack\":0}" : "{\"ack\":1}"; return Task.FromResult(Json(body)); });
        using var client = new IngestV2Client("https://example.test", handler);
        var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth, () => decision);
        if (await worker.TickAsync() || calls != 2) throw new Exception("v2 gate uploaded events while outside room");
        decision = IngestV2CaptureGate.Decide("in_room", false, false);
        if (await worker.TickAsync() || calls != 2) throw new Exception("v2 gate uploaded events while waiting for game");
        decision = IngestV2CaptureGate.Decide("in_room", true, false);
        if (!await worker.TickAsync() || calls == 0 || !store.IsDrained) throw new Exception("v2 gate did not backfill on room/game entry");
        Add(store, 2, "round_changed"); int beforeLeave = calls;
        decision = IngestV2CaptureGate.Decide("paired_idle", true, true);
        if (await worker.TickAsync() || calls != beforeLeave || !store.NextSemanticObservation()!.Metadata.Payload.GetProperty("event").GetProperty("kind").GetString()!.Equals("round_changed", StringComparison.Ordinal))
            throw new Exception("v2 gate uploaded after leaving the room");
    }

    public static async Task HostExposesDefaultV2State()
    {
        using var fixture = new Fixture();
        var paths = new List<string>();
        using var handler = new Handler(request => { paths.Add(request.RequestUri!.AbsolutePath); return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}", Encoding.UTF8, "application/json") }); });
        await using var host = new AgentHost(fixture.Options, new MemoryCredentials(new DeviceCredential("device", "capture", "epoch", "profile")), handler, logLocator: () => null);
        var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        if (!status.GetProperty("ingestV2Enabled").GetBoolean() || status.GetProperty("ingestV2SessionReady").GetBoolean())
            throw new Exception("AgentHost did not expose the default v2 state");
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
        var frames = new List<(string Codec, string Epoch, string Chunk, bool Reset)>(); var captureAck = 0L;
        using var handler = new Handler(request =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal)) return Task.FromResult(Json("{\"sessionToken\":\"session\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal)) return Task.FromResult(Json("{\"captureId\":\"v2-capture\",\"ack\":" + captureAck + "}"));
            frames.Add((request.Headers.GetValues("x-ingest-codec").Single(),
                request.Headers.GetValues("x-ingest-epoch").Single(),
                request.Headers.GetValues("x-ingest-chunk").Single(),
                request.Headers.Contains("x-ingest-reset")));
            captureAck++;
            return Task.FromResult(Json("{\"ack\":" + captureAck + "}"));
        });
        using (var client = new IngestV2Client("https://example.test", handler))
        {
            var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth);
            if (!await worker.TickAsync() || frames.Count != 1) throw new Exception("v2 worker did not upload first event");
        }
        if (frames[0].Codec != "br-stream-v1" || frames[0].Chunk != "0" || !frames[0].Reset)
            throw new Exception("v2 frame did not use a reset br-stream-v1 epoch");
        Add(store, 2, "round_changed");
        using var restartedClient = new IngestV2Client("https://example.test", handler);
        var restarted = new IngestV2UploadWorker(store, new IngestV2Session(restartedClient, auth.DeviceToken), () => auth);
        if (!await restarted.TickAsync() || frames.Count != 2 || frames[1].Chunk != "0" || !frames[1].Reset
            || frames[1].Epoch == frames[0].Epoch) throw new Exception("v2 restart did not resume with a new reset epoch at capture ack+1");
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
