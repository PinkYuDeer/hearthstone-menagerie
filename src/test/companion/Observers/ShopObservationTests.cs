using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>商店追踪器（Recruitment/ShopObservation.cs）：酒馆在售的随从与玩家按下的商店按钮。</summary>
public sealed class ShopObservationTests
{
    [Fact]
    public void OffersAndBuyActionMatchTheSample()
    {
        var log = new ObserverLog("spectated-shop-tie").FeedToEnd();
        var action = Assert.Single(log.OfKind(EventKinds.ShopAction));
        var bought = (RecruitmentAction)action.Data;
        Assert.Equal(("buy_minion", 5, 31), (bought.Action, bought.PlayerId, bought.TargetEntityId));
        var shops = log.OfKind(EventKinds.ShopSnapshot);
        Assert.Equal([[], [32]], shops.Select(e => ((ShopSnapshot)e.Data).Offers.Select(o => o.EntityId).ToArray()));
        foreach (var value in shops.Append(action)) ObserverLog.AssertMatchesSample(value);
    }
}
