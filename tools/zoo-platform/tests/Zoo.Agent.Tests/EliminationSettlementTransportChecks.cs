using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class EliminationSettlementTransportChecks
{
    public static Task FormalContract()
    {
        var plan = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal",
            playerFields = "room-basics-v1", baseEventKinds = SemanticCapturePlan.BaseKinds }));
        var settlement = new EliminationSettlement("fixture:12:100", 12, [new(4, 7, 6, 11), new(6, 6, 7, 11)]);
        var now = DateTimeOffset.Parse("2026-10-23T00:00:00Z");
        var outcome = new CollectorEvent("settlement-event", 1, "player_outcome", "fixture", 12, "recruit", now,
            null, "source", 100, false, new PlayerOutcome(4, 104, null, true, 7, "final",
                ["complete_eight_player_settled_eliminations"], 7, settlement));
        if (!plan.Allows(outcome)) throw new Exception("Formal plan filtered settled outcome.");
        var projected = plan.Project(outcome);
        if (!JsonElement.DeepEquals(AgentJson.Element(projected.Data).GetProperty("settlement"), AgentJson.Element(settlement)))
            throw new Exception("Room basics changed settlement proof.");
        var observation = new Observation("event_" + projected.EventId, "1", 1, "fixture/1", now, [], "game_event",
            AgentJson.Element(new { schemaVersion = 1, @event = projected }));
        if (!CompactEventWire.TryEncode([new(1, observation, 0, now)], out var wire)) throw new Exception("Compact transport rejected settlement.");
        var extension = wire.GetProperty("e")[0][8].GetProperty("_settlement");
        // Unknown names are escaped by the stable v1 extension contract.
        if (!extension.GetRawText().Contains("\"_previousRank\":6", StringComparison.Ordinal)
            || !extension.GetRawText().Contains("\"_eliminationRound\":11", StringComparison.Ordinal))
            throw new Exception("Compact event lost original rank/death round.");
        var players = Enumerable.Range(1, 8).Select(p => new PlayerSnapshot(p, null, null, p + 100, "HERO", p >= 6 ? -1 : 30,
            0, p, 4)).ToArray();
        var snapshot = outcome with { Kind = "player_snapshot", Data = new PlayerStateFrame("elimination_settlement", players, null, "observed") };
        if (!plan.Allows(snapshot) || AgentJson.Element(plan.Project(snapshot).Data).GetProperty("players").GetArrayLength() != 8)
            throw new Exception("Formal plan omitted complete settlement boundary.");
        return Task.CompletedTask;
    }
}
