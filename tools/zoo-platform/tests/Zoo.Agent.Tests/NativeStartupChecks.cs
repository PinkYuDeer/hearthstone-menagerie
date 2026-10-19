using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class NativeStartupChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1")
        + Line("    tag=STATE value=RUNNING") + Line("    tag=TURN value=1")
        + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    private static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json") };

    public static async Task DelayedServer()
    {
        foreach (bool fileExistsAtLaunch in new[] { true, false })
        {
            using var f = new Fixture();
            var options = f.Options with { PersistSemanticJournal = false };
            string path = Path.Combine(f.Directory, "Power.log");
            if (fileExistsAtLaunch) File.WriteAllText(path, Game);
            using (var seed = new SpoolStore(options))
            {
                seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
                seed.SetSetting("nativePrivacyServer", options.ServerUrl);
                seed.BindCapture(new("old-device", "old-replay-capture", "epoch", "profile"));
                seed.SetSetting("nativeGameSessionId", "old-replay-session");
                seed.SetSetting("nativeRoomId", "old-replay-room");
            }
            var sessions = new MemoryAccountSessionStore();
            sessions.Save(new("account-token", "account", "本机#1000", options.ServerUrl, AgentHost.PrivacyVersion));
            bool online = false; int handshakes = 0;
            var scopes = new Dictionary<string, string>();
            var uploaded = new List<(string Capture, string Session, string Kind)>();
            var presences = new List<(string? Session, bool Active)>();
            using var handler = new Handler(async request =>
            {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/handshake", StringComparison.Ordinal))
                {
                    handshakes++;
                    if (!online) throw new HttpRequestException("fixture server not started");
                    using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                    presences.Add((body.RootElement.TryGetProperty("gameSessionId", out var id) ? id.GetString() : null,
                        body.RootElement.GetProperty("gameActive").GetBoolean()));
                    string capture = "waiting-capture";
                    if (body.RootElement.TryGetProperty("gameSessionId", out var game))
                    {
                        string session = game.GetString()!;
                        Require(session != "old-replay-session", "A drained saved replay receiver was reported as the current live game.");
                        if (!scopes.TryGetValue(session, out capture!)) scopes[session] = capture = "game-" + scopes.Count;
                    }
                    return Json(new { status = "ready", accountId = "account", binding = new {
                        deviceToken = "device", captureId = capture, roomId = "room-" + capture,
                        profileDigest = "profile", serverRecoveryEpoch = "epoch" } });
                }
                if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" });
                var items = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
                string target = route.Split('/')[4];
                foreach (var item in items)
                {
                    var e = item.Payload.GetProperty("event");
                    uploaded.Add((target, e.GetProperty("sessionId").GetString()!, e.GetProperty("kind").GetString()!));
                }
                return BatchChecks.Response(items, route.EndsWith("/batch", StringComparison.Ordinal), captureId: target);
            });
            await using var host = new AgentHost(options, new MemoryCredentials(new("old-device", "old-replay-capture", "epoch", "profile")), handler, accountSessionStore: sessions);
            var initial = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
            Require(!initial.GetProperty("gameActive").GetBoolean() && initial.GetProperty("gameRound").GetInt32() == 0
                && initial.GetProperty("gameSessionId").ValueKind == JsonValueKind.Null, "Restart invented a live game from a saved receiver.");
            await host.TickAsync();
            Require(handshakes == 1 && (await host.ExecuteAsync("getStatus", AgentJson.Element(new { })))
                .GetProperty("sources").GetArrayLength() == 0, "Offline startup parsed logs before its first authenticated handshake.");
            File.AppendAllText(path, Game);
            online = true;
            await host.ExecuteAsync("handshake", AgentJson.Element(new { }));
            for (int i = 0; i < 12; i++) await host.TickAsync();
            Require(presences[0] == (null, false), "Waiting after startup did not report inactive presence independently of the saved receiver.");
            Require(scopes.Count == 1 && uploaded.Count(e => e.Kind == "game_started") == 1,
                "The game started during server downtime was skipped, or pre-launch history was imported.");
            Require(uploaded.All(e => e.Capture != "waiting-capture"), "Unbound new-game events entered the waiting room.");
            File.AppendAllText(path, Game);
            for (int i = 0; i < 12; i++) await host.TickAsync();
            Require(scopes.Count == 2 && uploaded.Count(e => e.Kind == "game_started") == 2, "The following game retained the old room.");
            Require(uploaded.All(e => scopes[e.Session] == e.Capture), "An event crossed a game receiver boundary.");
            var playing = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
            Require(playing.GetProperty("gameActive").GetBoolean() && playing.GetProperty("gameRound").GetInt32() == 1,
                "A locally observed active game did not expose its actual round.");
            await host.ExecuteAsync("handshake", AgentJson.Element(new { }));
            Require(presences[^1].Active && presences[^1].Session is not null, "An active game did not report its session in the presence handshake.");
            File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
            for (int i = 0; i < 4; i++) await host.TickAsync();
            await host.ExecuteAsync("handshake", AgentJson.Element(new { }));
            Require(!presences[^1].Active && presences[^1].Session is not null,
                "A retained ended-game receiver was mistaken for active presence.");
            var ended = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
            Require(!ended.GetProperty("gameActive").GetBoolean() && ended.GetProperty("gameRound").GetInt32() == 0
                && ended.GetProperty("connectionState").GetString() == "waiting_game"
                && ended.GetProperty("gamePhase").GetString() == "complete", "A completed game kept a current-round indicator outside the game.");
        }
    }
}
