using System.Text.Json;
using Zoo.Collector.Core;

internal static class DarkGiftChecks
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
        private readonly int host;
        public Case(int host = 30, string hostCardId = "BGS_001")
        {
            this.host = host;
            Engine = new(Sink);
            Feed("CREATE_GAME"); Feed("GameEntity EntityID=1");
            Feed("Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=11]");
            Engine.ObserveIdentity(new("赠礼测试#1111", new("1", "11"), null, [], "fixture", DateTimeOffset.UtcNow));
            Card(host, hostCardId, "MINION"); Feed("tag=ZONE_POSITION value=1");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
        }
        public void Feed(string text) => Engine.Feed(new("D 12:00:05.0000000 GameState.DebugPrintPower() - " + text,
            "dark-gift-checks", ++offset, DateTimeOffset.UtcNow));
        public void Card(int id, string cardId, string type, string zone = "PLAY")
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={cardId}"); Feed($"tag=CARDTYPE value={type}");
            Feed("tag=CONTROLLER value=1"); Feed($"tag=ZONE value={zone}");
        }
        public void Enchant(int id, int source, int target = 0)
        {
            if (target == 0) target = host;
            Card(id, "EDR_100t13e", "ENCHANTMENT"); Feed($"tag=ATTACHED value={target}"); Feed($"tag=CREATOR value={source}");
        }
        public void Check(string[] expected, bool present = true)
        {
            Feed("definition_end"); Engine.FlushRecruitmentObservation();
            var current = Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last().Board.Single(e => e.EntityId == host);
            var replay = new ReplayState(); var json = new ReplayState();
            foreach (var observation in Sink.Events)
            {
                replay.Apply(observation);
                json.Apply(JsonSerializer.Deserialize<CollectorEvent>(CollectorJson.Serialize(observation), CollectorJson.Options)!);
            }
            foreach (var card in new[] { current, replay.GetEntities().Single(e => e.EntityId == host), json.GetEntities().Single(e => e.EntityId == host) })
            {
                Require((card.DarkGifts ?? []).SequenceEqual(expected), "赠礼身份或实例数量不匹配: " + CollectorJson.Serialize(card.DarkGifts));
                Require(card.KeywordFlags == (present ? "4000" : null), "赠礼标记与身份状态不一致");
            }
        }
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static void Register(Action<string, Action> run)
    {
        run("2026-10-19真实日志1310→1313/1316赠礼链按附着、来源和当前zone识别", () =>
        {
            // Exact IDs/card IDs/tags from the GameState stream of the current
            // 2026-10-19 Power.log; only the surrounding game setup is simulated.
            var f = new Case(1310, "BG20_101");
            f.Card(1313, "BG36_MidGameEffect_000t13", "SPELL", "SETASIDE");
            f.Feed("TAG_CHANGE Entity=1310 tag=DARK_GIFT_ENTITY value=1313");
            f.Enchant(1316, 1313); f.Feed("tag=CREATOR_DBID value=132279"); f.Feed("tag=IS_NIGHTMARE_BONUS value=1");
            f.Feed("TAG_CHANGE Entity=1313 tag=ZONE value=GRAVEYARD");
            f.Feed("TAG_CHANGE Entity=1310 tag=HAS_DARK_GIFT value=1");
            f.Check(["BG36_MidGameEffect_000t13"]);
            f.Feed("TAG_CHANGE Entity=1316 tag=ZONE value=GRAVEYARD"); f.Check([]);
        });
        run("当前附着的多赠礼按来源实例去重，移除与清零不会被旧指针复活，typed与JSON一致", () =>
        {
            const string a = "BG36_MidGameEffect_000t13", b = "BG36_MidGameEffect_000t74";
            var f = new Case(); f.Card(230, a, "SPELL", "GRAVEYARD"); f.Card(231, b, "SPELL", "GRAVEYARD"); f.Card(232, a, "SPELL", "GRAVEYARD");
            f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230"); f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=1");
            f.Enchant(330, 230); f.Enchant(331, 231); f.Enchant(332, 232); f.Enchant(333, 230);
            f.Card(240, "BGS_009", "MINION", "SETASIDE"); f.Enchant(340, 240);
            f.Check([a, b, a]);
            f.Feed("TAG_CHANGE Entity=330 tag=ZONE value=GRAVEYARD"); f.Check([a, b, a]);
            f.Feed("TAG_CHANGE Entity=333 tag=ATTACHED value=0"); f.Check([b, a]);
            f.Feed("TAG_CHANGE Entity=331 tag=ZONE value=GRAVEYARD"); f.Feed("TAG_CHANGE Entity=332 tag=ATTACHED value=0"); f.Check([]);
            f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=0"); f.Check([], false);
        });
        run("明确CREATOR_DBID可识别未揭示来源；未知目录卡ID只按DARK_GIFT_ENTITY保留身份", () =>
        {
            var f = new Case(); f.Enchant(330, 230); f.Feed("tag=CREATOR_DBID value=132279");
            f.Check(["BG36_MidGameEffect_000t13"]);
            f.Feed("TAG_CHANGE Entity=330 tag=ATTACHED value=0"); f.Check([], false);
            f.Card(231, "FUTURE_GIFT_ID", "SPELL", "GRAVEYARD");
            f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=231"); f.Check(["FUTURE_GIFT_ID"]);
            f.Card(40, "BG36_MidGameEffect_000t13", "SPELL"); f.Feed("tag=HAS_DARK_GIFT value=1");
            f.Feed("definition_end");
            var replay = new ReplayState(); foreach (var observation in f.Sink.Events) replay.Apply(observation);
            var spell = replay.GetEntities().Single(e => e.EntityId == 40);
            Require(spell.DarkGifts == null && spell.KeywordFlags == null, "非随从实体生成了赠礼状态");
        });
        run("宿主同卡SHOW保留当前赠礼；隐藏重揭新卡及同卡CHANGE清状态，只有新ATTACHED可重新证明", () =>
        {
            const string a = "BG36_MidGameEffect_000t13";
            var f = new Case(); f.Card(230, a, "SPELL", "GRAVEYARD"); f.Enchant(330, 230);
            f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230"); f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=1"); f.Check([a]);
            f.Feed("SHOW_ENTITY - Updating Entity=30 CardID=BGS_001"); f.Feed("tag=CARDTYPE value=MINION"); f.Check([a]);
            f.Feed("HIDE_ENTITY - Entity=30 tag=ZONE value=SETASIDE");
            f.Feed("SHOW_ENTITY - Updating Entity=30 CardID=BGS_004"); f.Feed("tag=CARDTYPE value=MINION"); f.Feed("tag=ZONE value=PLAY"); f.Check([], false);
            f.Feed("TAG_CHANGE Entity=330 tag=ZONE value=PLAY"); f.Check([], false);
            f.Feed("TAG_CHANGE Entity=330 tag=ATTACHED value=30"); f.Check([a]);
            f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=1"); f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230");
            f.Feed("CHANGE_ENTITY - Updating Entity=30 CardID=BGS_004"); f.Feed("tag=CARDTYPE value=MINION"); f.Check([], false);
            f.Feed("TAG_CHANGE Entity=330 tag=ATTACHED value=30"); f.Check([a]);
            f.Feed("SHOW_ENTITY - Updating Entity=30 CardID=BGS_001"); f.Feed("tag=CARDTYPE value=MINION"); f.Check([], false);
        });
        run("只有CREATOR_DBID的赠礼附魔移除或解绑后，旧明确指针也不能复活身份", () =>
        {
            const string a = "BG36_MidGameEffect_000t13";
            var f = new Case(); f.Card(230, a, "SPELL", "GRAVEYARD");
            f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230"); f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=1");
            f.Card(330, "EDR_100t13e", "ENCHANTMENT"); f.Feed("tag=ATTACHED value=30"); f.Feed("tag=CREATOR_DBID value=132279");
            f.Check([a]);
            f.Feed("TAG_CHANGE Entity=330 tag=ZONE value=GRAVEYARD"); f.Check([]);
            f.Feed("TAG_CHANGE Entity=330 tag=ATTACHED value=0"); f.Check([]);
            f.Feed("TAG_CHANGE Entity=330 tag=ZONE value=PLAY"); f.Check([]);
            f.Feed("TAG_CHANGE Entity=330 tag=ATTACHED value=30"); f.Check([a]);
        });
        run("DBID-only只补赠礼身份，不在已有明确同卡来源旁增加实例；两个明确来源保留两项", () =>
        {
            const string a = "BG36_MidGameEffect_000t13";
            var f = new Case(); f.Card(230, a, "SPELL", "GRAVEYARD"); f.Card(231, a, "SPELL", "GRAVEYARD");
            f.Enchant(330, 230);
            f.Card(331, "EDR_100t13e", "ENCHANTMENT"); f.Feed("tag=ATTACHED value=30"); f.Feed("tag=CREATOR_DBID value=132279"); f.Check([a]);
            f.Enchant(332, 231); f.Check([a, a]);
            f.Feed("TAG_CHANGE Entity=330 tag=ZONE value=GRAVEYARD"); f.Check([a]);
            f.Feed("TAG_CHANGE Entity=332 tag=ZONE value=GRAVEYARD"); f.Check([a]);
            f.Feed("TAG_CHANGE Entity=331 tag=ZONE value=GRAVEYARD"); f.Check([], false);
        });
        run("赠礼未知身份不猜测，后到与隐藏定义按当前观测更新，复制链不冒充副本的当前赠礼", () =>
        {
            const string a = "BG36_MidGameEffect_000t13";
            var f = new Case(); f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=1"); f.Check([]);
            f.Feed("TAG_CHANGE Entity=30 tag=DARK_GIFT_ENTITY value=230"); f.Check([]);
            f.Card(230, a, "SPELL", "GRAVEYARD"); f.Enchant(330, 230); f.Check([a]);
            f.Feed("HIDE_ENTITY - Entity=230 tag=ZONE value=SETASIDE"); f.Check([]);
            f.Feed("SHOW_ENTITY - Updating Entity=230 CardID=" + a); f.Feed("tag=CARDTYPE value=SPELL"); f.Check([a]);
            f.Card(31, "BGS_001", "MINION"); f.Feed("tag=COPIED_FROM_ENTITY_ID value=30"); f.Feed("tag=HAS_DARK_GIFT value=1");
            f.Feed("definition_end"); f.Engine.FlushRecruitmentObservation();
            var copy = f.Sink.Events.Select(e => e.Data).OfType<RecruitmentStateFrame>().Last().Board.Single(e => e.EntityId == 31);
            Require(copy.DarkGifts == null && copy.KeywordFlags == "4000", "副本冒用了源随从的当前赠礼身份");
            f.Feed("TAG_CHANGE Entity=30 tag=HAS_DARK_GIFT value=0"); f.Check([], false);
        });
    }
}
