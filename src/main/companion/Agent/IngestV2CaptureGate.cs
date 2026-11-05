using Zoo.Collector.Core;

namespace Zoo.Agent;

/// <summary>Pure capture policy shared by the Agent tick loop and fixture tests.</summary>
public sealed record IngestV2CaptureDecision(string WebState, bool GameActive, bool Upload, bool Backfill, string Reason);

public static class IngestV2CaptureGate
{
    public static IngestV2CaptureDecision Decide(string? webState, bool gameActive, bool captureActive)
    {
        var state = webState is "unpaired" or "paired_idle" or "in_room" ? webState : "unpaired";
        if (state != "in_room") return new(state, gameActive, false, false, state == "paired_idle" ? "waiting_room" : "pairing_required");
        if (!gameActive) return new(state, false, false, false, "waiting_game");
        return new(state, true, true, !captureActive, captureActive ? "continue" : "backfill_from_game_start");
    }

    public static IngestV2CaptureDecision Decide(string? webState, GameStateSnapshot? game, bool captureActive)
    {
        var state = webState is "unpaired" or "paired_idle" or "in_room" ? webState : "unpaired";
        bool gameActive = game?.State is "hero_select" or "shop" or "combat" or "in_game" or "game_over";
        if (state != "in_room") return new(state, gameActive, false, false, state == "paired_idle" ? "waiting_room" : "pairing_required");
        bool battlegrounds = game?.GameType is "GT_BATTLEGROUNDS" or "GT_BATTLEGROUNDS_FRIENDLY" or "BATTLEGROUNDS";
        bool playable = game?.State is "hero_select" or "shop" or "combat" or "in_game"
            || captureActive && game?.State == "game_over";
        if (!battlegrounds || !playable) return new(state, gameActive, false, false, !battlegrounds ? "waiting_battlegrounds" : "waiting_game");
        return new(state, true, true, !captureActive, captureActive ? "continue" : "backfill_from_game_start");
    }
}
