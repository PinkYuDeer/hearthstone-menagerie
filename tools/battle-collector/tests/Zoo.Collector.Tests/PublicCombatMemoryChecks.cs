using System.Text.Json;
using Zoo.Collector.Core;

internal static class PublicCombatMemoryChecks
{
    // Acceptance checklist:
    // [x] Separate supplementary event with nullable fields and directed entries.
    // [x] Independent local log account, known UUID, live nonspectator scope.
    // [x] Changed entries only; corrected entries and fresh games remain distinct.
    // [x] List ordinals and IsDefeated never create rounds, outcomes or death facts.
    // [x] Proven log death bounds new observations; malformed rows stay optional.
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private readonly bool declaredLocal;
        private long offset;
        public Fixture(bool knownGame, bool declaredLocal)
        {
            this.declaredLocal = declaredLocal;
            Engine = new(Sink);
            Start();
            if (knownGame) Engine.ObserveIdentity(Observe() with { CombatCache = null });
            Sink.Events.Clear();
        }
        public void Start()
        {
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            if (declaredLocal)
            {
                Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
                Feed("tag=HERO_ENTITY value=10");
            }
            Feed("Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=2]");
            Feed("tag=HERO_ENTITY value=20");
            foreach (int id in new[] { 1, 2 })
            {
                Feed($"FULL_ENTITY - Creating ID={id * 10} CardID=HERO_TEST_{id}");
                foreach (var tag in new[] { "CARDTYPE value=HERO", $"PLAYER_ID value={id}", $"CONTROLLER value={id}",
                    "ZONE value=PLAY", "HEALTH value=30", "DAMAGE value=0" }) Feed("tag=" + tag);
            }
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6");
        }
        public void Feed(string body, bool historical = false) => Engine.Feed(new(
            "D 12:00:00.0000000 GameState.DebugPrintPower() - " + body, "memory-fixture", ++offset,
            DateTimeOffset.UtcNow, Historical: historical));
        public CollectorEvent[] Memory => Sink.Events.Where(e => e.Kind == "public_combat_memory").ToArray();
    }
    private static Fixture New(bool knownGame = true, bool declaredLocal = true) => new(knownGame, declaredLocal);
    private static IdentityObservation Observe(params MemoryCombatCacheEntry[] entries) => new("本人#1000", new("1", "1"), "current-game",
        [new(1, "本人#1000", new("1", "1"), null), new(2, "对手#2000", new("1", "2"), null)],
        "windows_hearthmirror_bridge", DateTimeOffset.UtcNow, IsSpectating: false, CombatCache: entries);
    private static MemoryCombatCacheEntry Entry(int ordinal = 0, int? damage = 3, bool? defeated = null)
        => new(1, 2, ordinal, damage, null, defeated);
    private static JsonElement Data(CollectorEvent value) => JsonSerializer.SerializeToElement(value.Data, CollectorJson.Options);
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    public static void Register(Action<string, Action> run)
    {
        run("外部身份 JSON 的缓存字段向后兼容且缺省可选数据保持未知", () =>
        {
            var original = Observe(Entry()) with { CombatCache = [new(1, 2, 0, null, null, null)] };
            var decoded = JsonSerializer.Deserialize<IdentityObservation>(CollectorJson.Serialize(original), CollectorJson.Options)!;
            Require(decoded.Source == "windows_hearthmirror_bridge" && decoded.CombatCache is { Count: 1 }
                && decoded.CombatCache[0] is { Damage: null, DamageTarget: null, IsDefeated: null }, "Optional bridge cache did not parse.");
            var legacy = JsonSerializer.Deserialize<IdentityObservation>(CollectorJson.Serialize(original with { CombatCache = null }), CollectorJson.Options)!;
            Require(legacy.CombatCache is null && legacy.Account == original.Account, "Legacy identity protocol lost compatibility.");
            var f = New(); f.Engine.ObserveIdentity(decoded);
            Require(Data(f.Memory.Single()).GetProperty("entries")[0].GetProperty("isDefeated").ValueKind == JsonValueKind.Null,
                "Missing defeat evidence became a default false or death.");
        });
        run("内存战斗缓存独立保留有向条目、未知值与未核实回合标记", () =>
        {
            var f = New();
            f.Engine.ObserveIdentity(Observe(Entry(31, null, true), new(2, 1, 0, 0, 100000, false)));
            var value = f.Memory.Single(); var data = Data(value);
            Require(value.GameRound == 3 && value.Phase == "combat", "Wrapper lost the observation round/phase.");
            Require(data.GetProperty("evidence").GetString() == "client_public_combat_cache"
                && data.GetProperty("quality").GetString() == "supplementary"
                && data.GetProperty("roundAssociation").GetString() == "list_ordinal_unverified"
                && data.GetProperty("gameBinding").GetString() == "observed_current_game"
                && !data.GetProperty("autoAdjudication").GetBoolean(), "Supplementary provenance was lost.");
            var entry = data.GetProperty("entries")[0];
            Require(entry.GetProperty("damage").ValueKind == JsonValueKind.Null
                && entry.GetProperty("damageTarget").ValueKind == JsonValueKind.Null
                && entry.GetProperty("isDefeated").GetBoolean() && entry.GetProperty("listOrdinal").GetInt32() == 31
                && !entry.TryGetProperty("round", out _) && !entry.TryGetProperty("dead", out _), "Unknowns or ordinals became adjudicated facts.");
            Require(data.GetProperty("entries").GetArrayLength() == 2, "Directed owner rows were collapsed.");
            Require(!f.Sink.Events.Any(e => e.Kind is "public_combat_history" or "player_outcome" or "combat_result" or "game_ended"),
                "IsDefeated supplied an outcome, death or automatic game ending.");
            Require(f.Sink.Events.Where(e => e.Kind == "identity_observed").All(e => !Data(e).TryGetProperty("combatCache", out _)),
                "Identity heartbeat copied the cache.");
        });
        run("内存缓存只发送变化条目、重排去重且修正独立保留", () =>
        {
            var f = New(); var first = Entry(); var second = Entry(1, null);
            f.Engine.ObserveIdentity(Observe(first, second));
            f.Engine.ObserveIdentity(Observe(second, first));
            Require(f.Memory.Length == 1, "Repeated or reordered cache retransmitted.");
            f.Engine.ObserveIdentity(Observe(first, second with { Damage = 9, IsDefeated = false }));
            var changed = Data(f.Memory[1]).GetProperty("entries");
            Require(changed.GetArrayLength() == 1 && changed[0].GetProperty("damage").GetInt32() == 9,
                "Correction resent unchanged entries or lost the optional field.");
        });
        run("内存缓存须有先前已知同局 UUID，首读只建立普通身份", () =>
        {
            var f = New(knownGame: false);
            f.Engine.ObserveIdentity(Observe(Entry()));
            Require(f.Memory.Length == 0 && f.Engine.GetStatus().GameUuid == "current-game", "Cache emitted while bootstrapping its UUID.");
            f.Engine.ObserveIdentity(Observe(Entry()));
            Require(f.Memory.Length == 1, "A later same-game poll never became eligible.");
        });
        run("内存缓存拒绝未知身份、伪来源、观战、错误 UUID 与缺失日志账号", () =>
        {
            Func<IdentityObservation, IdentityObservation>[] invalid = [
                p => p with { Source = "hsmod_presence_bridge" }, p => p with { Source = "fixture" },
                p => p with { IsSpectating = true }, p => p with { IsSpectating = null },
                p => p with { GameUuid = null }, p => p with { GameUuid = "other-game" },
                p => p with { Account = null }, p => p with { Account = new("1", "0") },
                p => p with { Account = new("1", "99"), Players = [new(1, "本人#1000", new("1", "99"), null), p.Players[1]] },
                p => p with { Players = [new(1, "本人#1000", new("1", "99"), null), p.Players[1]] }
            ];
            foreach (var change in invalid)
            {
                var f = New(); f.Engine.ObserveIdentity(change(Observe(Entry())));
                Require(f.Memory.Length == 0, "Untrusted cache passed identity guards.");
            }
            var missing = New(declaredLocal: false);
            missing.Engine.ObserveIdentity(Observe(Entry())); missing.Engine.ObserveIdentity(Observe(Entry()));
            Require(missing.Memory.Length == 0, "Observation-supplied local account became its own log anchor.");
        });
        run("内存缓存不跨历史日志或已观战会话发布", () =>
        {
            var old = New(); old.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6", historical: true);
            old.Engine.ObserveIdentity(Observe(Entry()));
            Require(old.Memory.Length == 0, "Live cache was applied to historical input.");
            var watched = New(); watched.Feed("Begin Spectating");
            watched.Engine.ObserveIdentity(Observe(Entry()));
            Require(watched.Memory.Length == 0, "A later false marker erased the session's spectator boundary.");
        });
        run("内存缓存空值与非法条目可选降级，不污染后续合法去重", () =>
        {
            var f = New();
            var invalid = new[] { Entry(-1), Entry(32), Entry() with { OwnerId = 99 }, Entry() with { OpponentId = 99 },
                Entry() with { OpponentId = 1 }, Entry() with { Damage = -1 }, Entry() with { Damage = 1000001 }, null! };
            f.Engine.ObserveIdentity(Observe(invalid));
            Require(f.Memory.Length == 0, "Malformed cache entry was published.");
            f.Engine.ObserveIdentity(Observe(null!, Entry(1)));
            Require(f.Memory.Length == 1, "Malformed optional row blocked a valid entry.");
            f.Engine.ObserveIdentity(Observe(Entry(), Entry() with { Damage = 7 }));
            Require(f.Memory.Length == 1, "Duplicate owner ordinal was arbitrarily accepted.");
            f.Engine.ObserveIdentity(Observe(Entry()));
            Require(f.Memory.Length == 2, "Rejected duplicate polluted dedup.");
            var oversized = New(); oversized.Engine.ObserveIdentity(Observe(Enumerable.Repeat(Entry(), 257).ToArray()));
            Require(oversized.Memory.Length == 0, "Unbounded cache was accepted.");
        });
        run("已由日志证明的本机死亡阻止之后观察但缓存死亡位不截断", () =>
        {
            var f = New(); f.Engine.ObserveIdentity(Observe(Entry(0, 30, true), Entry(1, 7, true)));
            Require(Data(f.Memory.Single()).GetProperty("entries").GetArrayLength() == 2, "Cache death flag became a cutoff.");
            f.Feed("TAG_CHANGE Entity=10 tag=DAMAGE value=30");
            f.Engine.ObserveIdentity(Observe(Entry(2)));
            Require(f.Memory.Length == 2, "Own death-round observation was dropped.");
            f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=7");
            f.Engine.ObserveIdentity(Observe(Entry(3)));
            Require(f.Memory.Length == 2, "Observation after proven local death was published.");
            var gap = New(); gap.Feed("TAG_CHANGE Entity=10 tag=DAMAGE value=30");
            gap.Engine.NotifySourceGap("test_gap", "memory-fixture", DateTimeOffset.UtcNow);
            gap.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=7"); gap.Engine.ObserveIdentity(Observe(Entry()));
            Require(gap.Memory.Length == 0, "A source gap erased an already proven local death cutoff.");
        });
        run("内存缓存终局仅同局迟到条目，新局独立清除去重与账号锚点", () =>
        {
            var f = New(); f.Engine.ObserveIdentity(Observe(Entry())); string? first = f.Memory[0].SessionId;
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            f.Engine.ObserveIdentity(Observe(Entry(1)));
            Require(f.Memory.Length == 2, "Same-game late terminal cache was dropped.");
            f.Engine.ObserveIdentity(Observe(Entry(2)) with { GameUuid = "other-game" });
            Require(f.Memory.Length == 2, "Terminal cache crossed the game UUID.");
            f.Start(); f.Sink.Events.Clear();
            f.Engine.ObserveIdentity(Observe() with { GameUuid = "next-game", CombatCache = null });
            f.Engine.ObserveIdentity(Observe(Entry()) with { GameUuid = "next-game" });
            Require(f.Memory.Length == 1 && f.Memory[0].SessionId != first, "Fresh game inherited previous entry dedup.");
            var unknown = New(knownGame: false); unknown.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            unknown.Engine.ObserveIdentity(Observe(Entry()));
            Require(unknown.Memory.Length == 0 && unknown.Engine.GetStatus().GameUuid is null, "Terminal cache created an unknown game UUID.");
        });
    }
}
