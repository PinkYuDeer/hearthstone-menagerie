namespace Zoo.Collector.Core;

// game_build_observed, game_started, session_interrupted, coverage_gap, game_ended: where a game starts, breaks and ends.
public sealed partial class CollectorEngine
{
    private bool ObserveBuildHeader(string line)
    {
        var buildHeader = CoreRegex.BuildHeader(line);
        if (buildHeader.Success)
        {
            var observedBuild = buildHeader.Groups[1].Value;
            if (gameBuild != observedBuild)
            {
                sourceGameBuilds[input.SourceId] = gameBuild = observedBuild;
                Emit(EventKinds.GameBuildObserved, new GameBuildObservation(observedBuild, "power_debug_print_game"));
            }
            return true;
        }
        return false;
    }
    // CREATE_GAME starts a new game on this log source and abandons any active one.
    private void BeginGame()
    {
        FlushPowerObservations(); ResetPowerObservations();
        if (active) { EndCombat(); Emit(EventKinds.SessionInterrupted, new { reason = "create_game_while_active", previousGameUuid = sessionGameUuid }); }
        entities.Clear(); ResetEnchantmentTracking(); blocks.Clear(); blockContexts.Clear(); pendingPlayerSources.Clear(); playerAliases.Clear(); combatPlayerNames.Clear(); powerPlayerNames.Clear(); upgrades.Clear(); lobbyPlayers = []; lobbySessionId = null;
        playerHistoryHeroes.Clear(); lastPlayerStates.Clear(); publicHistorySignatures.Clear(); ResetPublicCombatMemory(); nativeWarbandSignatures.Clear(); initialPlayerFrame = false; pendingPlayerHistoryObservation = false; lastPlayerBoundary = null;
        current = null; attack = null; pendingHeroAttacker = null; pendingReplayAttacker = null; localPlayer = null;
        sessionWasSpectated = spectating == true;
        gameId = 1; round = rawTurn = 0; phase = "unknown"; coverageGap = false;
        combatOpen = combatHasResult = false; lastBattle = null; lastCombat = null; lastShop = null; lastShopSignature = null;
        preparedBoardRounds.Clear();
        clearedCombat = null; combatBackupIds.Clear(); combatSawHeroAttack = false;
        combatTraces.Clear();
        pendingProcessSpawns.Clear();
        observedPlayerActivities.Clear();
        ResetSelectionHistory();
        ResetRecruitmentTrace();
        ResetOrigins();
        lastOutcomeSignatures.Clear();
        finalOutcomes.Clear();
        confirmedEliminationEvidence.Clear();
        recruitDeadObservations.Clear();
        lethalOutcomeLines.Clear();
        eliminationRankBatchStart = null;
        outcomeTagsAfterGap = null;
        ResetEconomy();
        ResetPlayerLoadouts();
        pendingHeroSettlements.Clear();
        if (identity?.Source == "battlegrounds_log_local") identity = null;
        ResetRecruitmentCounters();
        ResetUpgradeAffordability();
        sessionId = StableId(input.SourceId + ":" + input.Offset); sessionSourceId = input.SourceId; sessionGameUuid = null; active = true;
        BeginZoneLobbyGame();
        Emit(EventKinds.GameStarted, new { identityPending = true, gameBuild,
            capabilities = new[] { "recruit-minion-play-v1", "combat-board-boundary-v1" } });
    }
    private void ObserveGameComplete(Entity e, string tag, string value)
    {
        if (tag == "STATE" && e.Id == gameId && value is "COMPLETE" or "3")
        {
            EndCombat(completed: true); ObservePlayerChanges("game_end");
            var finalPlayers = HistoryPlayers();
            CaptureEconomy("game_end");
            CaptureFinalCoinCap("game_end");
            foreach (var player in entities.Values.Where(e => RealPlayerEntity(e)).ToArray()) CapturePlayerOutcome(player);
            CapturePlayerOutcomeBoundary("game_end");
            if (finalPlayers.Count > 0)
                EmitPlayerSnapshot(new PlayerStateFrame("game_end", finalPlayers, Perspective(), PlayerHistoryQuality(finalPlayers)));
            active = false; phase = "complete"; EmitGameEnded();
        }
    }
    private void ObserveRestoredGameSnapshot(Entity entity)
    {
        // CREATE_GAME can restore an already running game. Its complete GameEntity
        // block confirms that earlier rounds were not collected in this session;
        // a later dynamic TURN update alone must not make a fresh game partial.
        if (entity.Id == gameId && entity.Tag("STATE") is "RUNNING" or "2"
            && entity.Number("TURN") is > 1 && !coverageGap)
        {
            coverageGap = true; Diagnose("restored_game_snapshot");
            EmitCoverageGap("restored_game_snapshot", entity.Number("TURN"));
        }
    }
    private void EnsureSession()
    {
        if (sessionId != null) return;
        sessionId = StableId(input.SourceId + ":" + input.Offset); sessionSourceId = input.SourceId; active = true; coverageGap = true;
        Diagnose("started_mid_log"); EmitCoverageGap("missing_create_game");
    }
    public void NotifySourceGap(string reason, string sourceId, DateTimeOffset observedAt)
    {
        lock (gate)
        {
            input = new("", sourceId, observedAt.UtcTicks, observedAt); ordinal = 0; logTime = null;
            ClearZoneLobbyAccounts(clearPending: true); zonePowerSourceId = null;
            coverageGap = true; reconnects++; attack = null; blocks.Clear(); blockContexts.Clear(); pendingPlayerSources.Clear(); current = null;
            InvalidateEconomy();
            RememberPublicMemoryDeathCutoffs();
            InvalidatePlayerOutcomes();
            InvalidatePlayerLoadouts();
            pendingHeroSettlements.Clear();
            combatTraces.Clear();
            ResetRecruitmentTrace();
            // Rotation/truncation is an observation, never proof of an intentional disconnect.
            Diagnose(reason); EmitCoverageGap(reason, disconnectIntent: "unknown");
        }
    }
    private void EmitGameEnded(string? reason = null)
    {
        if (reason == null) Emit(EventKinds.GameEnded, new { players = Players() });
        else Emit(EventKinds.GameEnded, new { players = Players(), reason });
    }
    private void EmitCoverageGap(string reason, int? turn = null, string? disconnectIntent = null)
    {
        if (turn != null) Emit(EventKinds.CoverageGap, new { reason, turn });
        else if (disconnectIntent != null) Emit(EventKinds.CoverageGap, new { reason, disconnectIntent });
        else Emit(EventKinds.CoverageGap, new { reason });
    }
}
