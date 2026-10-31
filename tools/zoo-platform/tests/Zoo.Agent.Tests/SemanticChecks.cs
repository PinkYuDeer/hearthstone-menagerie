using System.Net;
using System.Security.Cryptography;
using System.Globalization;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class SemanticChecks
{
    private static string FixtureLog => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
    private static string Prefix => FixtureLog[..FixtureLog.IndexOf("D 12:00:00.0000081", StringComparison.Ordinal)];
    private static string Line(string value) => "D 12:00:05.0000000 GameState.DebugPrintPower() - " + value + "\n";
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static DeviceCredential Auth => new("fixture-token", "semantic-capture", "epoch", "profile");
    private static string EmptyHash => "0:" + Convert.ToHexStringLower(SHA256.HashData(Array.Empty<byte>()));
    private static HttpResponseMessage Receipt(Observation observation) => new(HttpStatusCode.OK)
    { Content = new StringContent(JsonSerializer.Serialize(new { status = "accepted", receiptId = "fixture-receipt", observationId = observation.ObservationId, controlSeq = observation.ControlSeq, serverRecoveryEpoch = "epoch" }, AgentJson.Options), Encoding.UTF8, "application/json") };
    private static List<Observation> Drain(SpoolStore store)
    {
        var result = new List<Observation>();
        while (store.NextSemanticObservation() is { } item)
        {
            result.Add(item.Metadata);
            store.AcceptObservation(item, AgentJson.Element(new { status = "accepted", receiptId = "fixture", observationId = item.Metadata.ObservationId, controlSeq = item.Metadata.ControlSeq }));
        }
        return result;
    }
    private static void ReadAll(LocalSemanticCollector collector, SpoolStore store, string path, string directory)
    {
        for (int i = 0; i < 2000; i++)
        {
            collector.Tick(directory);
            if (store.SemanticSources().Last(s => s.Path == path).Offset == new FileInfo(path).Length) return;
        }
        throw new Exception("Fixture did not reach tail.");
    }
    private static string Kind(Observation o) => o.Payload.GetProperty("event").GetProperty("kind").GetString()!;

    public static Task DefaultCapture()
    {
        using var f = new Fixture(); string path = f.PowerFile(FixtureLog);
        var options = f.Options with { FixtureInput = path, FrameBytes = 47 };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "test", revision = "test/1", eventKinds = SemanticCapturePlan.DetailKinds }));
        ReadAll(collector, store, path, f.Directory);
        Require(store.NextFrame() is null && store.Pending().Frames == 0, "Semantic capture created a raw frame.");
        var events = Drain(store);
        Require(events.Any(e => Kind(e) == "combat_result") && events.Any(e => Kind(e) == "player_changed"), "Combat and life changes missing.");
        Require(events.Any(e => Kind(e) == "combat_pairing"), "Earliest observed NEXT_OPPONENT was not emitted without a guessed local identity.");
        Require(events.Any(e => Kind(e) == "board_snapshot"), "Test board detail missing.");
        long previous = 0;
        foreach (var item in events)
        {
            Require(item.Kind == "game_event" && item.RelatedSourceWatermarks.Length == 0, "Semantic events depend on unuploaded raw watermarks.");
            Require(Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(item, AgentJson.Options)) <= 32768, "Observation exceeds protocol limit.");
            var envelope = item.Payload.GetProperty("event");
            Require(!Kind(item).StartsWith("replay_", StringComparison.Ordinal), "Raw replay event escaped whitelist.");
            Require(envelope.GetProperty("sequence").GetInt64() > previous, "Semantic sequence did not advance.");
            previous = envelope.GetProperty("sequence").GetInt64();
            if (Kind(item) == "board_snapshot")
                foreach (var minion in envelope.GetProperty("data").GetProperty("friendlyBoard").EnumerateArray())
                    Require(!minion.GetProperty("tags").EnumerateObject().Any(), "Raw entity tags were uploaded.");
        }
        return Task.CompletedTask;
    }

    public static Task ImmediateOutcome()
    {
        using var f = new Fixture();
        string path = f.PowerFile(Prefix + Line("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1")
            + Line("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2")
            + Line("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=1")
            + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=2")
            + Line("TAG_CHANGE Entity=5 tag=DAMAGE value=45")
            + Line("TAG_CHANGE Entity=5 tag=PLAYER_LEADERBOARD_PLACE value=8"));
        var options = f.Options with { FixtureInput = path, FrameBytes = 47 };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        ReadAll(collector, store, path, f.Directory);
        var final = store.NextObservations(true).Single(item => Kind(item.Metadata) == "player_outcome"
            && item.Metadata.Payload.GetProperty("event").GetProperty("data").TryGetProperty("finalPlacement", out var rank)
            && rank.ValueKind == JsonValueKind.Number && rank.GetInt32() == 8);
        var observation = final.Metadata.Payload.GetProperty("event");
        Require(observation.GetProperty("gameRound").GetInt32() == 1 && observation.GetProperty("phase").GetString() == "combat",
            "Immediate final rank waited for a following round or game end.");
        Require(CompactEventWire.TryEncode([final], out var wire)
            && wire.GetProperty("e")[0][8].GetProperty("201").GetInt32() == 8,
            "Immediate final placement did not survive numeric-field event transport.");
        Require(store.NextFrame() is null, "An immediate elimination created a raw log upload.");
        return Task.CompletedTask;
    }

    public static Task Restart()
    {
        using var f = new Fixture(); string path = f.PowerFile(Prefix + Line("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1") + Line("TAG_CHANGE Entity=5 tag=PLAYER_ID value=2"));
        var options = f.Options with { FixtureInput = path, FrameBytes = 71 };
        byte[] change = Encoding.UTF8.GetBytes(Line("TAG_CHANGE Entity=[entityName=玩家中文 id=4 zone=PLAY zonePos=0 cardId=TB_BaconShop_HERO_01 player=1] tag=PLAYER_TRIPLES value=1"));
        int split = Array.IndexOf(change, (byte)0xe7) + 1;
        using (var append = new FileStream(path, FileMode.Append)) append.Write(change.AsSpan(0, split));
        string firstMetadata; long offset; int pending;
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            ReadAll(collector, store, path, f.Directory);
            firstMetadata = JsonSerializer.Serialize(store.NextSemanticObservation()!.Metadata, AgentJson.Options);
            offset = store.SemanticSources().Single().Offset; pending = store.PendingSemantic().Count;
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            collector.Tick(f.Directory);
            Require(store.PendingSemantic().Count == pending && store.SemanticSources().Single().Offset == offset, "Restart replayed committed input.");
            Require(firstMetadata == JsonSerializer.Serialize(store.NextSemanticObservation()!.Metadata, AgentJson.Options), "Queued event changed across restart.");
            using (var append = new FileStream(path, FileMode.Append)) append.Write(change.AsSpan(split));
            ReadAll(collector, store, path, f.Directory);
            var all = Drain(store);
            var triples = all.Where(e => Kind(e) == "player_activity" && e.Payload.GetProperty("event").GetProperty("data").GetProperty("action").GetString() == "triple").ToArray();
            Require(triples.Length == 1 && triples[0].Payload.GetProperty("event").GetProperty("data").GetProperty("toValue").GetInt32() == 1, "Split UTF-8 or restored counter baseline lost first triple.");
            var sequences = all.Select(e => e.Payload.GetProperty("event").GetProperty("sequence").GetInt64()).ToArray();
            Require(sequences.Distinct().Count() == sequences.Length && sequences.SequenceEqual(sequences.Order()), "Restart reused a durable sequence.");
        }
        return Task.CompletedTask;
    }

    public static Task LiveRecruitment()
    {
        using var f = new Fixture(); string path = f.PowerFile(Prefix + Line("TAG_CHANGE Entity=4 tag=PLAYER_ID value=1"));
        var options = f.Options with { FixtureInput = path };
        string firstId;
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            collector.ApplyCapturePlan(AgentJson.Element(new { schemaVersion = 1, mode = "test", eventKinds = new[] { "recruitment_snapshot" } }));
            ReadAll(collector, store, path, f.Directory);
            Require(collector.ObserveFreshIdentity(new("同名#1111", new("18446744073709551600", "9007199254740993"), "current-game",
                [new(1, "同名#1111", new("18446744073709551600", "9007199254740993"), "TB_BaconShop_HERO_01")],
                "windows_hearthmirror_bridge", DateTimeOffset.UtcNow)), "Fixture identity did not bind current recruitment.");
            Drain(store);
            File.AppendAllText(path, Line("BLOCK_START BlockType=PLAY Entity=[entityName=随从 id=10 zone=PLAY zonePos=1 cardId=BGS_001 player=1] EffectCardId= EffectIndex=0 Target=0 SubOption=-1")
                + Line("TAG_CHANGE Entity=10 tag=ATK value=9"));
            ReadAll(collector, store, path, f.Directory);
            var snapshot = Drain(store).Last(o => Kind(o) == "recruitment_snapshot");
            var data = snapshot.Payload.GetProperty("event").GetProperty("data");
            Require(data.GetProperty("board").EnumerateArray().Single(e => e.GetProperty("entityId").GetInt32() == 10)
                .GetProperty("attack").GetInt32() == 9, "Open recruitment block held the latest board until BLOCK_END.");
            firstId = snapshot.ObservationId;
            Require(store.SemanticJournal().Any(e => e.Kind == "flush_recruitment"), "Live flush boundary was not recoverable.");
        }
        using (var store = new SpoolStore(options))
        using (var collector = new LocalSemanticCollector(store, options))
        {
            collector.Tick(f.Directory);
            Require(store.PendingSemantic().Count == 0, "Restart re-emitted a committed live snapshot.");
            File.AppendAllText(path, Line("TAG_CHANGE Entity=10 tag=ATK value=11"));
            ReadAll(collector, store, path, f.Directory);
            var snapshot = Drain(store).Last(o => Kind(o) == "recruitment_snapshot");
            Require(snapshot.ObservationId != firstId && snapshot.Payload.GetProperty("event").GetProperty("data")
                .GetProperty("board").EnumerateArray().Single(e => e.GetProperty("entityId").GetInt32() == 10)
                .GetProperty("attack").GetInt32() == 11, "Restored open block lost the next observed board change.");
            collector.Tick(f.Directory);
            Require(store.PendingSemantic().Count == 0, "Idle polling generated duplicate live snapshots.");
        }
        return Task.CompletedTask;
    }

    public static Task OtherModesAreNotCaptured()
    {
        using var f = new Fixture(); string path = f.PowerFile(FixtureLog);
        using var store = new SpoolStore(f.Options); using var collector = new LocalSemanticCollector(store, f.Options);
        collector.Tick(f.Directory); Drain(store);
        static string GameType(string type) => "D 12:00:05.0000000 GameState.DebugPrintGame() - GameType=" + type + " FormatType=FT_STANDARD ScenarioID=2\n";
        // A ranked match played while waiting for the room keeps none of its events.
        File.AppendAllText(path, Line("CREATE_GAME") + GameType("GT_RANKED") + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=2"));
        collector.Tick(f.Directory);
        Require(Drain(store).Count(e => Kind(e) == "game_started") == 0, "A ranked match entered the upload queue.");
        File.AppendAllText(path, Line("CREATE_GAME") + GameType("GT_BATTLEGROUNDS"));
        collector.Tick(f.Directory);
        Require(Drain(store).Count(e => Kind(e) == "game_started") == 1, "The Battlegrounds game after it was not captured.");
        return Task.CompletedTask;
    }

    public static Task FromNowAndStop()
    {
        using var f = new Fixture(); string path = f.PowerFile(FixtureLog);
        using var store = new SpoolStore(f.Options); using var collector = new LocalSemanticCollector(store, f.Options);
        collector.Tick(f.Directory); Require(store.PendingSemantic().Count == 0, "Default imported existing history.");
        File.AppendAllText(path, Line("CREATE_GAME")); collector.Tick(f.Directory);
        Require(Drain(store).Count(e => Kind(e) == "game_started") == 1, "First newly appended complete CREATE_GAME was lost.");
        collector.Stop(); File.AppendAllText(path, Line("CREATE_GAME")); collector.Tick(f.Directory);
        Require(Drain(store).All(e => Kind(e) != "game_started"), "Restart imported the unauthorized stopped interval.");
        File.AppendAllText(path, Line("CREATE_GAME")); collector.Tick(f.Directory);
        Require(Drain(store).Count(e => Kind(e) == "game_started") == 1, "Authorized input did not resume from current tail.");
        return Task.CompletedTask;
    }

#if LEGACY_COLLECTOR_V1
    public static async Task UploadMigration()
    {
        using var f = new Fixture(); string path = f.PowerFile(Prefix);
        var options = f.Options with { FixtureInput = path };
        using var store = new SpoolStore(options); store.BindCapture(Auth);
        var rawSource = store.OpenSource("legacy-fixture", "power-log", "legacy", EmptyHash, 0, "from_start");
        var raw = store.AppendFrame(rawSource, "legacy bytes must survive"u8);
        using var collector = new LocalSemanticCollector(store, options); ReadAll(collector, store, path, f.Directory);
        var seen = new List<string>(); int calls = 0;
        using var handler = new Handler(async request =>
        {
            bool batch = request.RequestUri!.AbsolutePath.EndsWith("/observations/batch", StringComparison.Ordinal);
            Require(batch || request.RequestUri.AbsolutePath.EndsWith("/observations", StringComparison.Ordinal), "Default uploaded a raw frame.");
            string body = await request.Content!.ReadAsStringAsync(); seen.Add(body);
            var observations = BatchChecks.ReadObservations(body);
            Require(observations.All(o => o.Kind == "game_event"), "Legacy raw control escaped its frozen queue.");
            if (++calls == 1) throw new HttpRequestException("response lost");
            return BatchChecks.Response(observations, batch, captureId: Auth.CaptureId);
        });
        using var api = new CollectorApi("http://localhost:4180", handler);
        var uploader = new UploadWorker(store, api, () => Auth);
        Require(!await uploader.TickAsync(), "Lost response treated as ACK.");
        foreach (var pending in store.NextObservations(true, now: DateTimeOffset.MaxValue)) store.RetryObservation(pending.Id, pending.Attempts, DateTimeOffset.MinValue);
        Require(await uploader.TickAsync() && seen[0] == seen[1], "Retry mutated semantic ID/sequence/content.");
        while (store.NextSemanticObservation() is not null) Require(await uploader.TickAsync(), "Semantic queue blocked behind legacy raw controls.");
        Require(!await uploader.TickAsync() && store.NextFrame()!.Payload.SequenceEqual(raw.Payload), "Legacy byte payload changed or default sent it.");
        Require(store.NextObservation()!.Metadata.Kind == "source_opened", "Legacy raw control was discarded.");
    }

#endif
    public static Task FormalBasics()
    {
        var formal = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal", playerFields = "room-basics-v1",
            baseEventKinds = SemanticCapturePlan.BaseKinds.Except(["player_activity", "recruitment_counters"]).ToArray() }));
        var player = new PlayerSnapshot(1, "fixture#1000", null, 777, "BG20_HERO_201", 29, 0, 2, 4,
            MaxHealth: 40, Damage: 11, HeroPowerDbId: 71464, LesserTrinketDbId: 112397, GreaterTrinketDbId: 0, HeroPowerCardId: "BG20_HERO_201p");
        CollectorEvent Event(string kind, object data) => new("fixture", 1, kind, "session", 3, "recruit", DateTimeOffset.UtcNow, null, "fixture", 0, false, data);
        var snapshot = Event("player_snapshot", new PlayerStateFrame("round_start", [player], null, "observed_entities"));
        var basic = AgentJson.Element(formal.Project(snapshot).Data).GetProperty("players")[0];
        Require(basic.GetProperty("health").GetInt32() == 29 && basic.GetProperty("armor").GetInt32() == 0
            && basic.GetProperty("tavernTier").GetInt32() == 4 && basic.GetProperty("heroPowerDbId").GetInt32() == 71464,
            "Formal room lost live health/armor/tier/current power.");
        Require(basic.GetProperty("heroEntityId").GetInt32() == 777, "Formal facts lost the hero identity needed to verify third-party attack sources.");
        foreach (var field in new[] { "maxHealth", "damage", "tags" })
            Require(!basic.TryGetProperty(field, out _), "Formal basic state leaked development fields: " + field);
        Require(!formal.Allows(Event("player_activity", new { action = "refresh" }))
            && !formal.Allows(Event("recruitment_counters", new { refreshes = 6 })), "Formal baseline transmitted development counters.");
        Require(!formal.Allows(snapshot with { Data = new PlayerStateFrame("intra_round_change", [player], null, "observed_entities") }),
            "A single player's update resent all eight players.");
        Require(!formal.Allows(Event("player_changed", new PlayerStateChange(1, player, player with { MaxHealth = 50, Damage = 21 }, "diagnostic_change"))),
            "Excluded diagnostic changes resent unchanged formal player state.");
        Require(formal.Allows(Event("player_changed", new PlayerStateChange(1, player, player with { HeroEntityId = 778 }, "hero_changed"))),
            "Changed persistent hero identity was suppressed.");
        var dual = player with { HeroPowers = [new(63320, null), new(117410, null)] };
        var dualChange = Event("player_changed", new PlayerStateChange(1, player, dual, "additional_power"));
        Require(formal.Allows(dualChange) && AgentJson.Element(formal.Project(dualChange).Data).GetProperty("after")
            .GetProperty("heroPowers").GetArrayLength() == 2, "Extra power was filtered from formal transport.");
        Require(!formal.Allows(Event("player_changed", new PlayerStateChange(1, dual, dual with { HeroPowers = [new(63320, null), new(117410, null)] }, "same_powers"))),
            "Equivalent power arrays caused repeated traffic.");
        var cleared = Event("player_changed", new PlayerStateChange(1, dual, dual with { HeroPowers = [] }, "power_removed"));
        Require(formal.Allows(cleared) && AgentJson.Element(formal.Project(cleared).Data).GetProperty("after").GetProperty("heroPowers").GetArrayLength() == 0,
            "Explicit empty power set was suppressed.");
        var changed = Event("player_changed", new PlayerStateChange(1, player, player with { HeroPowerDbId = 0, HeroPowerCardId = null, LesserTrinketDbId = null }, "loadout_changed"));
        var after = AgentJson.Element(formal.Project(changed).Data).GetProperty("after");
        Require(formal.Allows(changed) && after.GetProperty("heroPowerDbId").GetInt32() == 0
            && after.GetProperty("heroPowerCardId").ValueKind == JsonValueKind.Null
            && after.GetProperty("lesserTrinketDbId").ValueKind == JsonValueKind.Null, "Loadout clear/unknown was lost from compact state.");
        var debug = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "test" }));
        Require(AgentJson.Element(debug.Project(snapshot).Data).GetProperty("players")[0].GetProperty("heroEntityId").GetInt32() == 777,
            "Formal field projection changed the development test receiver.");
        return Task.CompletedTask;
    }

    public static Task Plan()
    {
        var plan = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal", revision = "r1",
            eventKinds = new[] { "board_snapshot", "replay_metadata", "execute_code" },
            subscriptions = new[] { new { requestId = "r", gameRound = 2, playerIds = new[] { 1 }, eventKinds = new[] { "shop_action" } } } }));
        var activity = new RecruitmentAction("refresh", "play_record", 1, null, null, null, null, null, "fixture");
        CollectorEvent Event(string kind, int round, object data) => new("fixture", 1, kind, "session", round, "recruit", DateTimeOffset.UtcNow, null, "fixture", 0, false, data);
        Require(plan.Allows(Event("player_changed", 5, activity)), "Base events were removed by a plan.");
        Require(plan.Allows(Event("board_snapshot", 5, activity)), "Whitelisted detail kind ignored.");
        Require(!plan.Allows(Event("replay_metadata", 5, activity)) && !plan.Allows(Event("execute_code", 5, activity)), "Unknown or raw kind enabled.");
        Require(plan.Allows(Event("shop_action", 2, activity)) && !plan.Allows(Event("shop_action", 3, activity))
            && !plan.Allows(Event("shop_action", 2, activity with { PlayerId = 2 })), "Subscription escaped its player/round.");
        Require(!plan.Allows(Event("dark_gift_opportunity", 1, new DarkGiftOpportunity(1, 50, 3, 0, "fixture"))), "Dark gift detail enabled without subscription.");
        var test = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "test", eventKinds = SemanticCapturePlan.DetailKinds }));
        Require(test.Allows(Event("dark_gift_opportunity", 1, new DarkGiftOpportunity(1, 50, 3, 0, "fixture"))), "Test omitted three-use dark gift opportunity.");
        var entity = new EntitySnapshot(10, "测试随从", "MINION_TEST", 1, null, "PLAY", 1, "MINION", 3, 4, 4, null, false,
            new Dictionary<string, string> { ["RAW_DEBUG"] = "never upload" });
        var frame = new RecruitmentStateFrame(1, 1, [entity], [entity with { Zone = "HAND" }],
            [entity with { Controller = 3 }], null, 1, "observed_entities", "observation_batch_end");
        Require(test.Allows(Event("recruitment_snapshot", 1, frame)), "Live recruitment boards cannot be subscribed.");
        Require(!plan.Allows(Event("recruitment_snapshot", 1, frame)), "Recruitment detail leaked without subscription.");
        var compact = AgentJson.Element(SemanticCapturePlan.Compact(Event("recruitment_snapshot", 1, frame)).Data);
        foreach (var section in new[] { "board", "hand", "shop" })
        {
            var card = compact.GetProperty(section)[0];
            Require(!card.GetProperty("tags").EnumerateObject().Any() && card.GetProperty("effects").ValueKind == JsonValueKind.Null,
                "Recruitment snapshot uploaded raw entity diagnostics.");
            Require(card.GetProperty("attack").GetInt32() == 3 && card.GetProperty("health").GetInt32() == 4,
                "Compact recruitment snapshot lost observed card stats.");
        }
        Require(plan.Allows(Event("combat_start_protection", 1, new { players = Array.Empty<object>() }))
            && plan.Allows(Event("player_outcome", 1, new { playerId = 1, eliminated = true })),
            "Baseline dropped observable combat protections or player outcomes.");
        foreach (var kind in new[] { "combat_trace", "economy_snapshot", "economy_changed", "selection_picked" })
            Require(test.Allows(Event(kind, 1, new { playerId = 1 })) && !plan.Allows(Event(kind, 1, new { playerId = 1 })),
                "Audited detail did not respect explicit capture selection: " + kind);
        var steps = Enumerable.Range(0, 40).Select(i => new CombatStep(i, "death", entity,
            entity with { Zone = "GRAVEYARD", Health = 0 }, 11, "combat_graveyard", [new("start", "DEATHS", 1)])).ToArray();
        var changes = Enumerable.Range(0, 70).Select(i => new ReplayEntityDelta(10, "tag", "MINION_TEST", "测试随从", 1,
            "ZONE_POSITION", (i + 1).ToString(), i.ToString())).Append(new(10, "tag", null, null, 1, "RAW_DEBUG", "never upload")).ToArray();
        var trace = new RecruitmentTrace("board_position_change", "observed_position_change", 1, 10, 11,
            "MINION_TEST", "测试随从", frame, frame, changes, [new("start", "PLAY", 1)], "fixture", Steps: steps);
        var delta = AgentJson.Element(SemanticCapturePlan.Compact(Event("recruitment_trace", 1, trace)).Data);
        Require(!delta.TryGetProperty("before", out _) && !delta.TryGetProperty("after", out _)
            && !delta.TryGetProperty("effects", out _), "Trace uploaded full snapshots or replay blocks.");
        Require(delta.GetProperty("changeCount").GetInt32() == 70 && delta.GetProperty("changes").GetArrayLength() == 64
            && delta.GetProperty("changesTruncated").GetBoolean(), "Recruitment deltas were unbounded or silently truncated.");
        Require(delta.GetProperty("changes")[0].GetProperty("field").GetString() == "position"
            && !delta.GetProperty("changes")[0].TryGetProperty("tag", out _), "Raw trace tags escaped semantic field mapping.");
        Require(delta.GetProperty("stepCount").GetInt32() == 40 && delta.GetProperty("steps").GetArrayLength() == 32
            && delta.GetProperty("stepsTruncated").GetBoolean(), "Combat steps were unbounded or silently truncated.");
        var death = delta.GetProperty("steps")[0];
        Require(death.GetProperty("kind").GetString() == "death" && death.GetProperty("healthBefore").GetInt32() == 4
            && death.GetProperty("healthAfter").GetInt32() == 0 && death.GetProperty("toZone").GetString() == "GRAVEYARD"
            && !death.TryGetProperty("context", out _) && !death.TryGetProperty("after", out _), "Death delta lost required state or uploaded raw context.");
        var battle = new BattleSnapshot(1, "combat", 1, 2, [entity], [], [], "observed_combat");
        var combat = new CombatTrace("attack", 10, 11, "MINION_TEST", "测试随从", null, null,
            battle, battle, changes, "attack_block_end", steps);
        var compactCombat = AgentJson.Element(SemanticCapturePlan.Compact(Event("combat_trace", 1, combat)).Data);
        Require(compactCombat.GetProperty("action").GetString() == "attack"
            && compactCombat.GetProperty("actorEntityId").GetInt32() == 10
            && compactCombat.GetProperty("targetEntityId").GetInt32() == 11
            && !compactCombat.TryGetProperty("before", out _), "Compact attack lost participants or retained battle snapshots.");
        var combatPlan = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal",
            subscriptions = new[] { new { gameRound = 1, playerIds = new[] { 1 }, eventKinds = new[] { "combat_trace" } } } }));
        Require(combatPlan.Allows(Event("combat_trace", 1, combat))
            && !combatPlan.Allows(Event("combat_trace", 2, combat)), "Player-specific combat detail escaped round/view restrictions.");
        using var malformed = JsonDocument.Parse("{\"schemaVersion\":\"1\",\"mode\":123}");
        Require(!SemanticCapturePlan.Parse(malformed.RootElement).Allows(Event("board_snapshot", 1, activity)), "Malformed plan did not safely retain base-only capture.");
        var battleStarts = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal",
            subscriptions = new[] { new { fromGameRound = 3, throughGameRound = 9, phase = "combat",
                triggers = new[] { "combat_setup_complete" }, eventKinds = new[] { "board_snapshot" } } } }));
        var prepared = battle with { Trigger = "combat_setup_complete" };
        Require(battleStarts.Allows(Event("board_snapshot", 3, prepared) with { Phase = "combat" })
            && battleStarts.Allows(Event("board_snapshot", 9, prepared) with { Phase = "combat" }), "Animal battle-start range dropped inclusive boundary proof.");
        Require(!battleStarts.Allows(Event("board_snapshot", 2, prepared) with { Phase = "combat" })
            && !battleStarts.Allows(Event("board_snapshot", 10, prepared) with { Phase = "combat" })
            && !battleStarts.Allows(Event("board_snapshot", 3, prepared))
            && !battleStarts.Allows(Event("board_snapshot", 3, battle) with { Phase = "combat" })
            && !battleStarts.Allows(Event("recruitment_snapshot", 3, frame)), "Animal scope admitted an unrelated round, phase, trigger, hand or shop snapshot.");
        var peacock = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal",
            subscriptions = new[] { new { gameRound = 4, phase = "combat", triggers = new[] { "combat_setup_complete" }, eventKinds = new[] { "board_snapshot" } } } }));
        Require(peacock.Allows(Event("board_snapshot", 4, prepared) with { Phase = "combat" })
            && !peacock.Allows(Event("board_snapshot", 5, prepared) with { Phase = "combat" }), "Peacock captured a non-declared board round.");
        var goshawk = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal",
            subscriptions = new[] { new { fromGameRound = 1, throughGameRound = 100, phase = "recruit",
                selectionOrigins = new[] { "active_dark_gift" }, eventKinds = new[] { "selection_snapshot", "selection_picked", "dark_gift_opportunity" } } } }));
        Require(goshawk.Allows(Event("selection_picked", 4, new { playerId = 1, origin = new { kind = "active_dark_gift" } }))
            && goshawk.Allows(Event("dark_gift_opportunity", 4, new DarkGiftOpportunity(1, 50, 3, 0, "fixture"))), "Goshawk lost active gift choice or opportunity proof.");
        Require(!goshawk.Allows(Event("selection_picked", 4, new { playerId = 1, origin = new { kind = "hero_power" } }))
            && !goshawk.Allows(Event("selection_snapshot", 4, new { playerId = 1 }))
            && !goshawk.Allows(Event("selection_picked", 0, new { origin = new { kind = "active_dark_gift" } }) with { Phase = "hero_selection" }),
            "Goshawk subscribed to unrelated discover, unknown source or hero selection.");
        using var malformedScope = JsonDocument.Parse("{\"schemaVersion\":1,\"mode\":\"formal\",\"subscriptions\":[{\"fromGameRound\":3,\"throughGameRound\":2,\"eventKinds\":[\"board_snapshot\"]},{\"gameRound\":\"3\",\"eventKinds\":[\"board_snapshot\"]},{\"gameRound\":3,\"phase\":123,\"eventKinds\":[\"board_snapshot\"]}]}");
        Require(!SemanticCapturePlan.Parse(malformedScope.RootElement).Allows(Event("board_snapshot", 3, prepared) with { Phase = "combat" }), "Malformed animal scope broadened capture.");
        return Task.CompletedTask;
    }

    public static Task Identity()
    {
        using var f = new Fixture(); string path = f.PowerFile(Prefix);
        var options = f.Options with { FixtureInput = path }; using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options);
        ReadAll(collector, store, path, f.Directory); Drain(store);
        var now = DateTimeOffset.UtcNow;
        var observation = new IdentityObservation("同名#1111", new("18446744073709551600", "9007199254740993"), "current-game",
            [new(1, "同名#1111", new("18446744073709551600", "9007199254740993"), "TB_BaconShop_HERO_01")], "windows_hearthmirror_bridge", now);
        Require(!collector.ObserveFreshIdentity(observation with { ObservedAt = now.AddSeconds(-6) }, now), "Stale identity bound.");
        Require(!collector.ObserveFreshIdentity(observation with { Players = [new(1, "同名#1111", new("1", "77"), null)] }, now), "Display name falsely became an identity key.");
        Require(collector.ObserveFreshIdentity(observation, now), "Exact current player/account anchor did not bind identity.");
        Require(!collector.ObserveFreshIdentity(observation with { GameUuid = "other-game", ObservedAt = now.AddMilliseconds(1) }, now), "Another game's UUID overwrote the current game.");
        Require(Drain(store).Any(e => Kind(e) == "identity_observed"), "Verified identity not durable.");
        return Task.CompletedTask;
    }

    public static Task Atomic()
    {
        using var f = new Fixture(); using var store = new SpoolStore(f.Options);
        var state = store.OpenSemanticSource("fixture", "power-log", "fixture", EmptyHash, 0, false);
        var input = new LogInput("CREATE_GAME", state.Epoch, 0, DateTimeOffset.UtcNow);
        var game = new CollectorEvent("immutable", 0, "game_started", "session", null, "unknown", input.ObservedAt, null, state.Epoch, 0, false, new { identityPending = true });
        store.CommitSemantic(state, state with { Offset = 1 }, [new("log", JsonSerializer.Serialize(input, AgentJson.Options))], [game]);
        int pending = store.PendingSemantic().Count; int journal = store.SemanticJournal().Length;
        try { store.CommitSemantic(state, state with { Offset = 2 }, [new("log", "uncommitted")], [game with { EventId = "rollback" }]); throw new Exception("Stale cursor unexpectedly committed."); }
        catch (InvalidOperationException) { }
        Require(store.SemanticSources().Single().Offset == 1 && store.PendingSemantic().Count == pending && store.SemanticJournal().Length == journal, "Stale update partially committed cursor/events/journal.");
        return Task.CompletedTask;
    }

    public static Task OffsetMigration()
    {
        using var f = new Fixture();
        const long unsafeOffset = 639277210914115300L;
        var eventJson = AgentJson.Element(new { eventId = "legacy-event", sequence = 1, kind = "coverage_gap", sessionId = "session", gameRound = 1,
            phase = "recruit", observedAt = DateTimeOffset.UtcNow, logTime = (DateTimeOffset?)null, sourceId = "legacy", offset = unsafeOffset,
            historical = false, data = new { reason = "legacy" } });
        var observation = AgentJson.Element(new { observationId = "event_legacy", controlSeq = "1", schemaVersion = 1, providerVersion = "local-semantic/1",
            observedAt = DateTimeOffset.UtcNow, relatedSourceWatermarks = Array.Empty<object>(), kind = "game_event", payload = new { schemaVersion = 1, @event = eventJson } });
        using (var setup = new SpoolStore(f.Options)) { }
        using (var db = new SqliteConnection($"Data Source={Path.Combine(f.Directory, "spool", "spool.db")};Pooling=False"))
        {
            db.Open(); using var command = db.CreateCommand(); command.CommandText = "INSERT INTO observations(observation_id,seq,metadata,attempts,next_attempt) VALUES($i,1,$m,7,$n)";
            command.Parameters.AddWithValue("$i", "event_legacy"); command.Parameters.AddWithValue("$m", observation.GetRawText()); command.Parameters.AddWithValue("$n", DateTimeOffset.UtcNow.AddMinutes(5).ToString("O")); command.ExecuteNonQuery();
        }
        using var reopened = new SpoolStore(f.Options);
        var queued = reopened.NextSemanticObservation() ?? throw new Exception("Migrated semantic observation missing.");
        var offset = queued.Metadata.Payload.GetProperty("event").GetProperty("offset");
        Require(offset.ValueKind == JsonValueKind.String && offset.GetString() == unsafeOffset.ToString(CultureInfo.InvariantCulture), "Unsafe event offset migrated to a canonical decimal string.");
        Require(queued.Attempts == 0 && queued.NextAttempt <= DateTimeOffset.UtcNow, "Migrated semantic observation is immediately retryable.");
        return Task.CompletedTask;
    }
}
