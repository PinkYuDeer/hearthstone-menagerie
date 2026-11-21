using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>开战保护追踪器（Combat/CombatStartProtection.cs）：开战时各选手的生命、护甲、伤害上限与寒冰屏障。</summary>
public sealed class CombatStartProtectionTests
{
    [Fact]
    public void PhaseMarkerAndSetupFramesMatchTheSample()
    {
        var frames = new ObserverLog("spectated-shop-tie").FeedToEnd().OfKind(EventKinds.CombatStartProtection);
        var data = frames.Select(e => (CombatStartProtection)e.Data).ToArray();
        Assert.Equal(["combat_phase_start", "combat_setup_complete"], data.Select(d => d.Trigger));
        var carol = data[^1].Players.Single(p => p.PlayerId == 5);
        Assert.Equal((30, 4), (carol.Health, carol.Armor));
        foreach (var value in frames) ObserverLog.AssertMatchesSample(value);
    }
}
