namespace Zoo.Collector.Core;

/// <summary>Current revealed gifts, proved by an explicit gift link or a live attached enchantment.</summary>
public static class EntityDarkGiftResolver
{
    public const int MaximumCardIds = 32;
    public sealed record State(bool Present, IReadOnlyList<string>? CardIds);

    public static State Resolve(EntitySnapshot host, Func<int, EntitySnapshot?> lookup,
        Func<int, IEnumerable<EntitySnapshot>> attachmentHistory)
    {
        if (string.IsNullOrEmpty(host.CardId) || host.CardType is not "MINION" and not "4"
            || host.Tags.GetValueOrDefault("HAS_DARK_GIFT") == "0") return new(false, null);
        var gifts = new List<string>();
        var sources = new SortedDictionary<string, string>(StringComparer.Ordinal);
        var linked = Positive(host.Tags.GetValueOrDefault("DARK_GIFT_ENTITY"));
        var linkedCardId = linked is int linkedId ? lookup(linkedId)?.CardId : null;
        bool linkedAttachmentObserved = false, attachedGift = false;
        foreach (var enchantment in attachmentHistory(host.EntityId).OrderBy(e => e.EntityId))
        {
            if (enchantment.CardType is not "ENCHANTMENT" and not "6") continue;
            var creatorId = Positive(enchantment.Tags.GetValueOrDefault("CREATOR"));
            var creatorDefinition = Positive(enchantment.Tags.GetValueOrDefault("CREATOR_DBID")) is int creatorDbId
                ? CardNameCatalog.ResolveDbId(creatorDbId) : null;
            if (linked != null && (creatorId == linked || creatorId == null && linkedCardId != null
                && creatorDefinition?.CardId == linkedCardId)) linkedAttachmentObserved = true;
            if (string.IsNullOrEmpty(enchantment.CardId) || enchantment.Zone is not "PLAY" and not "1"
                || Positive(enchantment.Tags.GetValueOrDefault("ATTACHED")) != host.EntityId
                || enchantment.Tags.GetValueOrDefault("IS_NIGHTMARE_BONUS") == "0") continue;
            // The creator must be a revealed Dark Gift definition. An enchantment
            // name, artwork, ID suffix, or ordinary buff never proves a gift.
            var creator = creatorId is int source ? lookup(source) : null;
            var cardId = creator?.CardId;
            var cardType = creator?.CardType;
            if (cardId == null && creatorDefinition != null)
            {
                cardId = creatorDefinition.CardId; cardType = creatorDefinition.CardType;
            }
            if (cardType != null && cardType is not "SPELL" and not "5" and not "BATTLEGROUND_SPELL" and not "42") continue;
            if (CardDefinitionCatalog.Resolve(cardId)?.IsDarkGift != true) continue;
            attachedGift = true;
            Add(cardId!, creatorId is int id ? "entity:" + id : "card:" + cardId);
        }
        bool pointerGift = false;
        if (linked is int giftId && !linkedAttachmentObserved)
        {
            var gift = lookup(giftId);
            // An unrevealed explicit pointer proves presence, without an identity.
            // Its revealed ID remains evidence even if this build's catalog is older.
            pointerGift = true;
            if (!string.IsNullOrEmpty(gift?.CardId))
                Add(gift.CardId, "entity:" + giftId);
        }
        bool marked = Positive(host.Tags.GetValueOrDefault("HAS_DARK_GIFT")) != null;
        // A DBID proves identity, but cannot prove another instance beside an
        // already known source entity of that card. Keep counts conservative.
        foreach (var cardId in sources.Where(pair => pair.Key.StartsWith("entity:", StringComparison.Ordinal))
            .Select(pair => pair.Value).Distinct(StringComparer.Ordinal).ToArray()) sources.Remove("card:" + cardId);
        gifts.AddRange(sources.Values);
        // A copy relationship does not freeze its source's gift state. Later
        // changes on that source must never add/remove identities on this copy.
        return new(marked || attachedGift || pointerGift, gifts.Count == 0 ? null : gifts.ToArray());

        void Add(string cardId, string source)
        {
            // Several enchantments from one spell are one gift. Distinct known
            // source entities retain repeated card IDs as separate instances.
            if (sources.Count < MaximumCardIds) sources.TryAdd(source, cardId);
        }
    }

    private static int? Positive(string? value) => int.TryParse(value, out var number) && number > 0 ? number : null;

    internal static void Clear(IDictionary<string, string> tags)
    {
        tags.Remove("HAS_DARK_GIFT"); tags.Remove("DARK_GIFT_ENTITY");
    }
}
