using System.Text.Json;
using System.Net;
using System.Text;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class IngestV2TransportChecks
{
    public static async Task StateDeltaCarriesPreBaselineAndReplacesForNewPlayers()
    {
        using var encoder = new IngestV2StreamEncoder(AgentJson.Element(Array.Empty<object>()));
        var first = await encoder.EncodeAsync("capture", 1,
        [
            Event(1, new object[] { new { playerId = 1, health = 40, armor = 5 } }),
            Event(2, new object[] { new { playerId = 1, health = 39 } })
        ], default);
        Require(first.Reset && first.Chunk == 0 && first.Body.Length > 0, "first Brotli chunk is not a nonempty reset chunk");
        Require(first.Frame.GetProperty("stateBaselines").GetProperty("players").GetArrayLength() == 0,
            "chunk0 baseline was taken after applying its events");
        var events = first.Frame.GetProperty("events");
        var initial = events[0].GetProperty("payload").GetProperty("stateDelta");
        Require(initial.GetProperty("full").GetBoolean()
            && initial.GetProperty("players")[0].GetProperty("set").GetProperty("health").GetInt32() == 40,
            "empty baseline did not produce a full first player state");
        var changed = events[1].GetProperty("payload").GetProperty("stateDelta");
        Require(!changed.GetProperty("full").GetBoolean()
            && changed.GetProperty("players")[0].GetProperty("set").GetProperty("health").GetInt32() == 39
            && changed.GetProperty("players")[0].GetProperty("unset")[0].GetString() == "armor",
            "same-batch field set/unset delta is incorrect");
        Require(first.BaselinePlayers[0].GetProperty("health").GetInt32() == 39
            && !first.BaselinePlayers[0].TryGetProperty("armor", out _),
            "post-frame baseline was not retained separately");

        var second = await encoder.EncodeAsync("capture", 3,
            [Event(3, new object[] { new { playerId = 2, health = 35 } })], default);
        Require(!second.Reset && second.Chunk == 1 && !second.Frame.TryGetProperty("stateBaselines", out _),
            "non-reset chunk serialized a stateBaselines property");
        var replacement = second.Frame.GetProperty("events")[0].GetProperty("payload").GetProperty("stateDelta");
        Require(replacement.GetProperty("full").GetBoolean()
            && replacement.GetProperty("players").GetArrayLength() == 2,
            "new player did not produce a complete replacement baseline");

        // A new game drops the previous game's players from the baseline.
        var next = await encoder.EncodeAsync("capture", 4, [AgentJson.Element(new { eventId = "event-4", seq = 4L, kind = "game_started",
            sessionId = "next", phase = "unknown", observedAt = "2026-10-26T01:00:00Z", visibility = "public", payload = new { },
            evidence = new { eventId = "capture:4" } }), Event(5, new object[] { new { playerId = 4, name = "next" } })], default);
        var fresh = next.Frame.GetProperty("events")[1].GetProperty("payload").GetProperty("stateDelta");
        Require(fresh.GetProperty("full").GetBoolean() && fresh.GetProperty("players").GetArrayLength() == 1
            && next.BaselinePlayers.GetArrayLength() == 1, "a new game kept the previous game's players");
    }

    public static async Task DurableAssignmentsPromotePreparedBaselineAndRejectAckFaults()
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("device", "capture", "epoch", "profile");
        IngestV2EncodedChunk prepared;
        using (var store = new SpoolStore(fixture.Options))
        {
            store.BindCapture(auth);
            AddSnapshot(store, 1, new { playerId = 1, health = 40, armor = 5 });
            _ = store.NextObservations(semanticOnly: true);
            AddSnapshot(store, 2, new { playerId = 1, health = 39 });
            var rows = store.NextObservations(semanticOnly: true);
            rows = store.AssignIngestV2Sequences(rows, 1);
            var mapped = rows.Select(row => IngestV2EventMapper.Map(row, auth.CaptureId, row.IngestSequence!.Value)).ToArray();
            using var encoder = new IngestV2StreamEncoder(store.IngestV2BaselinePlayers());
            prepared = await encoder.EncodeAsync(auth.CaptureId, 1, mapped, default);
            store.PrepareIngestV2Upload(rows, prepared);
        }
        using (var retry = new SpoolStore(fixture.Options))
        {
            retry.ReconcileIngestV2Ack(0);
            var rows = retry.NextObservations(semanticOnly: true);
            rows = retry.AssignIngestV2Sequences(rows, 1);
            Require(rows.Select(row => row.IngestSequence).SequenceEqual(new long?[] { 1, 2 }),
                "retry remapped durable observation assignments");
            var mapped = rows.Select(row => IngestV2EventMapper.Map(row, auth.CaptureId, row.IngestSequence!.Value)).ToArray();
            using var encoder = new IngestV2StreamEncoder(retry.IngestV2BaselinePlayers());
            var retried = await encoder.EncodeAsync(auth.CaptureId, 1, mapped, default);
            retry.PrepareIngestV2Upload(rows, retried);
        }
        using (var restarted = new SpoolStore(fixture.Options))
        {
            restarted.ReconcileIngestV2Ack(2);
            Require(restarted.IsDrained, "authoritative ACK did not settle its durable assigned rows");
            var baseline = restarted.IngestV2BaselinePlayers();
            Require(baseline.GetArrayLength() == 1 && baseline[0].GetProperty("health").GetInt32() == 39
                && !baseline[0].TryGetProperty("armor", out _),
                "lost-response reconciliation did not promote the prepared post-frame baseline");
            ExpectTransportFailure(() => restarted.ReconcileIngestV2Ack(1), "ACK regression was accepted");
        }

        using var leadFixture = new Fixture();
        using var leadStore = new SpoolStore(leadFixture.Options);
        leadStore.BindCapture(auth with { CaptureId = "lead-capture" });
        AddSnapshot(leadStore, 1, new { playerId = 1, health = 40 });
        var leadRows = leadStore.NextObservations(semanticOnly: true);
        _ = leadStore.AssignIngestV2Sequences(leadRows, 1);
        ExpectTransportFailure(() => leadStore.ReconcileIngestV2Ack(2), "ACK beyond assigned rows was accepted");
    }

    public static async Task GapUnknownEpochAndDisconnectRotateToResetEpoch()
    {
        int frames = 0, logins = 0;
        var epochs = new List<string>();
        using var handler = new RecoveryHandler(request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal))
            {
                logins++;
                return Task.FromResult(Json("{\"sessionToken\":\"session\"}"));
            }
            if (path.EndsWith("/captures", StringComparison.Ordinal))
                return Task.FromResult(Json("{\"captureId\":\"capture\",\"ack\":0}"));
            epochs.Add(request.Headers.GetValues("x-ingest-epoch").Single());
            Require(request.Headers.GetValues("x-ingest-chunk").Single() == "0"
                && request.Headers.Contains("x-ingest-reset"), "recovery did not restart at reset chunk0");
            frames++;
            if (frames == 1) return Task.FromResult(Json("{\"ack\":0,\"gap\":true,\"resetRequired\":true,\"expectedSeq\":1}"));
            if (frames == 2) return Task.FromResult(Json("{\"error\":\"reset_required\",\"resetRequired\":true}", HttpStatusCode.Conflict));
            if (frames == 3) throw new HttpRequestException("disconnect");
            if (frames == 4) return Task.FromResult(Json("{\"error\":\"unauthorized\"}", HttpStatusCode.Unauthorized));
            return Task.FromResult(Json("{\"ack\":1}"));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        using var session = new IngestV2Session(client, "device");
        await session.LoginAsync();
        var gameEvent = Event(1, new object[] { new { playerId = 1, health = 40 } });
        for (int attempt = 1; attempt <= 5; attempt++)
        {
            if (session.SessionToken is null) await session.LoginAsync();
            await session.EnsureCaptureAsync("capture", "game", new { gameUuid = "game" });
            session.StartTransport(AgentJson.Element(Array.Empty<object>()));
            if (attempt < 5)
            {
                try { await session.UploadAsync([gameEvent], ct: default); }
                catch (Exception error) when (error is IngestV2TransportException or HttpRequestException) { continue; }
                throw new Exception("recoverable transport fault was accepted");
            }
            var uploaded = await session.UploadAsync([gameEvent], ct: default);
            Require(uploaded.Ack == 1, "recovered epoch did not upload ack+1");
        }
        Require(epochs.Count == 5 && epochs.Distinct(StringComparer.Ordinal).Count() == 5,
            "gap, unknown epoch, disconnect, or unauthorized response reused an uncertain Brotli epoch");
        Require(logins == 2, "unauthorized upload did not force a fresh session login");
    }

    public static async Task SuccessfulStreamRotatesAfterSixtyFourChunks()
    {
        long ack = 0;
        var chunks = new List<(string Epoch, int Chunk, bool Reset)>();
        using var handler = new RecoveryHandler(request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/sessions", StringComparison.Ordinal))
                return Task.FromResult(Json("{\"sessionToken\":\"session\"}"));
            if (path.EndsWith("/captures", StringComparison.Ordinal))
                return Task.FromResult(Json("{\"captureId\":\"capture\",\"ack\":0}"));
            chunks.Add((request.Headers.GetValues("x-ingest-epoch").Single(),
                int.Parse(request.Headers.GetValues("x-ingest-chunk").Single()),
                request.Headers.Contains("x-ingest-reset")));
            return Task.FromResult(Json("{\"ack\":" + (++ack) + "}"));
        });
        using var client = new IngestV2Client("https://example.test", handler);
        using var session = new IngestV2Session(client, "device");
        await session.LoginAsync();
        await session.EnsureCaptureAsync("capture", "game", new { gameUuid = "game" });
        session.StartTransport(AgentJson.Element(Array.Empty<object>()));
        for (int index = 1; index <= 65; index++)
            _ = await session.UploadAsync([Event(index,
                new object[] { new { playerId = 1, health = 40 } })], ct: default);
        Require(chunks.Count == 65
            && chunks.Take(64).Select(chunk => chunk.Epoch).Distinct(StringComparer.Ordinal).Count() == 1
            && chunks.Take(64).Select(chunk => chunk.Chunk).SequenceEqual(Enumerable.Range(0, 64))
            && chunks[0].Reset && !chunks.Skip(1).Take(63).Any(chunk => chunk.Reset)
            && chunks[64].Epoch != chunks[0].Epoch && chunks[64].Chunk == 0 && chunks[64].Reset,
            "br-stream-v1 did not rotate to a reset epoch after 64 successful frames");
    }

    private static JsonElement Event(long seq, object[] players) => AgentJson.Element(new
    {
        eventId = "event-" + seq, seq, kind = "player_snapshot", sessionId = "game",
        gameRound = 1, phase = "recruit", observedAt = "2026-10-26T00:00:00Z",
        visibility = "public", payload = new { boundary = "round", players },
        evidence = new { eventId = "capture:" + seq }
    });

    private static void AddSnapshot(SpoolStore store, long seq, object player)
        => store.CommitSemantic(null, null, [],
        [
            new CollectorEvent("source-" + seq, seq, "player_snapshot", "game", 1, "recruit",
                DateTimeOffset.Parse("2026-10-26T00:00:00Z"), null, "fixture", seq, false,
                new { boundary = "round", players = new[] { player } })
        ]);

    private static void ExpectTransportFailure(Action action, string message)
    {
        try { action(); }
        catch (IngestV2TransportException) { return; }
        throw new Exception(message);
    }

    private static void Require(bool value, string message)
    {
        if (!value) throw new Exception(message);
    }

    private static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK)
        => new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private sealed class RecoveryHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => respond(request);
    }
}
