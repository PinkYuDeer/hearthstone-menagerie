namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private bool IsGrowthField(Entity entity, string tag) => GrowthCounterCatalog.IsPlayerField(tag)
        || GrowthCounterCatalog.IsEnchantmentField(entity.CardId, tag);
    private bool CanObserveGrowth(Entity entity, string tag)
    {
        if (!active || entity.Tag("ZONE") is "REMOVEDFROMGAME" or "5" or "GRAVEYARD" or "4"
            || entity.Tag("TRANSIENT_ENTITY") == "1") return false;
        if (tag == "BACON_FODDERS_IN_REFRESH" && entity.Tag("ZONE") is "SETASIDE" or "6") return false;
        if (entity.CardId == "BG26_147e" && (phase != "recruit" || entity.Number("ATTACHED") is not int target
            || !entities.TryGetValue(target, out var host) || host.Tag("ZONE") is not "PLAY" and not "1")) return false;
        if (GrowthCounterCatalog.IsPlayerField(tag))
            return entity.Account != null && entity.Account != new AccountKey("0", "0") && entity.Tag("BACON_DUMMY_PLAYER") != "1"
                || PersistentHistoryHero(entity);
        return entity.Tag("CARDTYPE") is "ENCHANTMENT" or "6";
    }
    private bool GrowthCleanup(Entity entity, string tag, string value, string? before) =>
        GrowthCounterCatalog.IsPlayerField(tag) && phase == "combat" && value == "0"
            && int.TryParse(before, out var previous) && previous > 0;
    private void AfterGrowthTag(Entity entity, string tag, string value, string? before, bool definition = false)
    {
        if ((!definition && current != null) || !IsGrowthField(entity, tag) || !CanObserveGrowth(entity, tag)) return;
        // Player tags on temporary combat heroes are mirrors. Their zero resets
        // do not remove the persistent player's growth; raw replay retains them.
        if (GrowthCleanup(entity, tag, value, before)) return;
        var growth = GrowthCounterCatalog.Resolve(entity.CardId, tag, entity.Tags);
        if (growth == null) return;
        var source = growth.SourceEntityId is int creator ? entities.GetValueOrDefault(creator) : null;
        var sourceCard = source?.CardId ?? (entity.Number("CREATOR_DBID") is int dbId ? CardNameCatalog.ResolveDbId(dbId)?.CardId : null);
        growth = growth with { SourceCardId = sourceCard, SourceName = CardNameCatalog.Resolve(sourceCard) ?? source?.Name };
        var target = growth.AttachedEntityId is int attached ? entities.GetValueOrDefault(attached) : null;
        var owner = target != null ? Owner(target) : growth.AttachedEntityId != null ? null : Owner(entity);
        var fields = GrowthCounterCatalog.Fields(entity.CardId, tag).Where(entity.Tags.ContainsKey)
            .ToDictionary(t => t, t => entity.Tags[t], StringComparer.Ordinal);
        Emit("log_observation", new LogObservation("growth", entity.Id, owner,
            CardNameCatalog.Resolve(entity.CardId) ?? entity.Name, tag, before, value, fields,
            definition ? "observed_growth_snapshot" : "observed_growth_change", entity.CardId, growth));
    }
    private void ObserveGrowthDefinition(Entity entity)
    {
        foreach (var group in entity.Tags.Keys.Where(tag => IsGrowthField(entity, tag))
            .GroupBy(tag => GrowthCounterCatalog.Resolve(entity.CardId, tag, entity.Tags)?.Kind))
        {
            var tag = group.First(); AfterGrowthTag(entity, tag, entity.Tag(tag)!, null, true);
        }
    }
}
