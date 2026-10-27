using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class IngestCompanionContextChecks
{
    private const string Owner = "context-owner", Room = "context-room", Player = "context-player";
    private const string DeviceSecret = "private-device-context-fixture", SessionSecret = "private-session-context-fixture";
    private static readonly JsonElement Empty = AgentJson.Element(new { });

    public static async Task WebsiteAssignmentBeforeGameAndFailClosedTransitions()
    {
        await SessionRejectsStaleAndMismatchedContext();
        await HostDisplaysAssignmentBeforeGame();
    }

    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }

    private static object Own(string account = Owner, string room = Room, string player = Player,
        string? animalKey = "owl", string? animalName = "猫头鹰", string phase = "playing") => new {
        accountId = account, roomId = room, playerId = player, phase, roundNumber = 1,
        animalKey, animalName, skillDescription = "来自当前网站的技能说明", skillStateText = "等待网页发动", skillMode = "active"
    };

    private static object Status(object? own, string state = "in_room", string account = Owner,
        string room = Room, string player = Player) => new {
        webState = new { state, accountId = account, roomId = room, playerId = player },
        context = new { roomId = room, roomRound = 1, revision = 1 }, companionContext = own
    };

    private static HttpResponseMessage Json(object value, HttpStatusCode status = HttpStatusCode.OK) => new(status) {
        Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json")
    };

    private static async Task SessionRejectsStaleAndMismatchedContext()
    {
        object response = Status(Own());
        HttpStatusCode statusCode = HttpStatusCode.OK;
        using var handler = new Handler(request => request.RequestUri!.AbsolutePath switch {
            "/ingest/v2/sessions" => Json(new { sessionToken = SessionSecret, accountId = Owner }),
            "/ingest/v2/status" => Json(response, statusCode),
            "/ingest/v2/captures" => Json(new { captureId = "context-capture", ack = 0 }),
            _ => throw new Exception("Unexpected context test route: " + request.RequestUri.AbsolutePath)
        });
        using var client = new IngestV2Client("https://context.example", handler);
        using var session = new IngestV2Session(client, DeviceSecret);
        session.RequireAccount(Owner); await session.LoginAsync(); await session.RefreshStatusAsync();
        Require(session.GetCompanionContext(Owner)?.GetProperty("animalKey").GetString() == "owl"
            && session.GetCompanionContext("other-account") is null,
            "Website assignment was unavailable before game/capture creation or crossed an account boundary.");
        // Capture/frame responses need not contain private assignment data.
        await session.EnsureCaptureAsync("context-capture", "context-game", new { provider = "fixture" });
        Require(session.GetCompanionContext(Owner) is not null,
            "A transport-only capture acknowledgement erased an unchanged private website assignment.");

        foreach (var invalid in new object[] {
            Status(Own(account: "other-account")), Status(Own(room: "other-room")), Status(Own(player: "old-player")),
            Status(Own(), account: "other-account"), Status(Own(), player: "new-player"),
            Status(Own(), state: "paired_idle"), Status(Own(), state: "ambiguous_room"), Status(null),
            new { webState = new { state = "in_room", accountId = Owner, roomId = Room, playerId = Player },
                context = new { roomId = Room, roomRound = 1 } }, new { }
        })
        {
            response = Status(Own()); await session.RefreshStatusAsync();
            Require(session.GetCompanionContext(Owner) is not null, "Context setup failed.");
            response = invalid; await session.RefreshStatusAsync();
            Require(session.GetCompanionContext(Owner) is null,
                "Missing, foreign or ambiguous website resolution retained private animal/skill context.");
        }
        response = Status(Own(player: "replacement-player", animalKey: "rabbit", animalName: "兔子"), player: "replacement-player");
        await session.RefreshStatusAsync();
        Require(session.GetCompanionContext(Owner)?.GetProperty("animalKey").GetString() == "rabbit",
            "A verified seat replacement retained the preceding player's animal.");
        response = Status(Own(animalKey: null, animalName: null, phase: "settlement"));
        await session.RefreshStatusAsync();
        Require(session.GetCompanionContext(Owner)?.GetProperty("animalKey").ValueKind == JsonValueKind.Null,
            "Authoritative end-of-round assignment clearing retained an old animal.");

        response = Status(Own()); await session.RefreshStatusAsync();
        statusCode = HttpStatusCode.ServiceUnavailable;
        try { await session.RefreshStatusAsync(); throw new Exception("503 status was accepted."); }
        catch (HttpRequestException error) when (error.StatusCode == HttpStatusCode.ServiceUnavailable) { }
        Require(session.GetCompanionContext(Owner) is null, "Disconnected status retained website-private context.");
        statusCode = HttpStatusCode.OK; await session.RefreshStatusAsync();
        session.RequireRecovery();
        Require(session.GetCompanionContext(Owner) is null, "Transport recovery retained a stale website-private context.");
    }

    private static async Task HostDisplaysAssignmentBeforeGame()
    {
        string directory = Path.Combine(Environment.GetEnvironmentVariable("ZOO_WORK_ROOT")
            ?? "C:/Users/pinky/Documents/ChatGPT/zoo-work", "tests", "ingest-companion-context", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        var options = new AgentOptions { DataDirectory = directory, LogDirectory = directory,
            ServerUrl = "https://context.example", PersistSemanticJournal = true };
        try
        {
            using (var store = new SpoolStore(options))
            {
                store.SetSetting("serverUrl", options.ServerUrl); store.SetSetting("nativeMode", "true");
                store.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
                store.SetSetting("nativePrivacyServer", options.ServerUrl);
                store.SaveCommand("105f5db9-91a7-47d6-b3ee-4adc01f62073", AgentJson.Element(new {
                    commandId = "105f5db9-91a7-47d6-b3ee-4adc01f62073", taskId = "old-collector-task"
                }));
            }
            var credentials = new Credentials(new DeviceCredential(DeviceSecret, "context-capture", "ingest-v2", "ingest-v2-semantic-v1"));
            var accounts = new MemoryAccountSessionStore();
            accounts.Save(new AccountSessionCredential(SessionSecret, Owner, "本人", options.ServerUrl, AgentHost.PrivacyVersion) {
                Protocol = "ingest-v2", RememberMe = true
            });
            object response = Status(Own());
            HttpStatusCode statusCode = HttpStatusCode.OK;
            var routes = new List<string>();
            using var handler = new Handler(request => {
                string path = request.RequestUri!.AbsolutePath; routes.Add(path);
                return path switch {
                    "/ingest/v2/sessions" => Json(new { sessionToken = SessionSecret, accountId = Owner }),
                    "/ingest/v2/status" => Json(response, statusCode),
                    _ => throw new Exception("Assignment lookup contacted retired/game-only endpoint: " + path)
                };
            });
            await using var host = new AgentHost(options, credentials, handler, accountSessionStore: accounts, logLocator: () => null);
            await host.ExecuteAsync("handshake", Empty);
            var status = await host.ExecuteAsync("getStatus", Empty);
            var snapshot = await host.ExecuteAsync("getTasks", Empty);
            Require(status.GetProperty("taskBindingReady").GetBoolean() && !status.GetProperty("gameActive").GetBoolean()
                && snapshot.GetProperty("companionContext").GetProperty("animalName").GetString() == "猫头鹰"
                && snapshot.GetProperty("tasks").GetArrayLength() == 0 && !snapshot.GetProperty("roomBindingRequired").GetBoolean(),
                "The real Agent IPC still blocks website assignment display until local game/legacy task binding exists.");
            Require(!snapshot.GetRawText().Contains(DeviceSecret, StringComparison.Ordinal)
                && !snapshot.GetRawText().Contains(SessionSecret, StringComparison.Ordinal)
                && routes.All(path => path.StartsWith("/ingest/v2/", StringComparison.Ordinal)),
                "Assignment IPC exposed credentials or revived a retired collector API.");
            Require((await host.ExecuteAsync("getPendingCommands", Empty)).GetArrayLength() == 0,
                "Display-only v2 assignment restored retired command retries from the legacy outbox.");
            foreach (string operation in new[] { "submitCommand", "getCommand" })
            {
                int before = routes.Count;
                try
                {
                    await host.ExecuteAsync(operation, AgentJson.Element(new {
                        commandId = "105f5db9-91a7-47d6-b3ee-4adc01f62073", taskId = "old-collector-task"
                    }));
                    throw new Exception("Display-only v2 binding allowed retired command operation: " + operation);
                }
                catch (InvalidOperationException) { }
                Require(routes.Count == before, "V2 assignment forwarded a retired task operation to the network.");
            }

            foreach (var state in new[] { "paired_idle", "ambiguous_room" })
            {
                response = Status(null, state: state); await host.ExecuteAsync("handshake", Empty);
                await RequireHostCleared(host, "Leaving/ambiguous room retained old private assignment.");
            }
            response = Status(Own()); await host.ExecuteAsync("handshake", Empty);
            statusCode = HttpStatusCode.ServiceUnavailable; await host.ExecuteAsync("handshake", Empty);
            await RequireHostCleared(host, "Offline Agent retained stale private assignment.");
            statusCode = HttpStatusCode.OK; await host.ExecuteAsync("handshake", Empty);
            await host.ExecuteAsync("stop", Empty);
            await RequireHostCleared(host, "Explicit pause retained stale private assignment.");
        }
        finally { try { Directory.Delete(directory, true); } catch (IOException) { } }
    }

    private static async Task RequireHostCleared(AgentHost host, string message)
    {
        var status = await host.ExecuteAsync("getStatus", Empty);
        var snapshot = await host.ExecuteAsync("getTasks", Empty);
        Require(!status.GetProperty("taskBindingReady").GetBoolean()
            && snapshot.GetProperty("companionContext").ValueKind == JsonValueKind.Null
            && snapshot.GetProperty("roomBindingRequired").GetBoolean(), message);
    }

    private sealed class Credentials(DeviceCredential value) : ICredentialStore
    {
        public DeviceCredential? Load() => value;
        public void Save(DeviceCredential credential) => throw new Exception("Context lookup rewrote device credentials.");
        public void Clear() => throw new Exception("Context lookup cleared device credentials.");
    }
    private sealed class Handler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => Task.FromResult(respond(request)); }
}
