using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>回合时钟追踪器（RoundClock.cs）：TURN 推进回合与阶段，2022 标记开战。</summary>
public sealed class RoundClockTests
{
    [Fact]
    public void TurnsAndCombatMarkerMatchTheSample()
    {
        var log = new ObserverLog("combat-game").FeedToEnd();
        var rounds = log.OfKind(EventKinds.RoundChanged);
        Assert.Equal(["0/0/hero_selection", "1/1/recruit", "2/1/combat", "3/2/recruit", "4/2/combat"], rounds.Select(e =>
        {
            var payload = ObserverLog.ProtocolPayload(e);
            return $"{payload.GetProperty("turn")}/{payload.GetProperty("round")}/{payload.GetProperty("phase").GetString()}";
        }));
        var started = Assert.Single(log.OfKind(EventKinds.CombatStarted));
        Assert.Equal(1, ObserverLog.ProtocolPayload(started).GetProperty("round").GetInt32());
        foreach (var value in rounds.Append(started)) ObserverLog.AssertMatchesSample(value);
    }
}
