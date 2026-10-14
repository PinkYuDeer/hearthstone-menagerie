using Zoo.Collector.Core;

internal static class IdentityMetadataChecks
{
    private sealed class Sink : IEventSink { public void Write(CollectorEvent value) { } }
    public static void Register(Action<string, Action> run)
    {
        run("评分延迟初始化与分项补读保留完整身份和真实零分", () =>
        {
            var first = new IdentityObservation("测试#1000", new("1", "1"), null, [], "full", DateTimeOffset.UtcNow);
            var solo = first with { BattleTag = null, Account = null, Source = "metadata", Rating = new(0, null) };
            var merged = IdentityMetadata.Merge(first, solo);
            merged = IdentityMetadata.Merge(merged, solo with { Rating = new(null, 6500) });
            if (merged.BattleTag != first.BattleTag || merged.Account != first.Account || merged.Rating != new BattlegroundsRating(0, 6500))
                throw new Exception("Metadata erased identity or one rating mode.");
            var other = IdentityMetadata.Merge(merged, first with { Account = new("1", "2"), Rating = null });
            if (other.Rating != null) throw new Exception("New account inherited old rating.");
            var engine = new CollectorEngine(new Sink());
            engine.ObserveIdentity(first);
            engine.ObserveIdentity(solo);
            engine.ObserveIdentity(solo with { Rating = new(null, 6500) });
            if (engine.GetStatus().Rating != merged.Rating) throw new Exception("Core did not merge partial rating reads.");
        });
        run("当前对局补读到尾部后即使没有新日志也能读取大厅名称", () =>
        {
            var engine = new CollectorEngine(new Sink()); long offset = 0;
            void Feed(string line) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + line,
                "latest-current-game", ++offset, DateTimeOffset.UtcNow, Historical: true));
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("tag=HERO_ENTITY value=10");
            Feed("FULL_ENTITY - Creating ID=10 CardID=HERO_TEST");
            Feed("tag=CARDTYPE value=HERO"); Feed("tag=PLAYER_ID value=1"); Feed("tag=ZONE value=PLAY");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            var observation = new IdentityObservation(null, null, "current-game", [new(1, "已登录玩家#1000", new("1", "1"), "HERO_TEST")],
                "metadata", DateTimeOffset.UtcNow, Rating: new(6000, 7000));
            engine.ObserveIdentity(observation);
            if (engine.GetStatus().Players.Single(p => p.PlayerId == 1).Name == "已登录玩家#1000")
                throw new Exception("Ordinary historical replay accepted current lobby names.");
            engine.ObserveIdentity(observation, currentLogCaughtUp: true);
            if (engine.GetStatus().Players.Single(p => p.PlayerId == 1).Name != "已登录玩家#1000" || engine.GetStatus().Rating?.Duos != 7000)
                throw new Exception("Caught-up current game failed to apply metadata without a new log line.");
        });
    }
}
