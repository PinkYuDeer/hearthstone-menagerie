using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>选手动作追踪器（Players/PlayerActivities.cs）：招募阶段持久英雄的酒馆等级上升。</summary>
public sealed class PlayerActivitiesTests
{
    [Fact]
    public void TierIncreaseMatchesTheSample()
    {
        var log = new ObserverLog("combat-game").FeedToEnd();
        var activity = Assert.Single(log.OfKind(EventKinds.PlayerActivity));
        Assert.Equal(("upgrade_tavern", 1, 2), (((PlayerActivity)activity.Data).Action,
            ((PlayerActivity)activity.Data).FromValue, ((PlayerActivity)activity.Data).ToValue));
        var upgraded = Assert.Single(log.OfKind(EventKinds.TavernUpgraded));
        Assert.Equal((5, 1, 2), (((RecruitmentAction)upgraded.Data).PlayerId,
            ((RecruitmentAction)upgraded.Data).FromTier, ((RecruitmentAction)upgraded.Data).ToTier));
        ObserverLog.AssertMatchesSample(activity);
        ObserverLog.AssertMatchesSample(upgraded);
    }
}
