using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class BatchChecks
{
    private static DeviceCredential Auth => new("batch-token", "batch-capture", "epoch", "profile");
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static void Seed(SpoolStore store, int count, int padding = 0)
    {
        store.BindCapture(Auth);
        store.CommitSemantic(null, null, [], Enumerable.Range(1, count).Select(i =>
            new CollectorEvent("batch-" + Guid.NewGuid().ToString("N"), i, "combat_result", "session", 1,
                "combat", DateTimeOffset.UtcNow, null, "fixture", i, false,
                new { playerId = 1, opponentPlayerId = 2, outcome = "win", evidence = new string('x', padding) })).ToArray());
    }
    internal static Observation[] ReadObservations(string body)
    {
        using var doc = JsonDocument.Parse(body);
        return doc.RootElement.TryGetProperty("observations", out var values)
            ? values.EnumerateArray().Select(v => v.Deserialize<Observation>(AgentJson.Options)!).ToArray()
            : [doc.RootElement.Deserialize<Observation>(AgentJson.Options)!];
    }
    internal static JsonElement Receipt(Observation observation, string status = "accepted", string epoch = "epoch")
        => AgentJson.Element(new { status, receiptId = "receipt-" + observation.ObservationId,
            observationId = observation.ObservationId, controlSeq = observation.ControlSeq, serverRecoveryEpoch = epoch });
    internal static HttpResponseMessage Response(Observation[] observations, bool batch, string status = "accepted", string? captureId = null)
        => Json(batch ? AgentJson.Element(new { status = "accepted", captureId = captureId ?? Auth.CaptureId,
            serverRecoveryEpoch = "epoch", receipts = observations.Select(o => Receipt(o, status)).ToArray() }) : Receipt(observations[0], status));
    private static HttpResponseMessage Json(JsonElement json, HttpStatusCode status = HttpStatusCode.OK)
        => new(status) { Content = new StringContent(json.GetRawText(), Encoding.UTF8, "application/json") };
    private static void Ready(SpoolStore store)
    {
        foreach (var item in store.NextObservations(true, now: DateTimeOffset.MaxValue))
            store.RetryObservation(item.Id, item.Attempts, DateTimeOffset.MinValue);
    }

#if LEGACY_COLLECTOR_V1
    public static async Task BoundedThroughput()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); Seed(store, 193);
        var sequences = new List<long>(); var sizes = new List<int>(); int requests = 0;
        using var handler = new Handler(async request =>
        {
            string body = await request.Content!.ReadAsStringAsync(); var items = ReadObservations(body);
            int bytes = Encoding.UTF8.GetByteCount(body); sizes.Add(bytes); requests++;
            Require(items.Length <= 64 && bytes <= 512 * 1024, "Wire batch exceeded bounded count/bytes.");
            sequences.AddRange(items.Select(o => long.Parse(o.ControlSeq, CultureInfo.InvariantCulture)));
            await Task.Delay(20);
            return Response(items, request.RequestUri!.AbsolutePath.EndsWith("/batch", StringComparison.Ordinal));
        });
        using var api = new CollectorApi("http://localhost:4180", handler); var uploader = new UploadWorker(store, api, () => Auth);
        var watch = Stopwatch.StartNew();
        while (store.NextSemanticObservation() is not null) Require(await uploader.TickAsync(), "Ready backlog did not drain.");
        watch.Stop();
        Require(requests == 4 && sequences.SequenceEqual(Enumerable.Range(1, 193).Select(i => (long)i)), "Batching lost/reordered events or sent one request per event.");
        Console.WriteLine($"BATCH throughput: 193 events / {requests} requests / {watch.ElapsedMilliseconds} ms with 20 ms simulated RTT; old transport requires 193 requests; max body {sizes.Max()} bytes.");

        Seed(store, 40, 20000);
        var bounded = store.NextObservations(true);
        Require(bounded.Length is > 1 and < 40, "Byte bound did not split large semantic events.");
        int boundedBytes = JsonSerializer.SerializeToUtf8Bytes(new { observations = bounded.Select(o => o.Metadata).ToArray() }, AgentJson.Options).Length;
        Require(boundedBytes <= CollectorApi.MaximumObservationBatchBytes, "Byte accounting excluded the JSON wrapper.");
        store.RetryObservation(bounded[0].Id, 1, DateTimeOffset.UtcNow.AddHours(1));
        Require(store.NextObservations(true).Length == 0, "A future retry deadline let later events overtake the head.");
    }

    public static async Task LostReceipt()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); Seed(store, 12);
        var bodies = new List<string>(); var durable = new Dictionary<string, string>();
        using var handler = new Handler(async request =>
        {
            string body = await request.Content!.ReadAsStringAsync(); bodies.Add(body); var items = ReadObservations(body);
            foreach (var item in items)
            {
                string value = JsonSerializer.Serialize(item, AgentJson.Options);
                if (durable.TryGetValue(item.ObservationId, out var old)) Require(old == value, "Retry changed immutable event content.");
                durable[item.ObservationId] = value;
            }
            if (bodies.Count == 1) throw new HttpRequestException("receipt lost after atomic server commit");
            return Response(items, true, "duplicate");
        });
        using var api = new CollectorApi("http://localhost:4180", handler); var uploader = new UploadWorker(store, api, () => Auth);
        Require(!await uploader.TickAsync() && store.PendingSemantic().Count == 12, "Lost ACK reclaimed local events.");
        Ready(store);
        Require(await uploader.TickAsync() && bodies[0] == bodies[1] && durable.Count == 12 && store.IsDrained, "Duplicate batch retry did not settle precisely once.");
    }

    public static async Task WrongReceipts()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); Seed(store, 3);
        int mode = 0;
        using var handler = new Handler(async request =>
        {
            var items = ReadObservations(await request.Content!.ReadAsStringAsync());
            var receipts = items.Select(o => Receipt(o)).ToArray(); string capture = Auth.CaptureId;
            if (mode == 0) receipts = receipts[..2];
            if (mode == 1) receipts[2] = Receipt(items[2] with { ObservationId = "wrong" });
            if (mode == 2) receipts[2] = Receipt(items[2] with { ControlSeq = "99" });
            if (mode == 3) Array.Reverse(receipts);
            if (mode == 4) capture = "another-capture";
            if (mode == 5) receipts[2] = Receipt(items[2], epoch: "restored-server");
            return Json(AgentJson.Element(new { captureId = capture, serverRecoveryEpoch = "epoch", receipts }));
        });
        using var api = new CollectorApi("http://localhost:4180", handler); var uploader = new UploadWorker(store, api, () => Auth);
        for (; mode < 6; mode++)
        {
            Require(!await uploader.TickAsync() && store.PendingSemantic().Count == 3, "A malformed/mixed/reordered batch ACK partially deleted evidence.");
            if (mode == 5) Require(store.GetSetting("recoveryRequired") == "true", "Per-event recovery epoch was not checked.");
            store.SetSetting("recoveryRequired", "false"); Ready(store);
        }
        Require(await uploader.TickAsync() && store.IsDrained, "Correct ACK could not settle retained batch.");
    }

    public static Task AtomicReclaim()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); Seed(store, 3);
        var items = store.NextObservations(true); var receipts = items.Select(o => Receipt(o.Metadata)).ToArray();
        using var db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = Path.Combine(f.Directory, "spool", "spool.db"), Pooling = false }.ToString()); db.Open();
        using (var trigger = db.CreateCommand())
        {
            trigger.CommandText = "CREATE TRIGGER test_batch_delete BEFORE DELETE ON observations WHEN OLD.seq=2 BEGIN SELECT RAISE(ABORT,'injected disk failure'); END";
            trigger.ExecuteNonQuery();
        }
        bool failed = false;
        try { store.AcceptObservations(items, receipts); } catch (SqliteException) { failed = true; }
        Require(failed && store.PendingSemantic().Count == 3, "A local batch reclaim failure deleted an acknowledged prefix outside its transaction.");
        using (var trigger = db.CreateCommand()) { trigger.CommandText = "DROP TRIGGER test_batch_delete"; trigger.ExecuteNonQuery(); }
        store.AcceptObservations(items, receipts); Require(store.IsDrained, "Atomic reclaim did not recover after storage failure.");
        return Task.CompletedTask;
    }

    public static async Task CompatibilityAndPoison()
    {
        foreach (var legacy in new[] {
            (Code: HttpStatusCode.NotFound, Body: "{\"error\":\"old server\"}", Type: "application/json"),
            (Code: HttpStatusCode.NotFound, Body: "<html>Not Found</html>", Type: "text/html"),
            (Code: HttpStatusCode.MethodNotAllowed, Body: "Method Not Allowed", Type: "text/plain") })
        using (var f = new Fixture())
        using (var store = new SpoolStore(f.Options))
        {
            Seed(store, 5); int batchCalls = 0, singleCalls = 0;
            using var handler = new Handler(async request =>
            {
                var items = ReadObservations(await request.Content!.ReadAsStringAsync());
                if (request.RequestUri!.AbsolutePath.EndsWith("/batch", StringComparison.Ordinal))
                { batchCalls++; return new HttpResponseMessage(legacy.Code) { Content = new StringContent(legacy.Body, Encoding.UTF8, legacy.Type) }; }
                singleCalls++; return Response(items, false);
            });
            using var api = new CollectorApi("http://localhost:4180", handler); var uploader = new UploadWorker(store, api, () => Auth);
            while (store.NextSemanticObservation() is not null) Require(await uploader.TickAsync(), "Old server compatibility stalled.");
            Require(batchCalls == 1 && singleCalls == 5, "Unsupported batch endpoint was retried indefinitely.");
        }
        using (var f = new Fixture())
        using (var store = new SpoolStore(f.Options))
        {
            Seed(store, 8); int calls = 0; var accepted = new List<string>();
            using var handler = new Handler(async request =>
            {
                calls++; var items = ReadObservations(await request.Content!.ReadAsStringAsync());
                if (items.Any(o => o.ControlSeq == "4")) return Json(AgentJson.Element(new { error = "invalid item" }), HttpStatusCode.BadRequest);
                accepted.AddRange(items.Select(o => o.ControlSeq));
                return Response(items, request.RequestUri!.AbsolutePath.EndsWith("/batch", StringComparison.Ordinal));
            });
            using var api = new CollectorApi("http://localhost:4180", handler); var uploader = new UploadWorker(store, api, () => Auth);
            Require(await uploader.TickAsync() && await uploader.TickAsync() && !await uploader.TickAsync(), "Rejected batch was not narrowed to its failing item.");
            Require(accepted.SequenceEqual(new[] { "1", "2", "3" }) && store.PendingSemantic().Count == 5
                && uploader.LastError!.Contains("controlSeq=4", StringComparison.Ordinal), "Poison isolation discarded evidence or hid the failing event.");
            int before = calls; Require(!await uploader.TickAsync() && calls == before, "Permanent failure kept retrying without an explicit visible pause.");
        }
    }

    public static async Task HostDrainsWithoutPollSleep()
    {
        using var f = new Fixture();
        using (var store = new SpoolStore(f.Options)) Seed(store, 130);
        int requests = 0;
        using var handler = new Handler(async request =>
        {
            if (request.Method == HttpMethod.Get) return Json(AgentJson.Element(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" }));
            requests++; var items = ReadObservations(await request.Content!.ReadAsStringAsync()); await Task.Delay(10);
            return Response(items, request.RequestUri!.AbsolutePath.EndsWith("/batch", StringComparison.Ordinal));
        });
        await using var host = new AgentHost(f.Options with { PollInterval = TimeSpan.FromSeconds(5) }, new MemoryCredentials(Auth), handler);
        using var cancellation = new CancellationTokenSource(); var watch = Stopwatch.StartNew(); var running = host.RunAsync(cancellation.Token);
        try
        {
            while ((await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("pendingFrames").GetInt32() != 0)
            {
                Require(watch.Elapsed < TimeSpan.FromSeconds(2), "Ready backlog slept for PollInterval between successful batches.");
                await Task.Delay(10);
            }
            Require(requests == 3, "Host did not combine the ready backlog.");
            Console.WriteLine($"BATCH host drain: 130 events / {requests} requests / {watch.ElapsedMilliseconds} ms with PollInterval=5 s.");
        }
        finally { cancellation.Cancel(); await running; }
    }

    public static async Task QuotaPrefix()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); Seed(store, 8);
        var accepted = new List<string>(); int calls = 0;
        using var handler = new Handler(async request =>
        {
            calls++; var items = ReadObservations(await request.Content!.ReadAsStringAsync());
            int rejectedIndex = Array.FindIndex(items, o => long.Parse(o.ControlSeq, CultureInfo.InvariantCulture) > 3);
            if (rejectedIndex >= 0) return Json(AgentJson.Element(new { code = "capture_observation_limit", observationIndex = rejectedIndex }), HttpStatusCode.TooManyRequests);
            accepted.AddRange(items.Select(o => o.ControlSeq));
            return Response(items, request.RequestUri!.AbsolutePath.EndsWith("/batch", StringComparison.Ordinal));
        });
        using var api = new CollectorApi("http://localhost:4180", handler); var uploader = new UploadWorker(store, api, () => Auth);
        Require(await uploader.TickAsync() && accepted.SequenceEqual(new[] { "1", "2", "3" }), "A later batch quota failure blocked its acceptable prefix.");
        Require(!await uploader.TickAsync() && store.PendingSemantic().Count == 5 && uploader.LastError!.StartsWith("capture_limit", StringComparison.Ordinal),
            "Quota exhaustion discarded events or failed to pause clearly.");
        int before = calls;
        Require(!await uploader.TickAsync() && calls == before, "Known exhausted capture kept retrying its quota indefinitely.");
    }
#endif
}
