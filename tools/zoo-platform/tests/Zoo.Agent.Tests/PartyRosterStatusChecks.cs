using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

/// <summary>Pre-game party roster: live watcher, revisions, send-only-on-change heartbeat.</summary>
internal static class PartyRosterStatusChecks
{
    private static PartyRosterObservation Roster(params PartyRosterMember[] members) =>
        new(1, DateTimeOffset.Parse("2026-10-27T18:14:53Z"), PartyRosterObservation.BridgeSource, members);

    private static readonly PartyRosterMember Self = new(0, "leader", false, true, "144115211015832391", "1000000001", "本机", "本机#1001", null);
    private static readonly PartyRosterMember Stranger = new(1, "joined", false, false, "144115211015832391", "1000000002", "陌生人", null, 8400);
    private static JsonElement Echo(string json) => JsonDocument.Parse(json).RootElement.Clone();

    public static Task RevisionAndDecisions()
    {
        var revision = PartyRosterMonitor.Revision([Self, Stranger]);
        if (revision.Length != 32 || revision.Any(c => !Uri.IsHexDigit(c) || char.IsUpper(c))) throw new Exception("revision is not 32 lowercase hex");
        if (PartyRosterMonitor.Revision([Stranger, Self]) != revision) throw new Exception("revision depends on member order");
        if (PartyRosterMonitor.Revision([Self, Stranger with { Status = "joining" }]) == revision
            || PartyRosterMonitor.Revision([Self, Stranger with { DuosRating = 8401 }]) == revision
            || PartyRosterMonitor.Revision([Self]) == revision) throw new Exception("changed roster kept its revision");

        var monitor = new PartyRosterMonitor((_, _) => Task.CompletedTask, () => true);
        var changes = 0; monitor.Changed += () => changes++;
        if (monitor.StatusDecision().Action != PartyStatusAction.Omit) throw new Exception("no party and nothing acknowledged must omit");
        monitor.Observe(Roster(Self, Stranger));
        var decision = monitor.StatusDecision();
        if (decision.Action != PartyStatusAction.SendRoster || changes != 1 || monitor.DesiredRevision != revision)
            throw new Exception("new roster was not sent or did not wake");
        var body = JsonSerializer.SerializeToElement(decision.Roster, AgentJson.Options);
        if (body.GetProperty("revision").GetString() != revision || body.GetProperty("schema").GetInt32() != 1
            || body.GetProperty("observedAt").GetString() != "2026-10-27T18:14:53Z" || body.GetProperty("members").GetArrayLength() != 2)
            throw new Exception("party object does not follow schema 1 with revision");
        monitor.Observe(Roster(Stranger, Self) with { ObservedAt = DateTimeOffset.UtcNow, Diagnostic = "party_planner:X" });
        if (changes != 1) throw new Exception("identical roster (new observedAt/diagnostic) woke the loop");
        monitor.Acknowledge(Echo("{\"webState\":{}}"));
        if (monitor.StatusDecision().Action != PartyStatusAction.SendRoster) throw new Exception("missing echo was treated as acknowledgement");
        monitor.Acknowledge(Echo("{\"partyRevision\":\"" + revision + "\"}"));
        if (monitor.StatusDecision().Action != PartyStatusAction.Omit) throw new Exception("acknowledged revision was resent");
        monitor.Acknowledge(Echo("{}"));
        if (monitor.StatusDecision().Action != PartyStatusAction.Omit) throw new Exception("response without partyRevision changed the acknowledgement");
        monitor.Acknowledge(Echo("{\"partyRevision\":null}"));
        if (monitor.StatusDecision().Action != PartyStatusAction.SendRoster) throw new Exception("server restart (echo null) did not resend");
        monitor.Acknowledge(Echo("{\"partyRevision\":\"" + revision + "\"}"));
        monitor.Observe(Roster());
        if (monitor.StatusDecision().Action != PartyStatusAction.SendNull || changes != 2) throw new Exception("dissolved party did not send null");
        monitor.Acknowledge(Echo("{\"partyRevision\":null}"));
        if (monitor.StatusDecision().Action != PartyStatusAction.Omit) throw new Exception("acknowledged null was resent");
        monitor.Observe(Roster(Self));
        monitor.Acknowledge(Echo("{\"partyRevision\":\"rejected-by-server\"}"));
        if (monitor.StatusDecision().Action != PartyStatusAction.SendRoster) throw new Exception("a different echoed revision must not suppress the roster");
        monitor.Clear();
        if (monitor.StatusDecision().Action != PartyStatusAction.SendNull || monitor.DesiredRevision is not null)
            throw new Exception("clearing must send null to a server that still holds a roster");
        return Task.CompletedTask;
    }

    public static async Task WatcherLifecycle()
    {
        var starts = 0; var running = true;
        var delays = new System.Collections.Concurrent.ConcurrentQueue<TimeSpan>();
        Action<PartyRosterObservation>? emit = null;
        var bridgeExit = new TaskCompletionSource();
        var monitor = new PartyRosterMonitor(async (onRoster, ct) =>
        {
            starts++; emit = onRoster;
            using var registration = ct.Register(() => bridgeExit.TrySetResult());
            await bridgeExit.Task;
        }, () => running, async (time, ct) => { delays.Enqueue(time); await Task.Delay(10, ct); });
        var wakes = 0; monitor.Changed += () => wakes++;
        monitor.Tick(true, CancellationToken.None);
        await Until(() => emit is not null);
        monitor.Tick(true, CancellationToken.None);
        if (starts != 1 || !monitor.Watching) throw new Exception("watcher not kept as one background bridge");
        emit!(Roster(Self, Stranger));
        if (wakes != 1 || monitor.DesiredRevision is null) throw new Exception("watch line did not update the roster and wake");
        emit(Roster(Self, Stranger));
        if (wakes != 1) throw new Exception("repeated watch line woke the loop");

        // Bridge exits: roster is no longer live, restart after backoff.
        var firstEmit = emit; emit = null;
        bridgeExit.SetResult(); bridgeExit = new TaskCompletionSource();
        await Until(() => emit is not null);
        if (starts != 2 || monitor.DesiredRevision is not null || wakes != 2 || delays.ToArray()[0] != PartyRosterMonitor.InitialBackoff)
            throw new Exception("bridge exit did not clear and restart with backoff");
        var secondEmit = emit; emit = null;
        bridgeExit.SetResult(); bridgeExit = new TaskCompletionSource();
        await Until(() => emit is not null);
        if (delays.ToArray()[1] != PartyRosterMonitor.InitialBackoff * 2) throw new Exception("backoff did not grow");

        // Disabling cancels the bridge; a stopped watcher's late line is ignored.
        monitor.Tick(false, CancellationToken.None);
        await monitor.WhenStopped();
        firstEmit(Roster(Self)); secondEmit!(Roster(Self));
        if (monitor.Watching || monitor.DesiredRevision is not null) throw new Exception("disabled watcher kept running or accepted late lines");

        // No game: the bridge is not started.
        running = false; var before = starts; emit = null;
        monitor.Tick(true, CancellationToken.None);
        await Until(() => delays.Count(d => d == PartyRosterMonitor.GameProbeInterval) >= 2);
        if (starts != before) throw new Exception("bridge started without a game process");
        using var shutdown = new CancellationTokenSource(); shutdown.Cancel();
        monitor.Tick(true, shutdown.Token);
        await monitor.WhenStopped();
        if (monitor.Watching) throw new Exception("shutdown did not stop the watcher");

        // Failures never escape the supervisor.
        var throwing = new PartyRosterMonitor((_, _) => throw new InvalidOperationException("bridge"), () => true,
            async (_, ct) => { await Task.Yield(); ct.ThrowIfCancellationRequested(); });
        throwing.Tick(true, CancellationToken.None);
        await Task.Delay(50);
        throwing.Clear(); await throwing.WhenStopped();
        if (throwing.DesiredRevision is not null) throw new Exception("failed bridge produced a roster");
    }

    public static async Task StatusBodyFollowsDecision()
    {
        var monitor = new PartyRosterMonitor((_, _) => Task.CompletedTask, () => true);
        var revision = PartyRosterMonitor.Revision([Self, Stranger]);
        var bodies = await StatusBodies(monitor, tick =>
        {
            if (tick == 2) monitor.Observe(Roster(Self, Stranger));
            if (tick == 5) monitor.Observe(Roster());
        }, ticks: 6, echo: heartbeat => heartbeat switch
        {
            // 2: server stores and echoes the roster; 3: server restarted (echo null);
            // 4: roster resent and echoed; 5: null sent and echoed.
            2 or 4 => "\"partyRevision\":\"" + revision + "\",",
            3 or 5 => "\"partyRevision\":null,",
            _ => ""
        });
        if (bodies.Count != 6) throw new Exception("expected six status heartbeats: " + bodies.Count);
        if (bodies[0].TryGetProperty("party", out _)) throw new Exception("no party must omit the property");
        if (!bodies[1].TryGetProperty("party", out var party) || party.ValueKind != JsonValueKind.Object)
            throw new Exception("changed roster missing from status body");
        var self = party.GetProperty("members")[0]; var stranger = party.GetProperty("members")[1];
        if (party.GetProperty("revision").GetString() != PartyRosterMonitor.Revision([Self, Stranger])
            || party.GetProperty("source").GetString() != "hearthmirror_party" || party.TryGetProperty("diagnostic", out _)
            || !self.GetProperty("self").GetBoolean() || self.GetProperty("duosRating").ValueKind != JsonValueKind.Null
            || stranger.GetProperty("battleTag").ValueKind != JsonValueKind.Null || stranger.GetProperty("duosRating").GetInt32() != 8400
            || stranger.GetProperty("accountLo").GetString() != "1000000002")
            throw new Exception("party object fields not preserved");
        if (bodies[2].TryGetProperty("party", out _)) throw new Exception("acknowledged roster was resent");
        if (!bodies[3].TryGetProperty("party", out var resent) || resent.ValueKind != JsonValueKind.Object)
            throw new Exception("roster not resent after server restart");
        if (!bodies[4].TryGetProperty("party", out var cleared) || cleared.ValueKind != JsonValueKind.Null)
            throw new Exception("dissolved party did not send explicit null");
        if (bodies[5].TryGetProperty("party", out _)) throw new Exception("acknowledged null was resent");
        if (bodies.Any(body => !body.TryGetProperty("gameState", out var game) || !game.GetProperty("gameActive").ValueKind.Equals(JsonValueKind.False)
            || body.GetProperty("captureId").GetString() != "party-capture"))
            throw new Exception("status heartbeat lost captureId or camelCase gameState");
    }

    public static async Task HostWakesOnPartyChange()
    {
        // A desired-revision change ends AgentHost's idle wait instead of waiting PollInterval.
        using var fixture = new Fixture();
        var options = fixture.Options with
        {
            PollInterval = TimeSpan.FromSeconds(30), LogDirectory = null,
            IdentityBridgePath = Path.Combine(fixture.Directory, "missing-bridge.exe"), IdentityLibraryDirectory = fixture.Directory
        };
        var passes = 0;
        using var handler = new Handler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}", Encoding.UTF8, "application/json") }));
        // The log locator runs once per loop pass while no directory is known.
        await using var host = new AgentHost(options, new MemoryCredentials(), handler, logLocator: () => { Interlocked.Increment(ref passes); return null; });
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(25));
        var run = host.RunAsync(stop.Token);
        await Until(() => Volatile.Read(ref passes) >= 2);
        await Task.Delay(200);
        var idle = Volatile.Read(ref passes);
        await Task.Delay(300);
        if (Volatile.Read(ref passes) != idle) throw new Exception("loop was not idle before the wake check");
        host.PartyRoster!.Observe(Roster(Self, Stranger));
        await Until(() => Volatile.Read(ref passes) > idle);
        // A pass may consult the locator more than once; let it finish before sampling. Capture is
        // disabled here, so that pass also clears the roster (itself a change and one more wake).
        await Task.Delay(500);
        if (host.PartyRoster.DesiredRevision is not null) throw new Exception("disabled capture kept the party roster");
        var woken = Volatile.Read(ref passes);
        host.PartyRoster.Observe(Roster());
        await Task.Delay(300);
        if (Volatile.Read(ref passes) != woken) throw new Exception("an unchanged roster woke the loop");
        stop.Cancel();
        await run;
    }

    private static async Task<List<JsonElement>> StatusBodies(PartyRosterMonitor monitor, Action<int> beforeTick, int ticks, Func<int, string> echo)
    {
        using var fixture = new Fixture();
        var auth = new DeviceCredential("party-device", "party-capture", "epoch", "profile");
        using var store = new SpoolStore(fixture.Options); store.BindCapture(auth);
        var bodies = new List<JsonElement>();
        using var handler = new Handler(async request =>
        {
            string path = request.RequestUri!.AbsolutePath;
            string body = path.EndsWith("/sessions", StringComparison.Ordinal) ? "{\"sessionToken\":\"s\"}"
                : "{\"captureId\":\"party-capture\",\"ack\":0}";
            if (path.EndsWith("/status", StringComparison.Ordinal))
            {
                bodies.Add(JsonDocument.Parse(await request.Content!.ReadAsStringAsync()).RootElement.Clone());
                body = "{" + echo(bodies.Count) + "\"webState\":{\"state\":\"paired_idle\"}}";
            }
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        });
        using var client = new IngestV2Client("https://example.test", handler);
        var session = new IngestV2Session(client, auth.DeviceToken) { StatusObserved = monitor.Acknowledge };
        var worker = new IngestV2UploadWorker(store, session, () => auth,
            () => IngestV2CaptureGate.Decide("in_room", false, false), true, partyStatus: monitor.StatusDecision);
        for (int tick = 1; tick <= ticks; tick++)
        {
            beforeTick(tick);
            await worker.TickAsync();
        }
        return bodies;
    }

    private static async Task Until(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (!condition())
        {
            if (DateTime.UtcNow > deadline) throw new Exception("condition not reached");
            await Task.Delay(10);
        }
    }
}
