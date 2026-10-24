using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;

internal static class NativeConnectionIdentityChecks
{
    // [x] Original/reconnect continuity, distinct real starts, exact CREATE time.
    // [x] Bounded channels, cold reads, spectator/malformed/reset fail closed.
    // [x] Real-file staging, paused handshake, heartbeat and cold saved receiver.
    // [x] No raw network identifiers, spectator capability or invented UUID.
    private const string Secret = "private-spectator-capability-fixture";
    private const string Address = "192.0.2.45:3724";
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Connection(string time, bool reconnect = false, string client = "987654321", string address = Address, string level = "I")
        => $"{level} {time} Network.GotoGameServe() - address= {address}, game=5842, client={client}, spectateKey={Secret} reconnecting={reconnect}\n";
    private static string Opening => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"))
        .Split("D 12:00:00.0000080", StringSplitOptions.None)[0];
    private static string Game(string time, bool restored = false) => (restored ? Opening.Replace("tag=TURN value=0", "tag=TURN value=5") : Opening)
        .Replace("12:00:00.", time + ".");
    private static void NoPrivate(string value) => Require(!value.Contains(Secret, StringComparison.Ordinal)
        && !value.Contains(Address, StringComparison.Ordinal) && !value.Contains("987654321", StringComparison.Ordinal),
        "A raw connection field escaped its local reader.");
    private static string Proof(NativeConnectionIdentity reader, string power, string time)
    {
        string? key = reader.Resolve(power, time);
        Require(key is { Length: 64 } && key.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f'), "Expected a lower-case SHA256 connection proof.");
        NoPrivate(key!); return key!;
    }
    private static T Field<T>(AgentHost host, string name) => (T)typeof(AgentHost).GetField(name, BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(host)!;

    public static Task BoundedProofAndContinuity()
    {
        using var fixture = new Fixture(); string power = fixture.PowerFile("");
        string network = Path.Combine(fixture.Directory, "GameNetLogger.log");
        File.WriteAllText(network, Connection("11:59:59.0000000"));
        var reader = new NativeConnectionIdentity(); string first = Proof(reader, power, "12:00:00.0000000");
        File.AppendAllText(network, "I 12:09:59.0000000 Network.GotoGameServe() - gameConnectionDisconnected True, IsRestoringGameState: True\n" + Connection("12:09:59.0000000", true));
        Require(Proof(reader, power, "12:10:00.0000000") == first, "Exact original tuple did not survive a reconnect.");
        Require(Proof(new NativeConnectionIdentity(), power, "12:10:00.0000000") == first, "Cold bounded read lost an original connection still in the file.");
        File.AppendAllText(network, Connection("12:19:59.0000000"));
        string next = Proof(reader, power, "12:20:00.0000000");
        Require(next != first, "A later non-reconnect game reused the old key even with an identical tuple.");
        Require(Proof(reader, power, "12:00:00.0000000") == first, "A later connection was chosen for an older pending CREATE_GAME.");
        File.Delete(network);
        File.WriteAllText(Path.Combine(fixture.Directory, "Hearthstone.log"), Connection("11:59:59.0000000").Replace("Network.", "[GameNetLogger] Network."));
        Require(Proof(new NativeConnectionIdentity(), power, "12:00:00.0000000") == first, "Combined-log fallback changed the original proof.");
        foreach (string level in new[] { "D", "I", "W" })
        {
            File.WriteAllText(network, Connection("11:59:59.0000000", level: level));
            Require(Proof(new NativeConnectionIdentity(), power, "12:00:00.0000000") == first, "A supported log level changed proof identity.");
        }
        File.WriteAllText(network, Connection("23:59:59.0000000") + Connection("00:09:59.0000000", true));
        Require(Proof(new NativeConnectionIdentity(), power, "00:10:00.0000000")
            == Proof(new NativeConnectionIdentity(), power, "00:00:00.0000000"), "Midnight separated one original connection from its reconnect.");
        File.WriteAllText(network, Connection("11:59:30.0000000"));
        Proof(new NativeConnectionIdentity(), power, "12:00:00.0000000");
        Require(new NativeConnectionIdentity().Resolve(power, "12:00:00.0000001") is null, "Cross-file timing exceeded the explicit thirty-second boundary.");
        return Task.CompletedTask;
    }

    public static Task UnsafeSourcesFailClosed()
    {
        foreach (string boundary in new[] { "missing", "true-only", "wrong-client", "zero-client", "spectator", "malformed", "missing-address", "bad-address", "future-only", "too-old", "over-byte-limit", "over-line-limit", "partial-original" })
        {
            using var fixture = new Fixture(); string power = fixture.PowerFile("");
            string prefix = Connection("11:50:00.0000000");
            string content = boundary switch
            {
                "missing" => "",
                "true-only" => Connection("11:59:59.0000000", true),
                "wrong-client" => prefix + Connection("11:59:59.0000000", true, "123"),
                "zero-client" => prefix + Connection("11:59:59.0000000", true, "0"),
                "spectator" => prefix + "I 11:59:58.0000000 Begin Spectating\n" + Connection("11:59:59.0000000", true),
                "malformed" => prefix + Connection("11:59:58.0000000").Replace("game=5842", "game=invalid") + Connection("11:59:59.0000000", true),
                "missing-address" => prefix + "I 11:59:58.0000000 Network.GotoGameServe() - reconnecting=True\n" + Connection("11:59:59.0000000", true),
                "bad-address" => Connection("11:59:59.0000000", address: "host:0"),
                "future-only" => Connection("12:00:00.0000001"),
                "too-old" => Connection("11:59:29.9999999"),
                "over-byte-limit" => prefix + new string('x', NativeConnectionIdentity.MaximumScanBytes) + "\n" + Connection("11:59:59.0000000", true),
                "over-line-limit" => prefix + string.Concat(Enumerable.Repeat("I ignored\n", NativeConnectionIdentity.MaximumScanLines)) + Connection("11:59:59.0000000", true),
                _ => Connection("11:59:59.0000000").TrimEnd('\n')
            };
            File.WriteAllText(Path.Combine(fixture.Directory, "GameNetLogger.log"), content);
            Require(new NativeConnectionIdentity().Resolve(power, "12:00:00.0000000") is null, "Unsafe connection source produced a key: " + boundary);
        }
        foreach (string reset in new[] { "truncate", "rewrite", "rotate" })
        {
            using var fixture = new Fixture(); string power = fixture.PowerFile("");
            string network = Path.Combine(fixture.Directory, "GameNetLogger.log");
            File.WriteAllText(network, Connection("11:59:59.0000000"));
            var reader = new NativeConnectionIdentity(); Proof(reader, power, "12:00:00.0000000");
            if (reset == "rotate") { File.Move(network, network + ".old"); File.WriteAllText(network, Connection("11:59:59.0000000")); }
            else File.WriteAllText(network, reset == "truncate" ? "" : Connection("11:59:59.0000000", client: "187654321"));
            Require(reader.Resolve(power, "12:00:00.0000000") is null, "A reset network file retained its previous proof: " + reset);
        }
        return Task.CompletedTask;
    }

    public static Task ActualStagingAndColdSavedReceiver()
    {
        using var fixture = new Fixture(); string power = fixture.PowerFile("");
        string network = Path.Combine(fixture.Directory, "GameNetLogger.log");
        var options = fixture.Options with { PersistSemanticJournal = false, FrameBytes = 71 };
        using var store = new SpoolStore(options);
        string? originalProof = null;
        using (var collector = new LocalSemanticCollector(store, options, currentGameIdentity: () => null))
        {
            collector.EnableNativeRouting(); collector.ArmNativeInput(fixture.Directory);
            File.WriteAllText(network, Connection("11:59:59.0000000")); File.AppendAllText(power, Game("12:00:00"));
            ReachPending(collector, fixture); collector.RefreshPendingNativeConnectionIdentity(fixture.Directory);
            string? first = collector.PendingGameConnectionKey;
            originalProof = first;
            Require(first is not null && collector.PendingGameUuid is null && !collector.PendingRestoredSnapshot, "A real native opening did not stage a separate connection proof without a bridge.");
            string initialSession = collector.PendingGameSessionId!;
            var database = (SqliteConnection)typeof(SpoolStore).GetField("db", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(store)!;
            database.DefaultTimeout = 1;
            using (var competing = new SqliteConnection($"Data Source={Path.Combine(fixture.Directory, "spool", "spool.db")};Pooling=False"))
            {
                competing.Open();
                using var transaction = competing.BeginTransaction();
                using var command = competing.CreateCommand(); command.Transaction = transaction;
                command.CommandText = "UPDATE settings SET value=value WHERE key='controlSeq'"; command.ExecuteNonQuery();
                bool held = false;
                try { collector.CommitNativeSession(initialSession); } catch (SqliteException error) when (error.SqliteErrorCode is 5 or 6) { held = true; }
                Require(held && collector.HasPendingCommit, "Native proof fixture did not hold its binding across SQLite contention.");
                transaction.Rollback();
            }
            Require(collector.RetryPendingCommit(), "Held native binding did not commit after contention cleared.");
            Require(collector.GameConnectionKeyForSession(initialSession) == first, "Initial commit lost the proof required by later heartbeats.");
            File.AppendAllText(network, Connection("12:09:59.0000000", true)); File.AppendAllText(power, Game("12:10:00", true));
            ReachPending(collector, fixture); collector.RefreshPendingNativeConnectionIdentity(fixture.Directory);
            Require(collector.PendingRestoredSnapshot && collector.PendingGameSessionId != initialSession
                && collector.PendingGameConnectionKey == first && collector.PendingGameUuid is null,
                "A restored CREATE_GAME without a bridge could not prove the same native connection.");
            string restored = collector.PendingGameSessionId!; collector.CommitNativeSession(restored);
            // The next collector has no engine journal or bridge. The saved
            // receiver plus the exact current native connection permits only a
            // staged joined candidate; server approval still owns the receiver.
            store.SetSetting("nativeGameSessionId", restored);
        }
        using (var cold = new LocalSemanticCollector(store, options, currentGameIdentity: () => null))
        {
            var originalEvents = store.NextObservations(true, 64).Select(row => row.Metadata.Payload.GetProperty("event")).ToArray();
            var originalIds = originalEvents.Select(value => value.GetProperty("eventId").GetString()).ToHashSet(StringComparer.Ordinal);
            cold.EnableNativeRouting(store.GetSetting("nativeGameSessionId")); cold.ArmNativeInput(fixture.Directory);
            for (int i = 0; i < 1000 && cold.PendingGameSessionId is null; i++) cold.RefreshPendingNativeRecovery(fixture.Directory);
            cold.RefreshPendingNativeConnectionIdentity(fixture.Directory);
            Require(cold.PendingGameSessionId is not null && cold.PendingJoinedInProgress && cold.PendingGameConnectionKey == originalProof
                && cold.PendingGameUuid is null, "A cold saved native receiver required a nonexistent bridge or a new CREATE_GAME.");
            NoPrivate(JsonSerializer.Serialize(cold.CurrentStatus, AgentJson.Options));
            string coldSession = cold.PendingGameSessionId!;
            Require(coldSession != store.GetSetting("nativeGameSessionId"), "Cold bootstrap reused an old semantic epoch instead of requesting a native connection alias.");
            cold.CommitNativeSession(coldSession);
            var all = store.NextObservations(true, 64).Select(row => row.Metadata.Payload.GetProperty("event")).ToArray();
            var coldEvents = all.Where(value => value.GetProperty("sessionId").GetString() == coldSession).ToArray();
            Require(coldEvents.Length > 0 && coldEvents.All(value => !originalIds.Contains(value.GetProperty("eventId").GetString()))
                && originalEvents.All(value => all.Any(queued => queued.GetRawText() == value.GetRawText())),
                "Native cold bootstrap conflicted with prior event IDs or changed queued evidence.");
        }
        Require(store.SemanticJournal().Length == 0 && store.NextFrame() is null, "Connection continuity persisted raw inputs.");
        using var fixtureOnly = new LocalSemanticCollector(store, options with { FixtureInput = power }, currentGameIdentity: () => null);
        fixtureOnly.EnableNativeRouting(); fixtureOnly.Tick(fixture.Directory); fixtureOnly.RefreshPendingNativeConnectionIdentity(fixture.Directory);
        Require(fixtureOnly.PendingGameConnectionKey is null, "A replay fixture implicitly read the adjacent network channel.");
        return Task.CompletedTask;
    }

    private static void ReachPending(LocalSemanticCollector collector, Fixture fixture)
    {
        for (int i = 0; i < 1000 && collector.PendingGameSessionId is null; i++) collector.Tick(fixture.Directory);
        Require(collector.PendingGameSessionId is not null, "Actual Power file did not reach its staged definition.");
    }

    public static async Task HostLateProofWhilePaused()
    {
        using var fixture = new Fixture(); string power = fixture.PowerFile("");
        string network = Path.Combine(fixture.Directory, "GameNetLogger.log");
        var options = fixture.Options with { PersistSemanticJournal = false, FrameBytes = 71 };
        var sessions = new MemoryAccountSessionStore(); var credentials = new MemoryCredentials();
        string? firstKey = null, initialSession = null, recoveredSession = null; int waits = 0, recoveries = 0, heartbeats = 0, privateReads = 0;
        DateTimeOffset clock = DateTimeOffset.UtcNow;
        HttpResponseMessage Json(object value) => new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(value, AgentJson.Options), Encoding.UTF8, "application/json") };
        HttpResponseMessage Ready() => Json(new { status = "ready", accountId = "account", binding = new { deviceToken = "device", captureId = "same-capture",
            roomId = "room", playerId = "seat", profileDigest = "profile", serverRecoveryEpoch = "epoch" } });
        using var handler = new Handler(async request =>
        {
            string route = request.RequestUri!.AbsolutePath;
            if (route.EndsWith("/login", StringComparison.Ordinal)) return Json(new { sessionToken = "account-token", account = new { id = "account", name = "local#1111" } });
            if (route.EndsWith("/handshake", StringComparison.Ordinal))
            {
                string json = await request.Content!.ReadAsStringAsync(); NoPrivate(json);
                using var document = JsonDocument.Parse(json); var body = document.RootElement;
                Require(!body.TryGetProperty("gameUuid", out _), "Native connection proof was mislabeled as a shared game UUID.");
                if (!body.TryGetProperty("gameSessionId", out var id))
                { Require(!body.TryGetProperty("gameConnectionKey", out _), "A sessionless handshake leaked a connection pin."); return Ready(); }
                string session = id.GetString()!; initialSession ??= session;
                if (session == initialSession)
                {
                    Require(body.TryGetProperty("gameConnectionKey", out var key), "Initial native binding omitted its continuity key.");
                    firstKey ??= key.GetString(); Require(key.GetString() == firstKey, "A bound heartbeat changed native continuity.");
                    heartbeats++; return Ready();
                }
                recoveredSession ??= session; Require(session == recoveredSession, "Paused retry replaced its pending semantic start.");
                if (!body.TryGetProperty("gameConnectionKey", out var restoredKey))
                { waits++; return Json(new { status = "waiting_room", reason = "another_game_in_round", accountId = "account" }); }
                Require(restoredKey.GetString() == firstKey && (recoveries > 0 || body.GetProperty("restoredGameSnapshot").GetBoolean()), "Restore handshake sent the wrong native proof.");
                recoveries++; return Ready();
            }
            if (request.Method == HttpMethod.Get) return Json(new { tasks = Array.Empty<object>() });
            string observations = await request.Content!.ReadAsStringAsync(); NoPrivate(observations);
            var rows = BatchChecks.ReadObservations(observations);
            return BatchChecks.Response(rows, route.EndsWith("/batch", StringComparison.Ordinal), captureId: "same-capture");
        });
        await using var host = new AgentHost(options, credentials, handler,
            fileIdentity: stream => { privateReads++; return WindowsFileIdentity.Read(stream); }, accountSessionStore: sessions, nativeSessionClock: () => clock);
        await host.TickAsync(); Require(privateReads == 0, "Logged-out native recovery read a game or network source before consent.");
        await host.ExecuteAsync("login", AgentJson.Element(new { name = "local#1111", password = "fixture-password", privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion }));
        File.WriteAllText(network, Connection("11:59:59.0000000")); File.AppendAllText(power, Game("12:00:00"));
        for (int i = 0; i < 1000 && heartbeats < 2; i++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
        Require(firstKey is not null && heartbeats >= 2, "Initial native key was not present on both binding and heartbeat.");
        File.AppendAllText(power, Game("12:10:00", true));
        for (int i = 0; i < 1000 && waits == 0; i++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
        var collector = Field<LocalSemanticCollector>(host, "collector"); var store = Field<SpoolStore>(host, "store");
        Require(waits > 0 && !(await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetProperty("captureEnabled").GetBoolean(), "Fixture did not pause on its missing late native proof.");
        long before = collector.ConsumedInputBytes;
        File.AppendAllText(network, Connection("12:09:59.0000000", true));
        for (int i = 0; i < 1000 && recoveries == 0; i++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
        for (int i = 0; i < 6; i++) { clock = clock.AddSeconds(6); await host.TickAsync(); }
        Require(recoveries > 0 && collector.BoundNativeSessionId == recoveredSession && collector.ConsumedInputBytes > before
            && credentials.Load()?.CaptureId == "same-capture", "A paused native host failed to adopt late same-connection proof into its original receiver.");
        NoPrivate((await host.ExecuteAsync("getStatus", AgentJson.Element(new { }))).GetRawText());
        Require(store.SemanticJournal().Length == 0 && store.NextFrame() is null, "Host connection recovery created a raw queue.");
    }
}
