using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

internal static class PublicCombatHistoryChecks
{
    // Acceptance checklist:
    // [x] Freshness/account/UUID/spectator gates and malformed history fail closed.
    // [x] Compact durable changed-round facts; identity carries no history array; replay dedup.
    // [x] Same-game terminal late facts; own death inclusive; later combat excluded.
    // [x] New game resets round dedup; completed history cannot bootstrap or queue unbound facts.
    // [x] Null roster/participant rejected safely before dereferencing identity JSON.
    private static readonly AccountKey Local = new("18446744073709551600", "9007199254740993");
    private static readonly AccountKey Remote = new("18446744073709551600", "9007199254740994");
    private static string Line(string text) => "D 12:00:05.0000000 GameState.DebugPrintPower() - " + text + "\n";
    private static string Opening
    {
        get
        {
            string contents = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
            return contents[..contents.IndexOf("D 12:00:00.0000081", StringComparison.Ordinal)]
                + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=6");
        }
    }
    private static string Complete => Line("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
    private static PublicCombatRound Round(int number, int damage = 3, bool eliminated = false) => new(number, "solo",
        [new(1, 2, damage, eliminated, eliminated), new(2, 1, 0, false, false)]);
    private static IdentityObservation Presence(DateTimeOffset at, params PublicCombatRound[] history) => new("同名#1111", Local, "current-game",
        [new(1, "同名#1111", Local, "TB_BaconShop_HERO_01"), new(2, "同名#2222", Remote, "TB_BaconShop_HERO_02")],
        "hsmod_presence_bridge", at, IsSpectating: false, CombatHistory: history);
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Kind(JsonElement value) => value.GetProperty("kind").GetString()!;
    private static JsonElement[] Drain(SpoolStore store)
    {
        var events = new List<JsonElement>();
        while (store.NextSemanticObservation() is { } item)
        {
            events.Add(item.Metadata.Payload.GetProperty("event").Clone());
            store.AcceptObservation(item, AgentJson.Element(new { status = "accepted", receiptId = "history-fixture",
                observationId = item.Metadata.ObservationId, controlSeq = item.Metadata.ControlSeq }));
        }
        return events.ToArray();
    }
    private static JsonElement[] History(SpoolStore store) => Drain(store).Where(e => Kind(e) == "public_combat_history").ToArray();
    private static void ReadAll(LocalSemanticCollector collector, SpoolStore store, string path, string directory)
    {
        for (int i = 0; i < 2000; i++)
        {
            collector.Tick(directory);
            if (store.SemanticSources().Last(s => s.Path == path).Offset == new FileInfo(path).Length) return;
        }
        throw new Exception("Public history fixture did not reach its tail.");
    }

    public static Task CompactAndDurable()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path, FrameBytes = 73 };
        var now = DateTimeOffset.UtcNow;
        var first = Presence(now, Round(1), Round(2));
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory); Drain(store);
            Require(collector.ObserveFreshIdentity(first, now), "Current anchored identity did not publish history.");
            // Legacy compact-v1 has no private owner envelope. Only the public
            // history under test belongs in this legacy encoding assertion.
            var pending = store.NextObservations(true).Where(row =>
                Kind(row.Metadata.Payload.GetProperty("event")) == "public_combat_history").ToArray();
            Require(CompactEventWire.TryEncode(pending, out _), "Public history did not survive compact numeric-field transport.");
            var events = Drain(store); var rounds = events.Where(e => Kind(e) == "public_combat_history").ToArray();
            Require(rounds.Select(e => e.GetProperty("gameRound").GetInt32()).SequenceEqual(new[] { 1, 2 }), "First full snapshot did not become one event per round.");
            foreach (var value in rounds)
            {
                var data = value.GetProperty("data");
                Require(data.GetProperty("evidence").GetString() == "game_round_history" && data.GetProperty("gameUuid").GetString() == "current-game"
                    && data.GetProperty("players").GetArrayLength() == 2 && value.GetProperty("phase").GetString() == "combat"
                    && !data.TryGetProperty("combatHistory", out _), "Durable fact lost evidence or contained the entire history.");
            }
            Require(events.Where(e => Kind(e) == "identity_observed").All(e => !e.GetProperty("data").TryGetProperty("combatHistory", out var history)
                    || history.ValueKind == JsonValueKind.Null),
                "Identity upload included repeated full history.");
            Require(SemanticEventProjection.Supports("public_combat_history") && SemanticCapturePlan.BaseKinds.Contains("public_combat_history"),
                "Public round history was omitted from the shared base projection.");
            Require(collector.ObserveFreshIdentity(first with { ObservedAt = now.AddMilliseconds(1) }, now), "Fresh heartbeat was not accepted.");
            Require(History(store).Length == 0 && store.NextFrame() is null, "Repeated full history created network facts or raw logs.");
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory);
            Require(collector.ObserveFreshIdentity(first with { ObservedAt = now.AddMilliseconds(2) }, now), "Restored current identity was rejected.");
            Require(History(store).Length == 0, "Restart retransmitted already committed history.");
            Require(collector.ObserveFreshIdentity(Presence(now.AddMilliseconds(3), Round(1), Round(2, 7), Round(3)), now), "Changed history was rejected.");
            var changed = History(store);
            Require(changed.Select(e => e.GetProperty("gameRound").GetInt32()).SequenceEqual(new[] { 2, 3 })
                && changed[0].GetProperty("data").GetProperty("players")[0].GetProperty("damageTaken").GetInt32() == 7,
                "Changed round correction did not remain separate from unchanged prior rounds.");
        }
        return Task.CompletedTask;
    }

    public static Task FreshIdentityBoundaries()
    {
        var now = DateTimeOffset.UtcNow;
        (string Name, Func<IdentityObservation, IdentityObservation> Change)[] invalid = [
            ("stale", p => p with { ObservedAt = now.AddSeconds(-6) }),
            ("future", p => p with { ObservedAt = now.AddSeconds(2) }),
            ("old UUID", p => p with { GameUuid = "old-game" }),
            ("spectator", p => p with { IsSpectating = true }),
            ("unknown spectator state", p => p with { IsSpectating = null }),
            ("untrusted source", p => p with { Source = "fixture" }),
            ("null roster", p => p with { Players = null! }),
            ("null participant", p => p with { Players = [null!, p.Players[0], p.Players[1]] }),
            ("unanchored account", p => p with { Account = new("1", "99"), Players = [new(1, "同名#1111", new("1", "99"), null)] }),
            ("invalid mode", p => p with { CombatHistory = [Round(1) with { Mode = "duos" }] }),
            ("duplicate players", p => p with { CombatHistory = [Round(1) with { Players = [new(1, 2, 3, false, false), new(1, 2, 3, false, false)] }] }),
            ("null row", p => p with { CombatHistory = [null!] }),
            ("null player", p => p with { CombatHistory = [Round(1) with { Players = [null!, new(2, 1, 0, false, false)] }] })
        ];
        foreach (var candidate in invalid)
        {
            using var f = new Fixture(); string path = f.PowerFile(Opening);
            var options = f.Options with { FixtureInput = path };
            using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
            ReadAll(collector, store, path, f.Directory);
            Require(collector.ObserveFreshIdentity(Presence(now.AddMilliseconds(-1)), now), "Fixture could not establish its UUID."); Drain(store);
            collector.ObserveFreshIdentity(candidate.Change(Presence(now, Round(1))), now);
            Require(History(store).Length == 0, "Invalid history was committed: " + candidate.Name);
        }
        return Task.CompletedTask;
    }

    public static Task TerminalAndElimination()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        ReadAll(collector, store, path, f.Directory);
        var now = DateTimeOffset.UtcNow;
        Require(collector.ObserveFreshIdentity(Presence(now), now), "Fixture identity was rejected."); Drain(store);
        File.AppendAllText(path, Complete); ReadAll(collector, store, path, f.Directory); Drain(store);
        Require(!collector.CurrentStatus.Active && collector.CurrentStatus.Phase == "complete", "Fixture did not complete.");
        var final = Presence(now.AddMilliseconds(1), Round(1), Round(2, 30, true), Round(3));
        Require(collector.ObserveFreshIdentity(final, now), "Same-game terminal late history was discarded.");
        var events = History(store);
        Require(events.Select(e => e.GetProperty("gameRound").GetInt32()).SequenceEqual(new[] { 1, 2 }),
            "Terminal public facts omitted the death round or included later spectated combat.");
        Require(!collector.ObserveFreshIdentity(final with { ObservedAt = now.AddMilliseconds(2), GameUuid = "other-game" }, now),
            "Terminal history for another game was accepted.");
        Require(!collector.ObserveFreshIdentity(final with { ObservedAt = now.AddMilliseconds(3), CombatHistory = [] }, now),
            "Inactive game accepted an ordinary empty identity heartbeat.");
        Require(collector.ObserveFreshIdentity(final with { ObservedAt = now.AddMilliseconds(4) }, now) && History(store).Length == 0,
            "Repeated final history created duplicate facts.");
        return Task.CompletedTask;
    }

    public static Task NewGameResetsRoundDedup()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening);
        var options = f.Options with { FixtureInput = path };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        ReadAll(collector, store, path, f.Directory); Drain(store);
        var now = DateTimeOffset.UtcNow;
        Require(collector.ObserveFreshIdentity(Presence(now, Round(1)), now), "First game history was rejected.");
        string? first = History(store).Single().GetProperty("sessionId").GetString();
        File.AppendAllText(path, Complete + Opening); ReadAll(collector, store, path, f.Directory); Drain(store);
        Require(collector.ObserveFreshIdentity(Presence(now.AddMilliseconds(1), Round(1)) with { GameUuid = "next-game" }, now), "New-game history was rejected.");
        var second = History(store).Single();
        Require(second.GetProperty("sessionId").GetString() != first && second.GetProperty("data").GetProperty("gameUuid").GetString() == "next-game",
            "New game inherited old history dedup or session identity.");
        return Task.CompletedTask;
    }

    public static Task CompletedHistoryCannotBootstrap()
    {
        using var f = new Fixture(); string path = f.PowerFile(Opening + Complete);
        var options = f.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
        using var store = new SpoolStore(options);
        using var collector = new LocalSemanticCollector(store, options,
            currentGameIdentity: () => Presence(DateTimeOffset.UtcNow, Round(1), Round(2, 30, true)));
        collector.EnableNativeRouting(); collector.ArmNativeInput(f.Directory);
        for (int i = 0; i < 8; i++) collector.Tick(f.Directory);
        Require(!collector.CurrentStatus.Active && collector.PendingGameSessionId is null && store.PendingSemantic().Count == 0,
            "Completed history resurrected an old game at startup.");
        Require(!collector.ObserveFreshIdentity(Presence(DateTimeOffset.UtcNow, Round(1))), "Unbound completed history supplied its own current-game anchor.");
        Require(store.PendingSemantic().Count == 0 && store.NextFrame() is null, "Old history queued facts or raw logs without a current game.");
        return Task.CompletedTask;
    }
}
