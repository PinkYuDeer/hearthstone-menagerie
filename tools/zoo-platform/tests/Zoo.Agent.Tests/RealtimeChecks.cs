using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class RealtimeChecks
{
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static readonly DeviceCredential Auth = new("token", "realtime", "epoch", "profile");
    public static Task UpgradeAndPartialLine()
    {
        using var fixture = new Fixture();
        CollectorEvent State(string id, int round) => new(id, 0, "recruitment_snapshot", "game", round, "recruit",
            DateTimeOffset.UtcNow, null, "fixture", 0, false, new { viewPlayerId = 1, board = new[] { id } });
        string claimed;
        using (var store = new SpoolStore(fixture.Options with { DiagnosticRaw = true }))
        {
            store.BindCapture(Auth); store.CommitSemantic(null, null, [], [State("in-flight", 1)]);
            claimed = JsonSerializer.Serialize(store.NextObservations(true).Single().Metadata, AgentJson.Options);
            store.CommitSemantic(null, null, [], [State("old1", 1), State("old2", 2), State("latest", 3),
                State("damage", 2) with { Kind = "combat_result", Data = new { healthLost = 3 } }]);
        }
        using (var store = new SpoolStore(fixture.Options))
        {
            Require(store.PendingSemantic().Count == 3, "Upgrade failed to compact only never-dispatched snapshots.");
            Require(JsonSerializer.Serialize(store.NextSemanticObservation()!.Metadata, AgentJson.Options) == claimed, "Upgrade changed an in-flight payload.");
            store.CommitSemantic(null, null, [], [State("newest", 4)]);
            Require(store.PendingSemantic().Count == 3, "Migrated keys did not accept later same-scope snapshots.");
        }
        using var partialFixture = new Fixture(); string path = partialFixture.PowerFile("unfinished line");
        var options = partialFixture.Options with { FixtureInput = path, FrameBytes = 4 };
        using var spool = new SpoolStore(options); using var collector = new LocalSemanticCollector(spool, options);
        collector.Tick(partialFixture.Directory);
        Require(collector.HasUnreadInput, "Unread bytes were treated as idle.");
        while (collector.HasUnreadInput) collector.Tick(partialFixture.Directory);
        Require(!collector.CaughtUp, "A partial line was treated as a complete identity boundary.");
        File.AppendAllText(path, "\n");
        Require(collector.HasUnreadInput, "An appended newline was not eligible for immediate reading.");
        collector.Tick(partialFixture.Directory);
        Require(collector.CaughtUp && !collector.HasUnreadInput, "A fully consumed line keeps the host spinning.");
        File.AppendAllText(path, new string('x', 64));
        bool reachedHorizon = false;
        for (int i = 0; i < 32; i++)
        {
            collector.Tick(partialFixture.Directory);
            if (!collector.ContinueCatchUp()) { reachedHorizon = true; break; }
            File.AppendAllText(path, new string('x', 16));
        }
        Require(reachedHorizon && collector.HasUnreadInput,
            "A continuously growing source starved the upload opportunity by moving its catch-up horizon.");
        return Task.CompletedTask;
    }
    public static Task LatestStateAndEvidence()
    {
        using var fixture = new Fixture(); using var store = new SpoolStore(fixture.Options); store.BindCapture(Auth);
        CollectorEvent Event(string id, string kind, int round, object data, string phase = "recruit")
            => new(id, 0, kind, "game", round, phase, DateTimeOffset.UtcNow, null, "fixture", 0, false, data);
        for (int round = 1; round <= 4; round++)
        {
            store.CommitSemantic(null, null, [], [Event($"round-{round}", "round_changed", round, new { round })]);
            var events = new List<CollectorEvent>();
            for (int update = 1; update <= 100; update++)
            {
                events.Add(Event($"recruit-{round}-{update}", "recruitment_snapshot", round, new { viewPlayerId = 1, board = new[] { update } }));
                events.Add(Event($"shop-{round}-{update}", "shop_snapshot", round, new { viewPlayerId = 1, offers = new[] { update } }));
                events.Add(Event($"counter-{round}-{update}", "recruitment_counters", round, new { playerId = 1, round, refreshesThisRound = update, coinsSpentThisRound = update * 3 }));
                events.Add(Event($"trace-{round}-{update}", "recruitment_trace", round, new { playerId = 1, action = "state_change", changes = new[] { update } }));
                events.Add(Event($"combat-trace-{round}-{update}", "combat_trace", round, new { localPlayerId = 1, opponentPlayerId = 2, changes = new[] { update } }, "combat"));
            }
            events.Add(Event($"mint-{round}", "recruitment_trace", round, new { playerId = 1, action = "mint_coin" }));
            events.Add(Event($"battle-{round}", "combat_result", round, new { localPlayerId = 1, opponentPlayerId = 2, healthLost = round }, "combat"));
            events.Add(Event($"board-{round}", "board_snapshot", round, new { localPlayerId = 1, opponentPlayerId = 2, friendlyBoard = new[] { round } }, "combat"));
            store.CommitSemantic(null, null, [], events);
        }
        var queued = store.NextObservations(true).Select(o => o.Metadata.Payload.GetProperty("event")).ToArray();
        string? Kind(JsonElement e) => e.GetProperty("kind").GetString();
        Require(queued.Count(e => Kind(e) == "recruitment_snapshot") == 1 && queued.Count(e => Kind(e) == "shop_snapshot") == 1,
            "Replaceable display snapshots accumulated across rounds.");
        Require(queued.Where(e => Kind(e) is "recruitment_snapshot" or "shop_snapshot").All(e => e.GetProperty("gameRound").GetInt32() == 4), "Stale display round survived.");
        Require(queued.Count(e => Kind(e) == "combat_result") == 4 && queued.Count(e => Kind(e) == "board_snapshot") == 4,
            "Damage or per-round identity/pairing evidence disappeared.");
        var counters = queued.Where(e => Kind(e) == "recruitment_counters").ToArray();
        Require(counters.Length == 4 && counters.All(e => e.GetProperty("data").GetProperty("refreshesThisRound").GetInt32() == 100), "Per-round latest counters disappeared or became deltas.");
        Require(queued.Count(e => Kind(e) == "combat_trace") == 4 && queued.Count(e => Kind(e) == "recruitment_trace") == 8,
            "Visual trace backlog survived, or an actual mint action was lost.");
        return Task.CompletedTask;
    }

    public static async Task LargeLogCatchUp()
    {
        using var fixture = new Fixture();
        string game = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
        string path = fixture.PowerFile("");
        using (var writer = new StreamWriter(path, false, new UTF8Encoding(false)))
        {
            string noise = new('x', 1023);
            // Event-free intervals on both sides of two games are intentional:
            // upload success is not a usable signal that log reading should run.
            for (int half = 0; half < 2; half++)
            {
                for (int i = 0; i < 16 * 1024; i++) writer.WriteLine(noise);
                writer.Write(game);
            }
        }
        long length = new FileInfo(path).Length;
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false, PollInterval = TimeSpan.FromSeconds(5) };
        using (var store = new SpoolStore(options))
        {
            store.SetSetting("capturePlan", AgentJson.Element(new { schemaVersion = 1, mode = "test", eventKinds = SemanticCapturePlan.DetailKinds }).GetRawText());
        }
        var delivered = new List<Observation>(); int requests = 0; AgentHost? host = null;
        using var handler = new Handler(async request =>
        {
            if (request.Method == HttpMethod.Get) return new(System.Net.HttpStatusCode.OK)
                { Content = new StringContent("{\"tasks\":[],\"serverRecoveryEpoch\":\"epoch\"}") };
            var status = await host!.ExecuteAsync("getStatus", AgentJson.Element(new { }));
            Require(status.GetProperty("sources")[0].GetProperty("spooledOffset").GetString() == length.ToString(), "A network request claimed stale state before the log tail.");
            var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
            delivered.AddRange(observations); requests++; await Task.Delay(10);
            return BatchChecks.Response(observations, request.RequestUri!.AbsolutePath.EndsWith("/batch"), captureId: Auth.CaptureId);
        });
        await using var runningHost = host = new AgentHost(options, new MemoryCredentials(Auth), handler);
        await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true }));
        using var cancellation = new CancellationTokenSource();
        var watch = Stopwatch.StartNew(); var running = host.RunAsync(cancellation.Token);
        try
        {
            while (true)
            {
                var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
                Require(watch.Elapsed < TimeSpan.FromSeconds(20), "Large log was throttled by PollInterval or per-chunk network pacing.");
                if (requests > 0 && status.GetProperty("pendingFrames").GetInt32() == 0) break;
                await Task.Delay(10);
            }
            var events = delivered.Select(o => o.Payload.GetProperty("event")).ToArray();
            Require(events.Count(e => e.GetProperty("kind").GetString() == "game_started") == 2
                && events.Where(e => e.GetProperty("kind").GetString() == "combat_result").Select(e => e.GetProperty("sessionId").GetString()).Distinct().Count() == 2,
                "Catching up skipped a game or its combat evidence.");
            Console.WriteLine($"REALTIME: {length / 1048576d:F1} MiB / two games / {requests} requests / {watch.ElapsedMilliseconds} ms; PollInterval=5 s.");
        }
        finally { cancellation.Cancel(); await running; }
    }

    public static Task DenseRecruitment()
    {
        using var fixture = new Fixture();
        string game = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
        string path = fixture.PowerFile(game[..game.IndexOf("D 12:00:00.0000081", StringComparison.Ordinal)]);
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "test", eventKinds = SemanticCapturePlan.DetailKinds }));
        do { collector.Tick(fixture.Directory); } while (collector.HasUnreadInput);
        Require(collector.ObserveFreshIdentity(new("同名#1111", new("18446744073709551600", "9007199254740993"), "current-game",
            [new(1, "同名#1111", new("18446744073709551600", "9007199254740993"), "TB_BaconShop_HERO_01")],
            "windows_hearthmirror_bridge", DateTimeOffset.UtcNow)), "Dense fixture lacked a confirmed local view.");
        using (var writer = new StreamWriter(path, true, new UTF8Encoding(false)))
        {
            for (int round = 1; round <= 3; round++)
            {
                writer.WriteLine($"D 12:00:00.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value={round * 2 - 1}");
                for (int i = 1; i <= 2000; i++)
                    writer.WriteLine($"D 12:00:00.{i:D7} GameState.DebugPrintPower() - TAG_CHANGE Entity=10 tag=ATK value={round * 2000 + i}");
            }
        }
        var watch = Stopwatch.StartNew();
        do { collector.Tick(fixture.Directory); } while (collector.HasUnreadInput);
        var observations = store.NextObservations(true);
        var events = observations.Select(o => o.Metadata.Payload.GetProperty("event")).ToArray();
        var state = events.Last(e => e.GetProperty("kind").GetString() == "recruitment_snapshot");
        Require(state.GetProperty("gameRound").GetInt32() == 3 && state.GetProperty("data").GetProperty("board")[0].GetProperty("attack").GetInt32() == 8000,
            "Dense catch-up lost the final entity value or final round.");
        Require(store.PendingSemantic().Count < 64 && events.Count(e => e.GetProperty("kind").GetString() == "recruitment_trace") <= 3,
            "Dense state deltas queued thousands of obsolete visual events.");
        Require(store.SemanticJournal().Length == 0, "Dense capture persisted a raw replay copy.");
        Console.WriteLine($"REALTIME dense: 6000 actual state changes / 3 rounds -> {observations.Length} observations / {watch.ElapsedMilliseconds} ms.");
        return Task.CompletedTask;
    }
}
