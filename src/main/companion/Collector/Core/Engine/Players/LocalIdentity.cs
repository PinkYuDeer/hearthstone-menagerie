namespace Zoo.Collector.Core;

// identity_observed: whose account this companion reads, from game memory or the log's own player/dummy pair.
public sealed partial class CollectorEngine
{
    private IdentityObservation? identity;
    private string? lastVerifiedBattleTag;
    private void ResolveLocal()
    {
        if (spectating == true)
        {
            // In BG the sole non-dummy account identifies the watched board's
            // participant. It must never overwrite the observer's own BattleTag or rating.
            var viewed = BattlegroundsPerspectivePlayer();
            localPlayer = viewed?.PlayerId;
            return;
        }
        // The BG client has one real account and a synthetic tavern Player. This is an explicit
        // log perspective binding, not evidence of the OS user's currently signed-in Battle.net account.
        if (active && !sessionWasSpectated && (identity == null || (identity.Account == null && identity.BattleTag == null)
            || identity.Source == "battlegrounds_log_local")
            && Get(gameId).Tag("BACON_BARTENDER_CARD_ID") != null)
        {
            var real = BattlegroundsPerspectivePlayer();
            var battleTag = NameResolution.IsFullBattleTag(real?.Name) ? real!.Name : null;
            if (real != null && (identity?.Account != real.Account || identity?.BattleTag != battleTag))
            {
                identity = new(battleTag, real.Account, null, identity?.Players ?? [], "battlegrounds_log_local", input.ObservedAt,
                    "local_identity_from_battlegrounds_log", identity?.Account != null && identity.Account != real.Account
                        ? null : identity?.Rating);
                if (battleTag != null) lastVerifiedBattleTag = battleTag;
                Diagnose("local_identity_from_battlegrounds_log");
                Emit(EventKinds.IdentityObserved, identity);
            }
        }
        if (identity == null) { localPlayer = null; return; }
        var matches = identity.Account != null
            ? entities.Values.Where(e => NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") != "1"
                && e.Account == identity.Account && e.PlayerId is > 0).ToArray()
            : NameResolution.IsFullBattleTag(identity.BattleTag)
                ? entities.Values.Where(e => NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") != "1"
                    && e.Name == identity.BattleTag && e.PlayerId is > 0).ToArray()
                : [];
        localPlayer = matches.Length == 1 ? matches[0].PlayerId : null;
    }
    private Entity? BattlegroundsPerspectivePlayer()
    {
        if (Get(gameId).Tag("BACON_BARTENDER_CARD_ID") == null) return null;
        var players = entities.Values.Where(e => e.Account != null && e.PlayerId != null).ToArray();
        var real = players.Where(e => NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") != "1").ToArray();
        var dummy = players.Where(e => !NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") == "1").ToArray();
        return players.Length == 2 && real.Length == 1 && dummy.Length == 1 ? real[0] : null;
    }
    public void ObserveIdentity(IdentityObservation observation, bool currentLogCaughtUp = false)
    {
        lock (gate)
        {
            // The live monitor explicitly confirms it has reached the current file's
            // tail. An ordinary historical replay never makes this transition.
            if (currentLogCaughtUp) historicalFeed = false;
            var previous = identity;
            if (observation.Account != null && previous?.Account != null && observation.Account != previous.Account)
                nativeWarbandSignatures.Clear();
            if (observation.Account != null && observation.BattleTag != null) lastVerifiedBattleTag = observation.BattleTag;
            var manualSelection = observation.Source == "manual_battletag" && observation.BattleTag is { } chosen
                && CoreRegex.BattleTag(chosen).Success;
            var selectedAnotherAccount = manualSelection && observation.BattleTag != previous?.BattleTag;
            if (selectedAnotherAccount) nativeWarbandSignatures.Clear();
            // Account selection and per-game metadata are separate observations. A lobby
            // refresh does not need to re-read BattleTag and must not erase that identity.
            if (observation.Source == "manual_battletag" && observation.BattleTag is { } selectedTag
                && CoreRegex.BattleTag(selectedTag).Success) identity = observation;
            else if (observation.Account != null || identity == null) identity = observation;
            else if (observation.BattleTag != null && identity.Account == null) identity = observation;
            if (identity != null) identity = identity with
            {
                Rating = selectedAnotherAccount || (identity.Source == "manual_battletag" && identity.BattleTag != lastVerifiedBattleTag)
                    ? null : IdentityMetadata.MergeRatings(observation.Account != null && previous?.Account != null
                        && observation.Account != previous.Account ? null : previous?.Rating, observation.Rating),
                Players = observation.Players.Count > 0 ? observation.Players : previous?.Players ?? []
            };
            input = new("", observation.Source, observation.ObservedAt.UtcTicks, observation.ObservedAt); ordinal = 0; logTime = null;
            var knownMemoryGame = sessionGameUuid != null && observation.GameUuid == sessionGameUuid;
            // Live memory metadata cannot identify an old game currently being replayed from disk.
            var compatibleGame = true;
            if (observation.GameUuid != null && !historicalFeed && active)
            {
                if (sessionGameUuid != null && sessionGameUuid != observation.GameUuid)
                {
                    coverageGap = true; Diagnose("live_game_uuid_changed");
                    Emit("coverage_gap", new { reason = "live_game_uuid_changed" });
                    compatibleGame = false;
                }
                else sessionGameUuid = observation.GameUuid;
            }
            if (!historicalFeed && compatibleGame && observation.IsSpectating is bool isSpectating)
                SetSpectating(isSpectating, observation.Source);
            if (observation.Players.Count > 0 && !historicalFeed && active && compatibleGame)
            {
                lobbyPlayers = lobbySessionId == sessionId
                    ? MergeLobbyParticipants(lobbyPlayers, observation.Players) : observation.Players;
                lobbySessionId = sessionId;
            }
            zoneLobbyRevalidate = true;
            TryApplyZoneLobbyAccounts();
            ResolveLocal();
            if (observation.Diagnostic != null) Diagnose(observation.Diagnostic);
            // Public history is emitted once per changed round, never repeated
            // as part of every identity heartbeat.
            if (!historicalFeed && compatibleGame) ObservePublicCombatHistory(observation);
            if (!historicalFeed && compatibleGame && knownMemoryGame) ObservePublicCombatMemory(observation);
            if (!historicalFeed && compatibleGame && knownMemoryGame) ObserveNativeWarbandSummaries(observation);
            Emit(EventKinds.IdentityObserved, observation with { CombatHistory = null, CombatCache = null, WarbandSummaries = null });
            if (compatibleGame) CaptureCoinCap("identity_observed");
            if (initialPlayerFrame) ObservePlayerChanges("identity_metadata");
        }
    }
}
