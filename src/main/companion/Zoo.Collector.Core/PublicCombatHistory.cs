namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private readonly Dictionary<int, string> publicHistorySignatures = [];

    private void ObservePublicCombatHistory(IdentityObservation observation)
    {
        if (observation.Source != "hsmod_presence_bridge" || observation.IsSpectating != false
            || spectating == true || sessionId == null || string.IsNullOrEmpty(sessionGameUuid)
            || observation.GameUuid != sessionGameUuid || localPlayer is not int local
            || observation.Account is not { Lo: not "0" } account
            || !observation.Players.Any(p => p.PlayerId == local && p.Account == account)
            || observation.CombatHistory is not { Count: > 0 and <= 32 } history) return;
        var identities = observation.Players.Where(p => p.PlayerId is > 0).Select(p => p.PlayerId!.Value).ToHashSet();
        // Validate before deriving the witness's death cutoff. A malformed or
        // unsupported row must not suppress otherwise valid solo observations.
        var valid = history.Where(entry => entry is not null && entry.Mode == "solo" && entry.Round is >= 1 and <= 100
            && entry.Players is { Count: >= 2 and <= 8 }
            && entry.Players.All(p => p is not null && identities.Contains(p.PlayerId)
                && p.OpponentPlayerId is >= 0 and <= 100 && p.DamageTaken is >= 0 and <= 1000000
                && (!p.DiedThisRound || p.Dead))
            && entry.Players.Select(p => p.PlayerId).Distinct().Count() == entry.Players.Count)
            .GroupBy(entry => entry.Round).Where(group => group.Count() == 1).Select(group => group.Single()).ToArray();
        var lastRound = Math.Min(round, valid.Where(r => r.Players.Any(p => p.PlayerId == local && p.DiedThisRound && p.Dead))
            .Select(r => r.Round).DefaultIfEmpty(round).Min());
        foreach (var entry in valid.OrderBy(r => r.Round))
        {
            if (entry.Round > lastRound) continue;
            var players = entry.Players.OrderBy(p => p.PlayerId).ToArray();
            var signature = CollectorJson.Serialize(players);
            if (publicHistorySignatures.GetValueOrDefault(entry.Round) == signature) continue;
            publicHistorySignatures[entry.Round] = signature;
            Emit("public_combat_history", new { entry.Round, entry.Mode, Players = players,
                Evidence = "game_round_history", GameUuid = sessionGameUuid }, entry.Round, "combat");
        }
    }
}
