namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    // Rebuilding a parser locally is not a replay request to the receiver. Emit
    // only its current state; prior combat results/actions remain unreported.
    public void CaptureCurrentObservation(string sourceId, DateTimeOffset observedAt)
    {
        lock (gate)
        {
            if (!active || sessionId is null) return;
            input = new("", sourceId, observedAt.UtcTicks, observedAt); ordinal = 0; logTime = null;
            Emit("round_changed", new { turn = rawTurn, round, phase });
            Emit("player_snapshot", new PlayerStateFrame("midgame_start", HistoryPlayers(), Perspective(), "coverage_gap"));
            CaptureEconomy("midgame_start");
            foreach (var counter in recruitmentCounters.Values) { counter.LastSignature = null; PublishRecruitmentCounters(counter); }
            if (phase == "hero_selection") CaptureCurrentHeroSelectionObservation();
            else if (phase == "recruit")
            {
                lastRecruitmentSignature = null;
                CaptureRecruitmentState(RecruitmentState("midgame_start"));
                if (lastShop?.Round == round) Emit("shop_snapshot", lastShop);
            }
            else if (lastBattle?.Round == round) Emit("board_snapshot", lastBattle);
        }
    }
}
