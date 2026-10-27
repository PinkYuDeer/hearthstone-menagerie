namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private bool PersistentLethalTransition(Entity hero, string tag, string? previous)
    {
        if (phase is not ("combat" or "recruit") || !hero.DefinitionComplete || hero.Number("HEALTH") is not > 0
            || hero.Hp is not <= 0 || !FreshOutcomeTag(hero, "HEALTH") || !FreshOutcomeTag(hero, "DAMAGE")
            || hero.Tag("IMMUNE") == "1"
            || HistoryPlayers().FirstOrDefault(p => p.PlayerId == hero.PlayerId)?.HeroEntityId != hero.Id) return false;
        if (!int.TryParse(previous, out var old))
        {
            // A closed definition with omitted DAMAGE has zero damage. Require
            // an already published positive-life state of this exact hero;
            // an initial negative definition cannot satisfy this condition.
            if (outcomeTagsAfterGap != null || tag != "DAMAGE" || hero.PlayerId is not int player
                || !lastPlayerStates.TryGetValue(player, out var prior)
                || prior.HeroEntityId != hero.Id || prior.Health is not > 0) return false;
            old = 0;
        }
        var beforeHealth = tag == "DAMAGE" ? hero.Number("HEALTH") - old : old - (hero.Number("DAMAGE") ?? 0);
        if (beforeHealth is not > 0) return false;
        return !entities.Values.Any(e => IceBlockCards.Contains(e.CardId ?? "")
            && e.Tag("ZONE") is "SECRET" or "7" && Owner(e) == hero.PlayerId
            && !consumedIceBlockEntities.Contains(e.Id) && e.Tag("TRANSIENT_ENTITY") != "1");
    }

    // A recruit or local COMPLETE leaderboard can settle simultaneous deaths before the whole
    // game ends. Only a complete dead tail may permute already proven deaths
    // from the same round; living ranks never become final in this path.
    private void ReconcileSettledEliminations(IReadOnlyList<PlayerSnapshot> players, bool gameEnd = false)
    {
        if (!active || !(phase == "recruit" || gameEnd && phase == "combat") || players.Count != 8
            || players.Any(p => p.Health == null || p.Placement is not (>= 1 and <= 8)
                || p.HeroEntityId is not int heroId || !entities.TryGetValue(heroId, out var hero)
                || !hero.DefinitionComplete || !PersistentHistoryHero(hero)
                || !FreshOutcomeTag(hero, "HEALTH") || !FreshOutcomeTag(hero, "DAMAGE")
                || !FreshOutcomeTag(hero, "PLAYER_LEADERBOARD_PLACE"))
            || players.Select(p => p.Placement).Distinct().Count() != 8) return;
        var dead = players.Where(p => p.Health <= 0).ToArray();
        if (dead.Length is < 2 or >= 8
            || !dead.Select(p => p.Placement!.Value).Order().SequenceEqual(Enumerable.Range(9 - dead.Length, dead.Length))) return;
        var changed = players.Where(p => finalOutcomes.TryGetValue(p.PlayerId, out var prior) && prior.Placement != p.Placement).ToArray();
        if (changed.Length < 2 || changed.Any(p => p.Health > 0 || !finalOutcomes[p.PlayerId].Eliminated
                || !lethalOutcomeLines.TryGetValue(p.HeroEntityId!.Value, out var death) || !death.ProvenDeath || death.Round >= round)) return;
        foreach (var group in changed.GroupBy(p => lethalOutcomeLines[p.HeroEntityId!.Value].Round))
            if (!group.Select(p => p.Placement!.Value).Order().SequenceEqual(group.Select(p => finalOutcomes[p.PlayerId].Placement).Order())) return;
        var members = changed.OrderBy(p => p.PlayerId).Select(p => new EliminationSettlementPlayer(p.PlayerId,
            p.Placement!.Value, finalOutcomes[p.PlayerId].Placement, lethalOutcomeLines[p.HeroEntityId!.Value].Round)).ToArray();
        var settlement = new EliminationSettlement($"{sessionId}:{round}:{lines}", round, members);
        foreach (var player in changed)
        {
            var previous = finalOutcomes[player.PlayerId];
            finalOutcomes[player.PlayerId] = new(player.Placement!.Value, true,
                previous.Evidence.Concat(new[] { "complete_eight_player_settled_eliminations", gameEnd
                    ? "stable_outcome_boundary:game_end_settlement" : "stable_outcome_boundary:recruit_settlement" }).Distinct().ToArray(), settlement);
        }
        foreach (var player in changed) CapturePlayerOutcome(entities[player.HeroEntityId!.Value]);
        Emit("player_snapshot", new PlayerStateFrame("elimination_settlement", players, Perspective(), PlayerHistoryQuality(players)));
    }
}
