using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>本人身份追踪器（Players/LocalIdentity.cs）：日志里唯一真人与假人组合推出的本机账户，以及进程读到的身份。</summary>
public sealed class LocalIdentityTests
{
    [Fact]
    public void LogBindingAndMemoryIdentityMatchTheSample()
    {
        var fromLog = new ObserverLog("combat-game").FeedToEnd().OfKind(EventKinds.IdentityObserved);
        Assert.All(fromLog, e => Assert.Equal("battlegrounds_log_local", ObserverLog.ProtocolPayload(e).GetProperty("source").GetString()));
        Assert.Equal("Alice#1111", ObserverLog.ProtocolPayload(fromLog[^1]).GetProperty("battleTag").GetString());
        var live = ObserverScenarios.LiveGame();
        var memory = Assert.Single(live.OfKind(EventKinds.IdentityObserved), e => ((IdentityObservation)e.Data).Source == "memory");
        Assert.Equal(5, live.Engine.GetStatus().LocalPlayerId);
        foreach (var value in fromLog.Append(memory)) ObserverLog.AssertMatchesSample(value);
    }
}
