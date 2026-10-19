using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class SimulationRoomChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json") };

    public static async Task SeatingBeforeInput()
    {
        using var fixture = new Fixture();
        string live = fixture.PowerFile("");
        string replay = Path.Combine(fixture.Directory, "replay.log");
        File.WriteAllText(replay, Line("CREATE_GAME") + Line("GameEntity EntityID=1")
            + Line("    tag=CARDTYPE value=GAME") + Line("    tag=STATE value=RUNNING")
            + Line("    tag=TURN value=1") + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
            + Line("    tag=CARDTYPE value=PLAYER") + Line("    tag=HERO_ENTITY value=107")
            + Line("FULL_ENTITY - Creating ID=107 CardID=HERO_01") + Line("    tag=CARDTYPE value=HERO")
            + Line("    tag=CONTROLLER value=8") + Line("    tag=HEALTH value=30")
            + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1")
            + Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
        bool assigned = false;
        string? run = null;
        var setupRuns = new List<string>();
        var boundRuns = new List<string>();
        int uploads = 0;
        using var handler = new Handler(async request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/login", StringComparison.Ordinal))
                return Json(new { sessionToken = "session", account = new { id = "account", name = "fixture#1" } });
            if (route.EndsWith("/handshake", StringComparison.Ordinal))
            {
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                var value = body.RootElement;
                bool simulation = value.TryGetProperty("simulation", out var config);
                if (!simulation) return Json(new { status = "waiting_room", accountId = "account" });
                run = config.GetProperty("runId").GetString();
                bool setup = config.TryGetProperty("setupOnly", out var flag) && flag.GetBoolean();
                if (setup)
                {
                    Require(!value.TryGetProperty("gameSessionId", out _) && !value.TryGetProperty("previousGameSessionId", out _)
                        && !value.GetProperty("gameActive").GetBoolean(), "Setup handshake leaked an old game or invented a live game.");
                    setupRuns.Add(run!);
                }
                else
                {
                    Require(assigned && value.GetProperty("gameSessionId").GetString()!.Length > 0,
                        "Log input was bound before animal allocation.");
                    boundRuns.Add(run!);
                }
                return Json(new { status = "ready", accountId = "account", simulationReady = assigned,
                    binding = new { deviceToken = "device", captureId = "capture-" + run, roomId = "room-" + run,
                        profileDigest = "profile", serverRecoveryEpoch = "epoch" } });
            }
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" });
            var items = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
            uploads += items.Length;
            return BatchChecks.Response(items, route.EndsWith("/batch", StringComparison.Ordinal), captureId: "capture-" + run);
        });
        await using var host = new AgentHost(fixture.Options with { FixtureInput = live, PersistSemanticJournal = false },
            new MemoryCredentials(), handler, logLocator: () => null);
        await host.ExecuteAsync("login", AgentJson.Element(new { name = "fixture#1", password = "test", privacyAccepted = true,
            privacyVersion = AgentHost.PrivacyVersion, rememberMe = false }));
        await host.ExecuteAsync("simulationSelect", AgentJson.Element(new { path = replay }));
        await host.ExecuteAsync("simulationStart", AgentJson.Element(new { authorized = true, speed = 64 }));
        for (int i = 0; i < 3; i++) await host.TickAsync();
        var seating = await host.ExecuteAsync("getStatus", Empty);
        string originalRun = seating.GetProperty("simulation").GetProperty("runId").GetString()!;
        Require(seating.GetProperty("simulation").GetProperty("state").GetString() == "seating"
            && seating.GetProperty("simulation").GetProperty("positionBytes").GetString() == "0"
            && !seating.GetProperty("captureEnabled").GetBoolean() && uploads == 0 && setupRuns.Count == 1,
            "Seating consumed input or did not establish its empty receiver.");
        Require(seating.GetProperty("roomId").GetString() == "room-" + originalRun, "Seating did not expose the prepared room.");
        bool rejected = false;
        try { await host.ExecuteAsync("simulationStart", AgentJson.Element(new { authorized = true })); }
        catch (InvalidOperationException) { rejected = true; }
        Require(rejected, "A duplicate start replaced the pending animal allocation.");
        assigned = true;
        await Task.Delay(5100); // Real retry cadence must remain bounded while the website prepares the room.
        for (int i = 0; i < 20; i++) await host.TickAsync();
        var finished = await host.ExecuteAsync("getStatus", Empty);
        Require(setupRuns.Count == 2 && setupRuns.All(id => id == originalRun)
            && boundRuns.Count > 0 && boundRuns.All(id => id == originalRun) && uploads > 0,
            "Assigned room did not resume input and bind the same replay run.");
        Require(finished.GetProperty("simulation").GetProperty("state").GetString() == "completed"
            && finished.GetProperty("pendingFrames").GetInt64() == 0, "Replay did not complete and drain after allocation.");
        var idle = await host.ExecuteAsync("simulationLive", Empty);
        Require(!idle.GetProperty("isSimulation").GetBoolean() && !idle.GetProperty("gameActive").GetBoolean()
            && idle.GetProperty("roomId").ValueKind == JsonValueKind.Null, "Return to live retained replay game state.");
        await host.ExecuteAsync("simulationStart", AgentJson.Element(new { authorized = true }));
        var restarted = await host.ExecuteAsync("getStatus", Empty);
        Require(restarted.GetProperty("simulation").GetProperty("state").GetString() == "seating"
            && restarted.GetProperty("simulation").GetProperty("runId").GetString() != originalRun,
            "Replay skipped seating or reused the previous run.");
    }
}
