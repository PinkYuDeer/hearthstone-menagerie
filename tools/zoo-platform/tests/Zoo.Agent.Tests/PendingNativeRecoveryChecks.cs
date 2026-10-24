using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class PendingNativeRecoveryChecks
{
    // Recovery acceptance checklist:
    // [x] Late bridge resumes an already staged restored definition.
    // [x] Old queue, receiver and durable cursor stay unchanged until approval.
    // [x] Fixed-tail replay keeps restored/joined markers and no raw cache.
    // [x] Missing/stale/conflicting/spectating identities and newer starts fail closed.
    // [x] Aborted attempts retry, stop clears them, and fresh games stay isolated.
    // [x] Actual Host recovers while ordinary capture is disabled by a room wait.
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:05.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static readonly AccountKey Local = new("18446744073709551600", "9007199254740993");
    private static string Opening => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
        .Split("D 12:00:00.0000080", StringSplitOptions.None)[0];
    private static string Restored => Opening.Replace("tag=TURN value=0", "tag=TURN value=5") + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=5");
    private static IdentityObservation Presence() => new("同名#1111", Local, "same-canonical-game",
        [new(1, "同名#1111", Local, null), new(2, "同名#2222", new("18446744073709551600", "9007199254740994"), null)],
        "hsmod_presence_bridge", DateTimeOffset.UtcNow, IsSpectating: false);
    private static string Queue(SpoolStore store) => JsonSerializer.Serialize(store.NextObservations(true, 64).Select(row => row.Metadata), AgentJson.Options);
    private static string Sources(SpoolStore store) => JsonSerializer.Serialize(store.SemanticSources(), AgentJson.Options);
    private static void ReachPending(LocalSemanticCollector collector, Fixture fixture)
    {
        for (int tick = 0; tick < 1000 && collector.PendingGameSessionId is null; tick++) collector.Tick(fixture.Directory);
        Require(collector.PendingGameSessionId is not null && collector.PendingRestoredSnapshot, "Fixture did not stage a restored native definition.");
    }
    private static void FinishRecovery(LocalSemanticCollector collector, Fixture fixture)
    {
        for (int tick = 0; tick < 2000; tick++)
            if (!collector.RefreshPendingNativeRecovery(fixture.Directory)) return;
        throw new Exception("Pending recovery did not finish its bounded fixed-tail replay.");
    }
    private static void NoRaw(SpoolStore store) => Require(store.SemanticJournal().Length == 0 && store.NextFrame() is null,
        "Pending recovery persisted a raw log journal or raw transfer frame.");

    public static Task LateBridgePreservesQueueAndCursor()
    {
        using var fixture = new Fixture(); string path = fixture.PowerFile(Restored);
        var options = fixture.Options with { FixtureInput = path, FrameBytes = 71, PersistSemanticJournal = false };
        using var store = new SpoolStore(options);
        var receiver = new DeviceCredential("original-device", "original-capture", "epoch", "profile");
        store.BindCapture(receiver);
        store.CommitSemantic(null, null, [], [new("immutable-old-event", 0, "session_interrupted", "original-session", null,
            "unknown", DateTimeOffset.UtcNow, null, "original-source", 0, false, new { reason = "reconnect" })]);
        IdentityObservation? presence = null;
        using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: () => presence);
        collector.EnableNativeRouting("original-session"); ReachPending(collector, fixture);
        string pending = collector.PendingGameSessionId!, queue = Queue(store), sources = Sources(store);
        long cursor = collector.ConsumedInputBytes;
        for (int attempt = 0; attempt < 4; attempt++)
            Require(!collector.RefreshPendingNativeRecovery(fixture.Directory) && collector.PendingGameSessionId == pending,
                "An absent bridge consumed or blocked the restored candidate.");
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13"));
        presence = Presence(); FinishRecovery(collector, fixture);
        Require(collector.PendingGameSessionId == pending && collector.PendingGameUuid == "same-canonical-game"
            && collector.PendingRestoredSnapshot && collector.PendingJoinedInProgress && collector.CurrentStatus.Round == 7,
            "A bridge arriving after definition-ready did not recover the same current game at its visible tail.");
        Require(Queue(store) == queue && Sources(store) == sources && collector.ConsumedInputBytes == cursor
            && store.CaptureId == receiver.CaptureId && collector.BoundNativeSessionId == "original-session",
            "Recovery changed the old immutable queue, capture, session authority or durable source cursor before approval.");
        NoRaw(store);
        // Approval restores the existing receiver; the pending alias does not
        // require a new capture and cannot move old evidence to a different one.
        collector.CommitNativeSession(pending);
        var events = store.NextObservations(true, 64).Select(row => row.Metadata.Payload.GetProperty("event")).ToArray();
        Require(events.Count(value => value.GetProperty("kind").GetString() == "game_started") == 1
            && events[0].GetProperty("eventId").GetString() == "immutable-old-event"
            && collector.BoundNativeSessionId == pending && collector.ConsumedInputBytes == new FileInfo(path).Length
            && store.CaptureId == receiver.CaptureId, "Approved recovery duplicated the start, lost old evidence or changed its receiver.");
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=14"));
        for (int tick = 0; tick < 20 && collector.CurrentStatus.Phase != "combat"; tick++) collector.Tick(fixture.Directory);
        Require(collector.CurrentStatus.Round == 7 && collector.CurrentStatus.Phase == "combat", "Live reading did not continue after recovered pending commit.");
        NoRaw(store); return Task.CompletedTask;
    }

    public static Task IdentityAndStartBoundaries()
    {
        foreach (string boundary in new[] { "missing", "stale", "future", "foreign-account", "remote-conflict", "spectating", "raw-spectating", "null-player", "newer-start", "finished" })
        {
            using var fixture = new Fixture(); string path = fixture.PowerFile((boundary == "raw-spectating" ? Line("Begin Spectating") : "") + Restored);
            var options = fixture.Options with { FixtureInput = path, FrameBytes = 71, PersistSemanticJournal = false };
            IdentityObservation? presence = null;
            using var store = new SpoolStore(options);
            using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: () => presence);
            collector.EnableNativeRouting("old-session"); ReachPending(collector, fixture);
            string pending = collector.PendingGameSessionId!, sources = Sources(store), queue = Queue(store);
            presence = boundary switch
            {
                "missing" => null,
                "stale" => Presence() with { ObservedAt = DateTimeOffset.UtcNow.AddSeconds(-10) },
                "future" => Presence() with { ObservedAt = DateTimeOffset.UtcNow.AddSeconds(10) },
                "foreign-account" => Presence() with { Account = new("1", "999"), Players = [new(1, "其他#1234", new("1", "999"), null)] },
                "remote-conflict" => Presence() with { Players = [Presence().Players[0], new(2, "冲突#1234", new("1", "999"), null)] },
                "spectating" => Presence() with { IsSpectating = true },
                "null-player" => Presence() with { Players = [null!] },
                _ => Presence()
            };
            if (boundary == "newer-start") File.AppendAllText(path, Restored);
            if (boundary == "finished") File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"));
            FinishRecovery(collector, fixture);
            Require(collector.PendingGameSessionId == pending && collector.PendingGameUuid is null && collector.PendingRestoredSnapshot
                && !collector.PendingJoinedInProgress && !collector.IsBootstrapping && Sources(store) == sources && Queue(store) == queue,
                "Unsafe recovery changed the staged candidate or claimed verified game identity: " + boundary);
            NoRaw(store);
        }
        return Task.CompletedTask;
    }

    public static Task FixedTailRetryAndCleanup()
    {
        foreach (string boundary in new[] { "fixed-tail", "missing-at-finish", "changed-uuid", "changed-account", "spectating-at-finish", "newer-start", "source-replaced", "stop" })
        {
            using var fixture = new Fixture(); string path = fixture.PowerFile(Restored
                + string.Concat(Enumerable.Repeat(Line("TAG_CHANGE Entity=1 tag=STEP value=0"), 14000)));
            var options = fixture.Options with { FixtureInput = path, FrameBytes = 71, PersistSemanticJournal = false };
            IdentityObservation? presence = null;
            using var store = new SpoolStore(options);
            using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: () => presence);
            collector.EnableNativeRouting("old-session"); ReachPending(collector, fixture);
            string pending = collector.PendingGameSessionId!, sources = Sources(store); int originalRound = collector.CurrentStatus.Round;
            presence = Presence();
            Require(collector.RefreshPendingNativeRecovery(fixture.Directory) && collector.IsBootstrapping,
                "Large pending fixture did not yield its first 25 ms bootstrap slice.");
            Require(!collector.CurrentStatus.Active && store.PendingSemantic().Count == 0 && Sources(store) == sources,
                "Intermediate recovery rounds or cursor escaped before validation.");
            if (boundary == "fixed-tail") File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13"));
            if (boundary == "missing-at-finish") presence = null;
            if (boundary == "changed-uuid") presence = Presence() with { GameUuid = "different-game" };
            if (boundary == "changed-account") presence = Presence() with { Account = Presence().Players[1].Account };
            if (boundary == "spectating-at-finish") presence = Presence() with { IsSpectating = true };
            if (boundary == "newer-start") File.AppendAllText(path, Restored);
            if (boundary == "source-replaced") { File.Move(path, path + ".old"); File.WriteAllText(path, Restored); }
            if (boundary == "stop")
            {
                collector.Stop();
                Require(!collector.IsBootstrapping && collector.PendingGameSessionId is null && !collector.RefreshPendingNativeRecovery(fixture.Directory),
                    "Stopped recovery kept an unapproved staged definition or restarted without a new read.");
                NoRaw(store); continue;
            }
            for (int tick = 0; tick < 2000 && collector.IsBootstrapping; tick++) collector.RefreshPendingNativeRecovery(fixture.Directory);
            Require(!collector.IsBootstrapping && Sources(store) == sources && store.PendingSemantic().Count == 0,
                "Recovery leaked compact facts or advanced the durable cursor before approval: " + boundary);
            if (boundary == "fixed-tail")
            {
                Require(collector.PendingGameUuid == "same-canonical-game" && collector.CurrentStatus.Round == 3,
                    "Growing input moved the pinned recovery horizon.");
                collector.CommitNativeSession(pending);
                for (int tick = 0; tick < 1000 && collector.CurrentStatus.Round != 7; tick++) collector.Tick(fixture.Directory);
                Require(collector.CurrentStatus.Round == 7, "Bytes appended beyond the recovery horizon were skipped after approval.");
            }
            else
            {
                Require(collector.PendingGameSessionId == pending && collector.PendingRestoredSnapshot && collector.PendingGameUuid is null
                    && collector.CurrentStatus.Round == originalRound, "Aborted recovery lost the original pending definition/parser: " + boundary);
                if (boundary is not ("newer-start" or "source-replaced"))
                {
                    presence = Presence(); FinishRecovery(collector, fixture);
                    Require(collector.PendingGameUuid == "same-canonical-game" && collector.PendingGameSessionId == pending,
                        "A failed identity proof prevented a later valid retry: " + boundary);
                }
            }
            NoRaw(store);
        }
        return Task.CompletedTask;
    }

    public static Task FreshGameIsolation()
    {
        using var fixture = new Fixture(); string path = fixture.PowerFile(Opening + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1"));
        var options = fixture.Options with { FixtureInput = path, FrameBytes = 71, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); int identityReads = 0;
        using var collector = new LocalSemanticCollector(store, options, currentGameIdentity: () => { identityReads++; return Presence(); });
        collector.EnableNativeRouting("previous-game");
        for (int tick = 0; tick < 1000 && collector.PendingGameSessionId is null; tick++) collector.Tick(fixture.Directory);
        string? pending = collector.PendingGameSessionId;
        Require(pending is not null && !collector.PendingRestoredSnapshot, "Fresh fixture was not classified as a normal new game.");
        int before = identityReads; string sources = Sources(store);
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13"));
        for (int tick = 0; tick < 4; tick++) Require(!collector.RefreshPendingNativeRecovery(fixture.Directory), "Fresh game entered restored recovery.");
        Require(identityReads == before && collector.PendingGameSessionId == pending && collector.PendingGameUuid is null
            && !collector.PendingJoinedInProgress && Sources(store) == sources && store.PendingSemantic().Count == 0,
            "Normal new-game definition inherited a bridge UUID, joined marker or prior receiver authority.");
        NoRaw(store); return Task.CompletedTask;
    }

    public static async Task HostRecoversWhileCapturePaused()
    {
        using var fixture = new Fixture(); string path = fixture.PowerFile("");
        var options = fixture.Options with { FixtureInput = path, FrameBytes = 71, PersistSemanticJournal = false };
        var receiver = new DeviceCredential("original-device", "original-capture", "epoch", "profile");
        var credentials = new MemoryCredentials(); var sessions = new MemoryAccountSessionStore();
        IdentityObservation? presence = null; int rejected = 0, recovered = 0; string? pendingSession = null;
        var uploaded = new List<(string Capture, string Session, string Kind)>();
        DateTimeOffset clock = DateTimeOffset.UtcNow;
        HttpResponseMessage Json(object body) => new(HttpStatusCode.OK)
            { Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json") };
        HttpResponseMessage Ready() => Json(new { status = "ready", accountId = "account", binding = new { deviceToken = receiver.DeviceToken,
            captureId = receiver.CaptureId, roomId = "room", playerId = "seat", profileDigest = receiver.ProfileDigest, serverRecoveryEpoch = receiver.ServerRecoveryEpoch } });
        using var handler = new Handler(async request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/login", StringComparison.Ordinal)) return Json(new { sessionToken = "account-token", account = new { id = "account", name = "同名#1111" } });
            if (route.EndsWith("/handshake", StringComparison.Ordinal))
            {
                using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()); var body = document.RootElement;
                if (!body.TryGetProperty("gameSessionId", out var game)) return Ready();
                pendingSession ??= game.GetString();
                Require(game.GetString() == pendingSession, "Host changed the staged reconnect identity across retries.");
                if (recovered > 0) return Ready();
                if (!body.TryGetProperty("gameUuid", out var uuid))
                { rejected++; return Json(new { status = "waiting_room", reason = "another_game_in_round", accountId = "account" }); }
                Require(uuid.GetString() == "same-canonical-game" && body.GetProperty("restoredGameSnapshot").GetBoolean()
                    && body.GetProperty("joinedInProgress").GetBoolean(), "Host handshake omitted verified reconnect proof.");
                recovered++; return Ready();
            }
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>() });
            var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync()); string capture = route.Split('/')[4];
            foreach (var observation in observations)
            {
                var value = observation.Payload.GetProperty("event");
                uploaded.Add((capture, value.GetProperty("sessionId").GetString()!, value.GetProperty("kind").GetString()!));
            }
            return BatchChecks.Response(observations, route.EndsWith("/batch", StringComparison.Ordinal), captureId: capture);
        });
        await using var host = new AgentHost(options, credentials, handler, accountSessionStore: sessions, nativeSessionClock: () => clock);
        await host.ExecuteAsync("login", AgentJson.Element(new { name = "同名#1111", password = "fixture-password",
            privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion }));
        var collectorField = typeof(AgentHost).GetField("collector", BindingFlags.Instance | BindingFlags.NonPublic)!;
        var store = (SpoolStore)typeof(AgentHost).GetField("store", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(host)!;
        ((ILocalCollector)collectorField.GetValue(host)!).Dispose();
        var collector = new LocalSemanticCollector(store, options, currentGameIdentity: () => presence); collector.EnableNativeRouting();
        collectorField.SetValue(host, collector);
        File.AppendAllText(path, Restored);
        for (int tick = 0; tick < 1000 && rejected == 0; tick++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
        var paused = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(rejected > 0 && !paused.GetProperty("captureEnabled").GetBoolean() && collector.PendingRestoredSnapshot,
            "Host fixture did not reach the definition-ready room wait with capture disabled.");
        long cursor = collector.ConsumedInputBytes;
        File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13")); presence = Presence();
        for (int tick = 0; tick < 1000 && recovered == 0; tick++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
        for (int tick = 0; tick < 10; tick++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
        var status = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(recovered > 0 && collector.BoundNativeSessionId == pendingSession && collector.PendingGameSessionId is null
            && collector.CurrentStatus.Round == 7 && collector.ConsumedInputBytes > cursor && credentials.Load() == receiver
            && status.GetProperty("captureEnabled").GetBoolean() && status.GetProperty("taskBindingReady").GetBoolean(),
            "Paused Host did not recover its original capture/session after the live bridge arrived.");
        Require(uploaded.Count(value => value.Session == pendingSession && value.Kind == "game_started") == 1
            && uploaded.All(value => value.Capture == receiver.CaptureId), "Host duplicated the recovered start or uploaded it to a new receiver.");
        NoRaw(store);
    }
}
