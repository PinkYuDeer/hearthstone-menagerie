using Zoo.Collector.Core;

internal static class UsefulLogObservationChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    public static void Register(Action<string, Action> run)
    {
        run("额外日志信息保留资源/任务/下轮对手原值，忽略初始化与假人资源", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink);
            var offset = 0L;
            void Feed(string text) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
                "useful-fixture", ++offset, DateTimeOffset.UtcNow));
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("tag=RESOURCES value=10"); Feed("tag=RESOURCES_USED value=0");
            if (sink.Events.Any(e => e.Data is LogObservation)) throw new Exception("初始化不能冒充资源变化");
            Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=3");
            var resource = sink.Events.Select(e => e.Data).OfType<LogObservation>().Single();
            if (resource.Category != "resources" || resource.BeforeValue != "0" || resource.Value != "3"
                || resource.Fields["RESOURCES"] != "10" || resource.PlayerId != 1) throw new Exception("资源原值不完整");
            Feed("TAG_CHANGE Entity=2 tag=RESOURCES_USED value=3");
            if (sink.Events.Select(e => e.Data).OfType<LogObservation>().Count() != 1) throw new Exception("重复字段产生事件");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]"); Feed("tag=BACON_DUMMY_PLAYER value=1");
            Feed("TAG_CHANGE Entity=3 tag=RESOURCES value=7");
            if (sink.Events.Select(e => e.Data).OfType<LogObservation>().Count() != 1) throw new Exception("假人资源被当作玩家");
            Feed("TAG_CHANGE Entity=2 tag=NEXT_OPPONENT_PLAYER_ID value=4");
            Feed("TAG_CHANGE Entity=[entityName=任务甲 id=30 zone=SECRET zonePos=0 cardId=BG_OldGod player=1] tag=QUEST_PROGRESS value=2");
            Feed("TAG_CHANGE Entity=30 tag=QUEST_PROGRESS_TOTAL value=4");
            if (!sink.Events.Select(e => e.Data).OfType<LogObservation>().Any(e => e.Category == "next_opponent" && e.Value == "4")
                || !sink.Events.Select(e => e.Data).OfType<LogObservation>().Any(e => e.Category == "objective" && e.Fields.GetValueOrDefault("QUEST_PROGRESS") == "2" && e.Fields.GetValueOrDefault("QUEST_PROGRESS_TOTAL") == "4"))
                throw new Exception("任务或下轮对手缺失");
        });
        run("英雄技能进度与饰品进度分开，并保留进度实体的玩家归属", () =>
        {
            var sink = new Sink(); var engine = new CollectorEngine(sink); var offset = 0L;
            void Feed(string text) => engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + text,
                "progress-fixture", ++offset, DateTimeOffset.UtcNow));
            Feed("CREATE_GAME");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=2]");
            Feed("FULL_ENTITY - Creating ID=100 CardID=BG30_HERO_304p");
            Feed("tag=CARDTYPE value=HERO_POWER"); Feed("tag=CONTROLLER value=1"); Feed("tag=ZONE value=SETASIDE");
            Feed("tag=TAG_SCRIPT_DATA_NUM_1 value=0");
            Feed("TAG_CHANGE Entity=100 tag=TAG_SCRIPT_DATA_NUM_1 value=1");
            Feed("TAG_CHANGE Entity=100 tag=TAG_SCRIPT_DATA_NUM_1 value=2");
            Feed("FULL_ENTITY - Creating ID=200 CardID=BG36_MagicItem_309");
            Feed("tag=CARDTYPE value=BATTLEGROUND_TRINKET"); Feed("tag=CONTROLLER value=2"); Feed("tag=ZONE value=PLAY");
            Feed("tag=BACON_HERO_FIRST_TRINKET_LEADERBOARD_SDN1 value=1");
            Feed("TAG_CHANGE Entity=200 tag=BACON_HERO_FIRST_TRINKET_LEADERBOARD_SDN1 value=2");
            var observations = sink.Events.Select(e => e.Data).OfType<LogObservation>().ToArray();
            var hero = observations.Where(e => e.Category == "hero_power_progress").ToArray();
            var trinket = observations.Where(e => e.Category == "trinket_progress").ToArray();
            if (hero.Length != 2 || hero.Any(e => e.PlayerId != 1) || hero.Last().Fields["TAG_SCRIPT_DATA_NUM_1"] != "2")
                throw new Exception("英雄技能进度或己方归属缺失");
            if (trinket.Length != 1 || trinket[0].PlayerId != 2 || trinket[0].Value != "2")
                throw new Exception("饰品进度或对手归属缺失");
            if (observations.Any(e => e.Category == "trinket_progress" && e.CardId == "BG30_HERO_304p")
                || observations.Any(e => e.Category == "hero_power_progress" && e.CardId == "BG36_MagicItem_309"))
                throw new Exception("英雄技能与饰品进度串类");
        });
    }
}
