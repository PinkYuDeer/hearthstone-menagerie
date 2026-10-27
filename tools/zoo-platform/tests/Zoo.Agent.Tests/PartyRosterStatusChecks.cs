using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

/// <summary>Pre-game party roster rides only on fresh status heartbeats.</summary>
internal static class PartyRosterStatusChecks
{
    private static PartyRosterObservation Roster(params PartyRosterMember[] members) =>
        new(1, DateTimeOffset.Parse("2026-10-27T18:14:53Z"), PartyRosterObservation.BridgeSource, members);

    private static readonly PartyRosterMember Self = new(0, "leader", false, true, "144115211015832391", "1000000001", "本机", "本机#1001", null);
    private static readonly PartyRosterMember Stranger = new(1, "joined", false, false, "144115211015832391", "1000000002", "陌生人", null, 8400);

    public static async Task MonitorFreshnessAndBackground()
    {
        var now = DateTimeOffset.Parse("2026-10-27T18:00:00Z");
        var reads = 0; var running = true;
        var release = new TaskCompletionSource<PartyRosterObservation>(TaskCreationOptions.RunContinuationsAsynchronously);
        var monitor = new PartyRosterMonitor(_ => { reads++; return release.Task; }, () => running, () => now);
        monitor.Tick(true, CancellationToken.None);
        var idle = monitor.WhenIdle();
        if (idle.IsCompleted || monitor.Fresh() is not null) throw new Exception("party read blocked the tick or exposed data before completion");
        monitor.Tick(true, CancellationToken.None);
        release.SetResult(Roster(Self, Stranger)); await idle;
        if (reads != 1 || monitor.Fresh()?.Members.Count != 2) throw new Exception("party monitor did not keep one in-flight read and its roster");
        now = now.AddSeconds(14);
        if (monitor.Fresh() is null) throw new Exception("roster younger than 15 seconds was not fresh");
        now = now.AddSeconds(1);
        if (monitor.Fresh() is not null || monitor.StatusPayload() is not null) throw new Exception("stale roster was still offered");

        // Due again: an empty (no party) read replaces the old roster.
        release = new(TaskCreationOptions.RunContinuationsAsynchronously); release.SetResult(Roster());
        monitor.Tick(true, CancellationToken.None); await monitor.WhenIdle();
        if (reads != 2 || monitor.Fresh() is not null) throw new Exception("empty roster was offered");

        // No game process: the bridge is not started.
        now = now.AddSeconds(5); running = false;
        monitor.Tick(true, CancellationToken.None); await monitor.WhenIdle();
        if (reads != 2 || monitor.Fresh() is not null) throw new Exception("party bridge ran without a game process");

        // Disabling capture discards a late result.
        now = now.AddSeconds(5); running = true;
        release = new(TaskCreationOptions.RunContinuationsAsynchronously);
        monitor.Tick(true, CancellationToken.None); idle = monitor.WhenIdle();
        monitor.Tick(false, CancellationToken.None);
        release.SetResult(Roster(Self)); await idle;
        if (monitor.Fresh() is not null) throw new Exception("roster read across a capture stop was kept");

        // Failures never escape the background task.
        var throwing = new PartyRosterMonitor(_ => throw new InvalidOperationException("bridge"), () => true, () => now);
        throwing.Tick(true, CancellationToken.None); await throwing.WhenIdle();
        if (throwing.Fresh() is not null) throw new Exception("failed read produced a roster");
    }

    public static async Task StatusBodyIncludesOnlyFreshParty()
    {
        var now = DateTimeOffset.Parse("2026-10-27T18:00:00Z");
        var monitor = new PartyRosterMonitor(_ => Task.FromResult(Roster(Self, Stranger)), () => true, () => now);
        monitor.Tick(true, CancellationToken.None); await monitor.WhenIdle();
        var bodies = await StatusBodies(monitor.StatusPayload, async tick => { if (tick == 1) now = now.AddSeconds(20); await Task.CompletedTask; });
        if (bodies.Count != 2) throw new Exception("expected two status heartbeats");
        if (!bodies[0].TryGetProperty("party", out var party)) throw new Exception("fresh party roster missing from status body");
        if (party.GetProperty("schema").GetInt32() != 1 || party.GetProperty("source").GetString() != "hearthmirror_party"
            || party.GetProperty("observedAt").GetString() != "2026-10-27T18:14:53Z")
            throw new Exception("party envelope does not follow schema 1");
        var members = party.GetProperty("members");
        var self = members[0]; var stranger = members[1];
        if (members.GetArrayLength() != 2 || self.GetProperty("slot").GetInt32() != 0 || self.GetProperty("status").GetString() != "leader"
            || !self.GetProperty("self").GetBoolean() || self.GetProperty("battleTag").GetString() != "本机#1001"
            || self.GetProperty("duosRating").ValueKind != JsonValueKind.Null || self.GetProperty("accountHi").GetString() != "144115211015832391")
            throw new Exception("self member fields not preserved");
        if (stranger.GetProperty("battleTag").ValueKind != JsonValueKind.Null || stranger.GetProperty("duosRating").GetInt32() != 8400
            || stranger.GetProperty("name").GetString() != "陌生人" || stranger.GetProperty("readied").GetBoolean())
            throw new Exception("nonfriend member fields not preserved");
        if (party.TryGetProperty("diagnostic", out _)) throw new Exception("bridge diagnostic leaked into status body");
        if (bodies[1].TryGetProperty("party", out _)) throw new Exception("stale party roster was sent");
        if (!bodies[1].TryGetProperty("gameState", out _)) throw new Exception("status heartbeat lost gameState");

        var absent = await StatusBodies(() => null, _ => Task.CompletedTask);
        if (absent.Any(body => body.TryGetProperty("party", out _))) throw new Exception("absent party roster was sent");
    }

    private static async Task<List<JsonElement>> StatusBodies(Func<object?> partyStatus, Func<int, Task> betweenTicks)
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("party-device", "party-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth);
        var bodies = new List<JsonElement>();
        using var handler = new Handler(async request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/status", StringComparison.Ordinal))
                bodies.Add(JsonDocument.Parse(await request.Content!.ReadAsStringAsync()).RootElement.Clone());
            string body = path.EndsWith("/sessions", StringComparison.Ordinal) ? "{\"sessionToken\":\"s\"}"
                : path.EndsWith("/captures", StringComparison.Ordinal) ? "{\"captureId\":\"party-capture\",\"ack\":0}"
                : "{\"webState\":{\"state\":\"paired_idle\"}}";
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var worker = new IngestV2UploadWorker(store, new IngestV2Session(client, auth.DeviceToken), () => auth,
            () => IngestV2CaptureGate.Decide("in_room", false, false), true, partyStatus: partyStatus);
        for (int tick = 0; tick < 2; tick++)
        {
            await worker.TickAsync();
            await betweenTicks(tick + 1);
        }
        return bodies;
    }
}
