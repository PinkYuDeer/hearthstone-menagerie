using Zoo.Collector.Core;

internal static class ShopSnapshotExtractorChecks
{
    public static void Register(Action<string, Action> run)
    {
        run("商店抽取区分本人阵容、购买按钮、发现和招募商店法术", () =>
        {
            EntitySnapshot[] entities =
            [
                Card(3524, "MINION", "PLAY", 1, 9, "BG26_524"),
                Card(3520, "BATTLEGROUND_SPELL", "PLAY", 5, 9, "BG36_624"),
                Card(2561, "MINION", "PLAY", 1, 1, "BG32_236"),
                Card(3529, "MOVE_MINION_HOVER_TARGET", "PLAY", 0, 1, "TB_BaconShop_DragBuy_Spell"),
                Card(3521, "MINION", "SETASIDE", 0, 1, "BG26_524"),
                Card(777, "MINION", "SETASIDE", 1, 9, "BG26_524")
            ];
            var shop = ShopSnapshotExtractor.Extract(entities, 9, "recruit") ?? throw new Exception("未识别商店");
            Require(shop.Offers.Count == 2 && shop.Offers[0].EntityId == 3524 && shop.Offers[1].EntityId == 3520);
        });
        run("战斗dummy随从不得冒充商店；未知商店控制器不生成假空店", () =>
        {
            EntitySnapshot[] entities = [Card(3524, "MINION", "PLAY", 1, 9, "BG26_524")];
            Require(ShopSnapshotExtractor.Extract(entities, 9, "combat") == null);
            Require(ShopSnapshotExtractor.Extract(entities, null, "recruit") == null);
            Require(ShopSnapshotExtractor.Extract(entities, 9, "unknown") == null);
        });
        run("数字卡类型战棋法术可入商店；普通法术技能不混入报价", () =>
        {
            EntitySnapshot[] entities =
            [
                Card(3520, "42", "1", 5, 9, "BG36_624"),
                Card(778, "SPELL", "PLAY", 6, 9, "TB_BaconShop_HP_046"),
                Card(779, "MINION", "PLAY", 0, 9, "BG26_524")
            ];
            var shop = ShopSnapshotExtractor.Extract(entities, 9, "recruit")!;
            Require(shop.Offers.Count == 1 && shop.Offers[0].EntityId == 3520);
        });
        run("商店按原始控制器归属并保留冻结状态与空店观测质量", () =>
        {
            var card = Card(3524, "MINION", "PLAY", 1, 9, "BG26_524") with
            {
                Controller = 7,
                Tags = new Dictionary<string, string> { ["CONTROLLER"] = "9", ["FROZEN"] = "1" }
            };
            var shop = ShopSnapshotExtractor.Extract([card], 9, "recruit")!;
            Require(shop.Offers.Single().Tags["FROZEN"] == "1");
            Require(shop.Offers.Single().Controller == 7);
            Require(ShopSnapshotExtractor.Extract([card with { Controller = 9, Tags = new Dictionary<string, string>() }],
                9, "recruit")!.Offers.Count == 0);
            var empty = ShopSnapshotExtractor.Extract([], 9, "recruit")!;
            Require(empty.Offers.Count == 0 && empty.Quality == "observed_entities");
        });
    }

    private static EntitySnapshot Card(int id, string type, string zone, int position, int controller, string cardId) =>
        new(id, CardNameCatalog.Resolve(cardId), cardId, controller, null, zone, position, type,
            3, 4, 4, null, false, new Dictionary<string, string> { ["CONTROLLER"] = controller.ToString() });
    private static void Require(bool condition) { if (!condition) throw new Exception("商店快照断言失败"); }
}
