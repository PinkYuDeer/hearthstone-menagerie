namespace Zoo.Collector.Core;

// round_changed, combat_started: the game clock as the log advances it.
public sealed partial class CollectorEngine
{
    // GameEntity TURN counts half rounds: odd turns recruit, even turns fight.
    // Tag 2022 dropping from 1 to 0 marks the start of combat itself.
    private void ObserveRoundClockTag(Entity e, string tag, string value, string? old)
    {
        if (tag == "TURN" && e.Id == gameId && int.TryParse(value, out var turn))
        {
            if (turn > 0)
            {
                var nextRound = (turn + 1) / 2;
                var nextPhase = turn % 2 == 0 ? "combat" : "recruit";
                if (phase == "recruit" && (nextRound != round || nextPhase != phase))
                    CompleteRecruitmentBlock("recruit_end");
                if (combatOpen && (nextRound != round || nextPhase == "recruit")) EndCombat(completed: nextPhase == "recruit");
                rawTurn = turn; round = nextRound; phase = nextPhase;
                if (nextPhase == "combat" && !combatOpen) { combatOpen = true; ResetCombatResult(); }
                EmitRoundChanged(turn, round, phase);
                if (nextPhase == "combat") CaptureScheduledCombatPairing();
                CapturePlayerBoundary();
                CaptureEconomy("round_start");
                if (nextPhase == "combat") CaptureCombatStartProtection("combat_phase_start");
            }
        }
        if (tag == "2022" && old == "1" && value == "0")
        {
            if (rawTurn > 0 && rawTurn % 2 != 0) Diagnose("combat_marker_during_recruit");
            else
            {
                phase = "combat"; combatOpen = true; ResetCombatResult();
                Emit(EventKinds.CombatStarted, new { round });
                CaptureCombatStartProtection("combat_started_marker");
            }
        }
    }
    private void EmitRoundChanged(int turn, int round, string phase, string? evidence = null)
    {
        if (evidence == null) Emit(EventKinds.RoundChanged, new { turn, round, phase });
        else Emit(EventKinds.RoundChanged, new { turn, round, phase, evidence });
    }
}
