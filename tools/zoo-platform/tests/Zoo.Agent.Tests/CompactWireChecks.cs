using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class CompactWireChecks
{
    public static async Task SingleReceiptRecovery()
    {
        foreach (int mode in Enumerable.Range(0, 4))
        {
            using var f = new Fixture(); using var store = new SpoolStore(f.Options);
            var auth = new DeviceCredential("device", "capture", "epoch", "profile"); store.BindCapture(auth);
            store.CommitSemantic(null, null, [], [new CollectorEvent("single-event", 1, "combat_result", "game", 3, "combat",
                DateTimeOffset.UtcNow, null, "source", 1, false, new { outcome = "win" })]);
            using var handler = new Handler(_ =>
            {
                if (_.RequestUri!.AbsolutePath.EndsWith("/handshake")) return Task.FromResult(Json(new { eventWireVersion = 1 }));
                var o = store.NextObservations(true)[0].Metadata;
                var receipt = new { status = "accepted", receiptId = "receipt", observationId = o.ObservationId,
                    controlSeq = o.ControlSeq, serverRecoveryEpoch = mode == 2 ? "other" : "epoch" };
                return Task.FromResult(mode == 1 ? Json(new { captureId = "capture", receipts = new[] { receipt } })
                    : Json(new { captureId = "capture", serverRecoveryEpoch = mode == 0 ? "other" : "epoch", receipts = new[] { receipt } }));
            });
            using var api = new CollectorApi("http://localhost:4180", handler);
            await api.HandshakeAsync(new("session", "account", "test#1", "http://localhost:4180", AgentHost.PrivacyVersion), new { }, default);
            var uploader = new UploadWorker(store, api, () => auth);
            bool accepted = await uploader.TickAsync();
            if (mode < 3 && (accepted || store.PendingSemantic().Count != 1 || store.GetSetting("recoveryRequired") != "true"))
                throw new Exception("Single compact ACK did not retain evidence and pause for mismatched/missing recovery epoch.");
            if (mode == 3 && (!accepted || !store.IsDrained)) throw new Exception("Valid single compact ACK did not settle.");
        }
    }

    public static async Task CompactRetryAndFallback()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options);
        var auth = new DeviceCredential("device", "capture", "epoch", "profile"); store.BindCapture(auth);
        store.CommitSemantic(null, null, [], Enumerable.Range(1, 64).Select(i => new CollectorEvent(Guid.NewGuid().ToString("N"), i,
            "combat_result", "same-game", 3, "combat", DateTimeOffset.UtcNow, null, "same-source", i, false,
            new { playerId = 1, opponentPlayerId = 2, outcome = "win", healthLost = 0, armorLost = 0,
                optional = (string?)null, future = new { value = "中文", numeric = new Dictionary<string, int> { ["1"] = 7 } } })).ToArray());
        var queued = store.NextObservations(true);
        int legacyBytes = JsonSerializer.SerializeToUtf8Bytes(new { observations = queued.Select(o => o.Metadata).ToArray() }, AgentJson.Options).Length;
        var bodies = new List<string>(); bool loseReceipt = true, unsupported = false; int legacyCalls = 0, compactCalls = 0;
        using var handler = new Handler(async request =>
        {
            string body = await request.Content!.ReadAsStringAsync();
            if (request.RequestUri!.AbsolutePath.EndsWith("/handshake")) return Json(new { eventWireVersion = 1 });
            if (!request.RequestUri.AbsolutePath.EndsWith("/events"))
            { legacyCalls++; return BatchChecks.Response(BatchChecks.ReadObservations(body), true, captureId: auth.CaptureId); }
            compactCalls++;
            if (unsupported) return new(HttpStatusCode.NotFound) { Content = new StringContent("<html>old proxy</html>") };
            bodies.Add(body);
            using var document = JsonDocument.Parse(body); var packed = document.RootElement;
            if (packed.GetProperty("c").GetArrayLength() != 1 || packed.GetProperty("e").GetArrayLength() != 64 ||
                body.Contains("combat_result") || body.Contains("playerId") || body.Contains("observationId")) throw new Exception("Wire retained verbose event names or repeated metadata.");
            if (loseReceipt) { loseReceipt = false; throw new HttpRequestException("lost compact ACK"); }
            var receipts = packed.GetProperty("e").EnumerateArray().Select(row => new
            { status = "duplicate", receiptId = "r-" + row[0].GetString(), observationId = "event_" + row[0].GetString(),
                controlSeq = row[1].GetString(), serverRecoveryEpoch = "epoch" }).ToArray();
            return Json(new { captureId = auth.CaptureId, serverRecoveryEpoch = "epoch", receipts });
        });
        using var api = new CollectorApi("http://localhost:4180", handler);
        await api.HandshakeAsync(new("session", "account", "test#1", "http://localhost:4180", AgentHost.PrivacyVersion), new { }, default);
        var uploader = new UploadWorker(store, api, () => auth);
        if (await uploader.TickAsync() || store.PendingSemantic().Count != 64) throw new Exception("Lost compact ACK deleted queued evidence.");
        foreach (var item in store.NextObservations(true, now: DateTimeOffset.MaxValue)) store.RetryObservation(item.Id, item.Attempts, DateTimeOffset.MinValue);
        if (!await uploader.TickAsync() || !store.IsDrained || bodies[0] != bodies[1]) throw new Exception("Compact retry changed IDs/content or did not settle.");
        int wireBytes = Encoding.UTF8.GetByteCount(bodies[0]);
        if (wireBytes >= legacyBytes * .65) throw new Exception("Compact representative events saved less than 35% of JSON bytes.");
        Console.WriteLine($"COMPACT: 64 events, legacy JSON {legacyBytes} bytes -> compact {wireBytes} bytes ({100.0 * (1.0 - (double)wireBytes / legacyBytes):F1}% fewer request-body bytes).");
        unsupported = true;
        await api.UploadObservationsAsync(queued, auth, default);
        if (legacyCalls != 1) throw new Exception("Unsupported compact endpoint did not safely fall back to the immutable legacy events.");
        int beforeHandshake = compactCalls;
        await api.HandshakeAsync(new("session", "account", "test#1", "http://localhost:4180", AgentHost.PrivacyVersion), new { }, default);
        await api.UploadObservationsAsync(queued, auth, default);
        if (compactCalls != beforeHandshake || legacyCalls != 2) throw new Exception("Periodic handshake retried a rejected compact endpoint on the same connection.");
    }

    private static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK)
    { Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json") };
}
