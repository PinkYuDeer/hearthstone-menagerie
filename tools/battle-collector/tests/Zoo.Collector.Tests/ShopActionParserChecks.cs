using Zoo.Collector.Core;

internal static class ShopActionParserChecks
{
    private const string Sell = "D 20:37:44.7067418 GameState.DebugPrintPower() - BLOCK_START BlockType=PLAY Entity=[entityName=拖动随从将其出售 id=3051 zone=PLAY zonePos=0 cardId=TB_BaconShop_DragSell player=1] EffectCardId=System.Collections.Generic.List`1[System.String] EffectIndex=0 Target=[entityName=愤怒编织者 id=2567 zone=PLAY zonePos=5 cardId=BGS_004 player=1] SubOption=-1";
    private const string Refresh = "D 20:37:47.4372809 GameState.DebugPrintPower() - BLOCK_START BlockType=PLAY Entity=[entityName=刷新 id=3049 zone=PLAY zonePos=0 cardId=TB_BaconShop_8p_Reroll_Button player=1] EffectCardId=System.Collections.Generic.List`1[System.String] EffectIndex=0 Target=0 SubOption=-1";
    private const string Upgrade = "D 20:33:11.6360773 GameState.DebugPrintPower() - BLOCK_START BlockType=PLAY Entity=[entityName=等级2 id=1491 zone=PLAY zonePos=0 cardId=TB_BaconShopTechUp02_Button player=1] EffectCardId=System.Collections.Generic.List`1[System.String] EffectIndex=0 Target=0 SubOption=-1";

    public static void Register(Action<string, Action> run)
    {
        run("购买目标随从与法术记录，冻结按钮不猜冻结方向", () =>
        {
            Require(ShopActionParser.Parse(Sell.Replace("TB_BaconShop_DragSell", "TB_BaconShop_DragBuy"))?.Action == "buy_minion");
            Require(ShopActionParser.Parse(Sell.Replace("TB_BaconShop_DragSell", "TB_BaconShop_DragBuy_Spell"))?.Action == "buy_spell");
            Require(ShopActionParser.Parse(Refresh.Replace("TB_BaconShop_8p_Reroll_Button", "TB_BaconShopLockAll_Button"))?.Action == "toggle_shop_freeze");
        });
        run("真实出售PLAY记录目标随从；POWER与PowerTask重复不计", () =>
        {
            var action = ShopActionParser.Parse(Sell) ?? throw new Exception("缺少出售动作");
            Require(action.Action == "sell_minion" && action.ControllerId == 1 && action.TargetEntityId == 2567
                && action.TargetCardId == "BGS_004" && action.TargetName == "愤怒编织者");
            Require(ShopActionParser.Parse(Sell.Replace("BlockType=PLAY", "BlockType=POWER")) == null);
            Require(ShopActionParser.Parse(Sell.Replace("GameState.", "PowerTaskList.")) == null);
            Require(ShopActionParser.Parse(Sell.Replace("Target=[entityName=愤怒编织者 id=2567 zone=PLAY zonePos=5 cardId=BGS_004 player=1]", "Target=0")) == null);
        });
        run("真实刷新PLAY只记一次；商店初始化TRIGGER不记刷新", () =>
        {
            Require(ShopActionParser.Parse(Refresh)?.Action == "refresh_shop");
            Require(ShopActionParser.Parse(Refresh.Replace("BlockType=PLAY", "BlockType=TRIGGER")) == null);
            Require(ShopActionParser.Parse(Refresh.Replace("BlockType=PLAY", "BlockType=POWER")) == null);
        });
        run("真实升本PLAY带目标星级；初始星级与战斗拷贝不算升本", () =>
        {
            var action = ShopActionParser.Parse(Upgrade);
            Require(action?.Action == "upgrade_tavern" && action.TavernTier == 2);
            Require(ShopActionParser.Parse("D 20:31:49.6013486 GameState.DebugPrintPower() - tag=PLAYER_TECH_LEVEL value=2") == null);
            Require(ShopActionParser.Parse("D 20:31:51.1364288 GameState.DebugPrintPower() - TAG_CHANGE Entity=907 tag=PLAYER_TECH_LEVEL value=2") == null);
        });
        run("普通随从离开PLAY不冒充出售；英雄技能刷商店不冒充手动刷新", () =>
        {
            Require(ShopActionParser.Parse("D 20:38:24.6370960 GameState.DebugPrintPower() - TAG_CHANGE Entity=[entityName=锈水爆破手 id=3563 zone=PLAY zonePos=5 cardId=BG36_520 player=1] tag=ZONE value=SETASIDE") == null);
            Require(ShopActionParser.Parse(Refresh.Replace("TB_BaconShop_8p_Reroll_Button", "TB_BaconShop_HP_046")) == null);
        });
    }

    private static void Require(bool condition) { if (!condition) throw new Exception("商店动作断言失败"); }
}
