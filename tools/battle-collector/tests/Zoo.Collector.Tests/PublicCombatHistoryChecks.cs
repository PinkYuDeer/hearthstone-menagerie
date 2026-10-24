using System.Text.Json;
using Zoo.Collector.Core;

internal static class PublicCombatHistoryChecks
{
    // Acceptance checklist:
    // [x] Trusted current nonspectator identity and local account anchor.
    // [x] Changed-round facts; reordered/repeated history suppressed; identity payload stripped.
    // [x] Own elimination inclusive; later/future rounds excluded; terminal UUID isolation.
    // [x] Invalid/null rows and duplicate rounds rejected before deriving death cutoff.
    // [x] Fresh game clears dedup; completed unknown game cannot bootstrap its UUID.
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
        public Fixture()
        {
            Engine = new(Sink);
            Start();
            Engine.ObserveIdentity(Presence());
            Sink.Events.Clear();
        }
        public void Start()
        {
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("tag=HERO_ENTITY value=10");
            Feed("Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=2]");
            Feed("tag=HERO_ENTITY value=20");
            foreach (int player in new[] { 1, 2 })
            {
                Feed($"FULL_ENTITY - Creating ID={player * 10} CardID=HERO_TEST_{player}");
                Feed("tag=CARDTYPE value=HERO"); Feed($"tag=CONTROLLER value={player}");
                Feed($"tag=PLAYER_ID value={player}"); Feed("tag=HEALTH value=30"); Feed("tag=ZONE value=PLAY");
            }
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6");
        }
        public void Feed(string text, bool historical = false) => Engine.Feed(new(
            "D 12:00:00.0000000 GameState.DebugPrintPower() - " + text, "public-history-fixture", ++offset,
            DateTimeOffset.UtcNow, Historical: historical));
        public CollectorEvent[] History => Sink.Events.Where(e => e.Kind == "public_combat_history").ToArray();
    }
    private static IdentityObservation Presence(params PublicCombatRound[] history) => new("本人#1000", new("1", "1"), "current-game",
        [new(1, "本人#1000", new("1", "1"), null), new(2, "对手#2000", new("1", "2"), null)],
        "hsmod_presence_bridge", DateTimeOffset.UtcNow, IsSpectating: false, CombatHistory: history);
    private static PublicCombatRound Round(int round, int damage = 3, bool eliminated = false) => new(round, "solo",
        [new(1, 2, damage, eliminated, eliminated), new(2, 1, 0, false, false)]);
    private static JsonElement Data(CollectorEvent value) => JsonSerializer.SerializeToElement(value.Data, CollectorJson.Options);
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    public static void Register(Action<string, Action> run)
    {
        run("公开战斗历史只发送变化回合，重排和重复心跳不重发完整历史", () =>
        {
            var f = new Fixture(); var first = Round(1); var second = Round(2);
            f.Engine.ObserveIdentity(Presence(first, second));
            Require(f.History.Select(e => e.GameRound).SequenceEqual(new int?[] { 1, 2 }), "Initial round facts were missing or combined.");
            f.Engine.ObserveIdentity(Presence(second with { Players = second.Players.Reverse().ToArray() }, first));
            Require(f.History.Length == 2, "Unchanged full history or reordered players were retransmitted.");
            f.Engine.ObserveIdentity(Presence(first, Round(2, 5), Round(3)));
            Require(f.History.Select(e => e.GameRound).SequenceEqual(new int?[] { 1, 2, 2, 3 }), "A correction resent unchanged rounds or lost the new round.");
            var changed = f.History[2]; var data = Data(changed);
            Require(changed.Phase == "combat" && data.GetProperty("round").GetInt32() == 2
                && data.GetProperty("gameUuid").GetString() == "current-game"
                && data.GetProperty("evidence").GetString() == "game_round_history"
                && data.GetProperty("players")[0].GetProperty("damageTaken").GetInt32() == 5
                && !data.TryGetProperty("combatHistory", out _), "Compact changed-round evidence lost its scope or included the full history.");
            Require(f.Sink.Events.Where(e => e.Kind == "identity_observed").All(e => !Data(e).TryGetProperty("combatHistory", out _)),
                "Identity heartbeat copied the entire history into transport.");
        });
        run("公开历史要求同局可信非观战身份与本机账号锚点", () =>
        {
            Func<IdentityObservation, IdentityObservation>[] invalid = [
                p => p with { Source = "manual_battletag" }, p => p with { IsSpectating = true },
                p => p with { IsSpectating = null }, p => p with { GameUuid = "other-game" },
                p => p with { GameUuid = null }, p => p with { Account = null },
                p => p with { Account = new("1", "0") },
                p => p with { Players = [new(1, "本人#1000", new("1", "99"), null), p.Players[1]] }
            ];
            foreach (var alter in invalid)
            {
                var f = new Fixture(); var observation = alter(Presence(Round(1)));
                f.Engine.ObserveIdentity(observation);
                Require(f.History.Length == 0, "Untrusted, spectator or mismatching observation published history: " + CollectorJson.Serialize(observation));
            }
            var old = new Fixture(); old.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=6", historical: true);
            old.Engine.ObserveIdentity(Presence(Round(1)));
            Require(old.History.Length == 0, "A live identity supplied history while old logs were replaying.");
        });
        run("公开历史包含本人淘汰回合但排除淘汰之后和未来回合", () =>
        {
            var f = new Fixture();
            f.Engine.ObserveIdentity(Presence(Round(1), Round(2, 30, true), Round(3), Round(4)));
            Require(f.History.Select(e => e.GameRound).SequenceEqual(new int?[] { 1, 2 }), "Own elimination boundary was not inclusive or leaked later rounds.");
            Require(Data(f.History[1]).GetProperty("players")[0].GetProperty("diedThisRound").GetBoolean(), "Elimination evidence disappeared.");
        });
        run("终局迟到公开历史仍归同局且不同 UUID 无法注入", () =>
        {
            var f = new Fixture(); f.Engine.ObserveIdentity(Presence(Round(1)));
            f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE");
            Require(!f.Engine.GetStatus().Active && f.Engine.GetStatus().Phase == "complete", "Fixture did not end.");
            f.Engine.ObserveIdentity(Presence(Round(1), Round(2, 30, true)));
            Require(f.History.Select(e => e.GameRound).SequenceEqual(new int?[] { 1, 2 }), "Same-game terminal history was dropped.");
            f.Engine.ObserveIdentity(Presence(Round(3)) with { GameUuid = "old-game" });
            Require(f.History.Length == 2, "Terminal history crossed UUID boundaries.");
        });
        run("公开历史拒绝非法模式、回合、人数、重复玩家与异常数值", () =>
        {
            var valid = Round(1);
            PublicCombatRound[] invalid = [valid with { Mode = "duos" }, valid with { Round = 0 }, valid with { Round = 4 },
                valid with { Players = [] }, valid with { Players = [valid.Players[0]] },
                valid with { Players = Enumerable.Repeat(valid.Players[0], 9).ToArray() },
                valid with { Players = [valid.Players[0], valid.Players[0]] },
                valid with { Players = [valid.Players[0], new(99, 1, 0, false, false)] },
                valid with { Players = [valid.Players[0] with { DamageTaken = -1 }, valid.Players[1]] },
                valid with { Players = [valid.Players[0] with { DamageTaken = 1000001 }, valid.Players[1]] },
                valid with { Players = [valid.Players[0] with { OpponentPlayerId = -1 }, valid.Players[1]] },
                valid with { Players = [valid.Players[0] with { OpponentPlayerId = 101 }, valid.Players[1]] },
                valid with { Players = [valid.Players[0] with { DiedThisRound = true }, valid.Players[1]] }];
            foreach (var entry in invalid)
            {
                var f = new Fixture(); f.Engine.ObserveIdentity(Presence(entry));
                Require(f.History.Length == 0, "Invalid history shape was published: " + CollectorJson.Serialize(entry));
            }
            var oversized = new Fixture(); oversized.Engine.ObserveIdentity(Presence(Enumerable.Repeat(valid, 33).ToArray()));
            Require(oversized.History.Length == 0, "Unbounded history was accepted.");
        });
        run("公开历史中的空 JSON 回合或玩家安全拒绝且不丢合法回合", () =>
        {
            foreach (var invalid in new PublicCombatRound[] { null!, new(1, "solo", null!), new(1, "solo", [null!, new(2, 1, 0, false, false)]) })
            {
                var f = new Fixture(); f.Engine.ObserveIdentity(Presence(invalid, Round(2)));
                Require(f.History.Length == 1 && f.History[0].GameRound == 2, "Malformed JSON entries blocked the remaining valid history.");
            }
        });
        run("非法历史行中的死亡标记不能截断合法 solo 历史", () =>
        {
            foreach (var invalid in new[] { Round(1, 30, true) with { Mode = "duos" },
                Round(1, 30, true) with { Players = [new(1, 2, 30, true, true), new(1, 2, 30, true, true)] } })
            {
                var f = new Fixture(); f.Engine.ObserveIdentity(Presence(invalid, Round(2)));
                Require(f.History.Length == 1 && f.History[0].GameRound == 2, "An invalid row supplied the local elimination cutoff.");
            }
        });
        run("同一快照重复回合全部拒绝且不参与死亡截止", () =>
        {
            var f = new Fixture();
            f.Engine.ObserveIdentity(Presence(Round(1), Round(1, 30, true), Round(2)));
            Require(f.History.Length == 1 && f.History[0].GameRound == 2,
                "Duplicate round facts were arbitrarily accepted or supplied a death cutoff.");
            f.Engine.ObserveIdentity(Presence(Round(1), Round(2)));
            Require(f.History.Select(e => e.GameRound).SequenceEqual(new int?[] { 2, 1 }),
                "Rejected duplicates polluted dedup state and blocked the later valid round.");
        });
        run("真实新局清除公开历史去重而终局不能补建未知 UUID", () =>
        {
            var f = new Fixture(); f.Engine.ObserveIdentity(Presence(Round(1)));
            string? firstSession = f.History.Single().SessionId;
            f.Start(); f.Sink.Events.Clear();
            f.Engine.ObserveIdentity(Presence(Round(1)) with { GameUuid = "next-game" });
            Require(f.History.Length == 1 && f.History[0].SessionId != firstSession
                && Data(f.History[0]).GetProperty("gameUuid").GetString() == "next-game", "New game inherited round dedup or previous UUID.");
            f.Start(); f.Feed("TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE"); f.Sink.Events.Clear();
            f.Engine.ObserveIdentity(Presence(Round(1)));
            Require(f.History.Length == 0 && f.Engine.GetStatus().GameUuid is null, "Completed unknown game was bootstrapped by old history.");
        });
    }
}
