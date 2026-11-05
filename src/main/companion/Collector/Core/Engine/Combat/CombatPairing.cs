namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private void CaptureScheduledCombatPairing()
    {
        // In duos the dummy combat controller can move from the scheduled
        // opponent to their teammate during this same round. Preserve both:
        // this boundary pairing is not the final hero attack participant.
        if (localPlayer is not int player) return;
        var declared = entities.Values.FirstOrDefault(e => RealPlayerEntity(e) && e.PlayerId == player);
        if (declared?.Number("NEXT_OPPONENT_PLAYER_ID") is not int opponent || opponent <= 0 || opponent == player) return;
        Emit("combat_pairing", new CombatPairing(player, opponent, "scheduled_at_combat_boundary",
            "scheduled_at_combat_boundary", ["entity:" + declared.Id + ":NEXT_OPPONENT_PLAYER_ID", "even_turn_combat_boundary"]));
    }
}
