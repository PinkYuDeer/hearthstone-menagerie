using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>对局边界追踪器（GameLifecycle.cs）：版本号、开局、中途接入、被新开局打断、断流、结束与本人投降。</summary>
public sealed class GameLifecycleTests
{
    [Fact]
    public void StartsGapsInterruptionsAndEndsMatchTheSample()
    {
        var attached = new ObserverLog("attached-midgame").FeedToEnd();
        Assert.Equal(["missing_create_game", "restored_game_snapshot"],
            attached.OfKind(EventKinds.CoverageGap).Select(e => ObserverLog.ProtocolPayload(e).GetProperty("reason").GetString()));
        // Both later CREATE_GAME lines arrive while a game is active.
        var interrupted = attached.OfKind(EventKinds.SessionInterrupted);
        Assert.Equal(2, interrupted.Count);
        var finished = new ObserverLog("combat-game").FeedToEnd();
        var build = Assert.Single(finished.OfKind(EventKinds.GameBuildObserved));
        Assert.Equal("230000", ObserverLog.ProtocolPayload(build).GetProperty("build").GetString());
        var live = ObserverScenarios.LiveGame();
        var rotated = Assert.Single(live.OfKind(EventKinds.CoverageGap));
        Assert.Equal("unknown", ObserverLog.ProtocolPayload(rotated).GetProperty("disconnectIntent").GetString());
        var conceded = live.OfKind(EventKinds.GameEnded)[0];
        Assert.Equal("local_concession", ObserverLog.ProtocolPayload(conceded).GetProperty("reason").GetString());
        foreach (var value in attached.OfKind(EventKinds.CoverageGap).Concat(attached.OfKind(EventKinds.GameStarted))
            .Concat(finished.OfKind(EventKinds.GameEnded)).Concat(interrupted).Concat([build, rotated, conceded]))
            ObserverLog.AssertMatchesSample(value);
    }
}
