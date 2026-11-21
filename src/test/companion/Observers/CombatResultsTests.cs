using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>战斗结果追踪器（Combat/CombatResults.cs）：英雄攻击、双方清场、都没看到；战果带本人英雄当时的护甲。</summary>
public sealed class CombatResultsTests
{
    [Fact]
    public void HeroAttackClearedBoardsAndUnseenCombatsMatchTheSample()
    {
        var attacked = new ObserverLog("combat-game").FeedToEnd().OfKind(EventKinds.CombatResult);
        var tied = new ObserverLog("spectated-shop-tie").FeedToEnd().OfKind(EventKinds.CombatResult);
        Assert.Equal(["win", "unknown"], attacked.Select(e => ((CombatSummary)e.Data).Outcome));
        var win = (CombatSummary)attacked[0].Data;
        Assert.Equal((10, 12, 5), (win.AttackerEntityId, win.DefenderEntityId, win.DamageApplied));
        Assert.Equal(3, win.LocalArmor);
        Assert.Equal("tie", Assert.Single(tied.Select(e => ((CombatSummary)e.Data).Outcome)));
        foreach (var value in attacked.Concat(tied)) ObserverLog.AssertMatchesSample(value);
    }
}
