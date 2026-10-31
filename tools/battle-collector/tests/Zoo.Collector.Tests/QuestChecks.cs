using Zoo.Collector.Core;

// A Denathrius game (2026-10-31 sample): the hero power offers two quests,
// each with its observed target and reward; the chosen quest is republished as
// its progress changes. On completion the game removes the quest and resets
// its tags, while the hero's reward tag shows it earned to every player.
internal static class QuestChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Events = [];
        public void Write(CollectorEvent value) => Events.Add(value);
    }
    private sealed class Case
    {
        public readonly Sink Sink = new();
        public readonly CollectorEngine Engine;
        private long offset;
        public Case()
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); Feed("tag=HERO_ENTITY value=10");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]"); Feed("tag=BACON_DUMMY_PLAYER value=1");
            Feed("PlayerID=1, PlayerName=任务测试#1000", "DebugPrintGame");
            Feed("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=TB_BaconShopBob");
            Engine.ObserveIdentity(new("任务测试#1000", new("1", "1"), null, [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "BG24_HERO_100", "HERO", "PLAY"); Feed("tag=PLAYER_ID value=1"); Feed("tag=HEALTH value=30");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
            Card(313, "BG24_QuestsPlayerEnch_t", "SPELL", "SETASIDE");
            Quest(317, "BG24_Quest_313", 6, 318, 110325, "BG28_Reward_513");
            Quest(315, "BG24_Quest_314", 45, 316, 95867, "BG24_Reward_350");
            Feed("TAG_CHANGE Entity=10 tag=BACON_HERO_HEROPOWER_QUEST_REWARD_DATABASE_ID value=95867");
            Sink.Events.Clear();
        }
        public void Feed(string text, string method = "DebugPrintPower") =>
            Engine.Feed(new($"D 12:00:01.0000000 GameState.{method}() - {text}", "quests", ++offset, DateTimeOffset.UtcNow));
        public void Card(int id, string card, string type, string zone)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CARDTYPE value={type}");
            Feed("tag=CONTROLLER value=1"); Feed($"tag=ZONE value={zone}");
        }
        private void Quest(int id, string card, int total, int reward, int rewardDbId, string rewardCard)
        {
            Card(reward, rewardCard, "BATTLEGROUND_QUEST_REWARD", "SETASIDE");
            // The created quest carries a default target; the real one follows.
            Card(id, card, "SPELL", "SETASIDE"); Feed("tag=QUEST value=1"); Feed("tag=QUEST_PROGRESS_TOTAL value=23");
            Feed($"TAG_CHANGE Entity={id} tag=QUEST_PROGRESS_TOTAL value={total}");
            Feed($"TAG_CHANGE Entity={id} tag=QUEST_REWARD_DATABASE_ID value={rewardDbId}");
            Feed($"TAG_CHANGE Entity={id} tag=TAG_SCRIPT_DATA_ENT_1 value={reward}");
        }
        public static string Ref(int id, string card, string name) => $"[entityName={name} id={id} zone=SETASIDE zonePos=0 cardId={card} player=1]";
        public void Offer()
        {
            Feed("id=2 Player=任务测试#1000 TaskList=108 ChoiceType=GENERAL CountMin=1 CountMax=1", "DebugPrintEntityChoices");
            Feed("  Source=" + Ref(313, "BG24_QuestsPlayerEnch_t", "Discover Quest + Reward [DNT]"), "DebugPrintEntityChoices");
            Feed("  Entities[0]=" + Ref(317, "BG24_Quest_313", "邀请宾客"), "DebugPrintEntityChoices");
            Feed("  Entities[1]=" + Ref(315, "BG24_Quest_314", "采集指纹"), "DebugPrintEntityChoices");
            Feed("TAG_CHANGE Entity=GameEntity tag=NUM_TURNS_IN_PLAY value=1");
        }
        public void Pick()
        {
            Feed("id=2 Player=任务测试#1000 EntitiesCount=1", "DebugPrintEntitiesChosen");
            Feed("  Entities[0]=" + Ref(315, "BG24_Quest_314", "采集指纹"), "DebugPrintEntitiesChosen");
            Feed("TAG_CHANGE Entity=315 tag=ZONE value=SECRET");
        }
        public SelectionFrame[] Frames(string kind) => Sink.Events.Where(e => e.Kind == kind).Select(e => e.Data).OfType<SelectionFrame>().ToArray();
        public PlayerSnapshot Player() => Engine.GetStatus().Players.Single(p => p.PlayerId == 1);
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("任务选择带目标与奖励，进度变化重发已选任务，完成后保持完成", () =>
        {
            var f = new Case(); f.Offer();
            var offer = f.Frames("selection_snapshot").Last();
            Require(offer.Category == "quest" && offer.Candidates.Count == 2, "两项任务选择未归为任务类别");
            var fingerprints = offer.Candidates.Single(c => c.CardId == "BG24_Quest_314").Quest;
            Require(fingerprints is { Progress: 0, Total: 45, RewardCardId: "BG24_Reward_350", RewardDbId: 95867, Completed: false },
                "任务候选缺少实际目标或奖励");
            Require(offer.Candidates.Single(c => c.CardId == "BG24_Quest_313").Quest is { Total: 6, RewardCardId: "BG28_Reward_513" },
                "另一项任务的目标或奖励错误");
            f.Pick();
            Require(f.Frames("selection_picked").Last() is { Category: "quest" } picked && picked.Selected.Single().Quest?.Progress == 0,
                "选中任务未确认");
            f.Feed("TAG_CHANGE Entity=315 tag=QUEST_PROGRESS value=12");
            Require(f.Frames("selection_picked").Last().Selected.Single().Quest is { Progress: 12, Total: 45, Completed: false },
                "任务进度没有重发");
            Require(f.Player().HeroPowerQuestReward is { DbId: 95867, Completed: false } reward
                && reward.CardId == "BG24_Reward_350", "英雄任务奖励未进入选手状态");
            f.Feed("TAG_CHANGE Entity=315 tag=QUEST_PROGRESS value=45");
            Require(f.Frames("selection_picked").Last().Selected.Single().Quest is { Progress: 45, Completed: true }, "达到目标未判定完成");
            int count = f.Frames("selection_picked").Length;
            foreach (var line in new[] { "ZONE value=REMOVEDFROMGAME", "TAG_SCRIPT_DATA_ENT_1 value=0", "QUEST_PROGRESS value=0",
                "QUEST_PROGRESS_TOTAL value=0", "QUEST_REWARD_DATABASE_ID value=0", "QUEST_PROGRESS_TOTAL value=23" })
                f.Feed("TAG_CHANGE Entity=315 tag=" + line);
            Require(f.Frames("selection_picked").Length == count, "完成后的标签重置覆盖了完成状态");
            f.Feed("TAG_CHANGE Entity=10 tag=BACON_HERO_HEROPOWER_QUEST_REWARD_COMPLETED value=1");
            Require(f.Player().HeroPowerQuestReward is { Completed: true } && f.Player().QuestReward is null, "任务奖励完成状态错误");
        });
    }
}
