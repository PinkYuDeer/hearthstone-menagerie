namespace Zoo.Collector.Core;

// player_snapshot, player_changed: every player's life, rank and tier at boundaries and on each change.
public sealed partial class CollectorEngine
{
    private readonly Dictionary<int, PlayerStateSource?> pendingPlayerSources = [];
    // Player history follows persistent leaderboard heroes. Combat copies remain in
    // entity replay, but their initialization must never reset a player's life total.
    private readonly Dictionary<int, int> playerHistoryHeroes = [];
    private readonly Dictionary<int, PlayerSnapshot> lastPlayerStates = [];
    private bool initialPlayerFrame;
    private bool pendingPlayerHistoryObservation;
    private (int Round, string Phase)? lastPlayerBoundary;
    private static bool PersistentHistoryHero(Entity e) => RealHero(e)
        && e.Tag("BACON_COMBAT_PHASE_HERO") != "1" && e.Tag("TRANSIENT_ENTITY") != "1"
        && e.Tag("ZONE") is not "REMOVEDFROMGAME" and not "5"
        // Restored leaderboard entities are themselves copies of original heroes.
        // Their explicit leaderboard origin is persistent metadata; combat copies
        // and combat-phase source heroes must not replace them.
        && (!(e.Number("COPIED_FROM_ENTITY_ID") > 0) || e.Tag("USE_LEADERBOARD_AS_SPAWN_ORIGIN") == "1");
    private IReadOnlyList<PlayerSnapshot> Players()
    {
        var result = new List<PlayerSnapshot>();
        var registered = entities.Values.Where(e => NameResolution.IsRealAccount(e.Account) && e.PlayerId is > 0
            && e.Tag("BACON_DUMMY_PLAYER") != "1").ToArray();
        var virtualPlayerIds = entities.Values.Where(e => e.Account != null && (!NameResolution.IsRealAccount(e.Account)
            || e.Tag("BACON_DUMMY_PLAYER") == "1")).Select(e => e.PlayerId).ToHashSet();
        var playerIds = registered.Select(e => e.PlayerId!.Value).Concat(zoneLobbyAccounts.Keys).Concat(entities.Values
            .Where(e => RealHero(e) && e.PlayerId is > 0).Select(e => e.PlayerId!.Value))
            .Concat(powerPlayerNames.Keys).Where(id => !virtualPlayerIds.Contains(id)).Distinct().Order();
        foreach (var id in playerIds)
        {
            var p = registered.FirstOrDefault(e => e.PlayerId == id);
            Entity? hero = null;
            if (p?.Number("HERO_ENTITY") is int hid && entities.TryGetValue(hid, out var pointed) && RealHero(pointed)) hero = pointed;
            hero ??= entities.Values.Where(e => RealHero(e) && e.PlayerId == id && e.Tag("ZONE") is "PLAY" or "1")
                .OrderByDescending(e => e.Id).FirstOrDefault();
            // Keep the persistent leaderboard hero after temporary combat copies have been removed.
            hero ??= entities.Values.Where(e => RealHero(e) && e.PlayerId == id && e.Tag("ZONE") is "SETASIDE" or "6")
                .OrderBy(e => e.Id).FirstOrDefault();
            hero ??= entities.Values.FirstOrDefault(e => RealHero(e) && Owner(e) == id);
            var lobby = LobbyPlayer(id, p, hero);
            result.Add(WithPlayerLoadout(new(id, ParticipantName(p?.Name, powerPlayerNames.GetValueOrDefault(id), lobby?.Name, combatPlayerNames.GetValueOrDefault(id)), p?.Account ?? ZoneLobbyAccount(id) ?? lobby?.Account, hero?.Id,
                hero?.CardId ?? lobby?.HeroCardId, hero?.Hp, hero == null ? null : ObservedArmor(hero),
                hero?.Number("PLAYER_LEADERBOARD_PLACE"), hero == null ? p == null ? null : ObservedTavernTier(p)
                    : ObservedTavernTier(hero) ?? (p == null ? null : ObservedTavernTier(p)),
                hero?.Number("HEALTH"), hero?.Number("DAMAGE")), hero));
        }
        return result;
    }
    private LobbyParticipant? LobbyPlayer(int id, Entity? player, Entity? hero)
    {
        if (lobbySessionId != sessionId) return null;
        var direct = lobbyPlayers.Where(x => x.PlayerId == id || (player?.Account != null && x.Account == player.Account)).ToArray();
        if (direct.Length == 1) return direct[0];
        // HearthMirror's lobby model has no PlayerId. Link an unambiguous selected hero
        // on both sides; never use display names or positional ordering as identity keys.
        if (hero?.CardId is not { } cardId) return null;
        var heroOwners = entities.Values.Where(e => RealHero(e) && e.CardId == cardId && e.PlayerId is > 0)
            .Select(e => e.PlayerId!.Value).Distinct().ToArray();
        var candidates = lobbyPlayers.Where(x => x.HeroCardId == cardId).ToArray();
        return heroOwners.Length == 1 && heroOwners[0] == id && candidates.Length == 1 ? candidates[0] : null;
    }
    private IReadOnlyList<PlayerSnapshot> HistoryPlayers()
    {
        var visible = Players();
        var result = new List<PlayerSnapshot>();
        foreach (var player in visible)
        {
            var declared = entities.Values.FirstOrDefault(e => e.Account != null && e.PlayerId == player.PlayerId
                && e.Tag("BACON_DUMMY_PLAYER") != "1");
            Entity? hero = null;
            // An explicit persistent player's HERO_ENTITY is authoritative, including
            // hero replacement. A dummy controller's HERO_ENTITY is a combat copy.
            if (playerHistoryHeroes.TryGetValue(player.PlayerId, out var known))
                entities.TryGetValue(known, out hero);
            if (hero != null && !PersistentHistoryHero(hero)) hero = null;
            if (declared?.Number("HERO_ENTITY") is int hid && entities.TryGetValue(hid, out var pointed)
                && PersistentHistoryHero(pointed)
                // Combat may temporarily redirect even the declared player's hero
                // pointer. Keep an established persistent hero through that phase.
                && (hero == null || !combatOpen || hero.Id == pointed.Id))
                hero = pointed;
            hero ??= entities.Values.Where(e => PersistentHistoryHero(e) && e.PlayerId == player.PlayerId
                && e.Number("HEALTH") != null).OrderBy(e => e.Id).FirstOrDefault();
            if (hero == null)
            {
                if (lastPlayerStates.TryGetValue(player.PlayerId, out var previousState)
                    && previousState.HeroEntityId is int previousHero
                    && entities.TryGetValue(previousHero, out var retired)
                    && retired.Tag("ZONE") is "REMOVEDFROMGAME" or "5")
                {
                    // Removal precedes engine tag clearing/reinitialization. Keep
                    // the last actual life total; raw replay still records every reset.
                    result.Add(player with
                    {
                        HeroEntityId = previousState.HeroEntityId, HeroCardId = previousState.HeroCardId,
                        Health = previousState.Health, Armor = previousState.Armor,
                        MaxHealth = previousState.MaxHealth, Damage = previousState.Damage,
                        TavernTier = previousState.TavernTier, Placement = previousState.Placement,
                        HeroPowerDbId = coverageGap ? null : previousState.HeroPowerDbId,
                        HeroPowerCardId = coverageGap ? null : previousState.HeroPowerCardId,
                        HeroPowers = coverageGap ? null : previousState.HeroPowers,
                        LesserTrinketDbId = coverageGap ? null : previousState.LesserTrinketDbId,
                        GreaterTrinketDbId = coverageGap ? null : previousState.GreaterTrinketDbId,
                        QuestReward = previousState.QuestReward, HeroPowerQuestReward = previousState.HeroPowerQuestReward
                    });
                    continue;
                }
                // Partial names/hero identity are useful without inventing health.
                result.Add(WithPlayerLoadout(player with { HeroEntityId = null, Health = null, Armor = null, MaxHealth = null, Damage = null }, null));
                continue;
            }
            playerHistoryHeroes[player.PlayerId] = hero.Id;
            // FULL_ENTITY's properties arrive over separate log lines. UI polling
            // midway through Updating must not display a half-restored life total.
            if (current?.Id == hero.Id && lastPlayerStates.TryGetValue(player.PlayerId, out var committed))
            {
                result.Add(committed);
                continue;
            }
            var lobby = LobbyPlayer(player.PlayerId, declared, hero);
            result.Add(WithPlayerLoadout(player with
            {
                Name = ParticipantName(declared?.Name, powerPlayerNames.GetValueOrDefault(player.PlayerId), lobby?.Name, combatPlayerNames.GetValueOrDefault(player.PlayerId)),
                Account = declared?.Account ?? ZoneLobbyAccount(player.PlayerId) ?? lobby?.Account,
                HeroEntityId = hero.Id, HeroCardId = hero.CardId ?? lobby?.HeroCardId,
                Health = hero.Hp, Armor = ObservedArmor(hero), MaxHealth = hero.Number("HEALTH"), Damage = hero.Number("DAMAGE"),
                Placement = hero.Number("PLAYER_LEADERBOARD_PLACE"),
                TavernTier = ObservedTavernTier(hero) ?? (declared == null ? null : ObservedTavernTier(declared))
            }, hero));
        }
        return result;
    }
    private string PlayerHistoryQuality(IReadOnlyList<PlayerSnapshot> players) => coverageGap ? "coverage_gap"
        : players.Count < 8 || players.Any(p => p.HeroCardId == null || p.Health == null || !NameResolution.IsFullBattleTag(p.Name))
            ? "observed_partial" : "observed";
    private void CapturePlayerBoundary()
    {
        if (sessionId == null) return;
        var players = HistoryPlayers();
        if (players.Count == 0 || players.All(p => p.HeroEntityId == null)) return;
        if (!initialPlayerFrame)
        {
            // Immutable first stable observation, not a claim that original starting
            // health was captured when attaching to a game already in progress.
            initialPlayerFrame = true;
            foreach (var player in players) lastPlayerStates[player.PlayerId] = player;
            EmitPlayerSnapshot(new PlayerStateFrame("initial", players, Perspective(), PlayerHistoryQuality(players)));
        }
        else ObservePlayerChanges("stable_boundary");
        if (round > 0 && phase is "recruit" or "combat" && lastPlayerBoundary != (round, phase))
        {
            lastPlayerBoundary = (round, phase);
            EmitPlayerSnapshot(new PlayerStateFrame("round_start", HistoryPlayers(), Perspective(), PlayerHistoryQuality(players)));
            if (phase == "recruit") CapturePlayerOutcomeBoundary("round_start");
        }
    }
    private void ObservePlayerChanges(string reason)
    {
        if (!initialPlayerFrame) return;
        var players = HistoryPlayers();
        var changed = false;
        foreach (var player in players)
        {
            lastPlayerStates.TryGetValue(player.PlayerId, out var before);
            if (before == player) { pendingPlayerSources.Remove(player.PlayerId); continue; }
            changed = true; lastPlayerStates[player.PlayerId] = player;
            var lifeChanged = before != null && (before.Health != player.Health || before.Armor != player.Armor
                || before.MaxHealth != player.MaxHealth || before.Damage != player.Damage);
            pendingPlayerSources.Remove(player.PlayerId, out var source);
            source = ResolveHeroCombatSettlement(before, player, source);
            Emit(EventKinds.PlayerChanged, new PlayerStateChange(player.PlayerId, before, player, reason, lifeChanged ? source : null));
            if (before?.Health > 0 && player.Health <= 0 && source?.Kind == "hero_attack")
                EmitPlayerSnapshot(new PlayerStateFrame("lethal_combat", players, Perspective(), PlayerHistoryQuality(players), player.PlayerId));
        }
        if (changed) EmitPlayerSnapshot(new PlayerStateFrame("intra_round_change", players, Perspective(), PlayerHistoryQuality(players)));
    }
    // A completed log record may have changed a hero's life, rank or tier.
    private void ObservePendingPlayerChanges()
    {
        if (current == null && initialPlayerFrame && pendingPlayerHistoryObservation)
        {
            pendingPlayerHistoryObservation = false;
            ObservePlayerChanges("log_state_change");
        }
    }
    private void NotePlayerHistoryTag(Entity e, string tag)
    {
        if (current == null && RealHero(e) && tag is "HEALTH" or "DAMAGE" or "ARMOR")
            pendingPlayerSources[e.PlayerId ?? Owner(e) ?? 0] = PlayerSource(e);
        if (current == null && (RealHero(e) || e.Account != null) && tag is
            "HEALTH" or "DAMAGE" or "ARMOR" or "PLAYER_LEADERBOARD_PLACE" or "PLAYER_TECH_LEVEL" or "TAVERN_TIER" or "HERO_ENTITY" or "PLAYER_ID")
            pendingPlayerHistoryObservation = true;
    }
    private void EmitPlayerSnapshot(PlayerStateFrame frame) => Emit(EventKinds.PlayerSnapshot, frame);
}
