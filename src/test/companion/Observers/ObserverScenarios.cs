namespace Zoo.Companion.Tests.Observers;

/// <summary>合成日志加上伴侣运行中才有的调用（身份读取、断流、当前状态、本人投降、名单恢复）。
/// 观察器重构前后各跑一次，输出应逐字节相同；设 ZOO_OBSERVER_DUMP=&lt;目录&gt; 时把每个场景的事件流写出来比对。</summary>
public sealed class ObserverScenarios
{
    private static readonly Zoo.Collector.Core.AccountKey Alice = new("144115198130930503", "11111111");
    private static readonly Zoo.Collector.Core.AccountKey Watcher = new("144115198130930503", "99999999");

    public static IReadOnlyDictionary<string, Func<ObserverLog>> All { get; } = new Dictionary<string, Func<ObserverLog>>
    {
        ["combat-game"] = () => new ObserverLog("combat-game").FeedToEnd(),
        ["spectated-shop-tie"] = () => new ObserverLog("spectated-shop-tie").FeedToEnd(),
        ["attached-midgame"] = () => new ObserverLog("attached-midgame").FeedToEnd(),
        ["combat-game-live"] = LiveGame,
        ["spectated-live"] = LiveSpectator,
    };

    /// <summary>本人对局：身份读取、当前状态重建、名单恢复、断流，最后本人投降。</summary>
    public static ObserverLog LiveGame()
    {
        var log = new ObserverLog("combat-game", historical: false).FeedThrough("PlayerName=Bob#2222");
        var at = ObserverLog.ObservedAt;
        log.Engine.ObserveIdentity(new("Alice#1111", Alice, "uuid-1",
            [new(5, "Alice#1111", Alice, "TB_BaconShop_HERO_01"), new(7, "Bob#2222", null, "TB_BaconShop_HERO_02")],
            "memory", at, IsSpectating: false));
        log.FeedThrough("tag=TURN value=3");
        log.Engine.CaptureCurrentObservation("current-observation", at);
        log.Engine.RestoreRecordedPlayerNames(log.Engine.GetStatus().SessionId!, [new(7, "Bobby#2222", null, "TB_BaconShop_HERO_02")]);
        log.Engine.NotifySourceGap("log_rotated", "fixture:combat-game", at);
        log.FeedThrough("tag=TURN value=4");
        log.Engine.ObserveLocalConcession(at);
        return log.FeedToEnd();
    }

    /// <summary>观战：进程读到的观战状态与另一个账户的身份。</summary>
    public static ObserverLog LiveSpectator()
    {
        var log = new ObserverLog("spectated-shop-tie", historical: false).FeedThrough("tag=TURN value=1");
        log.Engine.ObserveIdentity(new("Zed#9999", Watcher, "uuid-2", [], "memory", ObserverLog.ObservedAt, IsSpectating: true));
        return log.FeedToEnd();
    }

    [Fact]
    public void EveryScenarioIsDeterministic()
    {
        var dump = Environment.GetEnvironmentVariable("ZOO_OBSERVER_DUMP");
        if (!string.IsNullOrEmpty(dump)) Directory.CreateDirectory(dump);
        foreach (var (name, run) in All)
        {
            var first = run().Serialize();
            Assert.NotEmpty(first);
            Assert.Equal(first, run().Serialize());
            if (!string.IsNullOrEmpty(dump)) File.WriteAllText(Path.Combine(dump, name + ".jsonl"), first);
        }
    }
}
