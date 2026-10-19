using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class DirectoryChangeChecks
{
    private const string Website = "https://directory-change.example";
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static readonly DeviceCredential Auth = new("directory-device", "directory-capture", "epoch", "profile");
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json") };
    private static async Task Reject(Func<Task> action, string expected)
    {
        try { await action(); }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException)
        { Require(error.Message.Contains(expected, StringComparison.Ordinal), "Unclear directory rejection: " + error.Message); return; }
        throw new Exception("Unsafe directory change was accepted.");
    }
    private static string Logs(Fixture fixture, string name, string content = "")
    {
        string directory = Path.Combine(fixture.Directory, name); Directory.CreateDirectory(directory);
        File.WriteAllText(Path.Combine(directory, "Power.log"), content); return directory;
    }
    private static JsonElement Change(string directory) => AgentJson.Element(new { logDirectory = directory, authorized = true });
    private static string Line(string value) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + value + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1")
        + Line("    tag=CARDTYPE value=GAME") + Line("    tag=STATE value=RUNNING") + Line("    tag=TURN value=1")
        + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("    tag=CARDTYPE value=PLAYER") + Line("    tag=HERO_ENTITY value=107")
        + Line("FULL_ENTITY - Creating ID=107 CardID=HERO_01") + Line("    tag=CARDTYPE value=HERO")
        + Line("    tag=CONTROLLER value=8") + Line("    tag=HEALTH value=30");
    private static string Complete => Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");

    public static async Task PreservesQueueAndReconnects()
    {
        using var fixture = new Fixture();
        string first = Logs(fixture, "first"), second = Logs(fixture, "second", Game + Complete);
        var options = fixture.Options with { LogDirectory = first, FixedServerUrl = Website, PersistSemanticJournal = false };
        long frameId; string frameHash, observationId, semanticId, semanticPayload;
        string commandId = Guid.NewGuid().ToString();
        using (var seed = new SpoolStore(options))
        {
            seed.SetSetting("serverUrl", Website); seed.BindCapture(Auth);
            seed.SetSetting("nativeMode", "true"); seed.SetSetting("nativeAccountId", "account");
            seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", Website);
            seed.SetSetting("nativeGameSessionId", "previous-completed-game");
            string fingerprint = "0:" + Convert.ToHexStringLower(SHA256.HashData(Array.Empty<byte>()));
            var source = seed.OpenSource("queued-fixture", "power-log", "immutable-file", fingerprint, 0, "from_start");
            var frame = seed.AppendFrame(source, "retained-old-evidence"u8);
            frameId = frame.Id; frameHash = frame.Metadata.RawSha256; observationId = seed.NextObservation()!.Metadata.ObservationId;
            seed.CommitSemantic(null, null, [], [new CollectorEvent("retained-event", 1, "round_changed", "previous-completed-game", 2,
                "recruitment", DateTimeOffset.UtcNow, null, "queued-source", 7, false, new { value = 2 })]);
            var semantic = seed.NextSemanticObservation()!; semanticId = semantic.Metadata.ObservationId; semanticPayload = semantic.Metadata.Payload.GetRawText();
            seed.SaveCommand(commandId, AgentJson.Element(new { commandId, roomId = "room", taskId = "unresolved" }));
        }
        var sessions = new MemoryAccountSessionStore();
        sessions.Save(new("account-session", "account", "fixture#1", Website, AgentHost.PrivacyVersion));
        var credentials = new MemoryCredentials(Auth); int handshakes = 0;
        using var handler = new Handler(async request =>
        {
            Require(request.RequestUri!.GetLeftPart(UriPartial.Authority) == Website, "Directory change contacted another website.");
            if (request.RequestUri.AbsolutePath.EndsWith("/sessions/handshake", StringComparison.Ordinal))
            {
                handshakes++;
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                Require(!body.RootElement.GetProperty("gameActive").GetBoolean(), "An idle path change claimed the old receiver was a live game.");
                return Json(new { status = "ready", accountId = "account", binding = new { deviceToken = Auth.DeviceToken,
                    captureId = Auth.CaptureId, roomId = "room", serverRecoveryEpoch = Auth.ServerRecoveryEpoch, profileDigest = Auth.ProfileDigest } });
            }
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>(), serverRecoveryEpoch = "epoch" });
            return new(HttpStatusCode.ServiceUnavailable) { Content = new StringContent("{}") };
        });
        await using (var host = new AgentHost(options, credentials, handler, accountSessionStore: sessions, logLocator: () => null))
        {
            await host.ExecuteAsync("handshake", Empty); await host.TickAsync();
            var before = await host.ExecuteAsync("getStatus", Empty);
            Require(before.GetProperty("captureEnabled").GetBoolean(), "Fixture did not begin authenticated idle collection.");
            int previousHandshakes = handshakes;
            var changed = await host.ExecuteAsync("changeLogDirectory", Change(second));
            Require(changed.GetProperty("logDirectory").GetString() == second && changed.GetProperty("captureEnabled").GetBoolean()
                && changed.GetProperty("connectionState").GetString() == "waiting_game" && handshakes == previousHandshakes + 1,
                "Authorized path edit did not reconnect automatically.");
            Require(changed.GetProperty("serverUrl").GetString() == Website && changed.GetProperty("accountId").GetString() == "account"
                && changed.GetProperty("roomId").GetString() == "room" && changed.GetProperty("captureId").GetString() == Auth.CaptureId,
                "Path edit changed website, account, room or receiver ownership.");
            Require(changed.GetProperty("pendingFrames").GetInt32() == before.GetProperty("pendingFrames").GetInt32()
                && (await host.ExecuteAsync("getPendingCommands", Empty)).GetArrayLength() == 1, "Path edit lost pending events or an unresolved command.");
            using (new FileStream(Path.Combine(first, "Power.log"), FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
            File.AppendAllText(Path.Combine(first, "Power.log"), Game);
            File.AppendAllText(Path.Combine(second, "Power.log"), Line("TAG_CHANGE Entity=GameEntity tag=TURN value=77"));
            await host.TickAsync();
            var idle = await host.ExecuteAsync("getStatus", Empty);
            Require(!idle.GetProperty("gameActive").GetBoolean() && idle.GetProperty("gameSessionId").ValueKind == JsonValueKind.Null,
                "Old input or unanchored new-path lines restored the previous game.");
            Require(credentials.Load() == Auth && sessions.Load()?.AccountId == "account", "Path edit replaced credentials.");
            await host.ExecuteAsync("stop", Empty); int pausedHandshakes = handshakes;
            var paused = await host.ExecuteAsync("changeLogDirectory", Change(first));
            Require(!paused.GetProperty("captureEnabled").GetBoolean() && paused.GetProperty("connectionState").GetString() == "paused"
                && handshakes == pausedHandshakes, "Path edit silently undid a manual pause.");
        }
        using var retained = new SpoolStore(options);
        Require(retained.GetSetting("logDirectory") == first && retained.GetSetting("serverUrl") == Website && retained.CaptureId == Auth.CaptureId,
            "Directory choice or original receiver ownership was not persisted.");
        Require(retained.NextFrame() is { } retainedFrame && retainedFrame.Id == frameId && retainedFrame.Metadata.RawSha256 == frameHash
            && retained.NextObservation()!.Metadata.ObservationId == observationId && retained.PendingCommands().Length == 1,
            "Directory edits changed immutable pending payloads or command recovery.");
        Require(retained.NextSemanticObservation() is { } retainedSemantic && retainedSemantic.Metadata.ObservationId == semanticId
            && retainedSemantic.Metadata.Payload.GetRawText() == semanticPayload, "Directory edits changed queued semantic evidence.");
    }

    public static async Task RejectsUnsafeTransitions()
    {
        using var fixture = new Fixture(); string first = Logs(fixture, "first"), second = Logs(fixture, "second", Game + Complete);
        var options = fixture.Options with { LogDirectory = first, PersistSemanticJournal = false };
        await using (var host = new AgentHost(options, new MemoryCredentials(), logLocator: () => null))
        {
            await Reject(() => host.ExecuteAsync("changeLogDirectory", AgentJson.Element(new { logDirectory = second })), "明确授权");
            await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true })); await host.TickAsync();
            File.AppendAllText(Path.Combine(first, "Power.log"), Game); await host.TickAsync();
            Require((await host.ExecuteAsync("getStatus", Empty)).GetProperty("gameActive").GetBoolean(), "Fixture did not establish a real active parser session.");
            await Reject(() => host.ExecuteAsync("changeLogDirectory", Change(second)), "对局");
            Require((await host.ExecuteAsync("getStatus", Empty)).GetProperty("logDirectory").GetString() == first, "Rejected edit changed the active path.");
            File.AppendAllText(Path.Combine(first, "Power.log"), Complete); await host.TickAsync();
            var finished = await host.ExecuteAsync("getStatus", Empty);
            Require(!finished.GetProperty("gameActive").GetBoolean() && finished.GetProperty("gameSessionId").ValueKind == JsonValueKind.String,
                "Fixture did not retain its completed game continuity.");
            var changed = await host.ExecuteAsync("changeLogDirectory", Change(second));
            Require(!changed.GetProperty("gameActive").GetBoolean() && changed.GetProperty("gameSessionId").ValueKind == JsonValueKind.Null,
                "Completed parser continuity survived a directory boundary.");
        }
        await using (var fixtureHost = new AgentHost(options with { FixtureInput = Path.Combine(first, "Power.log") }, new MemoryCredentials(), logLocator: () => null))
            await Reject(() => fixtureHost.ExecuteAsync("changeLogDirectory", Change(second)), "测试输入");

        using var simulation = new Fixture(); string live = Logs(simulation, "live"), other = Logs(simulation, "other");
        string replay = simulation.PowerFile(Game);
        using var handler = new Handler(request => Task.FromResult(request.RequestUri!.AbsolutePath.EndsWith("/login", StringComparison.Ordinal)
            ? Json(new { sessionToken = "session", account = new { id = "account", name = "fixture#1" } })
            : Json(new { status = "waiting_room", accountId = "account" })));
        await using var simulationHost = new AgentHost(simulation.Options with { LogDirectory = live, PersistSemanticJournal = false }, new MemoryCredentials(), handler, logLocator: () => null);
        await simulationHost.ExecuteAsync("login", AgentJson.Element(new { name = "fixture#1", password = "fixture", privacyAccepted = true,
            privacyVersion = AgentHost.PrivacyVersion, rememberMe = false }));
        await simulationHost.ExecuteAsync("simulationSelect", AgentJson.Element(new { path = replay }));
        await simulationHost.ExecuteAsync("simulationStart", AgentJson.Element(new { authorized = true }));
        Require((await simulationHost.ExecuteAsync("getStatus", Empty)).GetProperty("simulation").GetProperty("state").GetString() == "seating",
            "Simulation read before its room's animal setup.");
        await Reject(() => simulationHost.ExecuteAsync("changeLogDirectory", Change(other)), "模拟");
    }

    public static async Task DoesNotWeakenServerConfiguration()
    {
        using var fixture = new Fixture(); string first = Logs(fixture, "first"), second = Logs(fixture, "second");
        await using var host = new AgentHost(fixture.Options with { LogDirectory = first, FixedServerUrl = Website }, new MemoryCredentials(), logLocator: () => null);
        await Reject(() => host.ExecuteAsync("changeLogDirectory", AgentJson.Element(new { logDirectory = second, authorized = true, serverUrl = "https://other.example" })), "只接受目录");
        await Reject(() => host.ExecuteAsync("changeLogDirectory", Change(fixture.Directory)), "日志结构");
        await Reject(() => host.ExecuteAsync("configure", AgentJson.Element(new { serverUrl = "https://other.example" })), "固定");
        await Reject(() => host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = second })), "自动识别失败");
        var changed = await host.ExecuteAsync("changeLogDirectory", Change(second));
        Require(changed.GetProperty("serverUrl").GetString() == Website && changed.GetProperty("logDirectory").GetString() == second,
            "Dedicated directory authorization changed fixed-site permissions.");
    }

    public static async Task LateRetiredAgent()
    {
        using var fixture = new Fixture();
        string source = Logs(fixture, "retiring-source"), target = Logs(fixture, "active-target");
        string install = Path.Combine(fixture.Directory, "install"); Directory.CreateDirectory(install);
        string config = Path.Combine(install, "Zoo.config.json");
        string marker = Path.Combine(source, DataDirectoryRetirement.RetirementFileName);
        var options = fixture.Options with { DataDirectory = source, LogDirectory = source, FixedServerUrl = Website, PersistSemanticJournal = false };
        string fingerprint = "0:" + Convert.ToHexStringLower(SHA256.HashData(Array.Empty<byte>()));
        long frameId; string frameHash;
        using (var seed = new SpoolStore(options))
        {
            seed.SetSetting("serverUrl", Website); seed.BindCapture(Auth);
            var frame = seed.AppendFrame(seed.OpenSource("retired-queue", "power-log", "retired-file", fingerprint, 0, "from_start"), "retained-retired-evidence"u8);
            frameId = frame.Id; frameHash = frame.Metadata.RawSha256;
        }
        DataDirectoryRetirement.ThrowIfRetired(source); // An earlier desktop check passed.
        await using (var alreadyRunning = new AgentHost(options, new MemoryCredentials(Auth), logLocator: () => null))
        {
            var encoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: true);
            File.WriteAllText(config, JsonSerializer.Serialize(new { dataDirectory = target }), encoding);
            File.WriteAllText(marker, JsonSerializer.Serialize(new { configurationPath = config, sourceDirectory = source, targetDirectory = target }), encoding);
            Require((await alreadyRunning.ExecuteAsync("getStatus", Empty)).GetProperty("captureId").GetString() == Auth.CaptureId,
                "Constructor retirement fencing changed an already-running Agent.");
        }
        var before = Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories)
            .Where(path => Path.GetFileName(path) != "agent.lock").ToDictionary(path => path, File.ReadAllBytes);
        var unopened = new UnopenedRetiredCredentials();
        await Reject(async () => { await using var late = new AgentHost(options, unopened, logLocator: () => null); }, "已迁移");
        Require(unopened.Loads == 0 && unopened.Saves == 0, "A late retired Agent read or rewrote credentials before rejection.");
        Require(before.All(file => File.Exists(file.Key) && File.ReadAllBytes(file.Key).AsSpan().SequenceEqual(file.Value)),
            "A late retired Agent opened, migrated or rewrote the old spool.");
        using (new FileStream(Path.Combine(source, "agent.lock"), FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }

        // An explicit rollback may use a relative path and a Windows BOM.
        File.WriteAllText(config, JsonSerializer.Serialize(new { dataDirectory = "../retiring-source" }), Encoding.Unicode);
        DataDirectoryRetirement.ThrowIfRetired(source);
        await using (var restored = new AgentHost(options, new MemoryCredentials(Auth), logLocator: () => null))
            Require((await restored.ExecuteAsync("getStatus", Empty)).GetProperty("captureId").GetString() == Auth.CaptureId,
                "Restoring the root configuration did not re-enable the original receiver.");
        using (var retained = new SpoolStore(options))
            Require(retained.NextFrame() is { } retainedFrame && retainedFrame.Id == frameId && retainedFrame.Metadata.RawSha256 == frameHash,
                "Retirement rejection or rollback lost the original queue.");
        File.WriteAllText(marker, "{broken-json");
        await Reject(async () => { await using var malformed = new AgentHost(options, unopened, logLocator: () => null); }, "迁移记录");
        File.WriteAllText(marker, JsonSerializer.Serialize(new { configurationPath = config, sourceDirectory = target, targetDirectory = source }));
        await Reject(async () => { await using var mismatched = new AgentHost(options, unopened, logLocator: () => null); }, "迁移记录");
        File.Delete(marker);
        string linkedMarker = Path.Combine(install, "linked-marker.json");
        File.WriteAllText(linkedMarker, JsonSerializer.Serialize(new { configurationPath = config, sourceDirectory = source, targetDirectory = target }));
        try
        {
            File.CreateSymbolicLink(marker, linkedMarker);
            await Reject(async () => { await using var linked = new AgentHost(options, unopened, logLocator: () => null); }, "不安全");
        }
        catch (Exception error) when ((error.HResult & 0xffff) == 1314 || error is System.ComponentModel.Win32Exception { NativeErrorCode: 1314 })
        { Console.WriteLine("Skipped retirement symlink fixture: this account cannot create symbolic links."); }
        finally { if (File.Exists(marker)) File.Delete(marker); }
    }

    private sealed class UnopenedRetiredCredentials : ICredentialStore
    {
        public int Loads { get; private set; }
        public int Saves { get; private set; }
        public DeviceCredential? Load() { Loads++; return Auth; }
        public void Save(DeviceCredential credential) => Saves++;
    }
}
