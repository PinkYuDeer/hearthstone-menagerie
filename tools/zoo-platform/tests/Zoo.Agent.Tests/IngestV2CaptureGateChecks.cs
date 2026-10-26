using Zoo.Agent;

internal static class IngestV2CaptureGateChecks
{
    public static Task DecisionsFollowWebsiteAndGameState()
    {
        var outside = IngestV2CaptureGate.Decide("paired_idle", true, false);
        Require(!outside.Upload && outside.Reason == "waiting_room", "paired idle must not upload");
        var idle = IngestV2CaptureGate.Decide("in_room", false, true);
        Require(!idle.Upload && idle.Reason == "waiting_game", "room without a game must not upload");
        var entry = IngestV2CaptureGate.Decide("in_room", true, false);
        Require(entry.Upload && entry.Backfill && entry.Reason == "backfill_from_game_start", "midgame entry must backfill");
        var leave = IngestV2CaptureGate.Decide("paired_idle", true, true);
        Require(!leave.Upload && !leave.Backfill, "leaving room must stop upload");
        return Task.CompletedTask;
    }

    private static void Require(bool value, string message)
    { if (!value) throw new Exception(message); }
}
