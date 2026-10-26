using Zoo.Agent;
using Zoo.Collector.Core;

internal static class IngestV2CaptureGateChecks
{
    public static Task DecisionsFollowWebsiteAndGameState()
    {
        var outside = IngestV2CaptureGate.Decide("paired_idle", true, false);
        Require(!outside.Upload && outside.Reason == "waiting_room", "paired idle must not upload");
        var idle = IngestV2CaptureGate.Decide("in_room", null, true);
        Require(!idle.Upload && idle.Reason == "waiting_battlegrounds", "room without a recognized game must not upload");
        var game = new GameStateSnapshot("shop", "GAMEPLAY", 3, false, "fixture", DateTimeOffset.UtcNow, "GT_BATTLEGROUNDS");
        var entry = IngestV2CaptureGate.Decide("in_room", game, false);
        Require(entry.Upload && entry.Backfill && entry.Reason == "backfill_from_game_start", "midgame entry must backfill");
        var leave = IngestV2CaptureGate.Decide("paired_idle", game, true);
        Require(!leave.Upload && !leave.Backfill, "leaving room must stop upload");
        var unknown = IngestV2CaptureGate.Decide("in_room", game with { GameType = null }, false);
        Require(!unknown.Upload && unknown.Reason == "waiting_battlegrounds", "unknown game type must not upload");
        var finished = IngestV2CaptureGate.Decide("in_room", game with { State = "game_over" }, true);
        Require(finished.Upload, "an active capture may flush its game-over tail");
        return Task.CompletedTask;
    }

    private static void Require(bool value, string message)
    { if (!value) throw new Exception(message); }
}
