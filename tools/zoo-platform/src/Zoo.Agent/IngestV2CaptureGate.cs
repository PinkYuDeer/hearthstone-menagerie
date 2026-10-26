namespace Zoo.Agent;

/// <summary>Pure capture policy shared by the Agent tick loop and fixture tests.</summary>
public sealed record IngestV2CaptureDecision(string WebState, bool Upload, bool Backfill, string Reason);

public static class IngestV2CaptureGate
{
    public static IngestV2CaptureDecision Decide(string? webState, bool gameActive, bool captureActive)
    {
        var state = webState is "unpaired" or "paired_idle" or "in_room" ? webState : "unpaired";
        if (state != "in_room") return new(state, false, false, state == "paired_idle" ? "waiting_room" : "pairing_required");
        if (!gameActive) return new(state, false, false, "waiting_game");
        return new(state, true, !captureActive, captureActive ? "continue" : "backfill_from_game_start");
    }
}
