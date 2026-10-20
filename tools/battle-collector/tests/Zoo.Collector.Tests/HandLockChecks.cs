using System.Text.Json;
using Zoo.Collector.Core;

internal static class HandLockChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Fixture
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Fixture()
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]");
            Feed("tag=BACON_DUMMY_PLAYER value=1");
            Engine.ObserveIdentity(new("本人#1000", new("1", "1"), "hand-lock-fixture", [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "BGS_004", "MINION", 1);
            Feed("tag=UNPLAYABLE_VISUALS value=1");
            Card(11, "BG36_884", "BATTLEGROUND_SPELL", 2);
            Feed("tag=2798 value=2");
            Card(12, "GAME_005", "SPELL", 3);
            Feed("tag=LITERALLY_UNPLAYABLE value=1"); Feed("tag=COST value=99");
            Feed("TAG_CHANGE Entity=2 tag=RESOURCES value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1"); Engine.FinishInput();
        }
        public void Feed(string line) => Engine.Feed(new("D 12:00:00.0000000 GameState.DebugPrintPower() - " + line,
            "hand-lock", ++offset, DateTimeOffset.UtcNow));
        public void Card(int id, string cardId, string type, int position)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={cardId}");
            foreach (var tag in new[] { $"CARDTYPE value={type}", "CONTROLLER value=1", "ZONE value=HAND", $"ZONE_POSITION value={position}" })
                Feed("tag=" + tag);
        }
        public RecruitmentStateFrame Latest => Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last();
        public int SnapshotCount => Sink.Events.Count(e => e.Kind == "recruitment_snapshot");
        public EntitySnapshot Hand(int id) => Latest.Hand.Single(card => card.EntityId == id);
        public void Flush() => Engine.FlushRecruitmentObservation();
    }

    public static void Register(Action<string, Action> run)
    {
        run("手牌锁定仅由UNPLAYABLE_VISUALS文字或2798数字正值证明，零值解除并保留其他位", () =>
        {
            foreach (var tag in new[] { "UNPLAYABLE_VISUALS", "2798" })
            {
                foreach (var value in new[] { "1", "2", "7" })
                    Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { [tag] = value }) == "10000", tag + " 正值没有进入追加锁定位");
                Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { [tag] = "0" }, "10002") == "2", tag + " 清零没有保留嘲讽");
                Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { [tag] = "0" }, "10000") == null, tag + " 清零仍残留锁定");
                Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { [tag] = "bad" }) == null, tag + " 无效值被当成锁定");
            }
            Require(EntityKeywordResolver.KnownMask == 0x1ffff && EntityKeywordResolver.HandLocked == 0x10000, "追加锁定位改变了已发布位");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "10000") == "10000", "五位紧凑锁定不能幂等保留");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "18002") == "18002", "锁定与时空扭曲/嘲讽组合不幂等");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string>(), "20000") == null, "越界位被接受");
            Require(EntityKeywordResolver.Resolve(new Dictionary<string, string> { ["LITERALLY_UNPLAYABLE"] = "1", ["COST"] = "99", ["RESOURCES"] = "1" }) == null,
                "普通不可打出或费用不足被误判为锁定");
        });

        run("招募HAND同时保留随从与法术的锁定位，普通不可打出和费用不足不补造锁定", () =>
        {
            var f = new Fixture();
            Require(f.Latest.ViewPlayerId == 1 && f.Latest.Hand.Count == 3, "未捕获本人的全部三张手牌");
            Require(f.Hand(10).CardType == "MINION" && f.Hand(10).KeywordFlags == "10000", "手牌随从锁定缺失");
            Require(f.Hand(11).CardType == "BATTLEGROUND_SPELL" && f.Hand(11).KeywordFlags == "10000", "手牌法术数字锁定缺失");
            Require(f.Hand(12).CardType == "SPELL" && f.Hand(12).KeywordFlags == null, "普通不可打出/费用不足法术错误出现锁链");
            Require(f.Hand(11).Tags.GetValueOrDefault("UNPLAYABLE_VISUALS") == "2" && !f.Hand(11).Tags.ContainsKey("2798"), "数字别名没有归一成唯一当前标签");
            var json = JsonSerializer.Deserialize<RecruitmentStateFrame>(CollectorJson.Serialize(f.Latest), CollectorJson.Options)!;
            Require(json.Hand.Take(2).All(card => card.KeywordFlags == "10000"), "五位锁定位在JSON往返中丢失");
        });

        run("手牌锁定与解除立即触发快照，数字和文字按日志顺序覆盖且不修改历史帧", () =>
        {
            var f = new Fixture(); var locked = f.Hand(10); var count = f.SnapshotCount;
            f.Feed("TAG_CHANGE Entity=10 tag=2798 value=0"); f.Flush();
            Require(f.Hand(10).KeywordFlags == null && f.SnapshotCount == count + 1, "仅数字解锁没有立即刷新快照");
            Require(locked.KeywordFlags == "10000", "解除锁定改写了过去的快照");
            f.Feed("TAG_CHANGE Entity=10 tag=UNPLAYABLE_VISUALS value=3"); f.Flush();
            Require(f.Hand(10).KeywordFlags == "10000" && f.SnapshotCount == count + 2, "文字重新锁定没有触发快照或未覆盖数字零值");
            f.Feed("TAG_CHANGE Entity=11 tag=UNPLAYABLE_VISUALS value=0"); f.Flush();
            Require(f.Hand(11).KeywordFlags == null && f.SnapshotCount == count + 3, "法术单独解除锁定未刷新或未覆盖数字正值");
            f.Feed("TAG_CHANGE Entity=11 tag=2798 value=1"); f.Flush();
            Require(f.Hand(11).KeywordFlags == "10000" && f.SnapshotCount == count + 4, "数字重新锁定没有覆盖文字零值");
            f.Feed("TAG_CHANGE Entity=11 tag=2798 value=1"); f.Flush();
            Require(f.SnapshotCount == count + 4, "相同锁定状态重复产生快照");
            var typed = new ReplayState(); var json = new ReplayState();
            foreach (var entry in f.Sink.Events)
            {
                typed.Apply(entry);
                json.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(entry), CollectorJson.Options)!);
            }
            Require(typed.Recruitment?.Hand.Single(card => card.EntityId == 11).KeywordFlags == "10000", "typed ReplayState丢失招募手牌锁定");
            Require(json.Recruitment?.Hand.Single(card => card.EntityId == 11).KeywordFlags == "10000", "JSON ReplayState丢失招募手牌锁定");
            Require(typed.GetEntities().Single(card => card.EntityId == 10).KeywordFlags == "10000", "replay增量无法还原文字锁定");
        });

        run("隐藏、重新定义与新游戏不会继承旧手牌锁定", () =>
        {
            var f = new Fixture();
            f.Feed("SHOW_ENTITY - Updating Entity=10 CardID=BGS_004");
            f.Feed("tag=CARDTYPE value=MINION"); f.Feed("TAG_CHANGE Entity=10 tag=ATK value=4"); f.Flush();
            var replay = new ReplayState();
            foreach (var entry in f.Sink.Events) replay.Apply(entry);
            Require(replay.GetEntities().Single(card => card.EntityId == 10).KeywordFlags == null, "重新定义省略锁定仍沿用旧值");
            f.Feed("HIDE_ENTITY - Entity=11 tag=ZONE value=HAND"); f.Flush();
            foreach (var entry in f.Sink.Events) replay.Apply(entry);
            Require(replay.GetEntities().Single(card => card.EntityId == 11).KeywordFlags == null, "隐藏身份继续暴露旧手牌锁定");
            f.Feed("CREATE_GAME"); f.Card(10, "BGS_004", "MINION", 1); f.Engine.FinishInput();
            foreach (var entry in f.Sink.Events) replay.Apply(entry);
            Require(replay.GetEntities().Single(card => card.EntityId == 10).KeywordFlags == null, "复用EntityID的新游戏继承了锁定");
        });
    }
}
