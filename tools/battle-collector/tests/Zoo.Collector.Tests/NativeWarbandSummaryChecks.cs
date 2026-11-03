using System.Text.Json;
using Zoo.Collector.Core;

internal static class NativeWarbandSummaryChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        private readonly bool declaredLocal;
        public Fixture(bool knownGame = true, bool declaredLocal = true)
        {
            this.declaredLocal = declaredLocal;
            Engine = new(Sink); Start();
            if (knownGame) Engine.ObserveIdentity(Observation());
            Sink.Events.Clear();
        }
        public void Start()
        {
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            if (declaredLocal)
            {
                Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); Feed("tag=HERO_ENTITY value=10");
            }
            Feed("Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=2]"); Feed("tag=HERO_ENTITY value=20");
            foreach (int id in new[] { 1, 2 })
            {
                Feed($"FULL_ENTITY - Creating ID={id * 10} CardID=HERO_TEST_{id}");
                foreach (var tag in new[] { "CARDTYPE value=HERO", $"PLAYER_ID value={id}", $"CONTROLLER value={id}",
                    "ZONE value=PLAY", "HEALTH value=30", "DAMAGE value=0" }) Feed("tag=" + tag);
            }
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6");
        }
        public void Feed(string text, bool historical = false) => Engine.Feed(new(
            "D 12:00:00.0000000 GameState.DebugPrintPower() - " + text, "native-warband-fixture", ++offset,
            DateTimeOffset.UtcNow, Historical: historical));
        public CollectorEvent[] Summaries => Sink.Events.Where(e => e.Kind == "native_warband_summary").ToArray();
    }
    private static IdentityObservation Observation(params NativeWarbandSummary[] summaries) => new("本人#1000", new("1", "1"), "native-current-game",
        [new(1, "本人#1000", new("1", "1"), null), new(2, "对手#2000", new("1", "2"), null)],
        "windows_hearthmirror_bridge", DateTimeOffset.UtcNow, IsSpectating: false, WarbandSummaries: summaries);
    private static NativeWarbandSummary Summary(int id = 1, params NativeWarbandRaceCount[] races) => new(id, races);
    private static JsonElement Data(CollectorEvent value) => JsonSerializer.SerializeToElement(value.Data, CollectorJson.Options);
    private static void Require(bool value, string reason) { if (!value) throw new Exception(reason); }

    public static void Register(Action<string, Action> run)
    {
        run("原生战团外部JSON可选字段向后兼容且保留原始raceId与空Map", () =>
        {
            var original = Observation(Summary(1, new NativeWarbandRaceCount(26, 1), new NativeWarbandRaceCount(17, 2), new NativeWarbandRaceCount(20, 2)), Summary(2));
            var decoded = JsonSerializer.Deserialize<IdentityObservation>(CollectorJson.Serialize(original), CollectorJson.Options)!;
            Require(decoded.WarbandSummaries is { Count: 2 } && decoded.WarbandSummaries[1].Races.Count == 0,
                "Empty cache changed meaning in the protocol.");
            var legacy = JsonSerializer.Deserialize<IdentityObservation>(CollectorJson.Serialize(original with { WarbandSummaries = null }), CollectorJson.Options)!;
            Require(legacy.WarbandSummaries is null && legacy.Account == original.Account, "Old bridge protocol broke.");
            var f = new Fixture(); f.Engine.ObserveIdentity(decoded);
            Require(f.Summaries.Length == 1 && Data(f.Summaries[0]).GetProperty("players").GetArrayLength() == 2, "Optional JSON summaries did not reach event.");
        });
        run("原生摘要独立发变化事件，observedAt与回合仅表示观测上下文", () =>
        {
            var f = new Fixture(); var at = DateTimeOffset.Parse("2026-11-03T08:00:00Z");
            f.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 0), new NativeWarbandRaceCount(26, 7)), Summary(2)) with { ObservedAt = at });
            var value = f.Summaries.Single(); var payload = Data(value);
            Require(value.ObservedAt == at && value.GameRound == 3 && value.Phase == "combat", "Read observation context lost.");
            Require(payload.GetProperty("gameUuid").GetString() == "native-current-game"
                && payload.GetProperty("evidence").GetString() == "client_native_race_counts"
                && payload.GetProperty("quality").GetString() == "supplementary"
                && payload.GetProperty("roundAssociation").GetString() == "unknown"
                && !payload.GetProperty("autoAdjudication").GetBoolean(), "Unknown native source round was asserted.");
            var players = payload.GetProperty("players");
            Require(players[0].GetProperty("races")[0].GetProperty("count").GetInt32() == 0
                && players[1].GetProperty("races").GetArrayLength() == 0 && !players[1].TryGetProperty("tribe", out _)
                && !players[0].TryGetProperty("minionCount", out _), "Unknown/zero raw maps became invented facts.");
            Require(!f.Sink.Events.Any(e => e.Kind is "public_combat_history" or "public_combat_memory" or "combat_result"),
                "Native race counts created combat history or adjudication.");
            Require(f.Sink.Events.Where(e => e.Kind == "identity_observed").All(e => !Data(e).TryGetProperty("warbandSummaries", out _)),
                "Identity heartbeat duplicated optional native payload.");
        });
        run("原生摘要排序去重、只发变化并允许从摘要变为空未知", () =>
        {
            var f = new Fixture(); var a = Summary(1, new NativeWarbandRaceCount(20, 2), new NativeWarbandRaceCount(17, 2), new NativeWarbandRaceCount(26, 1)); var b = Summary(2);
            f.Engine.ObserveIdentity(Observation(a, b));
            f.Engine.ObserveIdentity(Observation(b, a with { Races = a.Races.Reverse().ToArray() }));
            Require(f.Summaries.Length == 1, "Reordered native data retransmitted.");
            f.Engine.ObserveIdentity(Observation(a, b with { Races = [new NativeWarbandRaceCount(20, 7)] }));
            var changed = Data(f.Summaries[1]).GetProperty("players");
            Require(changed.GetArrayLength() == 1 && changed[0].GetProperty("playerId").GetInt32() == 2, "Unchanged player resent.");
            f.Engine.ObserveIdentity(Observation(Summary(1), b with { Races = [new NativeWarbandRaceCount(20, 7)] }));
            Require(Data(f.Summaries[2]).GetProperty("players")[0].GetProperty("races").GetArrayLength() == 0, "Observed empty cache did not clear former value.");
        });
        run("原生摘要首读只建UUID，缺本机日志账号锚点不发", () =>
        {
            var first = new Fixture(knownGame: false); first.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1))));
            Require(first.Summaries.Length == 0 && first.Engine.GetStatus().GameUuid == "native-current-game", "First observation self-established source game.");
            first.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1))));
            Require(first.Summaries.Length == 1, "Later confirmed same game was blocked.");
            var noLog = new Fixture(declaredLocal: false); noLog.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1))));
            Require(noLog.Summaries.Length == 0, "Memory-only account manufactured local log anchor.");
        });
        run("原生摘要拒绝伪来源、观战、错局与精确账号/玩家映射冲突", () =>
        {
            Func<IdentityObservation, IdentityObservation>[] invalid = [
                p => p with { Source = "fixture" }, p => p with { IsSpectating = true }, p => p with { IsSpectating = null },
                p => p with { GameUuid = null }, p => p with { GameUuid = "other-game" }, p => p with { Account = null },
                p => p with { Account = new("1", "0") }, p => p with { Account = new("2", "1") },
                p => p with { Players = [p.Players[1]] }, p => p with { Players = [p.Players[0], p.Players[0]] },
                p => p with { Players = [p.Players[0], p.Players[1] with { Account = new("2", "2") }] },
                p => p with { Players = [p.Players[0], p.Players[1] with { PlayerId = 7 }] }
            ];
            foreach (var change in invalid)
            {
                var f = new Fixture(); f.Engine.ObserveIdentity(change(Observation(Summary(1, new NativeWarbandRaceCount(17, 1)))));
                Require(f.Summaries.Length == 0, "Unbound native data passed.");
            }
        });
        run("其余玩家无Power声明时可用桥原始账号映射补充，缺声明不得猜名字", () =>
        {
            var f = new Fixture(); var observation = Observation(Summary(7, new NativeWarbandRaceCount(17, 3)));
            f.Engine.ObserveIdentity(observation with { Players = [.. observation.Players, new(7, null, new("9", "7"), null)] });
            Require(f.Summaries.Length == 1 && Data(f.Summaries[0]).GetProperty("players")[0].GetProperty("playerId").GetInt32() == 7,
                "Single-view native supplementation unnecessarily required other player's Power declaration.");
            foreach (var account in new AccountKey[] { new("bad", "7"), new("9", "0"), new("9", "18446744073709551616") })
            {
                var invalid = new Fixture(); invalid.Engine.ObserveIdentity(observation with
                    { Players = [.. observation.Players, new(7, null, account, null)] });
                Require(invalid.Summaries.Length == 0, "Malformed optional raw account was accepted.");
            }
        });
        run("非法原生摘要/重复玩家/重复种族只降级可选行，不污染后续去重", () =>
        {
            var invalid = new NativeWarbandSummary[] { null!, Summary(99, new NativeWarbandRaceCount(17, 1)), Summary(1, new NativeWarbandRaceCount(-1, 1)),
                Summary(1, new NativeWarbandRaceCount(17, -1)), Summary(1, new NativeWarbandRaceCount(17, 8)), Summary(1, new NativeWarbandRaceCount(17, 1), new NativeWarbandRaceCount(17, 2)),
                new(1, null!), Summary(1, null!), new(1, Enumerable.Range(0, 33).Select(i => new NativeWarbandRaceCount(i, 1)).ToArray()) };
            foreach (var row in invalid)
            {
                var f = new Fixture(); f.Engine.ObserveIdentity(Observation(row));
                Require(f.Summaries.Length == 0, "Invalid raw row emitted.");
                f.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1))));
                Require(f.Summaries.Length == 1, "Rejected row polluted dedup.");
            }
            var duplicate = new Fixture(); duplicate.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1)), Summary(1, new NativeWarbandRaceCount(20, 1)), Summary(2)));
            Require(Data(duplicate.Summaries.Single()).GetProperty("players")[0].GetProperty("playerId").GetInt32() == 2,
                "Duplicate player chosen arbitrarily or blocked unrelated valid row.");
            var huge = new Fixture(); huge.Engine.ObserveIdentity(Observation(Enumerable.Range(0, 9).Select(i => Summary(i)).ToArray()));
            Require(huge.Summaries.Length == 0, "Oversized optional packet accepted.");
        });
        run("原生摘要历史/观战/已死亡/终局均不发，日志采集继续", () =>
        {
            var historical = new Fixture(); historical.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6", true);
            historical.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1))));
            Require(historical.Summaries.Length == 0, "Historical log received live memory.");
            var spectator = new Fixture(); spectator.Feed("Begin Spectating"); spectator.Engine.ObserveIdentity(Observation(Summary(1)));
            Require(spectator.Summaries.Length == 0, "Spectator boundary erased by later identity.");
            var dead = new Fixture(); dead.Feed("TAG_CHANGE Entity=10 tag=DAMAGE value=30"); dead.Engine.ObserveIdentity(Observation(Summary(2)));
            Require(dead.Summaries.Length == 0, "Native sample continued after proven local death.");
            dead.Engine.NotifySourceGap("test_gap", "native-warband-fixture", DateTimeOffset.UtcNow);
            dead.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=7"); dead.Engine.ObserveIdentity(Observation(Summary(2)));
            Require(dead.Summaries.Length == 0 && dead.Engine.GetStatus().Round == 4, "Death cutoff was lost or optional reader failure blocked logs.");
            var terminal = new Fixture(); terminal.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            terminal.Engine.ObserveIdentity(Observation(Summary(2)));
            Require(terminal.Summaries.Length == 0, "Terminal cached native UI received new live observation.");
        });
        run("原生种族遵循协议白名单且ALL加每具体族不超过七槽", () =>
        {
            var invalid = new[]
            {
                Summary(1, new NativeWarbandRaceCount(0, 1)), Summary(1, new NativeWarbandRaceCount(1, 1)),
                Summary(1, new NativeWarbandRaceCount(999, 1)),
                Summary(1, new NativeWarbandRaceCount(26, 4), new NativeWarbandRaceCount(17, 4)),
                Summary(1, new NativeWarbandRaceCount(26, 7), new NativeWarbandRaceCount(20, 1))
            };
            foreach (var summary in invalid)
            {
                var f = new Fixture(); f.Engine.ObserveIdentity(Observation(summary));
                Require(f.Summaries.Length == 0, "Unsupported enum or impossible ALL aggregate entered the queue.");
                f.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 5),
                    new NativeWarbandRaceCount(20, 5), new NativeWarbandRaceCount(26, 2))));
                Require(f.Summaries.Length == 1, "Dual-race counts were incorrectly summed as separate minions or failed row polluted dedup.");
            }
            var allKnown = new Fixture(); allKnown.Engine.ObserveIdentity(Observation(new NativeWarbandSummary(1,
                new[] { 11, 14, 15, 17, 18, 20, 23, 24, 26, 43, 92, 126 }.Select(id => new NativeWarbandRaceCount(id, 0)).ToArray())));
            Require(Data(allKnown.Summaries.Single()).GetProperty("players")[0].GetProperty("races").GetArrayLength() == 12,
                "Known protocol race list diverged between bridge and core.");
        });
        run("原生摘要新局清理去重与身份账号作用域", () =>
        {
            var f = new Fixture(); f.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1)))); var firstSession = f.Summaries[0].SessionId;
            f.Start(); f.Sink.Events.Clear();
            f.Engine.ObserveIdentity(Observation() with { GameUuid = "native-next-game" });
            f.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1))) with { GameUuid = "native-next-game" });
            Require(f.Summaries.Length == 1 && f.Summaries[0].SessionId != firstSession, "New game inherited prior dedup.");
            f.Engine.ObserveIdentity(Observation() with { GameUuid = "native-next-game", Account = new("9", "9") });
            f.Engine.ObserveIdentity(Observation(Summary(1, new NativeWarbandRaceCount(17, 1))) with { GameUuid = "native-next-game" });
            Require(f.Summaries.Length == 2, "Identity-account scope reset did not discard old dedup.");
        });
    }
}
