using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class ClosedNativeGameChecks
{
    // Closed-game acceptance checklist:
    // [x] Explicit closed authority releases only a drained receiver.
    // [x] Both saved_game_closed and ready/gameClosed preserve next starts.
    // [x] Old pending snapshots cannot become a new game's input.
    // [x] Backlogged evidence retains its immutable capture until ACK.
    // [x] Manual stop, account/device refusal and recovery pauses remain binding.
    // [x] Recoverable old-device authorization resumes only its original scope.
    // [x] A replacement Power.log keeps its fresh CREATE_GAME at offset zero.
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static readonly DeviceCredential Old = new("closed-old-device", "closed-old-capture", "epoch", "profile");
    private static readonly DeviceCredential Next = new("closed-next-device", "closed-next-capture", "epoch", "profile");
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game(int turn = 1) => Line("CREATE_GAME") + Line("GameEntity EntityID=1")
        + Line("    tag=STATE value=RUNNING") + Line("    tag=TURN value=" + turn)
        + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]") + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=" + turn);
    private static HttpResponseMessage Json(object body, HttpStatusCode status = HttpStatusCode.OK) => new(status)
        { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };

    private sealed class Session : IAsyncDisposable
    {
        internal readonly Fixture Fixture = new();
        internal readonly MemoryCredentials Credentials = new();
        internal readonly MemoryAccountSessionStore Accounts = new();
        internal readonly Handler Handler;
        internal readonly AgentHost Host;
        internal readonly string Input;
        internal bool Closed, ReadyClosure, FailUpload;
        internal string? UploadRejection, HandshakeRejection, OriginalSession, ClosedSession;
        internal int ClosedReplies, Discoveries, Handshakes;
        internal DateTimeOffset Now = DateTimeOffset.UtcNow;
        internal readonly List<(string Capture, string Session, string Kind)> Uploaded = [];
        internal SpoolStore Store => (SpoolStore)typeof(AgentHost).GetField("store", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(Host)!;
        internal LocalSemanticCollector Collector => (LocalSemanticCollector)typeof(AgentHost).GetField("collector", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(Host)!;
        internal Session(bool readyClosure)
        {
            ReadyClosure = readyClosure; Input = Fixture.PowerFile("");
            HttpResponseMessage Ready(DeviceCredential credential, bool closed = false) => Json(new { status = "ready", accountId = "account", gameClosed = closed,
                binding = new { deviceToken = credential.DeviceToken, captureId = credential.CaptureId, roomId = credential == Old ? "old-room" : "next-room",
                    playerId = "seat", profileDigest = credential.ProfileDigest, serverRecoveryEpoch = credential.ServerRecoveryEpoch } });
            Handler = new Handler(async request =>
            {
                string route = request.RequestUri!.AbsolutePath;
                if (route.EndsWith("/login", StringComparison.Ordinal)) return Json(new { sessionToken = "account-token", account = new { id = "account", name = "closed#1000" } });
                if (route.EndsWith("/handshake", StringComparison.Ordinal))
                {
                    Handshakes++;
                    if (HandshakeRejection is not null) return Json(new { code = HandshakeRejection }, HttpStatusCode.Unauthorized);
                    using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()); var body = document.RootElement;
                    string? game = body.TryGetProperty("gameSessionId", out var id) ? id.GetString() : null;
                    if (!Closed) { OriginalSession ??= game; return Ready(Old); }
                    ClosedSession ??= OriginalSession;
                    if (game == ClosedSession)
                    {
                        ClosedReplies++;
                        return ReadyClosure ? Ready(Old, closed: true) : Json(new { status = "waiting_room", reason = "saved_game_closed", accountId = "account" });
                    }
                    if (game is null)
                    {
                        Discoveries++;
                        Require(!body.GetProperty("gameActive").GetBoolean() && !body.TryGetProperty("previousGameSessionId", out _)
                            && !body.TryGetProperty("gameUuid", out _) && !body.TryGetProperty("restoredGameSnapshot", out _),
                            "Closed game identity escaped into receiver discovery.");
                    }
                    return Ready(Next);
                }
                if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>() });
                string capture = route.Split('/')[4];
                if (FailUpload) return Json(new { code = "temporary_unavailable" }, HttpStatusCode.ServiceUnavailable);
                if (UploadRejection is not null) return Json(new { code = UploadRejection }, HttpStatusCode.Unauthorized);
                var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
                foreach (var observation in observations)
                {
                    var value = observation.Payload.GetProperty("event");
                    Uploaded.Add((capture, value.GetProperty("sessionId").GetString()!, value.GetProperty("kind").GetString()!));
                }
                return BatchChecks.Response(observations, route.EndsWith("/batch", StringComparison.Ordinal), captureId: capture);
            });
            Host = new AgentHost(Fixture.Options with { FixtureInput = Input, PersistSemanticJournal = false }, Credentials, Handler,
                accountSessionStore: Accounts, nativeSessionClock: () => Now);
        }
        internal async Task Tick(int count = 1)
        { for (int tick = 0; tick < count; tick++) { Now = Now.AddMinutes(2); await Host.TickAsync(); } }
        internal void MakeUploadsDue()
        {
            foreach (var row in Store.NextObservations(true, now: DateTimeOffset.MaxValue))
                Store.RetryObservation(row.Id, row.Attempts, DateTimeOffset.UtcNow.AddSeconds(-1));
        }
        internal async Task Start()
        {
            await Host.ExecuteAsync("login", AgentJson.Element(new { name = "closed#1000", password = "fixture-password",
                privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion }));
            await Tick(); File.AppendAllText(Input, Game()); await Tick(12);
            Require(OriginalSession is not null && Uploaded.Any(value => value.Session == OriginalSession && value.Kind == "game_started")
                && Store.IsDrained, "Fixture did not bind and drain the original game.");
        }
        internal async Task Close()
        {
            Closed = true; await Host.ExecuteAsync("handshake", Empty);
            Require(ClosedReplies > 0 && !(await Host.ExecuteAsync("getStatus", Empty)).GetProperty("captureEnabled").GetBoolean(),
                "Explicit closed authority did not pause old-game input.");
        }
        public async ValueTask DisposeAsync() { await Host.DisposeAsync(); Handler.Dispose(); Fixture.Dispose(); }
    }

    public static async Task NextGameAndBacklog()
    {
        foreach (bool readyClosure in new[] { false, true })
        foreach (bool backlog in new[] { false, true })
        {
            await using var session = new Session(readyClosure); await session.Start();
            if (backlog)
            {
                session.FailUpload = true;
                File.AppendAllText(session.Input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3")); await session.Tick();
                Require(!session.Store.IsDrained, "Backlog fixture did not retain original-game evidence.");
            }
            await session.Close(); long cursor = session.Collector.ConsumedInputBytes;
            string queued = JsonSerializer.Serialize(session.Store.NextObservations(true, 64, now: DateTimeOffset.MaxValue).Select(row => row.Metadata), AgentJson.Options);
            File.AppendAllText(session.Input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=9") + Game());
            if (backlog)
            {
                await session.Tick(3);
                Require(session.Discoveries == 0 && session.Credentials.Load() == Old && session.Collector.ConsumedInputBytes == cursor
                    && JsonSerializer.Serialize(session.Store.NextObservations(true, 64, now: DateTimeOffset.MaxValue).Select(row => row.Metadata), AgentJson.Options) == queued,
                    "Closed-game recovery reassigned queued evidence, read ahead, or discovered before old ACKs.");
                session.FailUpload = false; session.MakeUploadsDue();
            }
            await session.Tick(24);
            var status = await session.Host.ExecuteAsync("getStatus", Empty);
            Require(session.Discoveries > 0 && session.Credentials.Load() == Next && status.GetProperty("captureEnabled").GetBoolean()
                && status.GetProperty("taskBindingReady").GetBoolean() && session.Collector.BoundNativeSessionId != session.OriginalSession
                && session.Store.IsDrained, $"Closed saved game permanently pinned discovery or the next CREATE_GAME: ready={readyClosure}, backlog={backlog}, discoveries={session.Discoveries}, old={session.OriginalSession}, bound={session.Collector.BoundNativeSessionId}, pending={session.Collector.PendingGameSessionId}, status={status.GetRawText()}.");
            Require(session.Uploaded.Count(value => value.Capture == Next.CaptureId && value.Kind == "game_started") == 1
                && session.Uploaded.All(value => value.Session != session.OriginalSession || value.Capture == Old.CaptureId)
                && session.Uploaded.All(value => value.Capture != Old.CaptureId || value.Session == session.OriginalSession),
                "Old/new game evidence crossed captures or the next start was skipped/duplicated.");
            Require(session.Store.SemanticJournal().Length == 0 && session.Store.NextFrame() is null, "Closed-game recovery added a raw log cache.");
        }
    }

    public static async Task ClosedPendingCannotReturn()
    {
        foreach (bool readyClosure in new[] { false, true })
        {
            await using var session = new Session(readyClosure); await session.Start();
            File.AppendAllText(session.Input, Game(21)); session.Collector.Tick(session.Fixture.Directory);
            string? rejected = session.Collector.PendingGameSessionId;
            Require(rejected is not null && session.Collector.PendingRestoredSnapshot, "Fixture did not stage the old restored snapshot.");
            // Drain the original interruption without allowing the candidate to
            // bind; the authority then reports that exact staged alias closed.
            while (session.Store.NextSemanticObservation() is { } row) session.Store.AcceptObservation(row, BatchChecks.Receipt(row.Metadata));
            session.ClosedSession = rejected; await session.Close();
            File.AppendAllText(session.Input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=23")); await session.Tick(5);
            Require(session.Collector.PendingGameSessionId is null && !session.Collector.CurrentStatus.Active
                && session.Uploaded.All(value => value.Session != rejected), "Closed pending snapshot was rebound or uploaded to the next receiver.");
            File.AppendAllText(session.Input, Game()); await session.Tick(12);
            Require(session.Uploaded.Any(value => value.Capture == Next.CaptureId && value.Kind == "game_started")
                && session.Uploaded.All(value => value.Session != rejected), "A rejected restored pending blocked the next fresh game.");
        }
    }

    public static async Task StopAndAuthorizationBoundaries()
    {
        foreach (string boundary in new[] { "manual-stop", "device-refused", "account-refused", "recovery-required" })
        {
            await using var session = new Session(readyClosure: true); await session.Start();
            if (boundary == "device-refused")
            {
                session.FailUpload = true; File.AppendAllText(session.Input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3"));
                await session.Tick();
            }
            await session.Close();
            if (boundary == "manual-stop") await session.Host.ExecuteAsync("stop", Empty);
            if (boundary == "device-refused") { session.FailUpload = false; session.UploadRejection = "device_revoked"; session.MakeUploadsDue(); }
            if (boundary == "account-refused") session.HandshakeRejection = "account_session_invalid";
            if (boundary == "recovery-required") session.Store.SetSetting("recoveryRequired", "true");
            File.AppendAllText(session.Input, Game()); await session.Tick(12);
            var status = await session.Host.ExecuteAsync("getStatus", Empty);
            Require(!status.GetProperty("captureEnabled").GetBoolean() && session.Credentials.Load() == Old
                && session.Uploaded.All(value => value.Capture == Old.CaptureId), "Closed-game recovery bypassed an authorization boundary: " + boundary);
            if (boundary is "manual-stop" or "device-refused" or "recovery-required")
                Require(session.Discoveries == 0, "Unauthorized closed-game recovery reached new receiver discovery: " + boundary);
            if (boundary == "device-refused") Require(!session.Store.IsDrained
                && session.Store.GetSetting("uploadPausedReason")!.StartsWith("authorization_required", StringComparison.Ordinal),
                "Revoked old evidence was dropped or silently unpaused.");
        }
    }

    public static async Task RecoverableOldAuthorizationStillDrains()
    {
        await using var session = new Session(readyClosure: true); await session.Start();
        session.FailUpload = true; File.AppendAllText(session.Input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3"));
        await session.Tick(); await session.Close();
        session.FailUpload = false; session.UploadRejection = "device_token_invalid"; session.MakeUploadsDue();
        File.AppendAllText(session.Input, Game()); await session.Tick();
        Require(session.Store.GetSetting("uploadPausedReason")!.StartsWith("authorization_required", StringComparison.Ordinal)
            && !session.Store.IsDrained && session.Discoveries == 0 && session.Credentials.Load() == Old,
            "Recoverable old-device refusal changed the closed receiver or dropped its pending evidence.");
        session.UploadRejection = null; await session.Tick(24);
        Require(session.Discoveries > 0 && session.Store.IsDrained && session.Credentials.Load() == Next
            && session.Store.GetSetting("uploadPausedReason") == "" && session.Uploaded.All(value => value.Session != session.OriginalSession || value.Capture == Old.CaptureId)
            && session.Uploaded.Count(value => value.Capture == Next.CaptureId && value.Kind == "game_started") == 1,
            "Closed-game gate blocked original-scope authorization recovery or skipped the next fresh start.");
    }

    public static async Task ReplacementFileStartsAtItsOwnBoundary()
    {
        await using var session = new Session(readyClosure: true); await session.Start();
        session.FailUpload = true; File.AppendAllText(session.Input, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=3"));
        await session.Tick(); await session.Close();
        File.Move(session.Input, session.Input + ".closed"); File.WriteAllText(session.Input, Game());
        session.FailUpload = false; session.MakeUploadsDue(); await session.Tick(24);
        Require(session.Discoveries > 0 && session.Store.IsDrained && session.Credentials.Load() == Next
            && session.Uploaded.Count(value => value.Capture == Next.CaptureId && value.Kind == "game_started") == 1
            && session.Uploaded.All(value => value.Session != session.OriginalSession || value.Capture == Old.CaptureId),
            "The closed old file's numeric fence swallowed a replacement file's fresh CREATE_GAME at offset zero.");
    }
}
