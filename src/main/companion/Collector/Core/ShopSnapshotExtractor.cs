namespace Zoo.Collector.Core;

/// <summary>Visible offers; completeness is determined by the surrounding log history boundary.</summary>
public sealed record ShopOfferExtraction(int ShopControllerId,
    IReadOnlyList<EntitySnapshot> Offers, string Quality);

/// <summary>
/// Separates the tavern side from the viewed player's board. The dummy controller also owns the
/// opponent during combat, so phase and the raw CONTROLLER tag are necessary evidence.
/// </summary>
public static class ShopSnapshotExtractor
{
    public static ShopOfferExtraction? Extract(IEnumerable<EntitySnapshot> entities,
        int? dummyControllerId, string phase)
    {
        if (phase != "recruit" || dummyControllerId is not > 0) return null;
        var offers = entities.Where(entity => RawController(entity) == dummyControllerId
            && entity.Zone is "PLAY" or "1" && entity.Position is > 0
            && entity.CardType is "MINION" or "4" or "BATTLEGROUND_SPELL" or "42"
            && !string.IsNullOrWhiteSpace(entity.CardId))
            .OrderBy(entity => entity.Position).ThenBy(entity => entity.EntityId).ToArray();
        // An empty list may be a valid empty shop, or an intermediate refresh state. Do not infer
        // that it is the final shop; the caller retains the boundary and coverage evidence.
        return new ShopOfferExtraction(dummyControllerId.Value, offers, "observed_entities");
    }

    private static int? RawController(EntitySnapshot entity) =>
        entity.Tags.TryGetValue("CONTROLLER", out var raw) && int.TryParse(raw, out var controller)
            ? controller : null;
}
