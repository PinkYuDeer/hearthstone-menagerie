using Zoo.Collector.Core;

internal static class TrinketTraceChecks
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
            Feed("PlayerID=1, PlayerName=饰品测试#1000", "DebugPrintGame");
            Feed("TAG_CHANGE Entity=GameEntity tag=BACON_BARTENDER_CARD_ID value=TB_BaconShopBob");
            Engine.ObserveIdentity(new("饰品测试#1000", new("1", "1"), null, [], "fixture", DateTimeOffset.UtcNow));
            Card(10, "BG36_HERO_105", "HERO", "PLAY"); Feed("tag=PLAYER_ID value=1"); Feed("tag=HEALTH value=30");
            Card(30, "BGS_004", "MINION", "PLAY"); Feed("tag=HEALTH value=3"); Feed("tag=ATK value=2");
            Card(440, "BG36_MagicItem_309", "BATTLEGROUND_TRINKET", "PLAY");
            Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=1"); Flush(); Sink.Events.Clear();
        }
        public void Feed(string text, string method = "DebugPrintPower")
        {
            var line = $"D 12:00:01.0000000 GameState.{method}() - {text}";
            Lines.Add(line); Engine.Feed(new(line, "trinkets", ++offset, DateTimeOffset.UtcNow));
        }
        public void Card(int id, string card, string type, string zone, int owner = 1)
        {
            Feed($"FULL_ENTITY - Creating ID={id} CardID={card}"); Feed($"tag=CARDTYPE value={type}");
            Feed($"tag=CONTROLLER value={owner}"); Feed($"tag=ZONE value={zone}"); Feed("tag=ZONE_POSITION value=1");
        }
        public void Block(string type, int actor, int target = 0) =>
            Feed($"BLOCK_START BlockType={type} Entity={actor} EffectCardId= EffectIndex=0 Target={target} SubOption=-1");
        public void End() => Feed("BLOCK_END");
        public void Flush() { Feed("definition_end"); Engine.FlushRecruitmentObservation(); }
        public RecruitmentTrace[] Traces => Sink.Events.Select(e => e.Data).OfType<RecruitmentTrace>().ToArray();
    }
    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }
    public static string[] Fixture()
    {
        var f = new Case(); f.Block("PLAY", 1);
        f.Block("TRIGGER", 440); f.Block("POWER", 440);
        f.Card(450, "BG32_236", "MINION", "HAND"); f.Feed("tag=CREATOR value=440");
        f.End(); f.End(); f.Flush();
        // The root remains open while a second activation changes the board.
        f.Block("TRIGGER", 440, 30); f.Feed("TAG_CHANGE Entity=30 tag=ATK value=5"); f.End(); f.Flush();
        return f.Lines.ToArray();
    }
    public static void Register(Action<string, Action> run)
    {
        run("饰品触发效果刷新仍保留实际商店刷新，手动外层刷新不重复", () =>
        {
            var f = new Case(); f.Card(460, "BG35_MagicItem_930", "BATTLEGROUND_TRINKET", "PLAY");
            f.Card(100, "TB_BaconShop_8p_Reroll_Button", "GAME_MODE_BUTTON", "PLAY");
            f.Feed("tag=COST value=0"); f.Feed("tag=BACON_FREE_REFRESH_COUNT value=2"); f.Flush();
            f.Block("TRIGGER", 460); f.Block("POWER", 100);
            f.Card(450, "BG32_236", "MINION", "PLAY", 9); f.End(); f.End();
            var effect = f.Traces.Single(t => t.Action == "refresh_shop_effect");
            Require(effect.Refresh!.Kinds.Contains("warband_whistle") && effect.Refresh.Kinds.Contains("free")
                && f.Traces.Any(t => t.Action == "trinket_trigger"), "饰品触发遮蔽了效果或免费刷新");
            f.Sink.Events.Clear();
            f.Feed("BLOCK_START BlockType=PLAY Entity=[entityName=刷新 id=100 zone=PLAY zonePos=0 cardId=TB_BaconShop_8p_Reroll_Button player=1] EffectCardId= EffectIndex=0 Target=0 SubOption=-1");
            f.Block("TRIGGER", 460); f.Block("POWER", 100);
            f.Feed("TAG_CHANGE Entity=450 tag=ZONE value=SETASIDE");
            f.Card(451, "BGS_004", "MINION", "PLAY", 9); f.End(); f.End(); f.End();
            Require(f.Traces.Count(t => t.Action is "refresh_shop" or "refresh_shop_effect") == 1
                && f.Traces.Single(t => t.Action == "refresh_shop").Refresh!.Kinds.Contains("warband_whistle"), "同一次手动刷新重复输出");
        });
        run("长根块内饰品给卡即时输出，嵌套POWER不重复且旧快照不回填", () =>
        {
            var f = new Case(); f.Block("PLAY", 1);
            f.Block("TRIGGER", 440); f.Block("POWER", 440);
            f.Card(450, "BG32_236", "MINION", "HAND"); f.Feed("tag=CREATOR value=440");
            f.End(); Require(f.Traces.Length == 0, "内层POWER重复输出"); f.End();
            var gain = f.Traces.Single();
            Require(gain is { Action: "trinket_gain_card", ActorEntityId: 440, TargetEntityId: 450 }, "饰品给卡被记为普通招募");
            Require(gain.Before!.Hand.Count == 0 && gain.After.Hand.Single().Origins!.Any(o => o.Kind == "trinket" && o.SourceEntityId == 440), "来源或前后状态缺失");
            f.Block("TRIGGER", 440, 30); f.Feed("TAG_CHANGE Entity=30 tag=ATK value=5"); f.End();
            Require(f.Traces.Last().Action == "trinket_trigger" && f.Traces.Last().Steps!.Any(s => s.Kind == "stat_change"), "属性触发未及时保留");
            Require(gain.After.Board.Single().Attack == 2, "历史状态被未来触发改写");
            f.End(); Require(f.Traces.Length == 2, "根块关闭重复招募效果");
        });
        run("饰品触发无可见变化仍记录，非饰品来源不冒充给卡", () =>
        {
            var f = new Case(); f.Block("TRIGGER", 440); f.End();
            Require(f.Traces.Single().Action == "trinket_trigger", "无可见变化的触发丢失");
            f.Card(460, "BG36_HERO_105p", "HERO_POWER", "PLAY"); f.Flush();
            f.Block("TRIGGER", 440); f.Card(450, "BG32_236", "MINION", "HAND"); f.Feed("tag=CREATOR value=460"); f.End();
            Require(f.Traces.Last().Action == "trinket_trigger" && !f.Traces.Any(t => t.Action == "trinket_gain_card"), "冲突来源误归饰品");
        });
        run("饰品来源旧随从从手牌上场不重复算给予，生成到棋盘的卡牌可识别", () =>
        {
            var f = new Case(); f.Card(450, "BG32_236", "MINION", "HAND"); f.Feed("tag=CREATOR value=440"); f.Flush();
            f.Block("TRIGGER", 440); f.Feed("TAG_CHANGE Entity=450 tag=ZONE value=PLAY"); f.End();
            Require(f.Traces.Last().Action == "trinket_trigger", "旧卡上场误算再次给予");
            f.Block("TRIGGER", 440); f.Card(451, "BGS_004", "MINION", "PLAY"); f.Feed("tag=DISPLAYED_CREATOR value=440"); f.End();
            Require(f.Traces.Last() is { Action: "trinket_gain_card", TargetEntityId: 451 }, "棋盘生成未识别");
        });
        run("普通购买保持购买分类，饰品独立触发不会替换玩家操作", () =>
        {
            var f = new Case(); f.Card(450, "BG32_236", "MINION", "PLAY", 9); f.Flush();
            f.Feed("BLOCK_START BlockType=PLAY Entity=[entityName=购买 id=100 zone=PLAY zonePos=0 cardId=TB_BaconShop_DragBuy player=1] EffectCardId= EffectIndex=0 Target=[entityName=夺金健将 id=450 zone=PLAY zonePos=1 cardId=BG32_236 player=9] SubOption=-1");
            f.Block("TRIGGER", 440); f.End();
            f.Feed("TAG_CHANGE Entity=450 tag=CONTROLLER value=1"); f.Feed("TAG_CHANGE Entity=450 tag=ZONE value=HAND"); f.End();
            Require(f.Traces.Count(t => t.Action == "buy_minion") == 1 && !f.Traces.Any(t => t.Action == "trinket_gain_card"), "购买误归饰品给卡");
        });
        run("战斗嵌套饰品激活独立记录并合并内层POWER", () =>
        {
            var f = new Case(); f.Feed("TAG_CHANGE Entity=GameEntity tag=TURN value=2");
            f.Block("ATTACK", 30, 30); f.Block("TRIGGER", 440, 30); f.Block("POWER", 440, 30);
            f.Feed("TAG_CHANGE Entity=30 tag=ATK value=5"); f.End(); f.End(); f.End();
            var traces = f.Sink.Events.Select(e => e.Data).OfType<CombatTrace>().ToArray();
            var trinket = traces.Single(t => t.Action == "trinket_trigger");
            Require(trinket.ActorEntityId == 440 && trinket.Steps!.Any(s => s.After.EntityId == 30), "战斗饰品详情缺失");
            Require(traces.Count(t => t.Action == "attack") == 1, "饰品触发丢失原碰撞");
        });
    }
}
