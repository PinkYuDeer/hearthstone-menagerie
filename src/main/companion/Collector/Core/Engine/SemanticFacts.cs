namespace Zoo.Collector.Core;

// Small observations for consumers that do not need the entity replay. Missing
// tags remain unknown; none of these records apply tournament or animal rules.
public static class EntityMetadataResolver
{
    internal static readonly string[] Tags = ["CARDRACE", "TECH_LEVEL", "COST", "INTERACTABLE_OBJECT_COST", "BACON_SELL_VALUE"];
    public static EntityMetadata? Resolve(string? cardId, IReadOnlyDictionary<string, string> tags, string? gameBuild = null)
    {
        if (string.IsNullOrEmpty(cardId)) return null;
        var evidence = Tags.Where(tags.ContainsKey).ToList();
        gameBuild = string.IsNullOrWhiteSpace(gameBuild) ? null : gameBuild.Trim();
        var source = CardMetadataCatalog.SourceFor(gameBuild);
        var definition = CardMetadataCatalog.Resolve(cardId, source.Build);
        if (definition == null && evidence.Count == 0) return null;
        var version = definition == null ? "card_unknown" : gameBuild == null ? "game_build_unverified"
            : gameBuild == source.Build ? "build_match" : "build_mismatch";
        var fallback = definition != null && version != "build_mismatch";
        int? Number(string key) => tags.TryGetValue(key, out var value) && int.TryParse(value, out var number) ? number : null;
        var hasRace = tags.TryGetValue("CARDRACE", out var observedRace);
        var race = hasRace ? observedRace : fallback ? definition!.Race : null;
        IReadOnlyList<string>? races = null;
        string? raceSource = null;
        if (hasRace)
        {
            raceSource = "log_primary_tag";
            // Raw numeric/unknown race values remain raw. Do not decode an enum
            // from another client build or append the old definition's tribes
            // when a dynamic CARDRACE observation changes the primary race.
            races = string.IsNullOrWhiteSpace(observedRace) ? null
                : observedRace is "BLANK" or "INVALID" ? []
                : new[] { observedRace! };
            if (fallback && observedRace == definition!.Race)
            {
                races = definition.Races;
                raceSource = "log_primary_tag_with_catalog_races";
                evidence.Add("catalog:races");
            }
        }
        else if (fallback)
        {
            races = definition!.Races; raceSource = "catalog";
            evidence.Add("catalog:races");
        }
        var hasTier = tags.ContainsKey("TECH_LEVEL");
        var tier = hasTier ? Number("TECH_LEVEL") : fallback ? definition!.TavernTier : null;
        var tierSource = hasTier ? "log_tag" : tier != null ? "catalog" : null;
        if (tierSource == "catalog") evidence.Add("catalog:TECH_LEVEL");
        evidence.Add("catalog:" + version);
        // Costs remain exclusively log observations. TECH_LEVEL is this card's
        // tier, never its owner's tavern level. Build match cannot prove hotfix parity.
        return new(race, tier, Number("COST"), Number("INTERACTABLE_OBJECT_COST"), Number("BACON_SELL_VALUE"),
            evidence, races, raceSource, tierSource, source.Build, source.SourceSha256,
            gameBuild, version);
    }
}

public sealed partial class CollectorEngine
{
    private static readonly HashSet<string> EconomyTags = new(StringComparer.Ordinal)
        { "RESOURCES", "RESOURCES_USED", "TEMP_RESOURCES", "MAXRESOURCES", "3148", "BACON_MAX_GOLD" };
    private static readonly HashSet<string> IceBlockCards = new(StringComparer.Ordinal)
        { "EX1_295", "TB_Bacon_Secrets_12", "VAN_EX1_295" };
    private readonly Dictionary<int, string> lastOutcomeSignatures = [];
    private sealed record FinalPlayerOutcome(int Placement, bool Eliminated, string[] Evidence, EliminationSettlement? Settlement = null);
    private readonly Dictionary<int, FinalPlayerOutcome> finalOutcomes = [];
    private readonly Dictionary<int, PlayerEliminationEvidence> confirmedEliminationEvidence = [];
    private readonly Dictionary<int, (int Round, int Hero)> recruitDeadObservations = [];
    private readonly Dictionary<int, (long Line, int Round, bool ProvenDeath, int? HealthBefore, int? HealthAfter, string Tag)> lethalOutcomeLines = [];
    private (long Line, int Depth)? eliminationRankBatchStart;
    private Dictionary<int, HashSet<string>>? outcomeTagsAfterGap;
    private void InvalidatePlayerOutcomes() { outcomeTagsAfterGap = []; lethalOutcomeLines.Clear(); recruitDeadObservations.Clear(); eliminationRankBatchStart = null; }
    private bool FreshOutcomeTag(Entity entity, string tag) => outcomeTagsAfterGap == null
        || outcomeTagsAfterGap.TryGetValue(entity.Id, out var tags) && tags.Contains(tag);
    private void ObserveOutcomeTag(Entity entity, string tag)
    {
        if (outcomeTagsAfterGap == null || !entity.Hero && entity.Account == null
            || tag is not ("HEALTH" or "DAMAGE" or "PLAYER_LEADERBOARD_PLACE" or "PLAYSTATE")) return;
        if (!outcomeTagsAfterGap.TryGetValue(entity.Id, out var tags)) outcomeTagsAfterGap[entity.Id] = tags = new(StringComparer.Ordinal);
        tags.Add(tag);
    }
    private readonly HashSet<int> economyZeroDefaultPlayers = [];
    private readonly Dictionary<int, HashSet<string>> economyAfterGap = [];

    private void ResetEconomy() { economyZeroDefaultPlayers.Clear(); economyAfterGap.Clear(); ResetCoinCap(); }
    private void BeginEconomyDefinition(Entity entity)
    {
        // A fresh Player block is a replacement snapshot. Omitted resource
        // tags must not retain an earlier definition's values or zero grant.
        economyZeroDefaultPlayers.Remove(entity.Id);
        if (economyAfterGap.ContainsKey(entity.Id)) economyAfterGap[entity.Id].Clear();
        foreach (var tag in EconomyTags) entity.Tags.Remove(tag);
    }
    private void InvalidateEconomy()
    {
        economyZeroDefaultPlayers.Clear();
        foreach (var player in entities.Values.Where(RealPlayerEntity)) economyAfterGap[player.Id] = new(StringComparer.Ordinal);
        CaptureCoinCap("coverage_gap");
    }
    private void ConfirmEconomyDefinition(Entity entity, bool boundaryConfirmed)
    {
        if (!RealPlayerEntity(entity) || !boundaryConfirmed) return;
        economyZeroDefaultPlayers.Add(entity.Id); economyAfterGap.Remove(entity.Id);
    }
    private bool RefreshEconomyTag(Entity entity, string tag) => EconomyTags.Contains(tag)
        && RealPlayerEntity(entity) && economyAfterGap.TryGetValue(entity.Id, out var fresh) && fresh.Add(tag);

    private static bool RealPlayerEntity(Entity entity) => entity.Account != null && entity.PlayerId is > 0
        && entity.Account != new AccountKey("0", "0") && entity.Tag("BACON_DUMMY_PLAYER") != "1";
    private static bool? ExplicitBoolean(Entity? entity, string tag) => entity?.Tag(tag) switch
        { "1" => true, "0" => false, _ => null };

    private EconomySnapshot Economy(Entity player, string trigger)
    {
        var partial = economyAfterGap.TryGetValue(player.Id, out var fresh);
        bool Visible(string tag) => !partial || fresh!.Contains(tag);
        int? Observed(string tag) => Visible(tag) ? player.Number(tag) : null;
        var evidence = EconomyTags.Where(tag => Visible(tag) && player.Tags.ContainsKey(tag)).Order(StringComparer.Ordinal).ToList();
        int? Resource(string tag)
        {
            if (Observed(tag) is int value) return value;
            // The client and HDT's tag map return zero for omitted tags. Only
            // a Player definition closed by the next record establishes this;
            // a truncated EOF or an observation gap cannot establish defaults.
            if (!player.Tags.ContainsKey(tag) && economyZeroDefaultPlayers.Contains(player.Id))
            { evidence.Add("absent_" + tag.ToLowerInvariant() + "_default_zero"); return 0; }
            return null;
        }
        int? Alias(string numeric, string named)
        {
            var a = Observed(numeric); var b = Observed(named);
            return a != null && b != null && a != b ? null : a ?? b;
        }
        static int? Balance(int? total, int? temporary, int? spent)
        {
            if (total == null || temporary == null || spent == null || total < 0 || temporary < 0) return null;
            var result = Math.Max(0L, (long)total + temporary.Value - spent.Value);
            return result <= int.MaxValue ? (int)result : null;
        }
        var available = Balance(Resource("RESOURCES"), Resource("TEMP_RESOURCES"), Resource("RESOURCES_USED"));
        // HDT identifies 3148 as BaconMaxGold. MAXRESOURCES is the generic
        // ceiling (usually 99 in BG), not the player's actual gold cap.
        var cap = Alias("3148", "BACON_MAX_GOLD") is > 0 and var knownCap ? knownCap : (int?)null;
        if (partial) evidence.Add("resource_state_after_coverage_gap");
        return new(player.PlayerId!.Value, player.Id, Observed("RESOURCES"), Observed("RESOURCES_USED"),
            Observed("TEMP_RESOURCES"), available, cap, Observed("MAXRESOURCES"), trigger, evidence,
            cap != null ? "battlegrounds_gold_cap:3148" : null,
            available != null ? "server_resource_balance:R+T-U;excludes_client_queued_spend" : null,
            partial ? "post_gap_partial" : "observed_tag_state");
    }
    private void CaptureEconomy(string trigger, Entity? only = null)
    {
        if (!active) return;
        foreach (var player in entities.Values.Where(e => (only == null || e.Id == only.Id)
            && RealPlayerEntity(e) && EconomyTags.Any(e.Tags.ContainsKey)).OrderBy(e => e.PlayerId))
        {
            var economy = Economy(player, trigger);
            Emit("economy_snapshot", economy);
            CaptureCoinCap(economy);
        }
        // A replacement Player definition may omit every economic tag. That
        // invalidates the old cap rather than retaining its last visible value.
        if (only == null || only.PlayerId == localPlayer) CaptureCoinCap(trigger);
    }
    private void AfterSemanticTag(Entity entity, string tag, string value, string? previous)
    {
        if (!active || current != null) return;
        if (EconomyTags.Contains(tag) && RealPlayerEntity(entity))
        {
            if (economyAfterGap.TryGetValue(entity.Id, out var fresh)) fresh.Add(tag);
            Emit("economy_changed", new EconomyChange(entity.PlayerId!.Value, entity.Id, tag, previous, value,
                Economy(entity, "tag_change"), previous == null ? "first_tag_observation" : "observed_tag_change"));
            CaptureCoinCap(Economy(entity, "tag_change"));
        }
        if (PersistentHistoryHero(entity) && tag is "HEALTH" or "DAMAGE")
        {
            if (entity.Hp is <= 0)
            {
                var proven = PersistentLethalTransition(entity, tag, previous);
                if (proven)
                {
                    var old = int.TryParse(previous, out var priorValue) ? priorValue : 0;
                    var before = tag == "DAMAGE" ? entity.Number("HEALTH") - old : old - (entity.Number("DAMAGE") ?? 0);
                    lethalOutcomeLines[entity.Id] = (lines, round, true, before, entity.Hp, tag);
                }
                else lethalOutcomeLines.TryAdd(entity.Id, (lines, round, false, null, entity.Hp, tag));
                if (proven) CapturePlayerOutcome(entity, "persistent_hero_death");
            }
            else lethalOutcomeLines.Remove(entity.Id);
        }
        if (tag is "PLAYSTATE" or "PLAYER_LEADERBOARD_PLACE")
        {
            if (tag == "PLAYER_LEADERBOARD_PLACE" && PersistentHistoryHero(entity) && lethalOutcomeLines.Count > 0)
                eliminationRankBatchStart ??= (lines, blocks.Count);
            // A lethal life update can still carry the last living rank. The
            // authoritative rank record AFTER lethal damage commits the actual
            // elimination immediately, including a repeated unchanged rank.
            var rankedAfterLethal = tag == "PLAYER_LEADERBOARD_PLACE" && PersistentHistoryHero(entity)
                && lethalOutcomeLines.TryGetValue(entity.Id, out var lethal) && lethal.Round == round && lethal.Line < lines;
            CapturePlayerOutcome(entity, rankedAfterLethal ? "elimination_rank" : null);
        }
    }
    private void CompleteEliminationRankBatch(string line)
    {
        if (eliminationRankBatchStart is not { } batch || lines <= batch.Line
            || !line.Contains("GameState.DebugPrintPower()", StringComparison.Ordinal)
            || CoreRegex.LeaderboardTag(line).Success
            || current != null || blocks.Count > batch.Depth) return;
        eliminationRankBatchStart = null;
        // The server omits unchanged ranks: a dead hero can retain its exact
        // final place while only living heroes are reordered. Close that rank
        // group at the next authoritative record, never at a lethal life update
        // or an incomplete EOF. Its complete, unique leaderboard must agree
        // with every previously confirmed result and put all dead heroes last.
        if (!active || phase is not ("combat" or "recruit")) return;
        var players = HistoryPlayers();
        if (players.Count != 8 || players.Any(p => p.Health == null || p.Placement is not (>= 1 and <= 8)
                || p.HeroEntityId is not int heroId || !entities.TryGetValue(heroId, out var hero)
                || !hero.DefinitionComplete || !PersistentHistoryHero(hero)
                || !FreshOutcomeTag(hero, "HEALTH") || !FreshOutcomeTag(hero, "DAMAGE")
                || !FreshOutcomeTag(hero, "PLAYER_LEADERBOARD_PLACE"))
            || players.Select(p => p.Placement).Distinct().Count() != 8) return;
        var dead = players.Where(p => p.Health <= 0).ToArray();
        if (dead.Length is 0 or 8 || !dead.Select(p => p.Placement!.Value).Order().SequenceEqual(Enumerable.Range(9 - dead.Length, dead.Length))) return;
        ReconcileSettledEliminations(players);
        if (players.Any(p => finalOutcomes.TryGetValue(p.PlayerId, out var known) && known.Placement != p.Placement)) return;
        var pending = dead.Where(p => !finalOutcomes.ContainsKey(p.PlayerId)).ToArray();
        if (pending.Any(p => !lethalOutcomeLines.TryGetValue(p.HeroEntityId!.Value, out var lethal)
                || lethal.Round != round || lethal.Line >= batch.Line)) return;
        foreach (var player in pending)
            CapturePlayerOutcome(entities[player.HeroEntityId!.Value], "elimination_leaderboard");
    }
    private void ObserveSemanticDefinition(Entity entity)
    {
        CaptureEconomy("entity_definition", entity);
        if (entity.Tag("PLAYSTATE") != null || entity.Tag("PLAYER_LEADERBOARD_PLACE") != null)
        {
            var prior = current; current = null;
            try { CapturePlayerOutcome(entity); }
            finally { current = prior; }
        }
    }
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
        Emit("combat_start_protection", new CombatStartProtection(round, trigger,
            coverageGap ? "coverage_gap" : trigger == "combat_setup_complete" ? "observed_setup_boundary" : "observed_phase_boundary", players));
    }
    private void CapturePlayerOutcomeBoundary(string boundary)
    {
        // Battlegrounds only declares the local player and a reusable dummy
        // controller. The other seven outcomes belong to persistent leaderboard
        // heroes, not to that controller's current PLAYSTATE.
        var players = HistoryPlayers();
        if (boundary is "round_start" or "game_end") ReconcileSettledEliminations(players, boundary == "game_end");
        var confirmedRecruitDead = new HashSet<int>();
        if (boundary == "round_start" && phase == "recruit" || boundary == "game_end")
        {
            // A late-entry negative life snapshot is not an observed death.
            // Its initial rank can still be reordered. A later complete recruit
            // roster or an explicit local COMPLETE confirms the current dead
            // tail; the local boundary never finalizes the remaining living ranks.
            var complete = players.Count == 8 && players.All(p => p.Health != null
                && p.Placement is >= 1 and <= 8 && p.HeroEntityId is int heroId
                && entities.TryGetValue(heroId, out var hero) && hero.DefinitionComplete
                && PersistentHistoryHero(hero) && FreshOutcomeTag(hero, "HEALTH")
                && FreshOutcomeTag(hero, "DAMAGE") && FreshOutcomeTag(hero, "PLAYER_LEADERBOARD_PLACE"))
                && players.Select(p => p.Placement).Distinct().Count() == 8;
            var dead = players.Where(p => p.Health <= 0).ToArray();
            complete = complete && dead.Length is > 0 and < 8
                && dead.Select(p => p.Placement!.Value).Order().SequenceEqual(Enumerable.Range(9 - dead.Length, dead.Length));
            if (complete) foreach (var player in dead)
            {
                if (boundary == "game_end" || recruitDeadObservations.TryGetValue(player.PlayerId, out var prior)
                    && prior.Round < round && prior.Hero == player.HeroEntityId)
                    confirmedRecruitDead.Add(player.PlayerId);
                recruitDeadObservations[player.PlayerId] = (round, player.HeroEntityId!.Value);
            }
            foreach (var player in players.Where(p => p.Health > 0)) recruitDeadObservations.Remove(player.PlayerId);
        }
        // A historical attach/gap does not invalidate a complete fresh terminal
        // roster. Each life/rank tag is checked below for the current generation.
        var soleSurvivor = boundary == "game_end" && players.Count == 8
            && players.All(p => p.Health != null) && players.Count(p => p.Health > 0) == 1
            ? players.Single(p => p.Health > 0).PlayerId : (int?)null;
        var terminalLeaderboard = soleSurvivor != null
            && players.All(p => p.Placement is >= 1 and <= 8
                && (p.PlayerId == soleSurvivor ? p.Placement == 1 : p.Health <= 0 && p.Placement >= 2)
                && p.HeroEntityId is int heroId && entities.TryGetValue(heroId, out var hero)
                && hero.DefinitionComplete && PersistentHistoryHero(hero)
                && FreshOutcomeTag(hero, "HEALTH") && FreshOutcomeTag(hero, "DAMAGE")
                && FreshOutcomeTag(hero, "PLAYER_LEADERBOARD_PLACE"))
            && players.Select(p => p.Placement).Distinct().Count() == 8;
        if (terminalLeaderboard)
            foreach (var player in players)
            {
                // Simultaneous eliminations can be reordered by the server at
                // FINAL_WRAPUP. Preserve the observations made at elimination,
                // but let a complete terminal leaderboard supersede their ranks.
                var prior = finalOutcomes.GetValueOrDefault(player.PlayerId);
                var evidence = (prior?.Evidence ?? []).Concat(new[] {
                    "entity:" + player.HeroEntityId + ":PLAYER_LEADERBOARD_PLACE",
                    "stable_outcome_boundary:game_end", "complete_eight_player_terminal_leaderboard",
                    player.Health <= 0 ? "entity:" + player.HeroEntityId + ":persistent_nonpositive_health"
                        : "complete_eight_player_roster_sole_survivor"
                }).Distinct().ToArray();
                finalOutcomes[player.PlayerId] = new(player.Placement!.Value, player.Health <= 0, evidence);
            }
        foreach (var player in players)
            if (player.HeroEntityId is int heroId && entities.TryGetValue(heroId, out var hero))
                CapturePlayerOutcome(hero, confirmedRecruitDead.Contains(player.PlayerId)
                    ? boundary == "game_end" ? "confirmed_terminal_snapshot" : "confirmed_recruit_snapshot" : boundary,
                    terminalLeaderboard && player.PlayerId == soleSurvivor);
    }
    private void CapturePlayerOutcome(Entity entity, string? boundary = null, bool soleSurvivor = false)
    {
        if (!active || !RealPlayerEntity(entity) && !PersistentHistoryHero(entity)) return;
        var playerId = entity.PlayerId ?? Owner(entity);
        if (playerId is not > 0) return;
        var declared = entities.Values.FirstOrDefault(e => RealPlayerEntity(e) && e.PlayerId == playerId);
        var hero = HistoryPlayers().FirstOrDefault(p => p.PlayerId == playerId)?.HeroEntityId is int heroId
            ? entities.GetValueOrDefault(heroId) : null;
        var stateSource = declared?.Tag("PLAYSTATE") != null ? declared : hero;
        var state = stateSource?.Tag("PLAYSTATE");
        // Preserve unrecognized numeric values without assigning an enum from a
        // different client build. Disconnect is not evidence of elimination.
        bool? eliminated = state is "LOST" or "CONCEDED" ? true : state == "WON" ? false : null;
        var placementSource = hero?.Number("PLAYER_LEADERBOARD_PLACE") is > 0 ? hero : declared;
        var placement = placementSource?.Number("PLAYER_LEADERBOARD_PLACE");
        if (placement is not > 0) placement = null;
        var observedDeath = hero != null && lethalOutcomeLines.TryGetValue(hero.Id, out var death) && death.ProvenDeath;
        if (state == null && placement == null && !observedDeath) return;
        var terminal = state is "WON" or "LOST" or "CONCEDED" or "TIED";
        var evidence = new List<string>();
        if (state != null) evidence.Add("entity:" + stateSource!.Id + ":PLAYSTATE");
        if (placement != null) evidence.Add("entity:" + placementSource!.Id + ":PLAYER_LEADERBOARD_PLACE");
        if (observedDeath)
        {
            eliminated = true;
            evidence.Add("persistent_hero_lethal_transition");
        }
        // Lethal damage, PLAYSTATE and rank arrive in separate records. A fresh
        // post-lethal rank confirms it now; complete boundaries remain a fallback.
        // A local COMPLETE can occur while other players are still playing;
        // their positive health and rank must remain provisional.
        if (!finalOutcomes.ContainsKey(playerId.Value)
            && boundary is "elimination_rank" or "elimination_leaderboard" or "round_start" or "game_end" or "confirmed_recruit_snapshot" or "confirmed_terminal_snapshot" && placement is >= 1 and <= 8
            && placementSource != null && FreshOutcomeTag(placementSource, "PLAYER_LEADERBOARD_PLACE")
            && hero is { DefinitionComplete: true } && PersistentHistoryHero(hero))
        {
            var dead = hero.Hp is <= 0 && FreshOutcomeTag(hero, "HEALTH") && FreshOutcomeTag(hero, "DAMAGE");
            var terminalAtEnd = boundary == "game_end"
                && stateSource != null && FreshOutcomeTag(stateSource, "PLAYSTATE")
                && (state == "WON" && placement == 1 || state is "LOST" or "CONCEDED" && placement >= 2);
            if (dead && placement >= 2 && (observedDeath || boundary is "confirmed_recruit_snapshot" or "confirmed_terminal_snapshot")
                || terminalAtEnd || soleSurvivor && placement == 1)
            {
                var finalEvidence = new List<string>(evidence) { "stable_outcome_boundary:" + boundary };
                if (boundary == "elimination_leaderboard") finalEvidence.Add("complete_eight_player_leaderboard_dead_tail");
                if (dead) finalEvidence.Add("entity:" + hero.Id + ":persistent_nonpositive_health");
                if (boundary == "confirmed_recruit_snapshot") finalEvidence.Add("complete_later_recruit_dead_tail");
                if (boundary == "confirmed_terminal_snapshot") finalEvidence.Add("complete_local_terminal_dead_tail");
                if (soleSurvivor) finalEvidence.Add("complete_eight_player_roster_sole_survivor");
                finalOutcomes[playerId.Value] = new(placement.Value, dead || eliminated == true, finalEvidence.ToArray());
            }
        }
        var confirmed = finalOutcomes.TryGetValue(playerId.Value, out var final);
        // A fresh rank can confirm placement before combat ends; the round of
        // elimination requires the independently observed lethal transition to
        // remain nonpositive at a later recruitment boundary. Initial negative
        // snapshots and post-gap observations never establish that transition.
        if (!confirmedEliminationEvidence.ContainsKey(playerId.Value) && boundary is "round_start" or "confirmed_recruit_snapshot"
            // Historical late-entry quality remains a gap forever, but the
            // transition map is cleared on each actual subsequent source gap.
            // A same-generation observed transition can therefore be confirmed.
            && hero?.Hp is <= 0 && hero.DefinitionComplete && PersistentHistoryHero(hero)
            && lethalOutcomeLines.TryGetValue(hero.Id, out var transition) && transition.ProvenDeath
            && transition.Round > 0 && transition.Round < round
            && transition.HealthBefore is > 0 && transition.HealthAfter is <= 0)
        {
            var proof = new PlayerEliminationEvidence(hero.Id, transition.Round, transition.Line,
                transition.HealthBefore.Value, transition.HealthAfter.Value, transition.Tag, round, lines, "next_recruitment_boundary");
            confirmedEliminationEvidence[playerId.Value] = proof;
        }
        if (confirmed)
        {
            eliminated = final!.Eliminated;
            evidence.AddRange(final.Evidence.Except(evidence));
        }
        var eliminationProof = confirmedEliminationEvidence.GetValueOrDefault(playerId.Value);
        var outcome = new PlayerOutcome(playerId.Value, entity.Id, state, eliminated, placement,
            confirmed ? "final" : placement == null ? "unknown" : terminal ? "leaderboard_with_terminal_playstate" : "observed_leaderboard",
            evidence, confirmed ? final!.Placement : null, confirmed ? final!.Settlement : null,
            eliminationProof?.TransitionRound, eliminationProof);
        if (terminal && stateSource != null && FreshOutcomeTag(stateSource, "PLAYSTATE"))
            CaptureFinalCoinCap("player_terminal:" + state, playerId);
        else if (observedDeath)
            CaptureFinalCoinCap("persistent_hero_lethal_transition", playerId);
        var signature = CollectorJson.Serialize(outcome with { EntityId = 0 });
        if (lastOutcomeSignatures.GetValueOrDefault(playerId.Value) == signature) return;
        lastOutcomeSignatures[playerId.Value] = signature;
        Emit("player_outcome", outcome);
    }
}
