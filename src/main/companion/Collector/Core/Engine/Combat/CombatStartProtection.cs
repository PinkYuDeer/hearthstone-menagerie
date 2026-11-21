namespace Zoo.Collector.Core;

// combat_start_protection: life, armor, damage cap, immunity and Ice Block of every player as combat begins.
public sealed partial class CollectorEngine
{
    private static readonly HashSet<string> IceBlockCards = new(StringComparer.Ordinal)
        { "EX1_295", "TB_Bacon_Secrets_12", "VAN_EX1_295" };
    private void CaptureCombatStartProtection(string trigger)
    {
        if (!active || !combatOpen) return;
        entities.TryGetValue(gameId, out var game);
        var players = HistoryPlayers().Select(player =>
        {
            var declared = entities.Values.FirstOrDefault(e => RealPlayerEntity(e) && e.PlayerId == player.PlayerId);
            var hero = player.HeroEntityId is int heroId ? entities.GetValueOrDefault(heroId) : null;
            var capSources = new[] { declared, hero, game };
            var cap = capSources.FirstOrDefault(e => e?.Number("BACON_COMBAT_DAMAGE_CAP") != null);
            var enabled = capSources.FirstOrDefault(e => ExplicitBoolean(e, "BACON_COMBAT_DAMAGE_CAP_ENABLED") != null);
            var iceBlocks = entities.Values.Where(e => (IceBlockCards.Contains(e.CardId ?? "") || iceBlockSecretOwners.ContainsKey(e.Id))
                && e.Tag("ZONE") is "SECRET" or "7" && iceBlockSecretOwners.GetValueOrDefault(e.Id, Owner(e) ?? 0) == player.PlayerId
                && !consumedIceBlockEntities.Contains(e.Id)
                && (!iceBlockObservationGap || freshIceBlockEntities.Contains(e.Id))
                && e.Tag("TRANSIENT_ENTITY") != "1").OrderBy(e => e.Id).Select(e => e.Id).ToArray();
            var evidence = new List<string>();
            if (hero?.Number("HEALTH") != null) evidence.Add("persistent_hero_life_observation");
            if (cap != null) evidence.Add("entity:" + cap.Id + ":BACON_COMBAT_DAMAGE_CAP");
            if (enabled != null) evidence.Add("entity:" + enabled.Id + ":BACON_COMBAT_DAMAGE_CAP_ENABLED");
            if (ExplicitBoolean(hero, "IMMUNE") != null) evidence.Add("entity:" + hero!.Id + ":IMMUNE");
            var iceBlock = IceBlockState(player, iceBlocks, evidence);
            return new CombatStartPlayerProtection(player.PlayerId, player.HeroEntityId, player.Health, player.Armor,
                cap?.Number("BACON_COMBAT_DAMAGE_CAP"), ExplicitBoolean(enabled, "BACON_COMBAT_DAMAGE_CAP_ENABLED"),
                ExplicitBoolean(hero, "IMMUNE"), iceBlock, iceBlocks, evidence, player.TavernTier);
        }).ToArray();
        Emit(EventKinds.CombatStartProtection, new CombatStartProtection(round, trigger,
            coverageGap ? "coverage_gap" : trigger == "combat_setup_complete" ? "observed_setup_boundary" : "observed_phase_boundary", players));
    }
}
