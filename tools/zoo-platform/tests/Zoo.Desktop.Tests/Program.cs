using System.Text.Json;
using System.Text;
using Zoo.Desktop;

if (AgentStartupChecks.RunChild(args)) return;
if (args is ["--ingest-v2-e2e", var e2eWebsiteOrigin, var e2eIngestOrigin, var e2eDataDirectory, var e2eFixtureInput, var e2eInternalToken, var e2eAccountId])
{
    var session = new AgentSession(["--data-dir", Path.GetFullPath(e2eDataDirectory), "--fixed-server", e2eWebsiteOrigin,
        "--fixture-input", Path.GetFullPath(e2eFixtureInput)]);
    try
    {
        await session.SendAsync("getStatus", startIfNeeded: true);
        var pairing = await session.SendAsync("beginWebLogin", new { deviceName = "desktop-e2e",
            privacyAccepted = true, privacyVersion = ConnectionPresentation.PrivacyVersion, rememberMe = false });
        if (pairing.Text("status") != "web_authorization_required") throw new Exception("Default browser login did not begin website authorization.");
        var verification = new Uri(pairing.Text("verificationUri"));
        if (verification.GetLeftPart(UriPartial.Authority) != e2eWebsiteOrigin || verification.AbsolutePath != "/collector-pairing.html")
            throw new Exception("Default browser login returned another website or a retired authorization page.");
        var code = verification.Query.TrimStart('?').Split('&').Single(value => value.StartsWith("code=", StringComparison.Ordinal))[5..];
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        using var confirmation = new HttpRequestMessage(HttpMethod.Post,
            e2eIngestOrigin.TrimEnd('/') + "/internal/v2/pairings/confirm");
        confirmation.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", e2eInternalToken);
        confirmation.Content = new StringContent(JsonSerializer.Serialize(new
        {
            code = Uri.UnescapeDataString(code), accountId = e2eAccountId
        }), Encoding.UTF8, "application/json");
        using var confirmed = await http.SendAsync(confirmation);
        if (!confirmed.IsSuccessStatusCode) throw new Exception("pairing confirmation failed: " + (int)confirmed.StatusCode);
        JsonElement approval = default;
        for (int attempt = 0; attempt < 80; attempt++)
        {
            approval = await session.SendAsync("pollWebLogin");
            if (ConnectionPresentation.CanEnterWorkspace(approval)) break;
            await Task.Delay(100);
        }
        if (approval.ValueKind == JsonValueKind.Undefined || !ConnectionPresentation.CanEnterWorkspace(approval)
            || approval.Text("accountId") != e2eAccountId || approval.Flag("rememberMe"))
            throw new Exception("Desktop-started Agent browser approval did not authenticate the temporary workspace.");
        JsonElement status = default;
        // The full S1 fixture is intentionally large enough to exercise the
        // real parser.  Slow CI/debug disks can take longer than one minute.
        for (int attempt = 0; attempt < 3000; attempt++)
        {
            status = await session.SendAsync("getStatus");
            if (status.GetProperty("ingestV2Ack").GetInt64() > 0
                && status.GetProperty("pendingFrames").GetInt32() == 0
                && status.GetProperty("uploadState").GetString() == "idle") break;
            await Task.Delay(100);
        }
        if (status.ValueKind == JsonValueKind.Undefined || status.GetProperty("ingestV2Ack").GetInt64() < 1)
            throw new Exception("Desktop-started Agent did not upload the fixture through ingest-v2.");
        Console.WriteLine(JsonSerializer.Serialize(new
        {
            passed = true,
            captureId = status.GetProperty("captureId").GetString(),
            ack = status.GetProperty("ingestV2Ack").GetInt64(),
            uploadState = status.GetProperty("uploadState").GetString(),
            roomId = status.TryGetProperty("roomId", out var room) ? room.GetString() : null
        }));
    }
    finally
    {
        try { await session.StopAndShutdownAsync(); } catch { }
        session.Dispose();
    }
    return;
}
if (args is ["--check-package-boundary"])
{
    await PackageBoundaryChecks.RunAsync((condition, message) =>
    {
        if (!condition) throw new Exception(message);
        Console.WriteLine("PASS " + message);
    });
    return;
}
if (args is ["--check-agent-startup"])
{
    await AgentStartupChecks.RunAsync((condition, message) =>
    {
        if (!condition) throw new Exception(message);
        Console.WriteLine("PASS " + message);
    });
    return;
}

var passed = 0;
void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
    Console.WriteLine("PASS " + message);
    passed++;
}

if (args.Contains("--exit-checks"))
{
    await AgentExitChecks.RunAsync(Check);
    Console.WriteLine($"{passed} desktop exit checks passed.");
    return;
}

await PackageBoundaryChecks.RunAsync(Check);

JsonElement TaskFixture(string fields, int schema = 1) => JsonSerializer.Deserialize<JsonElement>($$"""
{"taskSchemaVersion":{{schema}},"fields":{{fields}}}
""");

Check(TaskPresentation.CanRender(TaskFixture("""[{"widget":"info"},{"widget":"choice"},{"widget":"integer"},{"widget":"confirmation"}]""")), "four supported widgets render together");
Check(!TaskPresentation.CanRender(TaskFixture("""[{"widget":"choice"},{"widget":"player-grid","required":true}]""")), "one unknown widget sends entire task to web");
Check(!TaskPresentation.CanRender(TaskFixture("[]", 2)), "unknown task schema falls back to web");
Check(TaskPresentation.ResolveWebUri("https://zoo.example", "/rooms/room/tasks/task")?.Host == "zoo.example", "task browser fallback stays on configured origin");
Check(TaskPresentation.ResolveWebUri("https://zoo.example", "//evil.example/path") is null, "network-path redirect rejected");
Check(TaskPresentation.ResolveWebUri("https://zoo.example", "https://evil.example/path") is null, "absolute external task link rejected");
Check(TaskPresentation.ResolveWebUri("https://zoo.example", "/\\evil.example/path") is null, "backslash authority confusion rejected");
Check(TaskPresentation.ResolveWebUri("http://127.0.0.1:4180", "/pair") is not null, "loopback development server allowed");
Check(TaskPresentation.ResolveWebUri("http://zoo.example", "/pair") is null, "remote plaintext server rejected");
var labels = new[] { "sending", "accepted", "effective", "rejected", "unknown" }.Select(TaskPresentation.ReceiptLabel).ToArray();
Check(labels.Distinct().Count() == labels.Length, "sending, accepted, effective, rejected and uncertain remain distinct");
Check(AgentSession.ArgumentValue(["--data-dir", "C:\\Space Path\\Zoo"], "--data-dir") == "C:\\Space Path\\Zoo", "data directory argument retains spaces");
Check(AgentSession.FriendlyError(new UnauthorizedAccessException("Could not connect to the pipe because it was not owned by the current user.")).Contains("Windows 账户"), "pipe ownership failure explains recovery without exposing an English runtime error");
DefaultProfileChecks.Run(Check);
CloseBehaviorChecks.Run(Check);
await AgentStartupChecks.RunAsync(Check);
ProtocolActivationChecks.Run(Check);
await WebLoginChecks.RunAsync(Check);
var workspaceFixture = Path.GetFullPath(Path.Combine("outputs", "zoo-workspace-launch-" + Guid.NewGuid()));
Directory.CreateDirectory(workspaceFixture);
try
{
    var appDirectory = Path.Combine(workspaceFixture, "app");
    Directory.CreateDirectory(appDirectory);
    File.WriteAllText(Path.Combine(appDirectory, "deployment.json"), """{"serverUrl":"http://127.0.0.1:4175/live-test.html"}""");
    File.WriteAllText(Path.Combine(workspaceFixture, "Zoo.config.json"), """{"dataDirectory":"cache","serverUrl":"https://ignored.example"}""");
    var launch = WorkspaceLaunch.ResolveArguments([], appDirectory + Path.DirectorySeparatorChar);
    Check(AgentSession.ArgumentValue(launch, "--fixed-server") == "http://127.0.0.1:4175", "direct workspace launch fixes the canonical website origin from app deployment");
    Check(AgentSession.ArgumentValue(launch, "--data-dir") == Path.Combine(workspaceFixture, "cache"), "workspace cache is separate from installed Agent");
    Check(launch.Contains("--connect") && launch.Contains("--from-now") && !launch.Contains("--start-authorized"), "workspace launch connects without granting collection authorization");
    var custom = WorkspaceLaunch.ResolveArguments(["--data-dir", "custom", "--server", "http://127.0.0.1:4175"], appDirectory);
    Check(AgentSession.ArgumentValue(custom, "--data-dir") == "custom" && new AgentSession(custom).ServerUrl == "http://127.0.0.1:4175", "explicit fixture data path preserves the fixed deployment origin");
    var refused = false;
    try { WorkspaceLaunch.ResolveArguments(["--server", "https://other.example"], appDirectory); }
    catch (InvalidOperationException) { refused = true; }
    Check(refused, "packaged app cannot override its website through command-line arguments");
}
finally { Directory.Delete(workspaceFixture, recursive: true); }
var waitingCapture = JsonSerializer.Deserialize<JsonElement>("""{"captureEnabled":true,"pairingState":"paired","sources":[]}""");
Check(CapturePresentation.Progress(waitingCapture) == "已开启 · 等待游戏生成日志", "enabled capture with no source reports waiting rather than a live game");
Check(CapturePresentation.Description(waitingCapture).Contains("等待游戏生成日志"), "empty source description does not claim logs are uploading");
var observedCapture = JsonSerializer.Deserialize<JsonElement>("""{"captureEnabled":true,"sources":[{"spooledOffset":"1024","rawAcceptedOffset":"512"},{"spooledOffset":"1024","rawAcceptedOffset":"512"}]}""");
Check(CapturePresentation.Progress(observedCapture) == "正在监听对局事件", "capture progress describes event collection without treating file offsets as uploaded bytes");
Check(CapturePresentation.Progress(JsonSerializer.Deserialize<JsonElement>("""{"captureEnabled":false,"sources":[]}""")) == "尚未开始采集", "disabled empty capture reports not started");
Check(ConnectionPresentation.IngestV2Summary(JsonSerializer.Deserialize<JsonElement>("""{"ingestV2Enabled":true,"ingestV2SessionReady":true,"gameActive":true,"pendingFrames":2}""")) == "v2 · 会话已建立 · 游戏中 · 待传 2", "v2 status summary exposes session, game and queue state");
var detailedV2 = JsonSerializer.Deserialize<JsonElement>("""{"ingestV2Enabled":true,"ingestV2SessionReady":true,"gameActive":true,"pendingFrames":0,"webState":"in_room","gameState":{"state":"combat"},"gameType":"GT_BATTLEGROUNDS","localRole":"spectator","watchedPlayer":"Player#1234","uploadState":"idle"}""");
Check(ConnectionPresentation.WebState(detailedV2) == "in_room" && ConnectionPresentation.GameState(detailedV2) == "combat"
    && ConnectionPresentation.UploadState(detailedV2) == "idle" && ConnectionPresentation.IngestV2Summary(detailedV2).Contains("观战 Player#1234"),
    "v2 desktop status exposes web/game/upload state, battleground type and watched player");
Check(ConnectionPresentation.IngestV2Summary(JsonSerializer.Deserialize<JsonElement>("""{"captureEnabled":true}""")) == "", "legacy status keeps the v2 summary hidden");
var legacyPaired = JsonSerializer.Deserialize<JsonElement>("""{"pairingState":"paired","privacyAccepted":true}""");
Check(!ConnectionPresentation.HasAccount(legacyPaired) && ConnectionPresentation.State(legacyPaired) == "login_required", "legacy device pairing cannot impersonate a website account login");
Check(ConnectionPresentation.State(JsonSerializer.Deserialize<JsonElement>("""{"accountId":"account-1","privacyAccepted":false}""")) == "consent_required", "first-use privacy acceptance precedes account connection");
Check(ConnectionPresentation.SameServer("https://zoo.example/rooms/test", "https://zoo.example"), "saved privacy consent applies to room paths on the same website origin");
Check(!ConnectionPresentation.SameServer("https://other.example", "https://zoo.example"), "saved privacy consent never crosses website origins");
Check(!ConnectionPresentation.SameServer("https://zoo.example:8443", "https://zoo.example"), "website port changes require their own privacy consent");
Check(!ConnectionPresentation.SameServer("http://remote.example", "https://zoo.example"), "invalid remote plaintext origin does not inherit consent");
var passiveStates = new[] { "consent_required", "login_required", "connecting", "waiting_room", "ambiguous_room", "waiting_game", "reading_current_game", "in_game", "paused", "offline", "authorization_required" };
var passiveBadges = passiveStates.Select(state => ConnectionPresentation.Badge(JsonSerializer.SerializeToElement(new { connectionState = state }))).ToArray();
Check(passiveBadges.Distinct().Count() == passiveStates.Length, "privacy, login, room, gameplay, pause and failure states remain visibly distinct");
var waitingRoom = JsonSerializer.Deserialize<JsonElement>("""{"accountId":"account-1","privacyAccepted":true,"connectionState":"waiting_room","captureEnabled":false}""");
Check(ConnectionPresentation.CanEnterWorkspace(waitingRoom), "saved consent and account open the signed-in workspace");
Check(ConnectionPresentation.RemembersAccount(waitingRoom), "existing sessions without a remember-me field retain automatic login behavior");
var temporaryLogin = JsonSerializer.Deserialize<JsonElement>("""{"rememberMe":false,"accountId":"account-1","privacyAccepted":true,"connectionState":"waiting_room"}""");
Check(ConnectionPresentation.CanEnterWorkspace(temporaryLogin) && !ConnectionPresentation.RemembersAccount(temporaryLogin)
    && ConnectionPresentation.AccountSessionNote(temporaryLogin).Contains("重新登录"), "temporary login permits this session and explains the next-launch sign-in requirement");
Check(ConnectionPresentation.AccountSessionNote(JsonSerializer.Deserialize<JsonElement>("""{"rememberMe":true}""")).Contains("下次"), "remembered login explains automatic reconnection on the next launch");
foreach (var state in new[] { "waiting_game", "in_game", "offline", "connecting" })
{
    Check(!ConnectionPresentation.CanEnterWorkspace(JsonSerializer.SerializeToElement(new { connectionState = state, privacyAccepted = true })), "missing account never opens workspace in " + state);
}
Check(!ConnectionPresentation.CanEnterWorkspace(JsonSerializer.Deserialize<JsonElement>("""{"accountId":"account-1","privacyAccepted":false,"connectionState":"in_game"}""")), "missing consent blocks a retained account even during a game");
Check(!ConnectionPresentation.CanEnterWorkspace(JsonSerializer.Deserialize<JsonElement>("""{"accountId":"account-1","privacyAccepted":true,"connectionState":"authorization_required"}""")), "expired authorization returns to login despite retained account");
Check(ConnectionPresentation.CanEnterWorkspace(JsonSerializer.Deserialize<JsonElement>("""{"accountId":"account-1","privacyAccepted":true,"connectionState":"offline"}""")), "previously signed-in account can inspect offline progress");
var staleDirectory = JsonSerializer.Deserialize<JsonElement>("""{"connectionState":"waiting_game","logDirectory":"C:\\OldGame\\Logs","logDirectoryAvailable":false,"logDirectoryNeedsConfiguration":true}""");
Check(ConnectionPresentation.NeedsDirectoryConfiguration(staleDirectory) && CapturePresentation.Progress(staleDirectory) == "等待选择游戏日志目录", "invalid saved directory offers manual recovery instead of claiming ready");
Check(!ConnectionPresentation.NeedsDirectoryConfiguration(JsonSerializer.Deserialize<JsonElement>("""{"logDirectory":"C:\\Game\\Logs","logDirectoryAvailable":true,"logDirectoryNeedsConfiguration":false}""")), "successful automatic detection hides manual directory controls");
Check(ConnectionPresentation.HasAccount(waitingRoom) && ConnectionPresentation.Description(waitingRoom).Contains("自动连接"), "signed-in account waits for automatic room discovery without another authorization action");
Check(CapturePresentation.Progress(waitingRoom) == "等待房间连接", "room discovery is not mislabeled as an unstarted manual capture task");
var waitingGame = JsonSerializer.Deserialize<JsonElement>("""{"accountId":"account-1","connectionState":"waiting_game","captureEnabled":false,"logDirectory":"C:\\Hearthstone\\Logs"}""");
Check(CapturePresentation.Progress(waitingGame) == "已准备 · 等待游戏开始", "ready room waits for game evidence rather than requesting a start confirmation");
Check(CapturePresentation.Progress(JsonSerializer.Deserialize<JsonElement>("""{"connectionState":"waiting_game","captureEnabled":false}""")) == "等待选择游戏日志目录", "missing log directory offers a concrete recovery action");
var handshakenRoom = JsonSerializer.Deserialize<JsonElement>("""{"connectionState":"in_game","roomId":"room-7","roomTitle":"晚间对局","gameRound":3,"gamePhase":"combat"}""");
Check(ConnectionPresentation.Room(handshakenRoom) == "晚间对局 · 第 3 回合 · 战斗阶段", "room, round and phase come from the automatic handshake status");
Check(!ConnectionPresentation.Room(waitingRoom).Contains("第"), "absent room evidence does not invent a round");
var readingGame = JsonSerializer.SerializeToElement(new { connectionState = "reading_current_game", captureEnabled = true });
Check(CapturePresentation.Progress(readingGame) == "正在读取当前对局"
    && ConnectionPresentation.Description(readingGame).Contains("不完整"), "midgame startup explains local reconstruction and incomplete earlier coverage");
Check(CapturePresentation.Progress(JsonSerializer.Deserialize<JsonElement>("""{"connectionState":"paused","captureEnabled":false}""")) == "已暂停", "optional pause remains distinct from waiting for an automatic connection");
Check(MatchPresentation.Phase("combat") == "战斗阶段" && MatchPresentation.Status("identity_pending") == "正在确认本局身份", "server match state is translated into player-facing language");
Check(MatchPresentation.Phase("future_phase") == "状态更新中", "unknown match state does not invent game progress");
Check(MatchPresentation.Room(JsonSerializer.Deserialize<JsonElement>("""{"roomTitle":"陪测房间","gameRound":2}""")) == "陪测房间 · 第 2 回合", "match room and round come from server summary");
var oldGameSummary = JsonSerializer.SerializeToElement(new { roomId = "room", gameSessionId = "old-replay", gameRound = 3, phase = "recruit" });
var outsideGame = JsonSerializer.SerializeToElement(new { accountId = "account", privacyAccepted = true, connectionState = "waiting_game", roomId = "room", gameRound = 3, gamePhase = "unknown", gameActive = false });
Check(!MatchPresentation.IsObservedGame(outsideGame, oldGameSummary), "restarted companion hides an unobserved third-round replay from server tasks");
Check(ConnectionPresentation.Room(outsideGame).Contains("等待下一局") && !ConnectionPresentation.Room(outsideGame).Contains("第 3 回合"), "outside-game room heading cannot retain a stale round");
var liveGame = JsonSerializer.SerializeToElement(new { accountId = "account", privacyAccepted = true, connectionState = "in_game", roomId = "room", gameSessionId = "live-game", gameActive = true });
var liveSummary = JsonSerializer.SerializeToElement(new { roomId = "room", gameSessionId = "live-game", gameRound = 1 });
Check(!MatchPresentation.IsObservedGame(liveGame, oldGameSummary) && MatchPresentation.IsObservedGame(liveGame, liveSummary), "only the locally observed game may populate the current match panel");
Check(!MatchPresentation.IsObservedGame(liveGame, JsonSerializer.SerializeToElement(new { roomId = "other-room", gameSessionId = "live-game" })), "delayed task responses from a previous room cannot replace the current panel");
Check(MatchPresentation.IsObservedGame(liveGame, JsonSerializer.SerializeToElement(new { roomId = "room", gameSessionId = "original-game", gameSessionAliases = new[] { "live-game" } })), "server-verified reconnect aliases retain the locally observed match panel");
var endedGame = JsonSerializer.SerializeToElement(new { accountId = "account", privacyAccepted = true, connectionState = "waiting_game", roomId = "room", gameSessionId = "live-game", gameActive = false, gamePhase = "complete" });
Check(MatchPresentation.IsObservedGame(endedGame, liveSummary), "locally observed completed games remain available as previous-game records");
HomePresentationChecks.Run(Check);
OverlayOrbPresentationChecks.Run(Check);
OverlayReceiptChecks.Run(Check);
OrbWaveMotionChecks.Run(Check);
OverlayOrbPlacementChecks.Run(Check);
RoomLifecycleChecks.Run(Check);
DataDirectoryMigrationChecks.Run(Check);
UpdateClientChecks.Run(Check);
var anonymousUpdateStatus = JsonSerializer.SerializeToElement(new { connectionState = "login_required", privacyAccepted = false });
var signedInUpdateStatus = JsonSerializer.SerializeToElement(new { connectionState = "waiting_room", accountId = "update-account", privacyAccepted = true });
Check(!UpdatePresentation.CanDownload(anonymousUpdateStatus) && UpdatePresentation.CanDownload(signedInUpdateStatus), "update downloads require an authenticated private Agent session");
Check(!UpdatePresentation.ShowStartupGate(false, true, false, anonymousUpdateStatus), "a public update announcement preserves access to the login form");
Check(UpdatePresentation.ShowStartupGate(false, true, false, signedInUpdateStatus), "login opens the required update before the workspace");
Check(UpdatePresentation.ShowStartupGate(true, false, false, anonymousUpdateStatus), "startup initialization remains visible until status and signed metadata settle");
var ingestUpdateStatus = JsonSerializer.SerializeToElement(new { connectionState = "waiting_room", accountId = "v2-account",
    privacyAccepted = true, loginProtocol = "ingest-v2" });
Check(ConnectionPresentation.CanEnterWorkspace(ingestUpdateStatus) && UpdatePresentation.UsesWebsiteDownload(ingestUpdateStatus)
    && !UpdatePresentation.CanDownload(ingestUpdateStatus), "ingest-v2 enters the authenticated workspace while keeping retired native update access disabled");
Check(!UpdatePresentation.ShowStartupGate(false, true, true, ingestUpdateStatus)
    && UpdatePresentation.ShowStartupGate(true, false, false, ingestUpdateStatus),
    "ingest-v2 website downloads do not strand approved logins behind legacy version checks or bypass initialization");
Check(TaskPresentation.ResolveWebUri("https://zoo.example", UpdatePresentation.WebsiteUpdatePath)?.AbsoluteUri == "https://zoo.example/companion/download"
    && UpdatePresentation.WebsiteUpdateMessage.Contains("网站"), "ingest-v2 update action keeps downloads on the approved website");
var idleForUpdate = JsonSerializer.SerializeToElement(new { gameActive = false, connectionState = "waiting_game" });
Check(MaintenancePresentation.BlockedReason(idleForUpdate) is null, "an observed lobby permits maintenance");
Check(MaintenancePresentation.BlockedReason(liveGame) is not null, "maintenance cannot change local data during a game");
Check(MaintenancePresentation.BlockedReason(JsonSerializer.SerializeToElement(new { gameActive = false, connectionState = "reading_current_game" })) is not null, "restoring an in-progress game blocks restart even before active flag settles");
Check(MaintenancePresentation.BlockedReason(default) is not null, "missing Agent status never permits local maintenance");
using (var owner = System.Diagnostics.Process.GetCurrentProcess())
{
    var ticks = owner.StartTime.ToUniversalTime().Ticks;
    Check(OverlayOwner.IsAlive(["--owner-pid", owner.Id.ToString(), "--owner-start-ticks", ticks.ToString()]), "owned overlay follows the exact current process");
    Check(!OverlayOwner.IsAlive(["--owner-pid", owner.Id.ToString(), "--owner-start-ticks", (ticks - 1).ToString()]), "reused PID cannot retain an orphan overlay");
    Check(!OverlayOwner.IsAlive(["--owner-pid", "invalid"]) && OverlayOwner.IsAlive([]), "malformed owner is rejected while standalone overlay remains supported");
}
await AgentExitChecks.RunAsync(Check);
if (AgentSession.ArgumentValue(args, "--live-agent") is { } dataDirectory)
{
    var session = new AgentSession(["--data-dir", Path.GetFullPath(dataDirectory)]);
    var status = await session.SendAsync("getStatus");
    Check(status.Text("clientVersion") == Zoo.Agent.AgentBuild.Version, "real Agent remains reachable after smoke UI closes");
    Check(!status.Flag("captureEnabled") && !status.Flag("privacyAccepted"), "fresh isolated UI cannot collect before first privacy acceptance and account login");
    Check(status.Text("serverUrl") == "http://127.0.0.1:4180", "Agent and desktop share platform API default");
    var tasks = await session.SendAsync("getTasks");
    Check(tasks.Items("tasks").Length == 0, "unpaired real Agent returns no private tasks");
    await session.StopAndShutdownAsync();
    Check(!AgentExit.IsRunning(session.DataDirectory), "stop-and-exit confirms isolated Agent has released its process lock");
    Console.WriteLine("Stopped isolated live-test Agent.");
}
Console.WriteLine($"{passed} desktop behavior checks passed.");
