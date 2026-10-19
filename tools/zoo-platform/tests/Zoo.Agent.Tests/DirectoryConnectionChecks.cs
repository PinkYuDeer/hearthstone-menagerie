using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class DirectoryConnectionChecks
{
    private const string Website = "https://companion.example";
    private static readonly DeviceCredential Auth = new("fixed-device", "fixed-capture", "epoch", "profile");
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static async Task Reject(Func<Task> action, string expected)
    {
        try { await action(); }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
        { Require(ex.Message.Contains(expected, StringComparison.Ordinal), "Unclear rejection: " + ex.Message); return; }
        throw new Exception("Expected configuration rejection.");
    }

    public static async Task FixedWebsiteAndDirectorySave()
    {
        using var f = new Fixture();
        string missing = Path.Combine(f.Directory, "missing");
        string logs = Path.Combine(f.Directory, "custom-game", "Logs");
        Directory.CreateDirectory(Path.Combine(logs, "Hearthstone_2026_10_16"));
        var options = f.Options with { FixedServerUrl = Website + "/rooms/reference", ServerUrl = "https://ignored.example", LogDirectory = missing };
        long frameId; string frameHash, observationId;
        using (var seed = new SpoolStore(options))
        {
            seed.SetSetting("serverUrl", Website);
            seed.BindCapture(Auth);
            string fingerprint = "0:" + Convert.ToHexStringLower(SHA256.HashData(Array.Empty<byte>()));
            var source = seed.OpenSource("fixture", "power-log", "fixed-file", fingerprint, 0, "from_start");
            var frame = seed.AppendFrame(source, "preserved-evidence"u8);
            frameId = frame.Id; frameHash = frame.Metadata.RawSha256; observationId = seed.NextObservation()!.Metadata.ObservationId;
        }
        var credentials = new MemoryCredentials(Auth);
        int calls = 0;
        using var handler = new Handler(request =>
        {
            calls++;
            Require(request.RequestUri!.GetLeftPart(UriPartial.Authority) == Website, "Request escaped the deployment website.");
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                { Content = new StringContent("{\"tasks\":[]}", Encoding.UTF8, "application/json") });
        });
        await using (var host = new AgentHost(options, credentials, handler, logLocator: () => null))
        {
            var before = await host.ExecuteAsync("getStatus", Empty);
            Require(before.GetProperty("serverUrl").GetString() == Website, "Fixed deployment website did not override the development default.");
            Require(before.GetProperty("logDirectoryNeedsConfiguration").GetBoolean(), "Missing directory did not request the fallback.");
            await Reject(() => host.ExecuteAsync("configure", AgentJson.Element(new { serverUrl = "https://other.example", logDirectory = logs })), "固定");
            var after = await host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = logs }));
            Require(after.GetProperty("logDirectoryAvailable").GetBoolean() && !after.GetProperty("logDirectoryNeedsConfiguration").GetBoolean(), "Valid fallback did not become available.");
            Require(after.GetProperty("captureId").GetString() == Auth.CaptureId
                && after.GetProperty("pendingFrames").GetInt32() == before.GetProperty("pendingFrames").GetInt32(), "Saving a directory rebound or cleared pending evidence.");
            await host.ExecuteAsync("configure", AgentJson.Element(new { serverUrl = Website + "/a-pasted-room" }));
            await host.ExecuteAsync("getTasks", Empty);
            Require(calls == 1 && credentials.Load() == Auth, "A same-site configure replaced the transport or credentials.");
            string otherLogs = Path.Combine(f.Directory, "other-logs"); Directory.CreateDirectory(otherLogs); File.WriteAllText(Path.Combine(otherLogs, "Power.log"), "");
            await Reject(() => host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = otherLogs })), "自动识别失败");
        }
        using var restored = new SpoolStore(options);
        Require(restored.GetSetting("serverUrl") == Website && restored.CaptureId == Auth.CaptureId, "Fixed directory save changed durable server/capture ownership.");
        var retained = restored.NextFrame()!;
        Require(retained.Id == frameId && retained.Metadata.RawSha256 == frameHash && restored.NextObservation()!.Metadata.ObservationId == observationId,
            "Directory configuration changed immutable pending evidence.");
    }

    public static async Task FixedWebsiteRejectsOldScope()
    {
        using var f = new Fixture(); var options = f.Options with { FixedServerUrl = Website };
        using (var seed = new SpoolStore(options))
        {
            seed.SetSetting("serverUrl", "https://original.example"); seed.BindCapture(Auth);
            seed.OpenSource("original-fixture", "power-log", "file", "0:" + Convert.ToHexStringLower(SHA256.HashData(Array.Empty<byte>())), 0, "from_start");
        }
        var credentials = new MemoryCredentials(Auth); int requests = 0;
        using var handler = new Handler(_ => { requests++; throw new Exception("Wrong server contacted."); });
        await Reject(async () => { await using var rejected = new AgentHost(options, credentials, handler, logLocator: () => null); await rejected.TickAsync(); }, "固定网站地址不同");
        using (var preserved = new SpoolStore(options))
            Require(preserved.GetSetting("serverUrl") == "https://original.example" && preserved.CaptureId == Auth.CaptureId && preserved.NextObservation() is not null,
                "Fixed website mismatch changed old ownership or pending evidence.");
        Require(requests == 0 && credentials.Load() == Auth, "Mismatched startup used or cleared old credentials.");

        using var sessionFixture = new Fixture();
        var sessions = new MemoryAccountSessionStore();
        var previous = new AccountSessionCredential("original-session", "account", "fixture#1", "https://original.example", AgentHost.PrivacyVersion); sessions.Save(previous);
        using (var seed = new SpoolStore(sessionFixture.Options)) seed.SetSetting("serverUrl", Website);
        await Reject(async () => { await using var rejected = new AgentHost(sessionFixture.Options with { FixedServerUrl = Website }, new MemoryCredentials(), handler, accountSessionStore: sessions, logLocator: () => null); }, "账号凭据属于另一网站");
        Require(sessions.Load() == previous && requests == 0, "Mismatched account scope was cleared or contacted the fixed website.");

        using var unscoped = new Fixture();
        await Reject(async () => { await using var rejected = new AgentHost(unscoped.Options with { FixedServerUrl = Website }, new MemoryCredentials(Auth), handler, logLocator: () => null); }, "缺少服务器归属");
        using var unchanged = new SpoolStore(unscoped.Options);
        Require(unchanged.GetSetting("serverUrl") is null, "Unknown old credentials were silently assigned a website.");
    }

    public static async Task DiscoveryRetriesMissingPaths()
    {
        using var f = new Fixture();
        string missing = Path.Combine(f.Directory, "not-installed");
        string first = Path.Combine(f.Directory, "auto-logs"); Directory.CreateDirectory(first);
        string replacement = Path.Combine(f.Directory, "moved-logs");
        string? discovered = first; int calls = 0;
        await using (var host = new AgentHost(f.Options with { LogDirectory = missing }, new MemoryCredentials(), logLocator: () => { calls++; return discovered; }))
        {
            var initial = await host.ExecuteAsync("getStatus", Empty);
            Require(initial.GetProperty("logDirectory").GetString() == first && initial.GetProperty("logDirectoryAvailable").GetBoolean() && calls == 1,
                "A stale saved/configured path prevented automatic discovery.");
            Directory.Delete(first); discovered = replacement;
            var unavailable = await host.ExecuteAsync("getStatus", Empty);
            Require(!unavailable.GetProperty("logDirectoryAvailable").GetBoolean() && unavailable.GetProperty("logDirectoryNeedsConfiguration").GetBoolean(),
                "A remembered or non-existing discovered string was reported as available.");
            Directory.CreateDirectory(replacement);
            await host.TickAsync();
            var recovered = await host.ExecuteAsync("getStatus", Empty);
            Require(recovered.GetProperty("logDirectory").GetString() == replacement && recovered.GetProperty("logDirectoryAvailable").GetBoolean()
                && !recovered.GetProperty("logDirectoryNeedsConfiguration").GetBoolean(), "A later game installation was not rediscovered.");
        }
        using var saved = new SpoolStore(f.Options);
        Require(saved.GetSetting("logDirectory") == replacement, "Rediscovered path was not remembered.");
    }

    public static async Task ManualDirectoryStructure()
    {
        using var f = new Fixture(); string missing = Path.Combine(f.Directory, "missing");
        await using var host = new AgentHost(f.Options with { LogDirectory = missing }, new MemoryCredentials(), logLocator: () => null);
        await Reject(() => host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = f.Directory })), "日志结构");
        await Reject(() => host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = missing })), "存在的炉石日志目录");
        string session = Path.Combine(f.Directory, "selected-session"); Directory.CreateDirectory(session); File.WriteAllText(Path.Combine(session, "Power.log"), "");
        Require((await host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = session }))).GetProperty("logDirectory").GetString() == session,
            "A directly selected session log was rejected.");
        string installation = Path.Combine(f.Directory, "custom-game-installation"); Directory.CreateDirectory(installation); File.WriteAllText(Path.Combine(installation, "Hearthstone.exe"), "");
        string logs = Path.Combine(installation, "Logs"); Directory.CreateDirectory(logs);
        Require((await host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = installation }))).GetProperty("logDirectory").GetString() == logs,
            "A custom game installation did not normalize to its empty Logs directory.");
        Require((await host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = logs }))).GetProperty("logDirectoryAvailable").GetBoolean(), "Valid empty game Logs were rejected before game startup.");
        string firstSession = Path.Combine(logs, "Hearthstone_2026_10_16_01"); Directory.CreateDirectory(firstSession); File.WriteAllText(Path.Combine(firstSession, "Power.log"), "");
        Require((await host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = firstSession }))).GetProperty("logDirectory").GetString() == logs,
            "Selecting one game session permanently pinned collection to a historical directory.");
        string nextSession = Path.Combine(logs, "Hearthstone_2026_10_16_02"); Directory.CreateDirectory(nextSession);
        Require(WindowsLogLocator.CurrentSession(logs) == nextSession, "Normalized root did not follow the next game session.");
    }

    public static async Task MissingDirectoryCannotRemainReady()
    {
        using var f = new Fixture();
        string logs = Path.Combine(f.Directory, "live-logs"); Directory.CreateDirectory(logs);
        using var handler = new Handler(request => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(request.RequestUri!.AbsolutePath.EndsWith("/login", StringComparison.Ordinal)
                ? "{\"sessionToken\":\"session\",\"account\":{\"id\":\"account\",\"name\":\"fixture#1\"}}"
                : "{\"status\":\"ready\",\"accountId\":\"account\",\"binding\":{\"deviceToken\":\"device\",\"captureId\":\"capture\",\"roomId\":\"room\",\"serverRecoveryEpoch\":\"epoch\",\"profileDigest\":\"profile\"}}", Encoding.UTF8, "application/json")
        }));
        await using var host = new AgentHost(f.Options with { LogDirectory = logs, FixedServerUrl = Website }, new MemoryCredentials(), handler, logLocator: () => null);
        var ready = await host.ExecuteAsync("login", AgentJson.Element(new { name = "fixture#1", password = "fixture", privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion }));
        Require(ready.GetProperty("captureReady").GetBoolean(), "Valid fixture did not reach authenticated capture readiness.");
        Directory.Delete(logs);
        Require(!(await host.ExecuteAsync("getStatus", Empty)).GetProperty("captureReady").GetBoolean(), "Missing directory retained the ready indicator.");
        string replacement = Path.Combine(f.Directory, "replacement"); Directory.CreateDirectory(replacement); File.WriteAllText(Path.Combine(replacement, "Power.log"), "");
        var configured = await host.ExecuteAsync("configure", AgentJson.Element(new { logDirectory = replacement }));
        Require(configured.GetProperty("logDirectoryAvailable").GetBoolean() && !configured.GetProperty("captureEnabled").GetBoolean(), "Visible fallback configuration could not revoke a disappeared capture path.");
        Directory.Delete(replacement, true);
        var unavailable = await host.ExecuteAsync("handshake", Empty);
        Require(!unavailable.GetProperty("captureEnabled").GetBoolean() && unavailable.GetProperty("logDirectoryNeedsConfiguration").GetBoolean(), "Missing directory did not revoke reads and enable fallback configuration.");
    }
}
