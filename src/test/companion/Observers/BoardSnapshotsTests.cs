using Zoo.Collector.Core;

namespace Zoo.Companion.Tests.Observers;

/// <summary>开战阵容追踪器（Combat/BoardSnapshots.cs）：服务端摆好双方阵容时一帧，漏看时战斗结束补一帧。</summary>
public sealed class BoardSnapshotsTests
{
    [Fact]
    public void SetupAndLateBoardsMatchTheSample()
    {
        var boards = new ObserverLog("combat-game").FeedToEnd().OfKind(EventKinds.BoardSnapshot);
        var frames = boards.Select(e => (BattleSnapshot)e.Data).ToArray();
        Assert.Equal(["combat_setup_complete", "late_snapshot"], frames.Select(f => f.Trigger));
        Assert.Equal([20], frames[0].FriendlyBoard.Select(m => m.EntityId));
        Assert.Equal([30], frames[0].OpponentBoard.Select(m => m.EntityId));
        Assert.Equal((5, 7), (frames[0].LocalPlayerId, frames[0].OpponentPlayerId));
        foreach (var value in boards) ObserverLog.AssertMatchesSample(value);
    }
}
