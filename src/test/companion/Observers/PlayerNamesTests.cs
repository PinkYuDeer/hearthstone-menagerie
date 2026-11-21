using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>选手名追踪器（Players/PlayerNames.cs）：座位登记、日志里的名字、同局状态恢复的名单。</summary>
public sealed class PlayerNamesTests
{
    [Fact]
    public void RegistrationsNamesAndRestoredNamesMatchTheSample()
    {
        var log = ObserverScenarios.LiveGame();
        var registered = log.OfKind(EventKinds.PlayerRegistered);
        Assert.Equal([5, 16], registered.Select(e => ObserverLog.ProtocolPayload(e).GetProperty("playerId").GetInt32()));
        var names = log.OfKind(EventKinds.PlayerNameObserved);
        Assert.Equal(["Alice#1111", "Bob#2222"], names.Select(e => ObserverLog.ProtocolPayload(e).GetProperty("name").GetString()));
        var restored = Assert.Single(log.OfKind(EventKinds.PlayerNamesRestored));
        Assert.Equal("same_session_status", ObserverLog.ProtocolPayload(restored).GetProperty("source").GetString());
        foreach (var value in registered.Concat(names).Append(restored)) ObserverLog.AssertMatchesSample(value);
    }
}
