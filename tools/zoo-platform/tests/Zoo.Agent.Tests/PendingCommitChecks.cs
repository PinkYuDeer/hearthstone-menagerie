using System.Reflection;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class PendingCommitChecks
{
    private static readonly DeviceCredential Auth = new("token", "pending-commit", "epoch", "profile");
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static string Line(string text) => "D 12:00:00.9000000 GameState.DebugPrintPower() - " + text + "\n";
    private static (string Prefix, string Battle, string End) Game()
    {
        string game = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
        int battle = game.IndexOf("D 12:00:01.0000000", StringComparison.Ordinal);
        int end = game.IndexOf("D 12:00:03.0000000", StringComparison.Ordinal);
        return (game[..battle].Replace("tag=HERO_ENTITY value=4", "tag=HERO_ENTITY value=4\n"
            + "D 12:00:00.0000011 GameState.DebugPrintPower() -         tag=RESOURCES value=10\n"
            + "D 12:00:00.0000011 GameState.DebugPrintPower() -         tag=RESOURCES_USED value=0", StringComparison.Ordinal),
            Line("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=3") + game[battle..end], game[end..]);
    }
    private static JsonElement Event(StoredObservation value) => value.Metadata.Payload.GetProperty("event");
    private static void FillDataLimit(string path, SpoolStore store, AgentOptions options)
    {
        using var blocker = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.Read);
        blocker.SetLength(options.HardLimitBytes - options.ControlReserveBytes - store.DiskBytes - 65536);
    }

#if LEGACY_COLLECTOR_V1
    public static async Task CapacityRecovery()
    {
        using var fixture = new Fixture(); var game = Game(); string path = fixture.PowerFile(game.Prefix);
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false,
            HardLimitBytes = 4 * 1024 * 1024, ControlReserveBytes = 512 * 1024, MinimumFreeDiskBytes = 0 };
        using var store = new SpoolStore(options); store.BindCapture(Auth);
        using var collector = new LocalSemanticCollector(store, options);
        collector.Tick(fixture.Directory);
        string? session = collector.CurrentStatus.SessionId; long cursor = store.SemanticSources().Single().Offset;
        store.CommitSemantic(null, null, [], Enumerable.Range(0, 120).Select(i =>
            new CollectorEvent("old-" + i, 0, "combat_result", "older-game", 1, "combat", DateTimeOffset.UtcNow, null,
                "old-source", i, false, new { healthLost = i, evidence = new string('x', 3000) })).ToArray());
        string blocker = Path.Combine(fixture.Directory, "spool", "capacity-test.bin");
        FillDataLimit(blocker, store, options);
        File.AppendAllText(path, game.Battle);
        try
        {
            bool failed = false;
            try { collector.Tick(fixture.Directory); } catch (SpoolCapacityException) { failed = true; }
            Require(failed && collector.HasPendingCommit && collector.CurrentStatus.Active && collector.CurrentStatus.SessionId == session,
                "Capacity failure reset the live parser instead of retaining its single parsed block.");
            long lines = collector.CurrentStatus.Lines;
            try { collector.Tick(fixture.Directory); } catch (SpoolCapacityException) { }
            Require(collector.CurrentStatus.Lines == lines && store.SemanticSources().Single().Offset == cursor,
                "A blocked commit fed the same input again or advanced the durable cursor.");
            using var handler = new Handler(async request =>
            {
                var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync());
                return BatchChecks.Response(observations, request.RequestUri!.AbsolutePath.EndsWith("/batch"), captureId: Auth.CaptureId);
            });
            using var api = new CollectorApi("http://localhost:4180", handler);
            var uploader = new UploadWorker(store, api, () => Auth);
            while (!store.IsDrained) Require(await uploader.TickAsync(), "A held parser batch prevented uploads from reclaiming space.");
            // The artificial disk occupant remains. Only uploaded observations
            // were reclaimed; that recovered space must unblock the exact batch.
            collector.Tick(fixture.Directory);
            Require(!collector.HasPendingCommit && collector.CurrentStatus.Lines == lines && collector.CurrentStatus.SessionId == session,
                "Reclaimed space did not recover the original parser and commit exactly once.");
            var events = store.NextObservations(true).Select(Event).ToArray();
            Require(events.Count(e => e.GetProperty("kind").GetString() == "combat_result") == 1,
                "The failed batch lost or duplicated its combat result.");
            Require(events.Any(e => e.GetProperty("kind").GetString() == "recruitment_counters"
                && e.GetProperty("data").GetProperty("playerId").GetInt32() == 1
                && e.GetProperty("data").GetProperty("coinsSpentThisRound").GetInt64() == 3), "The failed batch lost cumulative round spending.");
            File.AppendAllText(path, game.End);
            collector.Tick(fixture.Directory);
            events = store.NextObservations(true).Select(Event).ToArray();
            Require(events.Any(e => e.GetProperty("kind").GetString() == "game_ended")
                && events.Any(e => e.GetProperty("kind").GetString() == "recruitment_counters" && e.GetProperty("gameRound").GetInt32() == 2)
                && !events.Any(e => e.GetProperty("kind").GetString() == "coverage_gap"),
                "Recovery skipped the rest of the same game or invented a parser-loss gap.");
            Require(store.SemanticJournal().Length == 0, "Temporary recovery started storing raw input on disk.");
        }
        finally { File.Delete(blocker); }
    }

#endif
    public static Task SqliteBusyAndStoppedSource()
    {
        using var fixture = new Fixture(); var game = Game(); string path = fixture.PowerFile(game.Prefix);
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); store.BindCapture(Auth);
        using var collector = new LocalSemanticCollector(store, options); collector.Tick(fixture.Directory);
        var connection = (SqliteConnection)typeof(SpoolStore).GetField("db", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(store)!;
        connection.DefaultTimeout = 1;
        using var other = new SqliteConnection($"Data Source={Path.Combine(fixture.Directory, "spool", "spool.db")};Pooling=False");
        other.Open();
        File.AppendAllText(path, game.Battle);
        using (var transaction = other.BeginTransaction())
        {
            using var command = other.CreateCommand(); command.Transaction = transaction;
            command.CommandText = "UPDATE settings SET value=value WHERE key='controlSeq'"; command.ExecuteNonQuery();
            bool busy = false;
            try { collector.Tick(fixture.Directory); } catch (SqliteException error) when (error.SqliteErrorCode is 5 or 6) { busy = true; }
            Require(busy && collector.HasPendingCommit && collector.CurrentStatus.Active, "SQLite contention discarded a live parser batch.");
            transaction.Rollback();
        }
        long lines = collector.CurrentStatus.Lines;
        collector.Stop();
        Require(collector.HasPendingCommit, "Stop silently discarded already parsed combat evidence.");
        File.WriteAllText(path, "replacement source content\n");
        Require(collector.RetryPendingCommit() && !collector.HasPendingCommit, "A stopped/replaced source prevented its already parsed batch from committing.");
        var events = store.NextObservations(true).Select(Event).ToArray();
        Require(events.Count(e => e.GetProperty("kind").GetString() == "combat_result") == 1,
            "Stop or source replacement lost/duplicated original combat evidence.");
        Require(collector.CurrentStatus.Lines <= lines && !collector.CurrentStatus.Active, "Retry resumed reading a source after stop.");
        return Task.CompletedTask;
    }

    public static async Task HostStopAndOwnership()
    {
        using var fixture = new Fixture(); var game = Game(); string path = fixture.PowerFile(game.Prefix);
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false,
            HardLimitBytes = 4 * 1024 * 1024, ControlReserveBytes = 512 * 1024, MinimumFreeDiskBytes = 0 };
        var sent = new List<Observation>();
        using var handler = new Handler(async request =>
        {
            if (request.Method == HttpMethod.Get) return new(System.Net.HttpStatusCode.OK)
                { Content = new StringContent("{\"tasks\":[],\"serverRecoveryEpoch\":\"epoch\"}") };
            var observations = BatchChecks.ReadObservations(await request.Content!.ReadAsStringAsync()); sent.AddRange(observations);
            return BatchChecks.Response(observations, request.RequestUri!.AbsolutePath.EndsWith("/batch"), captureId: Auth.CaptureId);
        });
        await using var host = new AgentHost(options, new MemoryCredentials(Auth), handler);
        var store = (SpoolStore)typeof(AgentHost).GetField("store", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(host)!;
        await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true })); await host.TickAsync();
        Require(store.IsDrained, "Host baseline upload did not drain.");
        string blocker = Path.Combine(fixture.Directory, "spool", "capacity-test.bin"); FillDataLimit(blocker, store, options);
        File.AppendAllText(path, game.Battle);
        try
        {
            await host.TickAsync();
            var status = await host.ExecuteAsync("stop", AgentJson.Element(new { }));
            Require(store.IsDrained && status.GetProperty("pendingFrames").GetInt32() > 0
                && !status.GetProperty("captureEnabled").GetBoolean() && status.GetProperty("lastError").GetString()!.Contains("等待落盘", StringComparison.Ordinal),
                "Stop presented volatile combat evidence as drained/durable.");
            foreach (string operation in new[] { "pair", "logout", "shutdown", "shutdownForUpdate" })
            {
                bool rejected = false;
                try { await host.ExecuteAsync(operation, AgentJson.Element(new { deviceName = "test" })); }
                catch (Exception error) when (error is InvalidOperationException or IOException or SqliteException) { rejected = true; }
                Require(rejected, $"{operation} discarded or reassigned a volatile pending batch.");
            }
            File.AppendAllText(path, game.End);
        }
        finally { File.Delete(blocker); }
        await host.TickAsync();
        var recovered = await host.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(recovered.GetProperty("pendingFrames").GetInt32() == 0 && recovered.GetProperty("lastError").ValueKind == JsonValueKind.Null
            && !recovered.GetProperty("captureEnabled").GetBoolean(), "Paused pending commit did not drain or clear its old capacity error.");
        Require(sent.Count(o => o.Payload.GetProperty("event").GetProperty("kind").GetString() == "combat_result") == 1
            && !sent.Any(o => o.Payload.GetProperty("event").GetProperty("kind").GetString() == "game_ended"),
            "Paused recovery lost combat evidence or read newly appended unauthorized bytes.");
    }

    public static Task NativeAndCloseBoundaries()
    {
        using var fixture = new Fixture(); var game = Game(); string path = fixture.PowerFile(game.Prefix);
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false,
            HardLimitBytes = 4 * 1024 * 1024, ControlReserveBytes = 512 * 1024, MinimumFreeDiskBytes = 0 };
        using var store = new SpoolStore(options); store.BindCapture(Auth);
        using var collector = new LocalSemanticCollector(store, options); collector.EnableNativeRouting("previous-game");
        collector.Tick(fixture.Directory);
        string session = collector.PendingGameSessionId ?? throw new Exception("Native fixture did not stage a game.");
        string blocker = Path.Combine(fixture.Directory, "spool", "capacity-test.bin"); FillDataLimit(blocker, store, options);
        try
        {
            bool blocked = false;
            try { collector.CommitNativeSession(session); } catch (SpoolCapacityException) { blocked = true; }
            Require(blocked && collector.HasPendingCommit, "Native bound start was not retained on capacity failure.");
            collector.Stop();
        }
        finally { File.Delete(blocker); }
        Require(collector.RetryPendingCommit() && collector.BoundNativeSessionId == session, "Native room ownership did not recover after stop.");
        collector.Tick(fixture.Directory);
        var events = store.NextObservations(true).Select(Event).ToArray();
        Require(events.Any(e => e.GetProperty("kind").GetString() == "game_started")
            && events.All(e => e.GetProperty("sessionId").GetString() is null || e.GetProperty("sessionId").GetString() == session),
            "Stopping a held native start wrote the previous game's gap into the new room.");

        using var otherFixture = new Fixture(); string otherPath = otherFixture.PowerFile(game.Prefix);
        var otherOptions = options with { DataDirectory = otherFixture.Directory, FixtureInput = otherPath };
        using var otherStore = new SpoolStore(otherOptions); using var otherCollector = new LocalSemanticCollector(otherStore, otherOptions);
        otherCollector.Tick(otherFixture.Directory);
        string? originalSession = otherCollector.CurrentStatus.SessionId;
        string otherBlocker = Path.Combine(otherFixture.Directory, "spool", "capacity-test.bin"); FillDataLimit(otherBlocker, otherStore, otherOptions);
        File.WriteAllText(otherPath, "replacement source\n");
        try
        {
            bool blocked = false;
            try { otherCollector.Tick(otherFixture.Directory); } catch (SpoolCapacityException) { blocked = true; }
            Require(blocked && otherCollector.HasPendingCommit && otherCollector.CurrentStatus.SessionId == originalSession,
                "Closing a rewritten source discarded its parser because storage was temporarily full.");
        }
        finally { File.Delete(otherBlocker); }
        otherCollector.Tick(otherFixture.Directory); otherCollector.Tick(otherFixture.Directory);
        events = otherStore.NextObservations(true).Select(Event).ToArray();
        Require(events.Count(e => e.GetProperty("kind").GetString() == "coverage_gap") == 1
            && events.Single(e => e.GetProperty("kind").GetString() == "coverage_gap").GetProperty("data").GetProperty("reason").GetString() == "source_truncated_or_rewritten",
            "Deferred source close duplicated a gap or added an artificial parser-loss gap.");
        return Task.CompletedTask;
    }

    public static Task SqliteFullRecovery()
    {
        using var fixture = new Fixture(); var game = Game(); string path = fixture.PowerFile(game.Prefix);
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options); collector.Tick(fixture.Directory);
        var connection = (SqliteConnection)typeof(SpoolStore).GetField("db", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(store)!;
        long maximum;
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "PRAGMA max_page_count"; maximum = (long)command.ExecuteScalar()!;
            command.CommandText = "CREATE TABLE capacity_probe(payload BLOB); CREATE TRIGGER full_commit BEFORE INSERT ON observations BEGIN INSERT INTO capacity_probe VALUES(randomblob(1048576)); END;"; command.ExecuteNonQuery();
            command.CommandText = "PRAGMA page_count"; long pages = (long)command.ExecuteScalar()!;
            command.CommandText = $"PRAGMA max_page_count={pages + 4}"; command.ExecuteNonQuery();
        }
        File.AppendAllText(path, game.Battle);
        bool full = false;
        try { collector.Tick(fixture.Directory); } catch (SqliteException error) when (error.SqliteErrorCode == 13) { full = true; }
        Require(full && collector.HasPendingCommit && collector.CurrentStatus.Active, "SQLITE_FULL discarded the parsed combat batch.");
        long lines = collector.CurrentStatus.Lines;
        using (var command = connection.CreateCommand())
        {
            command.CommandText = $"PRAGMA max_page_count={maximum}"; command.ExecuteNonQuery();
            command.CommandText = "DROP TRIGGER full_commit; DROP TABLE capacity_probe;"; command.ExecuteNonQuery();
        }
        collector.Tick(fixture.Directory);
        Require(!collector.HasPendingCommit && collector.CurrentStatus.Lines == lines
            && store.NextObservations(true).Select(Event).Count(e => e.GetProperty("kind").GetString() == "combat_result") == 1,
            "SQLITE_FULL recovery lost or reparsed its combat result.");
        return Task.CompletedTask;
    }
}
