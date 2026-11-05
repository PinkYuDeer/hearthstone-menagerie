namespace Zoo.Collector.Core;

// DARK_GIFT_ENTITY is the client's explicit link from a minion to its gift spell.
// Catalog mechanics describe the revealed card; only entity tags prove active keywords.
internal static class EntityEffectResolver
{
    public static IReadOnlyList<EntityEffectSnapshot> Resolve(EntitySnapshot host,
        IReadOnlyDictionary<int, EntitySnapshot> visible)
    {
        if (string.IsNullOrEmpty(host.CardId)) return [];
        var link = FindLink(host.EntityId, host.Tags, id => visible.TryGetValue(id, out var source)
            && !string.IsNullOrEmpty(source.CardId) ? source.Tags : null);
        if (link == null) return [];
        var gift = visible.GetValueOrDefault(link.Value.GiftId);
        return Create(link.Value.GiftId, gift?.CardId, gift?.Name, link.Value.Evidence);
    }

    public static (int GiftId, string Evidence)? FindLink(int hostId, IReadOnlyDictionary<string, string> tags,
        Func<int, IReadOnlyDictionary<string, string>?> copiedFrom)
    {
        var inherited = false; var visited = new HashSet<int> { hostId };
        for (var depth = 0; depth < 32; depth++)
        {
            if (tags.GetValueOrDefault("HAS_DARK_GIFT") == "0") return null;
            if (tags.TryGetValue("DARK_GIFT_ENTITY", out var link) && int.TryParse(link, out var giftId) && giftId > 0)
                return (giftId, inherited ? "copied_from_entity_dark_gift_link" : "dark_gift_entity_tag");
            // Combat copies often omit the pointer. Require an explicit active
            // gift flag on this copy and the recorded COPIED_FROM_ENTITY_ID chain.
            // A copy link alone never proves the gift survived.
            if (!inherited && tags.GetValueOrDefault("HAS_DARK_GIFT") != "1") return null;
            if (!tags.TryGetValue("COPIED_FROM_ENTITY_ID", out var copy) || !int.TryParse(copy, out var sourceId)
                || sourceId <= 0 || !visited.Add(sourceId) || copiedFrom(sourceId) is not { } sourceTags) return null;
            tags = sourceTags; inherited = true;
        }
        return null;
    }

    public static IReadOnlyList<EntityEffectSnapshot> Create(int giftId, string? cardId, string? name,
        string evidence = "dark_gift_entity_tag") =>
        [new("dark_gift", giftId, cardId,
            string.IsNullOrEmpty(cardId) ? null : CardNameCatalog.Resolve(cardId) ?? name,
            CardDefinitionCatalog.ResolveText(cardId), CardDefinitionCatalog.ResolveMechanics(cardId),
            string.IsNullOrEmpty(cardId) ? evidence + "_unrevealed" : evidence)];
}
