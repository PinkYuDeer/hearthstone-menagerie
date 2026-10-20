using System.Globalization;

namespace Zoo.Collector.Core;

/// <summary>Stable wire bits for keywords positively observed on the current entity.</summary>
public static class EntityKeywordResolver
{
    // These bits are append-only protocol values. Numeric aliases are GameTag IDs,
    // independently verified in the local GameTag enum; they are not bitmap values.
    private static readonly (string Tag, string NumericTag, int Bit)[] Keywords =
    [
        ("DIVINE_SHIELD", "194", 1), ("TAUNT", "190", 2), ("STEALTH", "191", 4),
        ("WINDFURY", "189", 8), ("BACON_RALLY", "4204", 16), ("DEATHRATTLE", "217", 32),
        ("MEGA_WINDFURY", "1207", 64), ("REBORN", "1085", 128), ("POISONOUS", "363", 256),
        ("VENOMOUS", "2853", 512), ("LIFESTEAL", "685", 1024),
        ("BACON_TIMEWARPED", "4503", 32768), ("UNPLAYABLE_VISUALS", "2798", 65536)
    ];
    private const int DivineShield = 0x1, EmpoweredShield = 0x800;
    private const int ShieldDamageOne = 0x1000, ShieldDamageTwoOrMore = 0x2000;
    private const int ShieldDamageMask = ShieldDamageOne | ShieldDamageTwoOrMore;
    private const int ShieldMask = DivineShield | EmpoweredShield | ShieldDamageMask;
    public const int DarkGift = 0x4000;
    public const int Timewarped = 0x8000;
    public const int HandLocked = 0x10000;
    public const int KnownMask = 0x1ffff;

    /// <summary>
    /// Only positive entity tags set bits. Explicit zero clears an existing bit;
    /// absence never proves that an entity has no keywords. Catalog mechanics,
    /// effect descriptions and SILENCED alone are not current keyword evidence.
    /// </summary>
    public static string? Resolve(IReadOnlyDictionary<string, string> tags, string? existing = null, bool? darkGift = null)
    {
        var flags = existing is { Length: > 0 and <= 5 } && existing[0] != '0'
            && int.TryParse(existing, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var previous)
            && previous is > 0 and <= KnownMask ? previous : 0;
        foreach (var (tag, numericTag, bit) in Keywords)
        {
            if (bit == DivineShield) continue;
            if ((!tags.TryGetValue(tag, out var value) && !tags.TryGetValue(numericTag, out value))
                || !int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var number)) continue;
            flags = number > 0 ? flags | bit : flags & ~bit;
        }
        if (tags.TryGetValue("HAS_DARK_GIFT", out var giftValue) && int.TryParse(giftValue, out var giftNumber)
            && (giftNumber <= 0 || darkGift == null))
            darkGift = giftNumber > 0;
        if (darkGift is bool present) flags = present ? flags | DarkGift : flags & ~DarkGift;
        bool Number(string tag, string numericTag, out int number)
        {
            number = 0;
            return (tags.TryGetValue(tag, out var value) || tags.TryGetValue(numericTag, out value))
                && int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out number);
        }
        var hasCapacity = Number("DIVINE_SHIELD", "194", out var capacity);
        var hasDamage = Number("DIVINE_SHIELD_DAMAGE", "3859", out var damage) && damage >= 0;
        if (hasCapacity)
        {
            // DIVINE_SHIELD is the capacity, not a boolean. Retain previously
            // projected cracks only when their raw counter is absent.
            var previousDamage = capacity <= 1 || (flags & EmpoweredShield) == 0 ? 0
                : (flags & ShieldDamageTwoOrMore) != 0 ? 2 : (flags & ShieldDamageOne) != 0 ? 1 : 0;
            var observedDamage = hasDamage ? damage : previousDamage;
            flags &= ~ShieldMask;
            if (capacity > observedDamage)
            {
                flags |= DivineShield;
                if (capacity > 1) flags |= EmpoweredShield | DamageBit(observedDamage);
            }
        }
        else if (hasDamage && (flags & (DivineShield | EmpoweredShield)) == (DivineShield | EmpoweredShield))
            flags = flags & ~ShieldDamageMask | DamageBit(damage);
        // A compact snapshot has no raw tags. Keep valid projected shield state
        // idempotent, while never retaining cracks without an active empowered shield.
        if ((flags & DivineShield) == 0) flags &= ~ShieldMask;
        else if ((flags & EmpoweredShield) == 0) flags &= ~ShieldDamageMask;
        else if ((flags & ShieldDamageTwoOrMore) != 0) flags &= ~ShieldDamageOne;
        return flags > 0 ? flags.ToString("x", CultureInfo.InvariantCulture) : null;
    }

    private static int DamageBit(int damage) => damage >= 2 ? ShieldDamageTwoOrMore : damage == 1 ? ShieldDamageOne : 0;

    // Normalize on ingestion so a later numeric zero replaces an earlier named
    // positive (and vice versa), rather than leaving contradictory aliases.
    internal static string CanonicalTag(string tag) => tag == "3859" ? "DIVINE_SHIELD_DAMAGE"
        : Keywords.FirstOrDefault(keyword => keyword.NumericTag == tag).Tag ?? tag;

    internal static void Clear(IDictionary<string, string> tags)
    {
        foreach (var (tag, numericTag, _) in Keywords) { tags.Remove(tag); tags.Remove(numericTag); }
        tags.Remove("DIVINE_SHIELD_DAMAGE"); tags.Remove("3859");
    }
}
