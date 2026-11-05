using System.Collections.Frozen;
using System.Text.Json;

namespace Zoo.Collector.Core;
public sealed record CardCreatorDefinition(string CardId, string? CardType);

/// <summary>Offline zhCN card names for card IDs revealed by game logs.</summary>
public static class CardNameCatalog
{
    private const string ResourceName = "Zoo.Collector.Core.CardNames.zhCN.json";
    private static readonly Lazy<Catalog> Data = new(Load);

    public static int Count => Data.Value.Names.Count;
    public static string Build => Data.Value.Build;
    public static string Locale => Data.Value.Locale;
    public static string SourceUrl => Data.Value.SourceUrl;

    /// <summary>Returns null for an absent or unknown card ID; never invents a name.</summary>
    public static string? Resolve(string? cardId)
    {
        if (string.IsNullOrWhiteSpace(cardId)) return null;
        return Data.Value.Names.GetValueOrDefault(cardId.Trim());
    }
    public static CardCreatorDefinition? ResolveDbId(int dbId) => Data.Value.DbIds.GetValueOrDefault(dbId);
    public static int? ResolveCardIdDbId(string? cardId) => cardId != null && Data.Value.CardDbIds.TryGetValue(cardId, out var id) ? id : null;

    private static Catalog Load()
    {
        using var stream = typeof(CardNameCatalog).Assembly.GetManifestResourceStream(ResourceName)
            ?? throw new InvalidOperationException("Embedded card name catalog is missing.");
        using var document = JsonDocument.Parse(stream);
        var root = document.RootElement;
        var names = root.GetProperty("names").EnumerateObject()
            .ToFrozenDictionary(x => x.Name, x => x.Value.GetString()!, StringComparer.Ordinal);
        var ids = root.TryGetProperty("dbIds", out var dbIds)
            ? dbIds.EnumerateObject().ToFrozenDictionary(x => int.Parse(x.Name),
                x => new CardCreatorDefinition(x.Value[0].GetString()!, x.Value[1].GetString()))
            : new Dictionary<int, CardCreatorDefinition>().ToFrozenDictionary();
        return new Catalog(root.GetProperty("build").GetString()!,
            root.GetProperty("locale").GetString()!, root.GetProperty("sourceUrl").GetString()!, names, ids,
            ids.GroupBy(pair => pair.Value.CardId, StringComparer.Ordinal).Where(group => group.Count() == 1)
                .ToFrozenDictionary(group => group.Key, group => group.Single().Key, StringComparer.Ordinal));
    }

    private sealed record Catalog(string Build, string Locale, string SourceUrl,
        FrozenDictionary<string, string> Names, FrozenDictionary<int, CardCreatorDefinition> DbIds,
        FrozenDictionary<string, int> CardDbIds);
}
