using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>战斗过程追踪器（Combat/CombatTracing.cs）：每次攻击与外层效果块。</summary>
public sealed class CombatTracingTests
{
    [Fact]
    public void AttacksAndEffectsMatchTheSample()
    {
        var traces = new ObserverLog("combat-game").FeedToEnd().OfKind(EventKinds.CombatTrace);
        Assert.Equal(["attack:20>30", "combat_effect:1>", "attack:10>12"], traces.Select(e =>
        {
            var trace = (CombatTrace)e.Data;
            return $"{trace.Action}:{trace.ActorEntityId}>{trace.TargetEntityId}";
        }));
        foreach (var value in traces) ObserverLog.AssertMatchesSample(value);
    }
}
