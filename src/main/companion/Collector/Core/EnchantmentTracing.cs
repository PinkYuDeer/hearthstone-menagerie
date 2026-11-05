namespace Zoo.Collector.Core;

public sealed record AttachedEnchantmentSnapshot(int EntityId, string? CardId, string? Name,
    string? Text, string Category, int? SourceEntityId, string? SourceCardId, string? SourceName,
    IReadOnlyDictionary<string, string> ScriptData, GrowthCounterSnapshot? Growth = null);

public static class AttachedEnchantmentResolver
{
    public static AttachedEnchantmentSnapshot? Resolve(EntitySnapshot enchantment, EntitySnapshot? creator)
    {
        if (enchantment.CardType is not "ENCHANTMENT" and not "6" || string.IsNullOrEmpty(enchantment.CardId)
            || enchantment.Zone is not "PLAY" and not "1") return null;
        var tag = new[] { "TAG_SCRIPT_DATA_NUM_1", "TAG_SCRIPT_DATA_NUM_2" }
            .FirstOrDefault(t => GrowthCounterCatalog.IsEnchantmentField(enchantment.CardId, t) && enchantment.Tags.ContainsKey(t));
        var growth = tag == null ? null : GrowthCounterCatalog.Resolve(enchantment.CardId, tag, enchantment.Tags);
        var sourceCard = creator?.CardId ?? (Number(enchantment.Tags.GetValueOrDefault("CREATOR_DBID")) is int dbId
            ? CardNameCatalog.ResolveDbId(dbId)?.CardId : null);
        return new(enchantment.EntityId, enchantment.CardId, CardNameCatalog.Resolve(enchantment.CardId) ?? enchantment.Name,
            CardDefinitionCatalog.ResolveText(enchantment.CardId), GrowthCounterCatalog.EnchantmentCategory(enchantment.CardId, sourceCard),
            Number(enchantment.Tags.GetValueOrDefault("CREATOR")), sourceCard, CardNameCatalog.Resolve(sourceCard) ?? creator?.Name,
            enchantment.Tags.Where(p => p.Key.StartsWith("TAG_SCRIPT_DATA_", StringComparison.Ordinal))
                .ToDictionary(p => p.Key, p => p.Value, StringComparer.Ordinal), growth);
    }
    internal static int? Number(string? value) => int.TryParse(value, out var number) && number > 0 ? number : null;
}

public sealed partial class CollectorEngine
{
    private readonly Dictionary<int, HashSet<int>> enchantmentsByTarget = [];
    private readonly Dictionary<int, int> enchantmentTargets = [];
    private readonly Dictionary<int, HashSet<int>> enchantmentAttachmentHistory = [];
    private readonly Dictionary<int, string> enchantmentSignatures = [];
    private void ResetEnchantmentTracking() { enchantmentsByTarget.Clear(); enchantmentTargets.Clear(); enchantmentAttachmentHistory.Clear(); enchantmentSignatures.Clear(); }
    private void InvalidateEntityDarkGifts(Entity entity)
    {
        EntityDarkGiftResolver.Clear(entity.Tags);
        // Visibility changes and transformations start a new host identity.
        // A later fresh ATTACHED record can prove that an enchantment survived.
        if (enchantmentsByTarget.Remove(entity.Id, out var attached))
            foreach (var id in attached)
            {
                if (entities.TryGetValue(id, out var enchantment) && enchantment.Number("ATTACHED") == entity.Id)
                    enchantment.Tags.Remove("ATTACHED");
                enchantmentTargets.Remove(id);
            }
        enchantmentAttachmentHistory.Remove(entity.Id);
    }
    private void ObserveEnchantment(Entity entity, string tag, string? before)
    {
        if (!active || !entity.DefinitionComplete || entity.Tag("CARDTYPE") is not "ENCHANTMENT" and not "6"
            || tag is not "ATTACHED" and not "ZONE" and not "CREATOR" && !tag.StartsWith("TAG_SCRIPT_DATA_", StringComparison.Ordinal)
            || entity.Number("ATTACHED") is not int target || !entities.TryGetValue(target, out var host)
            || host.Tag("CARDTYPE") is not "MINION" and not "4" || string.IsNullOrEmpty(host.CardId)) return;
        // Known counters already have a precise growth observation.
        if (entity.Tags.Keys.Any(t => GrowthCounterCatalog.IsEnchantmentField(entity.CardId, t))) return;
        var enchantment = EntityEnchantments(host).FirstOrDefault(e => e.EntityId == entity.Id);
        if (enchantment == null) return;
        var signature = CollectorJson.Serialize(enchantment);
        if (enchantmentSignatures.GetValueOrDefault(entity.Id) == signature) return;
        enchantmentSignatures[entity.Id] = signature;
        var fields = new Dictionary<string, string>(enchantment.ScriptData) { ["ATTACHED"] = target.ToString() };
        if (entity.Tag("CREATOR") is { } creator) fields["CREATOR"] = creator;
        Emit("log_observation", new LogObservation("enchantment", entity.Id, Owner(host), enchantment.Name,
            tag, before, entity.Tag(tag) ?? target.ToString(), fields, "observed_attached_enchantment", entity.CardId, Enchantment: enchantment));
    }
    private void TrackEnchantmentAttachment(Entity entity, string tag)
    {
        if (tag != "ATTACHED") return;
        if (enchantmentTargets.Remove(entity.Id, out var oldTarget) && enchantmentsByTarget.TryGetValue(oldTarget, out var oldSet))
        { oldSet.Remove(entity.Id); if (oldSet.Count == 0) enchantmentsByTarget.Remove(oldTarget); }
        if (entity.Number("ATTACHED") is not int target || target <= 0) return;
        if (!enchantmentAttachmentHistory.TryGetValue(target, out var history)) enchantmentAttachmentHistory[target] = history = [];
        history.Add(entity.Id);
        if (!enchantmentsByTarget.TryGetValue(target, out var set)) enchantmentsByTarget[target] = set = [];
        set.Add(entity.Id); enchantmentTargets[entity.Id] = target;
    }
    private EntitySnapshot GiftEntity(Entity entity) => new(entity.Id, entity.Name, entity.CardId, null, null,
        entity.Tag("ZONE"), null, entity.Tag("CARDTYPE"), null, null, null, null, null, entity.Tags);
    private EntityDarkGiftResolver.State EntityDarkGifts(Entity entity) => EntityDarkGiftResolver.Resolve(GiftEntity(entity),
        id => entities.TryGetValue(id, out var source) ? GiftEntity(source) : null,
        id => enchantmentAttachmentHistory.TryGetValue(id, out var attached)
            ? attached.Select(e => entities.GetValueOrDefault(e)).OfType<Entity>().Select(GiftEntity) : []);
    private IReadOnlyList<AttachedEnchantmentSnapshot> EntityEnchantments(Entity entity)
    {
        if (string.IsNullOrEmpty(entity.CardId) || !enchantmentsByTarget.TryGetValue(entity.Id, out var ids)) return [];
        EntitySnapshot Basic(Entity e) => new(e.Id, e.Name, e.CardId, Owner(e), e.PlayerId, e.Tag("ZONE"),
            e.Number("ZONE_POSITION"), e.Tag("CARDTYPE"), e.Number("ATK"), e.Hp, e.Number("HEALTH"), e.Number("ARMOR"), null, e.Tags);
        return ids.Order().Select(id => entities.GetValueOrDefault(id)).Where(e => e != null && e.Number("ATTACHED") == entity.Id)
            .Select(e => AttachedEnchantmentResolver.Resolve(Basic(e!), e!.Number("CREATOR") is int source && entities.TryGetValue(source, out var creator)
                ? Basic(creator) : null)).OfType<AttachedEnchantmentSnapshot>().ToArray();
    }
}
