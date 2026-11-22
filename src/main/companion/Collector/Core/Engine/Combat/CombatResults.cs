namespace Zoo.Collector.Core;

// combat_result: the hero attack that ends a combat, both boards emptied, or neither observed.
public sealed partial class CollectorEngine
{
    private sealed record Attack(int Attacker, int Defender, int? AttackValue, int? Hp, int? Armor, int Depth);
    private bool combatHasResult;
    private CombatSummary? lastCombat;
    private BattleSnapshot? clearedCombat;
    private readonly HashSet<int> combatBackupIds = [];
    private bool combatSawHeroAttack;
    private Attack? attack;
    private int? pendingHeroAttacker;
    private int pendingAttackDepth;

    private void ResetCombatResult()
    {
        combatHasResult = false; clearedCombat = null; combatBackupIds.Clear(); combatSawHeroAttack = false;
    }
    // An ATTACK block between two heroes opens the attack whose result ends the combat.
    private void ObserveHeroAttackBlock(string attackerReference, string defenderReference)
    {
        if (!combatOpen) return;
        clearedCombat = null;
        var attacker = Resolve(attackerReference); var defender = Resolve(defenderReference);
        if (attacker?.Hero == true)
        {
            combatSawHeroAttack = true;
            pendingHeroAttacker = attacker.Id; pendingAttackDepth = blocks.Count;
            if (defender?.Hero == true) StartAttack(attacker, defender);
        }
    }
    private void ObserveHeroAttackBlockEnd()
    {
        if (attack != null && attack.Depth == blocks.Count) CompleteAttack();
        if (pendingHeroAttacker != null && pendingAttackDepth == blocks.Count) pendingHeroAttacker = null;
    }
    private void ObserveHeroAttackDefender(Entity e, string tag, string value)
    {
        if (e.Id == gameId && tag == "PROPOSED_DEFENDER" && int.TryParse(value, out var defender)
            && defender > 0 && pendingHeroAttacker is int attackerId && attack == null
            && blocks.Count == pendingAttackDepth)
        {
            var a = Get(attackerId); var d = Get(defender);
            if (a.Hero && d.Hero) StartAttack(a, d);
        }
    }
    // The server can create the persistent next-turn copy after the setup
    // snapshot. Its explicit last-combat death marker links it to a dead
    // combat participant; it is not a deathrattle/reborn summon.
    private void TrackCombatBackups(Entity e, string tag, string value)
    {
        if (combatOpen && lastBattle?.Round == round && lastBattle.Trigger == "combat_setup_complete"
            && tag == "BACON_DIED_LAST_COMBAT" && value == "1" && e.Tag("ZONE") is "SETASIDE" or "6"
            && e.Number("COPIED_FROM_ENTITY_ID") is int originalId
            && lastBattle.FriendlyBoard.Concat(lastBattle.OpponentBoard).Any(card => card.EntityId == originalId)
            && entities.GetValueOrDefault(originalId)?.Tag("ZONE") is "GRAVEYARD" or "4") combatBackupIds.Add(e.Id);
        // Saved SETASIDE copies are restored after combat. A genuine summon or
        // reborn after an empty-board candidate means resolution is still open.
        if (clearedCombat != null && tag is "ZONE" or "CARDTYPE" && e.Tag("CARDTYPE") is "MINION" or "4"
            && e.Tag("ZONE") is "PLAY" or "1" && !combatBackupIds.Contains(e.Id)) clearedCombat = null;
    }
    private void StartAttack(Entity a, Entity d) => attack = new(a.Id, d.Id, a.Number("ATK"), d.Hp,
        ObservedArmor(d), blocks.Count);
    private void CompleteAttack()
    {
        var a = attack!; attack = null;
        var d = Get(a.Defender); var attacker = Get(a.Attacker);
        int? healthLost = a.Hp is int before && d.Hp is int after ? Math.Max(0, before - after) : null;
        int? armorLost = a.Armor is int ba && ObservedArmor(d) is int afterArmor ? Math.Max(0, ba - afterArmor) : null;
        int? applied = healthLost != null && armorLost != null ? healthLost + armorLost : null;
        // Ice Block prevents life loss after the winner's hero attack has begun.
        // The observed attack direction still proves victory/defeat.
        bool prevented = applied == 0 && a.AttackValue > 0 && d.Tag("IMMUNE") is "1";
        var issues = new List<string>();
        if (applied == null) issues.Add("missing_health_or_armor");
        if (localPlayer == null) issues.Add("local_identity_unknown");
        else if (spectating == true) issues.Add("spectator_log_perspective");
        else if (identity?.Source == "battlegrounds_log_local") issues.Add("log_local_binding");
        else if (identity?.Account == null) issues.Add("manual_identity_binding");
        if (coverageGap) issues.Add("coverage_gap");
        if (applied == 0 && !prevented) issues.Add("no_damage_observed");
        var localWon = Owner(attacker) == localPlayer;
        var localLost = Owner(d) == localPlayer;
        var outcome = (applied > 0 || prevented) && localPlayer != null ? localWon ? "win" : localLost ? "loss" : "unknown" : "unknown";
        var capEntity = entities.Values.FirstOrDefault(e => e.Number("BACON_COMBAT_DAMAGE_CAP") != null);
        int? cap = capEntity?.Tag("BACON_COMBAT_DAMAGE_CAP_ENABLED") is "1" ? capEntity.Number("BACON_COMBAT_DAMAGE_CAP") : null;
        lastCombat = new(round, localPlayer, Opponent(), outcome, a.Attacker, a.Defender,
            a.AttackValue, applied, healthLost, armorLost, cap, d.Hp is int hp ? hp <= 0 : null,
            issues.Count == 0 ? "observed" : "partial", issues, Perspective(),
            new PlayerStateSource("hero_attack", attacker.Id, d.Id, attacker.CardId,
                Snapshot(attacker).Name, Snapshot(d).Name, prevented ? "observed_hero_attack_prevented" : "observed_hero_attack_result"),
            LocalArmor: LocalHeroArmor());
        RememberHeroCombatSettlement(a.Hp, a.Armor, d, lastCombat);
        combatHasResult = true; Emit(EventKinds.CombatResult, lastCombat);
        if (lastCombat.Lethal == true)
        {
            var players = HistoryPlayers();
            EmitPlayerSnapshot(new PlayerStateFrame("lethal_combat", players, Perspective(), PlayerHistoryQuality(players), Owner(d)));
        }
    }
    // The local player's own persistent hero takes the combat damage directly (only opponent heroes are copies),
    // so its absolute armor read when the result is known is the armor it ends this combat with.
    private int? LocalHeroArmor() => localPlayer is int id && lastPlayerStates.TryGetValue(id, out var state)
        && state.HeroEntityId is int heroId && entities.TryGetValue(heroId, out var hero) ? ObservedArmor(hero) : null;
    private void ObserveClearedCombat()
    {
        if (!combatOpen || combatHasResult || combatSawHeroAttack || lastBattle?.Round != round
            || lastBattle.Trigger != "combat_setup_complete" || lastBattle.FriendlyBoard.Count == 0 || lastBattle.OpponentBoard.Count == 0) return;
        var board = CombatState("settled_deaths");
        if (CombatBoardsEmpty()) clearedCombat = board;
        else clearedCombat = null;
    }
    // Rendering omits unrevealed card IDs; proving emptiness must still count
    // every known live minion. Persistent saved copies are not combat summons.
    private bool CombatBoardsEmpty() => !entities.Values.Any(e => e.Tag("CARDTYPE") is "MINION" or "4"
        && e.Tag("ZONE") is "PLAY" or "1" && !combatBackupIds.Contains(e.Id)
        && (Owner(e) == localPlayer || Owner(e) == Opponent()));
    private void EndCombat(bool completed = false)
    {
        if (!combatOpen) return;
        if (attack != null) { Diagnose("incomplete_attack_block"); attack = null; clearedCombat = null; }
        if (lastBattle?.Round != round) CaptureBoard("late_snapshot");
        if (!combatHasResult)
        {
            var tie = completed && clearedCombat != null && !combatSawHeroAttack && !coverageGap
                && localPlayer != null && clearedCombat.LocalPlayerId == localPlayer && clearedCombat.OpponentPlayerId == Opponent()
                && CombatBoardsEmpty() && (blocks.Count == 0 || blocks.Count == 1 && blockContexts.Peek() is { BlockType: "TRIGGER", ActorEntityId: var actorId } && actorId == gameId);
            lastCombat = tie
                ? new(round, localPlayer, Opponent(), "tie", null, null, null, 0, 0, 0, null, false,
                    "observed", [], Perspective(), new PlayerStateSource("combat_board_clear", null, null, null, null, null, "observed_both_boards_eliminated"),
                    LocalArmor: LocalHeroArmor())
                : new(round, localPlayer, Opponent(), "unknown", null, null, null, null, null, null, null, null,
                    "partial", ["hero_attack_not_observed"], Perspective());
            Emit(EventKinds.CombatResult, lastCombat);
        }
        combatOpen = false;
        clearedCombat = null;
    }
}
