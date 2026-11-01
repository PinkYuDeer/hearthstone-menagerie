namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    // A draftable HERO tag also appears on combat copies and leaderboard heroes.
    // Only an actual pre-round choice packet can supply candidate membership.
    private bool BattlegroundsHeroSelectionContext => active && round == 0 && rawTurn == 0 && !combatOpen
        && entities.GetValueOrDefault(gameId)?.Tag("BACON_BARTENDER_CARD_ID") is { } bartender
        && bartender is not "0" and not "";

    private void ObserveHeroSelectionPhase(Entity entity, string tag, string value)
    {
        if (entity.Id != gameId || tag != "BACON_BARTENDER_CARD_ID" || value is "0" or ""
            || !BattlegroundsHeroSelectionContext) return;
        EnterHeroSelectionPhase("battlegrounds_game_definition");
    }

    private void EnterHeroSelectionPhase(string evidence)
    {
        if (!BattlegroundsHeroSelectionContext || phase != "unknown") return;
        phase = "hero_selection";
        Emit("round_changed", new { turn = 0, round = 0, phase, evidence });
    }

    private static bool HeroSelectionHandReference(EntitySnapshot entity, bool allowUnknownType) =>
        entity.Zone is "HAND" or "3" && (entity.CardType is "HERO" or "3"
            || allowUnknownType && entity.CardType == null);

    private static EntitySnapshot HeroSelectionLock(EntitySnapshot snapshot)
    {
        // Client GAME_TAG 3877 is BACON_LOCKED_MULLIGAN_HERO. Its mulligan
        // actor and input handling use HasTag (> 0). An absent tag is zero
        // only after a complete definition, never for a CHOICES reference.
        // BACON_UNLOCK_MULLIGAN_HERO_ENABLED enables a reroll button and is
        // not an entitlement flag, so it cannot unlock these candidates.
        var values = new List<bool>();
        foreach (var key in new[] { "BACON_LOCKED_MULLIGAN_HERO", "3877" })
            if (snapshot.Tags.TryGetValue(key, out var raw))
            {
                if (!int.TryParse(raw, out var number) || number < 0)
                    return snapshot with { HeroSelectionLocked = null };
                values.Add(number > 0);
            }
        return snapshot with { HeroSelectionLocked = values.Distinct().Count() > 1 ? null
            : values.Count > 0 ? values[0] : snapshot.DefinitionComplete == true ? false : null };
    }

    private static void RefreshHeroSelectionLocks(SelectionState state)
    {
        if (!state.HeroSelection) return;
        foreach (var list in new[] { state.Candidates, state.Selected })
            for (var index = 0; index < list.Count; index++) list[index] = HeroSelectionLock(list[index]);
    }

    private void ClassifyHeroSelection(SelectionState state)
    {
        if (state.HeroSelection || state.Round != 0 || !BattlegroundsHeroSelectionContext) return;
        var offered = state.ChoiceType == "MULLIGAN" && state.Source?.EntityId == gameId
            && state.Candidates.All(e => HeroSelectionHandReference(e, allowUnknownType: true));
        // If collection started after the offer, an explicit selected packet may
        // still confirm the chosen hero. Its absent candidates stay absent.
        var confirmedWithoutOffer = state.ChosenPacket && state.ChoiceType == null && state.Candidates.Count == 0
            && state.Selected.Count > 0 && state.Selected.All(e => HeroSelectionHandReference(e, allowUnknownType: false));
        if (!offered && !confirmedWithoutOffer) return;
        state.HeroSelection = true;
        state.Phase = "hero_selection";
        state.Origin = null; state.Opportunity = null;
        EnterHeroSelectionPhase("gamestate_hero_selection_packet");
    }

    private bool RefreshHeroSelectionCandidates(SelectionState state)
    {
        if (!state.HeroSelection || state.ChosenPacket || state.Selected.Count > 0 || !BattlegroundsHeroSelectionContext) return false;
        var changed = false;
        for (var index = 0; index < state.Candidates.Count; index++)
        {
            var old = state.Candidates[index];
            if (!entities.TryGetValue(old.EntityId, out var entity) || !entity.DefinitionComplete || !entity.Hero
                || entity.Tag("ZONE") is not "HAND" and not "3" || entity.Number("CONTROLLER") != old.Controller) continue;
            var updated = HeroSelectionLock(Snapshot(entity) with { Name = CardNameCatalog.Resolve(entity.CardId) ?? Snapshot(entity).Name });
            if (CollectorJson.Serialize(old) == CollectorJson.Serialize(updated)) continue;
            state.Candidates[index] = updated;
            changed = true;
        }
        if (changed) state.HeroCandidatesRefreshed = true;
        return changed;
    }

    private void CaptureCurrentHeroSelectionObservation()
    {
        if (!BattlegroundsHeroSelectionContext || phase != "hero_selection") return;
        if (selectionPacket is { } pending) ClassifyHeroSelection(pending);
        foreach (var state in selections.Values.Where(s => s.HeroSelection).OrderByDescending(s => s.Id)
            .GroupBy(s => s.PlayerId).Select(group => group.First()))
        {
            RefreshHeroSelectionCandidates(state);
            state.LastOfferedSignature = null; state.LastChosenSignature = null;
            PublishSelectionPacket(state);
        }
    }
}
