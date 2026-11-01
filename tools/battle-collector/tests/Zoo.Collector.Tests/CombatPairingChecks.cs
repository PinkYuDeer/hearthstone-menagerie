using Zoo.Collector.Core;

internal static class CombatPairingChecks
{
    private sealed class Sink : IEventSink
    {
        public List<CollectorEvent> Events { get; } = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    public static void Register(Action<string, Action> run)
    {
        run("同值显式下轮对手标签保留观察时点而其他同值标签不重复", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long line = 0;
            void Feed(string text) => engine.Feed(new(text, "recruit-pairing-fixture", ++line, DateTimeOffset.UnixEpoch));
            foreach (var text in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "fixtures", "live-bg-controller.powerlog")))
            {
                if (text.Contains("tag=TURN value=4")) break;
                Feed(text);
            }
            Feed("D 12:00:00.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=3");
            sink.Events.Clear();
            Feed("D 12:00:00.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=23 tag=NEXT_OPPONENT_PLAYER_ID value=4");
            var repeated = sink.Events.Single(value => value.Data is ReplayEntityDelta delta && delta.Tag == "NEXT_OPPONENT_PLAYER_ID");
            if (repeated.Phase != "recruit" || repeated.Data is not ReplayEntityDelta { PlayerId: 8, Value: "4", PreviousValue: "4" })
                throw new Exception("同值显式配对未保留真实招募期与前后值");
            sink.Events.Clear();
            Feed("D 12:00:00.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=107 tag=ARMOR value=10");
            if (sink.Events.Any(value => value.Data is ReplayEntityDelta)) throw new Exception("配对补丁误改变其他同值标签语义");
        });
        run("战斗边界预定对手与双人接替后的实际参战对手分别保留", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); long line = 0;
            void Feed(string text) => engine.Feed(new(text, "pairing-fixture", ++line, DateTimeOffset.UnixEpoch));
            foreach (var text in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "fixtures", "live-bg-controller.powerlog")))
            {
                Feed(text);
                if (text.Contains("tag=3533 value=0")) break;
            }
            Feed("D 12:00:00.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=Anonymous#0000 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=5");
            Feed("D 12:00:00.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=5");
            var pair = sink.Events.Select(e => e.Data).OfType<CombatPairing>().Single();
            var result = sink.Events.Select(e => e.Data).OfType<CombatSummary>().Last();
            if (pair is not { PlayerId: 8, OpponentPlayerId: 4, Boundary: "scheduled_at_combat_boundary" }
                || !pair.Evidence.Contains("even_turn_combat_boundary")
                || result is not { OpponentPlayerId: 5, PairingScope: "actual_participant_result" })
                throw new Exception("预定对手被同轮接替覆盖或实际对手丢失");
        });
    }
}
