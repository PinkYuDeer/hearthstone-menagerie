using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>视角追踪器（SessionContext.cs）：对局类型、本机角色、观战开始与结束。</summary>
public sealed class SessionContextTests
{
    [Fact]
    public void SpectatorMarkersAndRolesMatchTheSample()
    {
        var log = new ObserverLog("spectated-shop-tie").FeedToEnd();
        var perspectives = log.OfKind(EventKinds.PerspectiveChanged).Select(ObserverLog.ProtocolPayload).ToArray();
        Assert.True(perspectives[0].GetProperty("isSpectating").GetBoolean());
        Assert.Contains(perspectives, p => p.TryGetProperty("watchedPlayerId", out var watched) && watched.GetInt32() == 5);
        Assert.False(perspectives[^1].GetProperty("isSpectating").GetBoolean());
        var ended = Assert.Single(log.OfKind(EventKinds.SpectatorEnded));
        var roles = log.OfKind(EventKinds.RoleChanged).Select(e => ObserverLog.ProtocolPayload(e).GetProperty("localRole").GetString());
        Assert.Contains("spectator", roles);
        foreach (var value in log.Events.Where(e => e.Kind is EventKinds.PerspectiveChanged or EventKinds.SessionContext
            or EventKinds.RoleChanged).Append(ended)) ObserverLog.AssertMatchesSample(value);
    }
}
