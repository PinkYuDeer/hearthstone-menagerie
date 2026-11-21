using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>选手帧追踪器（Players/PlayerHistory.cs）：各边界的选手帧与每次变化。</summary>
public sealed class PlayerHistoryTests
{
    [Fact]
    public void BoundaryFramesAndChangesMatchTheSample()
    {
        var log = new ObserverLog("combat-game").FeedToEnd();
        var frames = log.OfKind(EventKinds.PlayerSnapshot);
        Assert.Equal(["identity_observed", "initial", "round_start", "intra_round_change", "game_end"],
            frames.Select(e => ((PlayerStateFrame)e.Data).Boundary).Distinct());
        var hit = log.OfKind(EventKinds.PlayerChanged).Select(e => (PlayerStateChange)e.Data).First();
        Assert.Equal((7, 30, 25), (hit.PlayerId, hit.Before!.Health, hit.After.Health));
        Assert.Equal("hero_attack", hit.Source?.Kind);
        foreach (var value in frames.Concat(log.OfKind(EventKinds.PlayerChanged))) ObserverLog.AssertMatchesSample(value);
    }
}
