using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>出局与名次追踪器（Players/PlayerOutcomes.cs）：榜位、PLAYSTATE、持久英雄的致命变化与本人投降。</summary>
public sealed class PlayerOutcomesTests
{
    [Fact]
    public void RanksDeathsTerminalStatesAndConcessionMatchTheSample()
    {
        var outcomes = new ObserverLog("combat-game").FeedToEnd().OfKind(EventKinds.PlayerOutcome);
        var data = outcomes.Select(e => (PlayerOutcome)e.Data).ToArray();
        Assert.Contains(data, o => o.PlayerId == 7 && o.Eliminated == true && o.PlacementStatus == "final" && o.FinalPlacement == 2);
        Assert.Contains(data, o => o.PlayerId == 5 && o.PlayState == "WON" && o.FinalPlacement == 1);
        var conceded = ObserverScenarios.LiveGame().OfKind(EventKinds.PlayerOutcome)
            .Single(e => ((PlayerOutcome)e.Data).PlayState == "CONCEDED");
        Assert.Equal((5, true), (((PlayerOutcome)conceded.Data).PlayerId, ((PlayerOutcome)conceded.Data).Eliminated));
        foreach (var value in outcomes.Append(conceded)) ObserverLog.AssertMatchesSample(value);
    }
}
