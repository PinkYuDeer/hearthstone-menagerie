using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>经济追踪器（Recruitment/Economy.cs）：金币、已花金币与金币上限的快照和变化。</summary>
public sealed class EconomyTests
{
    [Fact]
    public void GoldSnapshotsAndSpendingMatchTheSample()
    {
        var log = new ObserverLog("spectated-shop-tie").FeedToEnd();
        var spent = Assert.Single(log.OfKind(EventKinds.EconomyChanged));
        var change = (EconomyChange)spent.Data;
        Assert.Equal(("RESOURCES_USED", "3", 0), (change.Tag, change.Value, change.After.AvailableCoins));
        var capped = new ObserverLog("attached-midgame").FeedToEnd().OfKind(EventKinds.EconomySnapshot);
        Assert.All(capped, e => Assert.Equal(10, ((EconomySnapshot)e.Data).CoinCap));
        foreach (var value in log.OfKind(EventKinds.EconomySnapshot).Concat(capped).Append(spent)) ObserverLog.AssertMatchesSample(value);
    }
}
