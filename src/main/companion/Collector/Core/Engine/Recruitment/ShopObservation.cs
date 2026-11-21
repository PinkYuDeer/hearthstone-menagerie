namespace Zoo.Collector.Core;

// shop_snapshot, shop_action: what the tavern offers and the shop buttons the player pressed.
public sealed partial class CollectorEngine
{
    private ShopSnapshot? lastShop;
    private string? lastShopSignature;
    private void CaptureShop(string trigger)
    {
        if (!active || phase != "recruit") return;
        var dummy = entities.Values.Where(e => e.Account != null && e.Tag("BACON_DUMMY_PLAYER") == "1").ToArray();
        if (dummy.Length != 1) return;
        var extraction = ShopSnapshotExtractor.Extract(entities.Values.Select(Snapshot), dummy[0].PlayerId, phase);
        if (extraction == null) return;
        var snapshot = new ShopSnapshot(round, localPlayer, dummy[0].PlayerId, extraction.Offers, extraction.Quality, trigger, Perspective());
        var signature = CollectorJson.Serialize(snapshot with { Trigger = "" });
        if (signature == lastShopSignature) return;
        lastShopSignature = signature; lastShop = snapshot;
        EmitShopSnapshot(snapshot);
    }
    // A PLAY block on a shop button (buy, sell, refresh, freeze, upgrade) is the server's record of the action.
    private void ObserveShopAction()
    {
        if (ShopActionParser.Parse(input.Text) is { } shop)
        {
            var actor = Resolve(shop.ActorReference);
            var target = Resolve(shop.TargetReference);
            var actorPlayer = actor is null ? shop.ControllerId : Owner(actor);
            Emit(EventKinds.ShopAction, new RecruitmentAction(shop.Action, "play_record",
                actorPlayer, shop.TargetEntityId,
                shop.TargetCardId ?? target?.CardId, shop.TargetName ?? (target is null ? null : Snapshot(target).Name),
                null, shop.TavernTier, shop.Evidence, Players().FirstOrDefault(p => p.PlayerId == actorPlayer)?.Name));
        }
    }
    private void EmitShopSnapshot(ShopSnapshot snapshot) => Emit(EventKinds.ShopSnapshot, snapshot);
}
