namespace Zoo.Collector.Core;

// board_snapshot: both combat boards when the server finishes combat setup, or late when it was missed.
public sealed partial class CollectorEngine
{
    private BattleSnapshot? lastBattle;
    private readonly HashSet<int> preparedBoardRounds = [];
    private void CaptureBoard(string reason)
    {
        if (reason == "combat_setup_complete" && !preparedBoardRounds.Add(round)) return;
        if (reason != "combat_setup_complete" && lastBattle?.Round == round) return;
        var opponent = Opponent();
        var quality = localPlayer == null ? "local_identity_unknown" : coverageGap ? "coverage_gap"
            : spectating == true ? "spectator_log_perspective"
            : identity?.Source == "battlegrounds_log_local" ? "log_local_binding"
            : identity?.Account == null ? "manual_identity_binding" : reason;
        EntitySnapshot[] Board(int? player) => player == null ? [] : entities.Values
            .Where(e => e.Tag("CARDTYPE") is "MINION" or "4" && e.Tag("ZONE") is "PLAY" or "1" && Owner(e) == player)
            .OrderBy(e => e.Number("ZONE_POSITION")).Select(Snapshot).ToArray();
        var friendly = Board(localPlayer); var remote = Board(opponent);
        bool Complete(int? player, EntitySnapshot[] board) => reason == "combat_setup_complete" && !coverageGap
            && spectating != true && player is > 0 && board.Length <= 7
            && board.All(e => e.DefinitionComplete == true && e.Position is > 0 and <= 7)
            && board.Select(e => e.Position).Distinct().Count() == board.Length
            && !entities.Values.Any(e => Owner(e) == player && e.Tag("ZONE") is "PLAY" or "1"
                && (!e.DefinitionComplete || e.Tag("CARDTYPE") == null));
        lastBattle = new(round, phase, localPlayer, opponent, friendly, remote, Players(), quality, Perspective(), reason,
            Complete(localPlayer, friendly), Complete(opponent, remote));
        if (reason == "combat_setup_complete")
        {
            var initialIds = lastBattle.FriendlyBoard.Concat(lastBattle.OpponentBoard).Select(e => e.EntityId).ToHashSet();
            foreach (var saved in entities.Values.Where(e => e.Tag("CARDTYPE") is "MINION" or "4"
                && e.Tag("ZONE") is "SETASIDE" or "6" && e.Number("COPIED_FROM_ENTITY_ID") is int original && initialIds.Contains(original)))
                combatBackupIds.Add(saved.Id);
        }
        EmitBoardSnapshot(lastBattle);
        if (reason == "combat_setup_complete") CaptureCombatStartProtection(reason);
    }
    // Tag 3533 drops from 1 to 0 once the server has placed both combat boards.
    private void ObserveCombatSetupMarker(string tag, string? old, string value)
    {
        if (tag == "3533" && old == "1" && value == "0" && combatOpen)
            CaptureBoard("combat_setup_complete");
    }
    private void EmitBoardSnapshot(BattleSnapshot snapshot) => Emit(EventKinds.BoardSnapshot, snapshot);
}
