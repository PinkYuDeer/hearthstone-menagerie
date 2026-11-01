using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class MatchmakingChecks
{
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static string State(DateTimeOffset at, string state, string previous = "INVALID", bool combined = false)
        => $"I {at:HH:mm:ss.fffffff} {(combined ? "[GameNetLogger] " : "")}GameMgr.ChangeFindGameState() - state: {state}, previous state: {previous}\n";

    public static Task Progression()
    {
        using var f = new Fixture(); f.PowerFile("");
        var at = new DateTimeOffset(2026, 10, 23, 23, 59, 58, TimeSpan.FromHours(8));
        string path = Path.Combine(f.Directory, "GameNetLogger.log");
        File.WriteAllText(path, State(at.AddMinutes(-1), "BNET_QUEUE_ENTERED"));
        using var observer = new MatchmakingLogObserver(_ => "file", () => at);
        observer.Tick(f.Directory); Require(observer.Current is null, "Read before explicit input authorization.");
        observer.Arm(f.Directory); observer.Tick(f.Directory);
        Require(observer.Current is null, "Replayed an old queue on startup.");
        at = at.AddMilliseconds(100); File.AppendAllText(path, State(at, "CLIENT_STARTED")); observer.Tick(f.Directory);
        Require(observer.Current is null, "A spectator CLIENT_STARTED was treated as matchmaking.");
        at = at.AddMilliseconds(100); File.AppendAllText(path, State(at, "BNET_QUEUE_ENTERED")); observer.Tick(f.Directory);
        var first = observer.Current!; Require(first is { Stage: "matching", Sequence: 1 }, "Queue entry was not observed before any game.");
        at = at.AddSeconds(1); File.AppendAllText(path, State(at, "SERVER_GAME_CONNECTING", "BNET_QUEUE_DELAYED")); observer.Tick(f.Directory);
        Require(observer.Current is { Stage: "connecting", Sequence: 2 } && observer.Current.AttemptId == first.AttemptId, "Connecting lost the queue attempt.");
        at = at.AddSeconds(1); File.AppendAllText(path, State(at, "SERVER_GAME_STARTED", "SERVER_GAME_CONNECTING") + State(at, "INVALID", "SERVER_GAME_STARTED")); observer.Tick(f.Directory);
        Require(observer.Current is { Stage: "waiting_hero_selection", Sequence: 3 } && observer.Current.ObservedAt.Date == at.Date, "Started/reset or midnight lost waiting-for-heroes.");
        File.AppendAllText(path, State(at.AddSeconds(-1), "BNET_QUEUE_UPDATED")); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "waiting_hero_selection", "An older queue line regressed the stage.");
        observer.Clear(); var idle = observer.Current!;
        Require(idle.Stage == "idle" && idle.Sequence == 4, "Hero handoff did not clear matchmaking.");
        at = at.AddSeconds(1); File.AppendAllText(path, State(at, "BNET_QUEUE_ENTERED")); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "matching" && observer.Current.AttemptId != first.AttemptId && observer.Current.Sequence > idle.Sequence, "A new attempt reused the old identity or sequence.");
        at = at.AddSeconds(1); File.AppendAllText(path, State(at, "INVALID", "BNET_QUEUE_ENTERED")); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "idle", "Queue cancellation was not cleared.");
        observer.Stop(); File.AppendAllText(path, State(at.AddSeconds(1), "BNET_QUEUE_ENTERED")); observer.Tick(f.Directory);
        Require(observer.Current is null, "Stopped observer continued reading.");
        observer.Arm(f.Directory); observer.Tick(f.Directory); Require(observer.Current is null, "Resume replayed unauthorized bytes.");
        return Task.CompletedTask;
    }

    public static Task LocalConcession()
    {
        // A mid-game concession reaches only the network log. Each fresh line
        // is taken once; lines before consent or outside the window never count.
        foreach (bool combined in new[] { false, true })
        {
            using var f = new Fixture(); f.PowerFile("");
            var at = new DateTimeOffset(2026, 11, 1, 0, 33, 0, TimeSpan.FromHours(-7));
            string path = Path.Combine(f.Directory, combined ? "Hearthstone.log" : "GameNetLogger.log");
            string Line(DateTimeOffset when) => $"I {when:HH:mm:ss.fffffff} {(combined ? "[GameNetLogger] " : "")}Player conceded the game\n";
            File.WriteAllText(path, Line(at.AddMinutes(-5)));
            using var observer = new MatchmakingLogObserver(_ => "file", () => at);
            observer.Arm(f.Directory); observer.Tick(f.Directory);
            Require(observer.TakeConcession() is null, "An old concession line was replayed on startup.");
            at = at.AddSeconds(4); File.AppendAllText(path, Line(at.AddMinutes(-3))); observer.Tick(f.Directory);
            Require(observer.TakeConcession() is null, "A stale concession outside the window was accepted.");
            at = at.AddSeconds(1); File.AppendAllText(path, Line(at)); observer.Tick(f.Directory);
            Require(observer.TakeConcession() == at, "A fresh concession was not observed.");
            Require(observer.TakeConcession() is null, "A concession was taken twice.");
            Require(observer.Current is null, "A concession changed the matchmaking stage.");
        }
        return Task.CompletedTask;
    }

    public static Task CancellationAndFailureRequeue()
    {
        // Names verified against the installed game's FindGameState enum and
        // GameMgr.FinalizeState. Cancel need not be followed by INVALID.
        foreach (bool combined in new[] { false, true })
        foreach (string terminal in new[] { "CLIENT_CANCELED", "CLIENT_ERROR", "BNET_QUEUE_CANCELED", "BNET_ERROR", "SERVER_GAME_CANCELED" })
        foreach (string stage in new[] { "matching", "connecting", "waiting_hero_selection" })
        {
            using var f = new Fixture(); f.PowerFile("");
            var at = new DateTimeOffset(2026, 10, 23, 22, 18, 49, TimeSpan.FromHours(8));
            string path = Path.Combine(f.Directory, combined ? "Hearthstone.log" : "GameNetLogger.log");
            File.WriteAllText(path, "");
            using var observer = new MatchmakingLogObserver(_ => "file", () => at);
            observer.Arm(f.Directory);
            void Append(string state, string previous = "INVALID")
            {
                at = at.AddSeconds(1); File.AppendAllText(path, State(at, state, previous, combined)); observer.Tick(f.Directory);
            }
            Append("BNET_QUEUE_ENTERED"); var first = observer.Current!;
            Append("BNET_QUEUE_ENTERED", "BNET_QUEUE_ENTERED");
            Require(observer.Current?.AttemptId == first.AttemptId, "Duplicate queue entry split one attempt.");
            if (stage != "matching") Append("SERVER_GAME_CONNECTING", "BNET_QUEUE_DELAYED");
            if (stage == "waiting_hero_selection") Append("SERVER_GAME_STARTED", "SERVER_GAME_CONNECTING");
            Append(terminal, "BNET_QUEUE_UPDATED"); var canceled = observer.Current!;
            Require(canceled.Stage == "idle" && canceled.AttemptId == first.AttemptId, $"{terminal} did not close {stage} on {(combined ? "fallback" : "primary")}.");
            if (terminal != "CLIENT_CANCELED") Append("INVALID", terminal);
            Require(observer.Current == canceled, "Terminal cleanup republished the canceled attempt.");
            Append("BNET_QUEUE_UPDATED", terminal);
            Append("BNET_QUEUE_DELAYED", "BNET_QUEUE_UPDATED");
            Append("SERVER_GAME_CONNECTING", "BNET_QUEUE_DELAYED");
            Append("SERVER_GAME_STARTED", "SERVER_GAME_CONNECTING");
            Require(observer.Current == canceled, "Delayed progress resurrected a terminated attempt without a new queue entry.");
            Append("BNET_QUEUE_ENTERED", terminal); var second = observer.Current!;
            Require(second.Stage == "matching" && second.AttemptId != first.AttemptId && second.Sequence > canceled.Sequence,
                "Requeue reused the terminated attempt.");
            File.AppendAllText(path, State(canceled.ObservedAt, terminal, combined: combined)); observer.Tick(f.Directory);
            Require(observer.Current == second, "Stale cancellation closed the new attempt.");
            Append("BNET_QUEUE_ENTERED", "BNET_QUEUE_ENTERED");
            Require(observer.Current?.AttemptId == second.AttemptId, "Repeated new queue entry changed its identity.");
            Append("SERVER_GAME_CONNECTING", "BNET_QUEUE_DELAYED");
            Append("SERVER_GAME_STARTED", "SERVER_GAME_CONNECTING");
            var started = observer.Current;
            Append("INVALID", "SERVER_GAME_STARTED");
            Require(observer.Current == started && observer.Current is { Stage: "waiting_hero_selection" }
                && observer.Current.AttemptId == second.AttemptId, "Normal started/reset erased the new game's hero handoff.");
        }
        return Task.CompletedTask;
    }

    public static Task ClientStartedRequeue()
    {
        // The 2026-10-28 game: a canceled first queue, then a requeue that the
        // client logs as CLIENT_STARTED -> BNET_QUEUE_DELAYED (no ENTERED).
        foreach (bool combined in new[] { false, true })
        {
            using var f = new Fixture(); f.PowerFile("");
            var at = new DateTimeOffset(2026, 10, 28, 6, 42, 34, TimeSpan.FromHours(-7));
            string path = Path.Combine(f.Directory, combined ? "Hearthstone.log" : "GameNetLogger.log");
            File.WriteAllText(path, "");
            using var observer = new MatchmakingLogObserver(_ => "file", () => at);
            observer.Arm(f.Directory);
            void Append(string state, string previous)
            {
                at = at.AddSeconds(1); File.AppendAllText(path, State(at, state, previous, combined)); observer.Tick(f.Directory);
            }
            Append("CLIENT_STARTED", "INVALID");
            Require(observer.Current is null, "CLIENT_STARTED alone started matchmaking.");
            Append("BNET_QUEUE_DELAYED", "CLIENT_STARTED"); var first = observer.Current!;
            Require(first.Stage == "matching", "The first queue after CLIENT_STARTED was not matching.");
            Append("CLIENT_CANCELED", "BNET_QUEUE_DELAYED"); Append("BNET_QUEUE_CANCELED", "CLIENT_CANCELED"); Append("INVALID", "BNET_QUEUE_CANCELED");
            Require(observer.Current?.Stage == "idle", "The canceled queue stayed open.");
            Append("BNET_QUEUE_UPDATED", "BNET_QUEUE_DELAYED");
            Require(observer.Current?.Stage == "idle", "A late queue update resurrected the canceled queue.");
            Append("CLIENT_STARTED", "INVALID"); Append("BNET_QUEUE_DELAYED", "CLIENT_STARTED"); var second = observer.Current!;
            Require(second.Stage == "matching" && second.AttemptId != first.AttemptId, "The CLIENT_STARTED requeue was not a new matching attempt.");
            Append("BNET_QUEUE_UPDATED", "BNET_QUEUE_DELAYED");
            Require(observer.Current?.AttemptId == second.AttemptId && observer.Current.Stage == "matching", "A queue update split the requeue.");
            Append("SERVER_GAME_CONNECTING", "BNET_QUEUE_UPDATED");
            Require(observer.Current is { Stage: "connecting" } && observer.Current.AttemptId == second.AttemptId, "The requeue did not connect.");
            Append("SERVER_GAME_STARTED", "SERVER_GAME_CONNECTING");
            Require(observer.Current is { Stage: "waiting_hero_selection" }, "The requeue did not reach hero selection.");
        }
        return Task.CompletedTask;
    }

    public static Task FallbackAndBoundaries()
    {
        using var f = new Fixture(); f.PowerFile("");
        var at = new DateTimeOffset(2026, 10, 23, 12, 0, 0, TimeSpan.FromHours(8));
        string combined = Path.Combine(f.Directory, "Hearthstone.log"), primary = Path.Combine(f.Directory, "GameNetLogger.log");
        File.WriteAllText(combined, ""); File.WriteAllText(primary, "");
        using var observer = new MatchmakingLogObserver(_ => "file", () => at);
        observer.Arm(f.Directory); at = at.AddSeconds(1);
        string entry = State(at, "BNET_QUEUE_DELAYED", combined: true);
        File.AppendAllText(combined, entry[..(entry.Length / 2)]); observer.Tick(f.Directory);
        Require(observer.Current is null, "Partial log line was published.");
        File.AppendAllText(combined, entry[(entry.Length / 2)..]); observer.Tick(f.Directory);
        var first = observer.Current!; Require(first.Stage == "matching", "Combined-log fallback did not detect queue.");
        File.AppendAllText(primary, State(at.AddSeconds(-1), "BNET_QUEUE_ENTERED") + State(at, "BNET_QUEUE_DELAYED")); observer.Tick(f.Directory);
        Require(observer.Current == first, "Changing log channel duplicated an existing transition.");
        at = at.AddSeconds(1); File.AppendAllText(primary, new string('x', 65536) + "\n" + State(at, "SERVER_GAME_CONNECTING"));
        observer.Tick(f.Directory); observer.Tick(f.Directory); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "connecting", "Overlong line prevented later valid state.");
        File.AppendAllText(primary, State(at.AddSeconds(30), "SERVER_GAME_STARTED") + State(at.AddMinutes(-3), "INVALID")); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "connecting", "Future or stale log line was accepted.");
        at = at.AddSeconds(91); observer.Tick(f.Directory); Require(observer.Current?.Stage == "connecting", "Silence invented a queue cancellation instead of leaving expiry to the server.");
        at = at.AddSeconds(1); File.AppendAllText(primary, State(at, "SERVER_GAME_STARTED")); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "waiting_hero_selection", "A long matchmaking queue could not resume after display expiry.");
        string another = Path.Combine(f.Directory, "different"); Directory.CreateDirectory(another); File.WriteAllText(Path.Combine(another, "Power.log"), "");
        File.WriteAllText(Path.Combine(another, "GameNetLogger.log"), State(at, "BNET_QUEUE_ENTERED"));
        observer.Tick(another); Require(observer.Current is null, "Directory edit imported a pre-existing queue.");
        return Task.CompletedTask;
    }

    public static async Task AuthenticatedHandshake()
    {
        using var f = new Fixture(); f.PowerFile("");
        string netlog = Path.Combine(f.Directory, "GameNetLogger.log"); File.WriteAllText(netlog, "");
        var sessions = new MemoryAccountSessionStore(); var handshakes = new List<JsonElement>(); var sent = new List<string>();
        HttpResponseMessage Json(object body) => new(HttpStatusCode.OK)
            { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };
        using var handler = new Handler(async request =>
        {
            string body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(); sent.Add(body);
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/sessions/login")) return Json(new { sessionToken = "session", account = new { id = "owner", name = "测试#1000" }, privacyVersion = AgentHost.PrivacyVersion });
            if (route.EndsWith("/sessions/handshake"))
            {
                Require(request.Headers.Authorization?.Parameter == "session", "Queue state omitted account authorization.");
                handshakes.Add(JsonDocument.Parse(body).RootElement.Clone());
                return Json(new { status = "ready", accountId = "owner", binding = new { deviceToken = "device", captureId = "capture", roomId = "room", playerId = "player", profileDigest = "profile", serverRecoveryEpoch = "epoch" } });
            }
            return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" });
        });
        await using var host = new AgentHost(f.Options with { PersistSemanticJournal = false }, new MemoryCredentials(), handler, accountSessionStore: sessions);
        await host.TickAsync(); Require(handshakes.Count == 0, "Logged-out observer contacted server.");
        await host.ExecuteAsync("login", AgentJson.Element(new { name = "测试#1000", password = "test", privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion }));
        await host.TickAsync();
        File.AppendAllText(netlog, "private raw marker must not be uploaded\n" + State(DateTimeOffset.Now, "BNET_QUEUE_ENTERED"));
        await host.TickAsync();
        var queue = handshakes.Last();
        Require(queue.GetProperty("matchmaking").GetProperty("stage").GetString() == "matching" && queue.GetProperty("captureId").GetString() == "capture", "Pregame status did not reach the authenticated current capture.");
        Require(!queue.GetProperty("gameActive").GetBoolean() && !queue.TryGetProperty("gameSessionId", out _), "Queue state invented a game session.");
        string attempt = queue.GetProperty("matchmaking").GetProperty("attemptId").GetString()!;
        foreach (string terminal in new[] { "CLIENT_CANCELED", "CLIENT_ERROR", "BNET_QUEUE_CANCELED", "BNET_ERROR", "SERVER_GAME_CANCELED" })
        {
            int before = handshakes.Count;
            File.AppendAllText(netlog, State(DateTimeOffset.Now, terminal, "BNET_QUEUE_UPDATED"));
            await host.TickAsync();
            var canceled = handshakes.Last();
            Require(handshakes.Count > before && canceled.GetProperty("matchmaking").GetProperty("stage").GetString() == "idle"
                && canceled.GetProperty("matchmaking").GetProperty("attemptId").GetString() == attempt,
                "Explicit cancellation/failure was not immediately sent on the authenticated heartbeat.");
            File.AppendAllText(netlog, State(DateTimeOffset.Now, "BNET_QUEUE_ENTERED", terminal));
            await host.TickAsync();
            var requeued = handshakes.Last();
            string next = requeued.GetProperty("matchmaking").GetProperty("attemptId").GetString()!;
            Require(requeued.GetProperty("matchmaking").GetProperty("stage").GetString() == "matching" && next != attempt
                && !requeued.GetProperty("gameActive").GetBoolean() && !requeued.TryGetProperty("gameSessionId", out _),
                "Requeue failed to send a fresh pre-session attempt.");
            attempt = next;
        }
        Require(sent.All(value => !value.Contains("private raw marker", StringComparison.Ordinal) && !value.Contains("GameMgr.ChangeFindGameState", StringComparison.Ordinal)), "Raw network log was uploaded.");
        await host.ExecuteAsync("logout", AgentJson.Element(new { }));
        int count = handshakes.Count; await host.TickAsync();
        Require(handshakes.Count == count, "Logout retained queue networking.");
    }

    public static Task SessionRotation()
    {
        using var f = new Fixture();
        var at = new DateTimeOffset(2026, 10, 23, 12, 0, 0, TimeSpan.FromHours(8));
        string first = Path.Combine(f.Directory, "Hearthstone_2026_10_23_11_00_00"); Directory.CreateDirectory(first);
        File.WriteAllText(Path.Combine(first, "Power.log"), ""); File.WriteAllText(Path.Combine(first, "GameNetLogger.log"), "");
        using var observer = new MatchmakingLogObserver(_ => "file", () => at);
        observer.Arm(f.Directory); at = at.AddSeconds(5);
        string second = Path.Combine(f.Directory, "Hearthstone_2026_10_23_12_00_00"); Directory.CreateDirectory(second);
        File.WriteAllText(Path.Combine(second, "Power.log"), "");
        File.WriteAllText(Path.Combine(second, "GameNetLogger.log"), State(at.AddSeconds(-1), "BNET_QUEUE_ENTERED"));
        observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "matching", "A freshly launched game session lost its already-written authorized queue entry.");
        return Task.CompletedTask;
    }

    public static Task RotationAndLongQueue()
    {
        using var f = new Fixture(); f.PowerFile("");
        var at = new DateTimeOffset(2026, 10, 23, 12, 0, 0, TimeSpan.FromHours(8));
        string fileId = "file-1", path = Path.Combine(f.Directory, "GameNetLogger.log"); File.WriteAllText(path, "");
        using var observer = new MatchmakingLogObserver(_ => fileId, () => at);
        observer.Arm(f.Directory); at = at.AddSeconds(1);
        File.AppendAllText(path, State(at, "BNET_QUEUE_ENTERED")); observer.Tick(f.Directory);
        var attempt = observer.Current!;
        at = at.AddSeconds(91); observer.Tick(f.Directory);
        Require(observer.Current == attempt, "Long queues were canceled without a log signal.");
        at = at.AddSeconds(2); fileId = "file-2";
        File.WriteAllText(path, State(at.AddSeconds(-1), "SERVER_GAME_CONNECTING")); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "connecting" && observer.Current.AttemptId == attempt.AttemptId,
            "Fresh connection written before replacement-file polling was lost.");
        at = at.AddSeconds(1); File.WriteAllText(path, State(at.AddMilliseconds(-500), "SERVER_GAME_STARTED")); observer.Tick(f.Directory);
        Require(observer.Current?.Stage == "waiting_hero_selection" && observer.Current.AttemptId == attempt.AttemptId,
            "Truncation lost the current queue attempt.");
        return Task.CompletedTask;
    }
}
