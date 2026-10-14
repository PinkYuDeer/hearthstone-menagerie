using System.Text.Json;
using Zoo.Collector.Core;

internal static class OriginChecks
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
        public readonly List<string> Lines = [];
        private long offset;
        public Case()
        {
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]"); Feed("tag=HERO_ENTITY value=10");
            Feed("Player EntityID=3 PlayerID=9 GameAccountId=[hi=0 lo=0]"); Feed("tag=BACON_DUMMY_PLAYER value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=TB_BaconShopBob");
            Lines.Add("D 12:00:00.0000000 GameState.DebugPrintGame() - PlayerID=1, PlayerName=来源测试#1000");
            Engine.Feed(new(Lines[^1], "origins", ++offset, DateTimeOffset.UtcNow));
            Engine.ObserveIdentity(new("来源测试#1000", new("1", "1"), null, [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "BG36_HERO_105", "HERO", 1, "PLAY"); Feed("tag=PLAYER_ID value=1"); Feed("tag=HEALTH value=30");
            Card(100, "TB_BaconShop_8p_Reroll_Button", "GAME_MODE_BUTTON", 1, "PLAY"); Feed("tag=COST value=1");
            Card(419, "BG36_Button_DarkGift", "GAME_MODE_BUTTON", 1, "PLAY"); Feed("tag=TAG_SCRIPT_DATA_NUM_2 value=3"); Feed("tag=COST value=3");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1"); Flush();
        }
        public void Feed(string text)
        {
            var line = "D 12:00:01.0000000 GameState.DebugPrintPower() - " + text;
            Lines.Add(line); Engine.Feed(new(line, "origins", ++offset, DateTimeOffset.UtcNow));
        }
        public void Card(int id, string card, string type, int owner, string zone, int pos = 0)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={owner}"); Feed($"tag=ZONE value={zone}"); Feed($"tag=ZONE_POSITION value={pos}");
            if (type == "MINION") { Feed("tag=HEALTH value=3"); Feed("tag=ATK value=2"); }
        }
        public void Block(string type, int id, string card, int target = 0) => Feed(
            $"BLOCK_START BlockType={type} Entity=[entityName=来源测试实体 id={id} zone=PLAY zonePos=0 cardId={card} player=1] EffectCardId= EffectIndex=0 Target={target} SubOption=-1");
        public void End() => Feed("BLOCK_END");
        public void Flush() { Feed("definition_end"); Engine.FlushRecruitmentObservation(); }
        public void Choice(int choice, int helper, int candidate)
        {
            void Row(string fn, string text)
            {
                var line = $"D 12:00:02.0000000 GameState.{fn}() - {text}";
                Lines.Add(line); Engine.Feed(new(line, "origins", ++offset, DateTimeOffset.UtcNow));
            }
            Row("DebugPrintEntityChoices", $"id={choice} Player=来源测试#1000 TaskList=100 ChoiceType=GENERAL CountMin=1 CountMax=1");
            Row("DebugPrintEntityChoices", $"Source=[entityName=黑暗之赐 id={helper} zone=PLAY zonePos=0 cardId=BG36_MidGameEffect_010 player=1]");
            foreach (var (index, card) in new[] { (0, "BGS_004"), (1, "BG32_236"), (2, "BG28_582") })
                Row("DebugPrintEntityChoices", $"Entities[{index}]=[entityName=候选 id={candidate + index} zone=SETASIDE zonePos=0 cardId={card} player=1]");
            Row("DebugPrintEntitiesChosen", $"id={choice} Player=来源测试#1000 EntitiesCount=1");
            Row("DebugPrintEntitiesChosen", $"Entities[0]=[entityName=候选 id={candidate} zone=SETASIDE zonePos=0 cardId=BGS_004 player=1]");
        }
        public void Gift(int source, string card, string type, int helper, int candidate, int choice)
        {
            if (source != 419) Card(source, card, type, 1, "PLAY");
            Block(source == 419 ? "PLAY" : "TRIGGER", source, card);
            Card(helper, "BG36_MidGameEffect_010", "SPELL", 1, "PLAY"); Feed($"tag=CREATOR value={source}"); Feed($"tag=DISPLAYED_CREATOR value={source}");
            Block("POWER", helper, "BG36_MidGameEffect_010");
            foreach (var (index, candidateCard, gift) in new[] { (0, "BGS_004", "BG36_MidGameEffect_000t13"), (1, "BG32_236", "BG36_MidGameEffect_000t50"), (2, "BG28_582", "BG36_MidGameEffect_000t11") })
            {
                var id = candidate + index;
                Card(id, candidateCard, "MINION", 1, "SETASIDE"); Feed($"tag=CREATOR value={helper}"); Feed("tag=CREATOR_DBID value=132252"); Feed($"tag=DARK_GIFT_ENTITY value={id + 1000}");
                Card(id + 1000, gift, "SPELL", 1, "SETASIDE");
            }
            End(); End();
            Choice(choice, helper, candidate); Feed($"TAG_CHANGE Entity={candidate} tag=ZONE value=HAND"); Flush();
        }
        public RecruitmentTrace[] Refreshes => Sink.Events.Select(e => e.Data).OfType<RecruitmentTrace>().Where(t => t.Action == "refresh_shop").ToArray();
        public EntitySnapshot Entity(int id)
        {
            var replay = new ReplayState(); foreach (var e in Sink.Events) replay.Apply(e);
            return replay.GetEntities().Single(e => e.EntityId == id);
        }
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static bool HasOrigin(EntitySnapshot entity, string kind, int? source = null) =>
        entity.Origins?.Any(o => o.Kind == kind && (source == null || o.SourceEntityId == source)) == true;

    public static string[] Fixture()
    {
        var f = new Case(); f.Gift(419, "BG36_Button_DarkGift", "GAME_MODE_BUTTON", 420, 421, 1);
        f.Feed("TAG_CHANGE Entity=419 tag=TAG_SCRIPT_DATA_NUM_2 value=2");
        f.Gift(430, "BG36_HERO_105p", "HERO_POWER", 431, 432, 2);
        f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button");
        f.Card(500, "BGS_004", "MINION", 9, "PLAY", 1); f.End();
        f.Block("PLAY", 110, "TB_BaconShop_DragBuy", 500); f.Feed("TAG_CHANGE Entity=500 tag=CONTROLLER value=1");
        f.Feed("TAG_CHANGE Entity=500 tag=ZONE value=HAND"); f.End(); f.Flush();
        f.Card(600, "BG30_802", "BATTLEGROUND_SPELL", 1, "PLAY");
        f.Feed("TAG_CHANGE Entity=100 tag=COST value=0"); f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=2");
        f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Block("TRIGGER", 600, "BG30_802");
        f.Card(601, "BG35_150t", "MINION", 9, "PLAY", 1); f.Feed("tag=CREATOR value=600");
        f.Feed("TAG_CHANGE Entity=601 tag=ZONE value=GRAVEYARD"); f.End();
        f.Card(602, "BG32_236", "MINION", 9, "PLAY", 2);
        f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=1"); f.End(); f.Flush();
        f.Gift(440, "BG36_MagicItem_309", "BATTLEGROUND_TRINKET", 441, 442, 3);
        return f.Lines.ToArray();
    }
    public static void Register(Action<string, Action> run)
    {
        run("饰品黑暗之赐来源不消耗主动次数", () =>
        {
            var f = new Case(); f.Gift(440, "BG36_MagicItem_309", "BATTLEGROUND_TRINKET", 441, 442, 1);
            var selection = f.Sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            Require(selection.Origin is { Kind: "trinket", SourceEntityId: 440, SourceCardId: "BG36_MagicItem_309" }, "饰品来源未穿透helper");
            Require(HasOrigin(f.Entity(442), "trinket", 440), "候选饰品来源未保存");
            Require(f.Engine.GetStatus().DarkGiftOpportunities!.Single().Remaining == 3, "饰品赐福扣除主动机会");
        });
        run("口哨免费刷新同时标类型与成本并传播到新随从来源", () =>
        {
            var f = new Case(); f.Card(760, "BG35_MagicItem_930", "BATTLEGROUND_TRINKET", 1, "PLAY");
            f.Feed("TAG_CHANGE Entity=100 tag=COST value=0"); f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=1"); f.Flush();
            f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Block("TRIGGER", 760, "BG35_MagicItem_930");
            f.Card(761, "BGS_004", "MINION", 9, "PLAY", 1); f.End();
            f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=0"); f.End(); f.Flush();
            var trace = f.Refreshes.Last();
            Require(trace.Refresh!.Kinds.Contains("warband_whistle") && trace.Refresh.Kinds.Contains("free"), "特殊与免费刷新类型未同时保留");
            Require(trace.After.Shop.Single(e => e.EntityId == 761).Origins?.Any(o => o.Kind == "shop_refresh" && o.SourceEntityId == 760 && o.SourceCardId == "BG35_MagicItem_930") == true,
                "特殊口哨来源没有传入新随从快照");
            Require(f.Entity(761).Origins?.Any(o => o.Kind == "shop_refresh" && o.SourceEntityId == 760) == true, "口哨来源replay未保存");
        });
        run("智慧球触发RerollPOWER商店变化记录效果刷新不冒充手动", () =>
        {
            var f = new Case(); f.Card(770, "BG24_Reward_313", "BATTLEGROUND_QUEST_REWARD", 1, "PLAY"); f.Flush();
            f.Block("TRIGGER", 770, "BG24_Reward_313"); f.Block("POWER", 100, "TB_BaconShop_8p_Reroll_Button");
            f.Card(771, "BGS_004", "MINION", 9, "PLAY", 1); f.End(); f.End(); f.Flush();
            var traces = f.Sink.Events.Select(e => e.Data).OfType<RecruitmentTrace>().ToArray();
            var effect = traces.Single(t => t.Action == "refresh_shop_effect");
            Require(effect.Refresh!.Kinds.Contains("wisdom_ball") && effect.After.Shop.Any(e => e.EntityId == 771), "实际智慧球效果刷新缺失");
            Require(!traces.Any(t => t.Action == "refresh_shop"), "POWER刷新被当作手动按钮");
        });
        run("主动机会JSON回放依序3至0保留历史并新局清空", () =>
        {
            var f = new Case(); var replay = new ReplayState();
            foreach (var e in f.Sink.Events) replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(e), CollectorJson.Options)!);
            var old = replay.DarkGiftOpportunities.Single(); Require(old.Remaining == 3, "初始机会JSON未保存");
            var cursor = f.Sink.Events.Count; f.Feed("TAG_CHANGE Entity=419 tag=TAG_SCRIPT_DATA_NUM_2 value=0"); f.Flush();
            foreach (var e in f.Sink.Events.Skip(cursor)) replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(e), CollectorJson.Options)!);
            Require(replay.DarkGiftOpportunities.Single().Remaining == 0 && old.Remaining == 3, "未来剩余次数污染历史");
            cursor = f.Sink.Events.Count; f.Feed("CREATE_GAME");
            foreach (var e in f.Sink.Events.Skip(cursor)) replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(e), CollectorJson.Options)!);
            Require(replay.DarkGiftOpportunities.Count == 0, "新局保留旧主动机会");
        });
        run("免费计数按钮与增益同变只记录一次刷新", () =>
        {
            var f = new Case(); f.Card(780, "Bacon_Free_Refresh_Player_Ench", "ENCHANTMENT", 1, "PLAY"); f.Feed("tag=BACON_FREE_REFRESH_COUNT value=2");
            f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=2"); f.Feed("TAG_CHANGE Entity=100 tag=COST value=0"); f.Flush();
            f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Block("POWER", 100, "TB_BaconShop_8p_Reroll_Button");
            f.Feed("TAG_CHANGE Entity=780 tag=BACON_FREE_REFRESH_COUNT value=1"); f.Card(781, "BGS_004", "MINION", 9, "PLAY", 1);
            f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=1"); f.End(); f.End(); f.Flush();
            Require(f.Refreshes.Length == 1 && f.Refreshes[0].Refresh is { FreeBefore: 2, FreeAfter: 1 }, "同一免费计数双实体重复计算刷新");
        });
        run("来源实体后来变形不改已观测随从出生来源", () =>
        {
            var f = new Case(); f.Gift(430, "BG36_HERO_105p", "HERO_POWER", 431, 432, 1);
            var before = f.Entity(432).Origins!.Single(o => o.Kind == "hero_power");
            f.Feed("CHANGE_ENTITY - Updating Entity=[entityName=感受毁灭 id=430 zone=PLAY zonePos=0 cardId=BG36_HERO_105p player=1] CardID=BG36_MagicItem_309");
            f.Feed("TAG_CHANGE Entity=430 tag=CARDTYPE value=BATTLEGROUND_TRINKET");
            f.Feed("TAG_CHANGE Entity=432 tag=CREATOR value=431"); f.Flush();
            var after = f.Entity(432).Origins!.Single(o => o.SourceEntityId == 430);
            Require(after.Kind == "hero_power" && after.SourceCardId == "BG36_HERO_105p" && after.SourceName == before.SourceName,
                "后续来源变形覆盖出生时来源类型/卡牌/名称");
        });
        run("仅creator dbid能识别主动来源卡牌但不猜按钮实体与机会", () =>
        {
            var f = new Case(); f.Card(800, "BG36_MidGameEffect_010", "SPELL", 1, "PLAY"); f.Feed("tag=CREATOR_DBID value=132531");
            foreach (var (id, card) in new[] { (801, "BGS_004"), (802, "BG32_236"), (803, "BG28_582") })
            { f.Card(id, card, "MINION", 1, "SETASIDE"); f.Feed("tag=CREATOR value=800"); f.Feed($"tag=DARK_GIFT_ENTITY value={id + 1000}"); }
            f.Choice(1, 800, 801); f.Flush();
            var selection = f.Sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            Require(selection.Origin is { Kind: "active_dark_gift", SourceEntityId: null, SourceCardId: "BG36_Button_DarkGift" }
                && selection.Origin.SourceName == "黑暗发现", "仅DBID没有正确卡牌来源或伪造实体");
            Require(selection.Opportunity == null || selection.Opportunity.Remaining == null,
                "按同玩家任意按钮猜本次来源剩余机会");
        });
        run("无creator链的黑赐helper与候选不能猜主动来源", () =>
        {
            var f = new Case(); f.Card(810, "BG36_MidGameEffect_010", "SPELL", 1, "PLAY");
            foreach (var (id, card) in new[] { (811, "BGS_004"), (812, "BG32_236"), (813, "BG28_582") })
            { f.Card(id, card, "MINION", 1, "SETASIDE"); f.Feed($"tag=DARK_GIFT_ENTITY value={id + 1000}"); }
            f.Choice(1, 810, 811); f.Flush();
            var selection = f.Sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            Require(selection.Origin == null && selection.Opportunity == null, "普通helper被猜作主动或关联无证据机会");
        });
        run("残留旧根PLAY中无创生内层与creator不归因旧技能", () =>
        {
            var f = new Case(); f.Card(820, "BG36_HERO_105p", "HERO_POWER", 1, "PLAY"); f.Flush();
            f.Block("PLAY", 820, "BG36_HERO_105p");
            // The old root remains open while a later independent operation finishes.
            f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.End(); f.Flush();
            f.Card(821, "BGS_004", "MINION", 1, "HAND"); f.Flush();
            Require(!HasOrigin(f.Entity(821), "hero_power", 820), "无明确来源的后续实体被陈旧根技能错误归因");
        });
        run("主动按钮候选等级和等待回合不影响剩余次数", () =>
        {
            var f = new Case(); f.Feed("TAG_CHANGE Entity=419 tag=TAG_SCRIPT_DATA_NUM_2 value=2");
            f.Feed("TAG_CHANGE Entity=419 tag=TAG_SCRIPT_DATA_NUM_3 value=5");
            f.Feed("TAG_CHANGE Entity=419 tag=TAG_SCRIPT_DATA_NUM_4 value=6");
            f.Feed("TAG_CHANGE Entity=419 tag=TAG_SCRIPT_DATA_NUM_5 value=1"); f.Flush();
            var opportunity = f.Engine.GetStatus().DarkGiftOpportunities!.Single(o => o.ButtonEntityId == 419);
            Require(opportunity.Remaining == 2 && opportunity.Used == 1, "等级或冷却tag误作剩余次数");
        });
        run("黑暗发现主动按钮与技能来源跨helper区分，剩余次数只读取按钮", () =>
        {
            var f = new Case(); f.Gift(419, "BG36_Button_DarkGift", "GAME_MODE_BUTTON", 420, 421, 1);
            var first = f.Sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            Require(first.Origin?.Kind == "active_dark_gift" && first.Origin.SourceEntityId == 419, "主动来源未穿透helper");
            Require(first.Candidates.Count == 3 && first.Selected.Count == 1, "候选与选中没有分别保留");
            Require(HasOrigin(f.Entity(421), "active_dark_gift", 419), "主动候选来源缺失");
            f.Feed("TAG_CHANGE Entity=419 tag=TAG_SCRIPT_DATA_NUM_2 value=2"); f.Flush();
            f.Gift(430, "BG36_HERO_105p", "HERO_POWER", 431, 432, 2);
            var hero = f.Sink.Events.Select(e => e.Data).OfType<SelectionFrame>().Last();
            Require(hero.Origin?.Kind == "hero_power" && hero.Origin.SourceEntityId == 430, "技能来源误算主动");
            Require(HasOrigin(f.Entity(432), "hero_power", 430), "技能候选来源缺失");
            var opportunity = f.Engine.GetStatus().DarkGiftOpportunities!.Single(o => o.ButtonEntityId == 419);
            Require(opportunity.Remaining == 2 && opportunity.Used == 1, "英雄发现错误消耗主动次数");
            Require(first.Opportunity?.Remaining == 3, "后续次数覆盖历史选择");
        });
        run("购买保留酒馆刷新出生来源并增加购买方式", () =>
        {
            var f = new Case(); f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button");
            f.Card(500, "BGS_004", "MINION", 9, "PLAY", 1); f.End(); f.Flush();
            var old = f.Entity(500);
            f.Block("PLAY", 110, "TB_BaconShop_DragBuy", 500); f.Feed("TAG_CHANGE Entity=500 tag=CONTROLLER value=1");
            f.Feed("TAG_CHANGE Entity=500 tag=ZONE value=HAND"); f.End(); f.Flush();
            var purchased = f.Entity(500);
            Require(HasOrigin(purchased, "shop_refresh") && HasOrigin(purchased, "purchase"), "购买抹掉商店来源或缺少购买来源");
            Require(!HasOrigin(old, "purchase"), "未来购买回填历史快照");
        });
        run("循环复制来源链有限且保留复制对象", () =>
        {
            var f = new Case(); f.Card(700, "BGS_004", "MINION", 1, "HAND"); f.Feed("tag=COPIED_FROM_ENTITY_ID value=701");
            f.Card(701, "BGS_004", "MINION", 1, "HAND"); f.Feed("tag=COPIED_FROM_ENTITY_ID value=700");
            f.Feed("tag=CREATOR value=700"); f.Feed("TAG_CHANGE Entity=700 tag=CREATOR value=701"); f.Flush();
            var entity = f.Entity(700);
            Require(HasOrigin(entity, "copy", 701), "复制对象来源未保存");
            Require(entity.Origins!.Count <= 32, "循环来源无界增长");
        });
        run("未选口哨候选不被当成特殊刷新", () =>
        {
            var f = new Case(); f.Card(710, "BG35_MagicItem_930", "BATTLEGROUND_TRINKET", 1, "SETASIDE");
            f.Feed("TAG_CHANGE Entity=710 tag=ZONE value=REMOVEDFROMGAME");
            f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Card(711, "BGS_004", "MINION", 9, "PLAY", 1); f.End(); f.Flush();
            var details = f.Refreshes.Last().Refresh!;
            Require(details.Kinds.Contains("ordinary") && !details.Kinds.Contains("warband_whistle"), "候选口哨污染普通刷新");
        });
        run("明确智慧球触发刷新保存特殊来源", () =>
        {
            var f = new Case(); f.Card(720, "BG30_802", "BATTLEGROUND_SPELL", 1, "PLAY");
            f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Block("TRIGGER", 720, "BG30_802");
            f.Card(721, "BGS_004", "MINION", 9, "PLAY", 1); f.End(); f.End(); f.Flush();
            var details = f.Refreshes.Last().Refresh!;
            Require(details.Kinds.Contains("wisdom_ball") && details.Sources.Any(s => s.SourceEntityId == 720), "智慧球实际触发来源未保存");
        });
        run("免费刷新保留按钮cost以及剩余次数前后值", () =>
        {
            var f = new Case(); f.Feed("TAG_CHANGE Entity=100 tag=COST value=0"); f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=2"); f.Flush();
            f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Feed("TAG_CHANGE Entity=100 tag=BACON_FREE_REFRESH_COUNT value=1");
            f.Card(730, "BGS_004", "MINION", 9, "PLAY", 1); f.End(); f.Flush();
            var details = f.Refreshes.Last().Refresh!;
            Require(details.Kinds.Contains("free") && details.ButtonCost == 0 && details.FreeBefore == 2 && details.FreeAfter == 1, "免费刷新的成本或计数前后不准确");
        });
        run("刷新中饲料即时被吃仍保留特殊刷新标记", () =>
        {
            var f = new Case(); f.Card(740, "BG35_150", "MINION", 1, "PLAY");
            f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Block("TRIGGER", 740, "BG35_150");
            f.Card(741, "BG35_150t", "MINION", 9, "PLAY", 1); f.Feed("tag=CREATOR value=740");
            f.Feed("TAG_CHANGE Entity=741 tag=ZONE value=GRAVEYARD"); f.End(); f.End(); f.Flush();
            Require(f.Refreshes.Last().Refresh!.Kinds.Contains("demon_feed"), "最终快照没有饲料就漏掉实际特殊刷新");
        });
        run("来源事件JSON回放重建且不能未来回填历史", () =>
        {
            var f = new Case(); f.Block("PLAY", 100, "TB_BaconShop_8p_Reroll_Button"); f.Card(750, "BGS_004", "MINION", 9, "PLAY", 1); f.End(); f.Flush();
            var replay = new ReplayState();
            foreach (var e in f.Sink.Events) replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(e), CollectorJson.Options)!);
            var before = replay.GetEntities().Single(e => e.EntityId == 750);
            Require(HasOrigin(before, "shop_refresh"), "来源JSON reducer缺失");
            var cursor = f.Sink.Events.Count; f.Block("PLAY", 110, "TB_BaconShop_DragBuy", 750);
            f.Feed("TAG_CHANGE Entity=750 tag=CONTROLLER value=1"); f.Feed("TAG_CHANGE Entity=750 tag=ZONE value=HAND"); f.End(); f.Flush();
            foreach (var e in f.Sink.Events.Skip(cursor)) replay.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(e), CollectorJson.Options)!);
            Require(HasOrigin(replay.GetEntities().Single(e => e.EntityId == 750), "purchase") && !HasOrigin(before, "purchase"), "来源时序或不可变失效");
        });
    }
}
