using Microsoft.Data.Sqlite;
using System.Net;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class CoalescingChecks
{
    private static readonly DeviceCredential Auth = new("token", "coalescing", "epoch", "profile");
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static CollectorEvent State(string id, int round = 1, int player = 1, string session = "game", string? view = null)
        => new(id, 0, "recruitment_snapshot", session, round, "recruit", DateTimeOffset.UtcNow, null, "fixture", 0, false,
            new { viewPlayerId = player, board = new[] { new { entityId = 1, cardId = id } },
                perspective = new { isSpectating = view is not null, watchedPlayerId = player, source = view ?? "local" } });
    private static CollectorEvent Event(string kind, string id) => State(id) with { Kind = kind, Data = new { action = id } };
    private static JsonElement EventData(StoredObservation value) => value.Metadata.Payload.GetProperty("event");

    public static Task LatestAndBoundaries()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); store.BindCapture(Auth);
        store.CommitSemantic(null, null, [], [State("a"), State("b"), State("c")]);
        Require(store.PendingSemantic().Count == 1, "A single read chunk retained superseded state.");
        store.CommitSemantic(null, null, [], [Event("tavern_upgraded", "tier"), State("d")]);
        Require(store.PendingSemantic().Count == 2, "A later commit did not replace its unclaimed prior state.");
        foreach (string barrier in new[] { "coverage_gap", "perspective_changed", "round_changed", "combat_started",
            "session_interrupted", "game_ended", "game_started", "spectator_ended", "identity_observed" })
            store.CommitSemantic(null, null, [], [Event(barrier, Guid.NewGuid().ToString()), State(Guid.NewGuid().ToString())]);
        store.CommitSemantic(null, null, [], [State("other-round", 2), State("other-player", player: 2),
            State("other-game", session: "other-game"), State("spectate", view: "spectator"),
            State("other-source") with { SourceId = "other-source" },
            State("combat") with { Phase = "combat" }, State("missing-player") with { Data = new { board = Array.Empty<object>() } },
            State("null-player") with { Data = new { viewPlayerId = (int?)null } },
            Event("shop_snapshot", "first-shop"), Event("shop_snapshot", "second-shop"),
            Event("economy_changed", "peak"), Event("economy_changed", "final")]);
        var queued = store.NextObservations(true);
        var ids = queued.Select(o => EventData(o).GetProperty("eventId").GetString()).ToArray();
        Require(!ids.Contains("a") && !ids.Contains("b") && !ids.Contains("c") && ids.Contains("d"), "Wrong latest state retained.");
        Require(ids.Contains("tier") && ids.Contains("first-shop") && ids.Contains("second-shop") && ids.Contains("peak") && ids.Contains("final"), "Evidence was treated as replaceable state.");
        Require(queued.Length == 29, "Identity/continuity boundaries crossed, or stale round/phase display state retained.");
        Require(queued.Select(o => long.Parse(o.Metadata.ControlSeq)).SequenceEqual(queued.Select(o => long.Parse(o.Metadata.ControlSeq)).Order()), "Sequence order changed.");
        return Task.CompletedTask;
    }

    public static Task CounterScopes()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); store.BindCapture(Auth);
        var original = new RecruitmentCounters(1, 1, 1, 1, 3, 3, true, true, "observed_complete", ["fixture"],
            new(false, null, null, null, "fixture"), new("1", "11"), new("2", "21"));
        CollectorEvent Counters(string id, RecruitmentCounters data) => State(id) with { Kind = "recruitment_counters", Data = data };
        var observer = original with { ObserverAccountId = new("1", "12") };
        var player = original with { PlayerAccountId = new("2", "22") };
        var perspective = original with { Perspective = new(true, 1, "watched", new("2", "21"), "fixture") };
        store.CommitSemantic(null, null, [], [Counters("original1", original), Counters("original2", original)]);
        store.CommitSemantic(null, null, [], [Counters("observer1", observer), Counters("player1", player), Counters("perspective1", perspective)]);
        store.CommitSemantic(null, null, [], [Counters("observer2", observer), Counters("player2", player), Counters("perspective2", perspective)]);
        var ids = store.NextObservations(true).Select(o => EventData(o).GetProperty("eventId").GetString()).ToHashSet();
        Require(ids.SetEquals(new[] { "original2", "observer2", "player2", "perspective2" }),
            "Counter coalescing crossed an observer, player account, or perspective scope.");
        return Task.CompletedTask;
    }

    public static Task ClaimCapacityAndReadOnlyRetry()
    {
        using var f = new Fixture();
        var options = f.Options with { HardLimitBytes = 2 * 1024 * 1024, ControlReserveBytes = 256 * 1024, MinimumFreeDiskBytes = 0 };
        using var store = new SpoolStore(options); store.BindCapture(Auth);
        store.CommitSemantic(null, null, [], [State("unclaimed")]);
        string original = JsonSerializer.Serialize(store.NextSemanticObservation()!.Metadata, AgentJson.Options);
        string blocker = Path.Combine(f.Directory, "spool", "claim-capacity.fixture");
        void FillControlSpace()
        {
            using var file = new FileStream(blocker, FileMode.Create, FileAccess.Write, FileShare.None);
            file.SetLength(options.HardLimitBytes - store.DiskBytes - 32768);
        }
        bool rejected = false;
        try
        {
            FillControlSpace();
            try { store.NextObservations(true); } catch (SpoolCapacityException) { rejected = true; }
            Require(rejected && store.PendingSemantic().Count == 1
                && JsonSerializer.Serialize(store.NextSemanticObservation()!.Metadata, AgentJson.Options) == original,
                "A claim bypassed the disk reserve or changed queued data on capacity failure.");
        }
        finally { File.Delete(blocker); }

        // Failed reservation must leave the row eligible for replacement.
        store.CommitSemantic(null, null, [], [State("latest")]);
        Require(store.PendingSemantic().Count == 1, "Failed claim reservation persisted a dispatch marker.");
        var claimed = store.NextObservations(true, maximumCount: 1);
        Require(claimed.Length == 1 && claimed[0].Metadata.ObservationId == "event_latest", "Claim did not recover after disk space was released.");
        string metadata = JsonSerializer.Serialize(claimed[0].Metadata, AgentJson.Options);
        string wal = Path.Combine(f.Directory, "spool", "spool.db-wal");
        Require(!File.Exists(wal) || new FileInfo(wal).Length == 0, "A successful claim left uncheckpointed WAL bytes.");
        store.CommitSemantic(null, null, [], [State("waiting")]);

        using var db = new SqliteConnection($"Data Source={Path.Combine(f.Directory, "spool", "spool.db")};Pooling=False");
        db.Open();
        using (var trigger = db.CreateCommand())
        {
            trigger.CommandText = "CREATE TRIGGER test_repeat_claim BEFORE UPDATE OF dispatched ON observations BEGIN SELECT RAISE(ABORT,'repeat claim must be read only'); END";
            trigger.ExecuteNonQuery();
        }
        try
        {
            FillControlSpace();
            var retried = store.NextObservations(true, maximumCount: 1);
            Require(retried.Length == 1 && retried[0].Id == claimed[0].Id
                && JsonSerializer.Serialize(retried[0].Metadata, AgentJson.Options) == metadata,
                "A claimed retry wrote to disk, required fresh capacity, or changed its original body.");
            var mixed = store.NextObservations(true);
            Require(mixed.Length == 1 && mixed[0].Id == claimed[0].Id && store.PendingSemantic().Count == 2,
                "An unclaimable tail blocked its already-dispatched prefix or was claimed without reserve.");
        }
        finally
        {
            File.Delete(blocker);
            using var trigger = db.CreateCommand(); trigger.CommandText = "DROP TRIGGER test_repeat_claim"; trigger.ExecuteNonQuery();
        }

        using var smallFixture = new Fixture();
        var smallOptions = smallFixture.Options with { HardLimitBytes = 1024 * 1024, ControlReserveBytes = 65536, MinimumFreeDiskBytes = 0 };
        using var small = new SpoolStore(smallOptions); small.BindCapture(Auth);
        small.CommitSemantic(null, null, [], Enumerable.Range(0, 64).Select(i => Event("combat_result", "capacity-" + i)).ToArray());
        var bounded = small.NextObservations(true);
        Require(bounded.Length is > 0 and < 64
            && bounded.Select(o => o.Metadata.ControlSeq).SequenceEqual(Enumerable.Range(1, bounded.Length).Select(i => i.ToString()))
            && small.DiskBytes <= smallOptions.HardLimitBytes,
            "Control reservation failed to shrink to an ordered, bounded claim prefix.");
        return Task.CompletedTask;
    }

    public static Task CountersAndRollback()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options); store.BindCapture(Auth);
        CollectorEvent Counters(string id, int count) => State(id) with { Kind = "recruitment_counters", Data = new { playerId = 1, round = 1,
            refreshesThisRound = count, refreshesThisGame = count, coinsSpentThisRound = count * 3,
            coinsSpentThisGame = count * 3, roundComplete = true, gameComplete = true, quality = "observed_complete" } };
        store.CommitSemantic(null, null, [], [Counters("count1", 1), State("board1")]);
        var source = store.OpenSemanticSource("fixture", "power-log", "identity", "fingerprint", 0, false);
        try { store.CommitSemantic(source with { Offset = 1 }, source with { Offset = 2 }, [], [Counters("rolled-back", 99)]); throw new Exception("Stale cursor committed."); }
        catch (InvalidOperationException) { }
        Require(store.PendingSemantic().Count == 2, "Failed transaction lost prior state.");
        store.CommitSemantic(null, null, [], [Counters("count20", 20), State("board20")]);
        var queued = store.NextObservations(true);
        Require(queued.Length == 2 && EventData(queued[0]).GetProperty("data").GetProperty("refreshesThisRound").GetInt32() == 20,
            "Totals were lost, added as deltas, or incorrectly combined with board snapshots.");
        Require(CompactEventWire.TryEncode(queued, out var wire) && !wire.GetRawText().Contains("refreshesThisRound")
            && !wire.GetRawText().Contains("recruitment_counters"), "Counter result did not use compact wire IDs.");
        return Task.CompletedTask;
    }

#if LEGACY_COLLECTOR_V1
    public static async Task LostReceiptAndReopen()
    {
        using var f = new Fixture(); string? firstBody = null; bool lose = true;
        using (var store = new SpoolStore(f.Options))
        {
            store.BindCapture(Auth); store.CommitSemantic(null, null, [], [State("sent")]);
            using var handler = new Handler(async request =>
            {
                firstBody = await request.Content!.ReadAsStringAsync();
                store.CommitSemantic(null, null, [], [State("new1"), State("new2")]);
                if (lose) { lose = false; throw new HttpRequestException("lost receipt"); }
                return BatchChecks.Response(BatchChecks.ReadObservations(firstBody), false, captureId: Auth.CaptureId);
            });
            using var api = new CollectorApi("http://localhost:4180", handler);
            Require(!await new UploadWorker(store, api, () => Auth).TickAsync(), "Lost receipt accepted.");
            Require(store.PendingSemantic().Count == 2, "In-flight payload was coalesced or unclaimed state accumulated.");
        }
        using (var store = new SpoolStore(f.Options))
        {
            store.CommitSemantic(null, null, [], [State("new3")]);
            var sent = store.NextSemanticObservation()!;
            Require(sent.Metadata.ObservationId == "event_sent", "Reopen discarded a claimed payload.");
            store.RetryObservation(sent.Id, sent.Attempts, DateTimeOffset.MinValue);
            using var handler = new Handler(async request =>
            {
                string body = await request.Content!.ReadAsStringAsync();
                Require(body == firstBody, "Lost receipt retry changed original body or IDs.");
                return BatchChecks.Response(BatchChecks.ReadObservations(body), false, captureId: Auth.CaptureId);
            });
            using var api = new CollectorApi("http://localhost:4180", handler);
            // Force the legacy singleton endpoint to compare an identical retry.
            var claimed = store.NextObservations(true, maximumCount: 1);
            await api.UploadObservationAsync(claimed[0], Auth, default);
            Require(store.PendingSemantic().Count == 2, "Uploading alone reclaimed data without a receipt check.");
            store.AcceptObservation(claimed[0], BatchChecks.Receipt(claimed[0].Metadata));
            Require(store.NextSemanticObservation()!.Metadata.ObservationId == "event_new3", "Latest unsent state did not survive reopen.");
        }
    }

#endif
    public static Task MigrationAndDiagnosticMode()
    {
        using var f = new Fixture();
        using (var store = new SpoolStore(f.Options)) { store.BindCapture(Auth); store.CommitSemantic(null, null, [], [State("legacy")]); }
        using (var db = new SqliteConnection($"Data Source={Path.Combine(f.Directory, "spool", "spool.db")};Pooling=False"))
        {
            db.Open(); using var c = db.CreateCommand();
            c.CommandText = "DROP INDEX observations_coalesce; ALTER TABLE observations DROP COLUMN dispatched; ALTER TABLE observations DROP COLUMN coalesce_key;"; c.ExecuteNonQuery();
        }
        using (var store = new SpoolStore(f.Options))
        {
            store.CommitSemantic(null, null, [], [State("modern")]);
            Require(store.PendingSemantic().Count == 2, "Migration discarded a possibly sent legacy observation.");
        }
        using var rawFixture = new Fixture(); using var raw = new SpoolStore(rawFixture.Options with { DiagnosticRaw = true });
        raw.CommitSemantic(null, null, [], [State("raw1"), State("raw2")]);
        Require(raw.PendingSemantic().Count == 2, "Diagnostic control sequence continuity was broken.");
        return Task.CompletedTask;
    }
    private sealed class Handler(Func<HttpRequestMessage, Task<HttpResponseMessage>> handle) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => handle(request); }
}
