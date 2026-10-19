using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class SnapshotDeduplicationChecks
{
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static readonly EntitySnapshot Card = new(10, "minion", "MINION_TEST", 1, null, "PLAY", 1,
        "MINION", 3, 4, 4, null, false, new Dictionary<string, string> { ["TAUNT"] = "1" });
    private static RecruitmentStateFrame Frame => new(1, 1, [Card], [], [], false, 1, "observed_entities", "before_action");
    private static int sequence;
    private static CollectorEvent Event(object data, string kind = "recruitment_snapshot") => new("dedup-" + ++sequence,
        0, kind, "game", 1, "recruit", DateTimeOffset.UtcNow, null, "fixture", sequence, false, data);
    private static void Settle(SpoolStore store)
    {
        foreach (var item in store.NextObservations(true))
            store.AcceptObservation(item, AgentJson.Element(new { status = "accepted", receiptId = "dedup-receipt",
                observationId = item.Metadata.ObservationId, controlSeq = item.Metadata.ControlSeq }));
    }

    public static Task RepeatAndDurability()
    {
        using var fixture = new Fixture();
        string original;
        using (var store = new SpoolStore(fixture.Options))
        {
            store.CommitSemantic(null, null, [], [Event(Frame)]);
            original = JsonSerializer.Serialize(store.NextObservations(true).Single().Metadata, AgentJson.Options);
            var diagnostics = Card with { Origins = [new("effect", 100, "SOURCE", "source", 1, 99, "diagnostic")],
                Tags = new Dictionary<string, string> { ["TAUNT"] = "1", ["RAW_DEBUG"] = "changed" } };
            store.CommitSemantic(null, null, [], [Event(Frame with { Trigger = "live_observation_batch", Board = [diagnostics] }),
                Event(new { action = "refresh_shop" }, "recruitment_trace"), Event(new { availableCoins = 5 }, "economy_changed"),
                Event(new { playerId = 1, round = 1, refreshesThisRound = 1 }, "recruitment_counters")]);
            var queued = store.NextObservations(true);
            Require(queued.Length == 4 && JsonSerializer.Serialize(queued[0].Metadata, AgentJson.Options) == original,
                "Polling re-uploaded an identical visible board, changed an in-flight row, or discarded action/counter evidence.");
            Settle(store);
        }
        using (var store = new SpoolStore(fixture.Options))
        {
            store.CommitSemantic(null, null, [], [Event(Frame with { Trigger = "outer_block_end" })]);
            Require(store.IsDrained, "An ACK/reopen forgot the last visible snapshot and uploaded it again.");
        }
        return Task.CompletedTask;
    }

    public static Task MeaningfulTransitions()
    {
        using var fixture = new Fixture(); using var store = new SpoolStore(fixture.Options);
        void Publish(RecruitmentStateFrame frame)
        {
            store.CommitSemantic(null, null, [], [Event(frame)]);
            Require(store.PendingSemantic().Count == 1, "A real observed state transition was suppressed."); Settle(store);
        }
        Publish(Frame); Publish(Frame with { Board = [Card with { Attack = 5 }] }); Publish(Frame);
        Publish(Frame with { Board = [Card with { Tags = new Dictionary<string, string> { ["TAUNT"] = "0" } }] }); Publish(Frame);
        Publish(Frame with { Board = [] }); Publish(Frame);
        Publish(Frame with { Hand = [Card with { EntityId = 11, Zone = "HAND" }] }); Publish(Frame);
        Publish(Frame with { Shop = [Card with { EntityId = 12, Controller = 9 }] }); Publish(Frame);
        Publish(Frame with { Frozen = true }); Publish(Frame);
        Publish(Frame with { Board = [Card with { DarkGifts = ["BG36_MidGameEffect_000t13"], KeywordFlags = "4002" }] });
        Publish(Frame with { Board = [Card with { DarkGifts = ["BG36_MidGameEffect_000t13", "BG36_MidGameEffect_000t74"], KeywordFlags = "4002" }] });
        Publish(Frame with { Board = [Card with { DarkGifts = null, KeywordFlags = "4002" }] }); Publish(Frame);
        Publish(Frame with { Quality = "coverage_gap" }); Publish(Frame);
        Publish(Frame with { Perspective = new(true, 1, "watched", new("1", "2"), "fixture") }); Publish(Frame);
        Publish(Frame with { Trigger = "midgame_start" }); Publish(Frame);
        foreach (var data in new[] { AgentJson.Element(new { viewPlayerId = 1, board = Array.Empty<object>() }),
            AgentJson.Element(new { viewPlayerId = 1, board = Array.Empty<object>(), hand = (object?)null }),
            AgentJson.Element(new { viewPlayerId = 1, board = Array.Empty<object>(), hand = Array.Empty<object>() }) })
        {
            store.CommitSemantic(null, null, [], [Event(data)]);
            Require(store.PendingSemantic().Count == 1, "Absent, unknown and observed-empty hand states were conflated."); Settle(store);
        }
        return Task.CompletedTask;
    }

    public static Task BoundariesAndRollback()
    {
        using var fixture = new Fixture(); using var store = new SpoolStore(fixture.Options);
        void Publish(CollectorEvent value)
        {
            store.CommitSemantic(null, null, [], [value]);
            Require(store.PendingSemantic().Count == 1, "A completeness or identity boundary was suppressed."); Settle(store);
        }
        Publish(Event(Frame));
        foreach (string barrier in new[] { "game_started", "round_changed", "coverage_gap", "identity_observed", "perspective_changed" })
        {
            store.CommitSemantic(null, null, [], [Event(new { reason = "fixture" }, barrier)]); Settle(store); Publish(Event(Frame));
        }
        Publish(Event(Frame) with { SourceId = "new-source" });
        Publish(Event(Frame));
        Publish(Event(Frame) with { SessionId = "new-session" });
        Publish(Event(Frame));
        Publish(Event(Frame) with { Historical = true });
        Publish(Event(Frame));
        Publish(Event(Frame with { ViewPlayerId = 2 }));
        Publish(Event(Frame with { Round = 2 }) with { GameRound = 2 });
        var battle = new BattleSnapshot(1, "combat", 1, 2, [Card], [], [], "observed_combat", Trigger: "preliminary");
        Publish(Event(battle, "board_snapshot") with { Phase = "combat" });
        Publish(Event(battle with { Trigger = "combat_setup_complete" }, "board_snapshot") with { Phase = "combat" });
        store.CommitSemantic(null, null, [], [Event(battle with { Trigger = "combat_setup_complete" }, "board_snapshot") with { Phase = "combat" }]);
        Require(store.IsDrained, "Repeated combat state was uploaded again.");
        var shop = new ShopSnapshot(1, 1, 9, [Card], "observed_entities", "outer_block_end");
        Publish(Event(shop, "shop_snapshot"));
        store.CommitSemantic(null, null, [], [Event(shop, "shop_snapshot")]); Require(store.IsDrained, "Repeated shop was uploaded again.");
        Publish(Event(shop with { Trigger = "input_end_partial" }, "shop_snapshot"));
        var source = store.OpenSemanticSource("fixture", "power-log", "identity", "fingerprint", 0, false);
        var changed = Frame with { Board = [Card with { Attack = 9 }] };
        try { store.CommitSemantic(source with { Offset = 1 }, source with { Offset = 2 }, [], [Event(changed)]); throw new Exception("Stale cursor committed."); }
        catch (InvalidOperationException) { }
        Publish(Event(changed));
        store.ClearSnapshotSignatures(); Publish(Event(changed));
        for (int round = 2; round <= 20; round++)
        {
            store.CommitSemantic(null, null, [], [Event(new { round }, "round_changed"), Event(Frame) with { GameRound = round }]); Settle(store);
        }
        using var db = new SqliteConnection($"Data Source={Path.Combine(fixture.Directory, "spool", "spool.db")};Pooling=False");
        db.Open(); using var count = db.CreateCommand(); count.CommandText = "SELECT COUNT(*) FROM semantic_snapshot_signatures";
        Require(Convert.ToInt32(count.ExecuteScalar()) == 1, "Snapshot signature cache grew across rounds.");
        return Task.CompletedTask;
    }
}
