using System.Collections.Frozen;
using System.Text.Json;

namespace Zoo.Collector.Core;

/// <summary>Fixed offline descriptions of revealed Dark Gift cards; not proof of applied game effects.</summary>
public sealed record CardDefinition(string CardId, string? Name, string? Text,
    IReadOnlyList<string> Mechanics, IReadOnlyList<string> ReferencedTags, bool IsDarkGift);

public static class CardDefinitionCatalog
{
    private const string ResourceName = "Zoo.Collector.Core.CardDefinitions.zhCN.json";
    private static readonly Lazy<Catalog> Data = new(Load);
    public static int Count => CardDataCatalogs.Current?.Definitions.Count ?? Data.Value.Definitions.Count;
    public static string Build => CardDataCatalogs.Current?.Source.Build ?? Data.Value.Build;
    public static string Locale => Data.Value.Locale;
    public static string SourceUrl => CardDataCatalogs.Current?.Source.SourceUrl ?? Data.Value.SourceUrl;

    /// <summary>Unknown IDs remain unknown, including effects not revealed by the client.</summary>
    public static CardDefinition? Resolve(string? cardId) => string.IsNullOrWhiteSpace(cardId)
        ? null : CardDataCatalogs.Current is { } installed ? installed.Definitions.GetValueOrDefault(cardId.Trim())
            : Data.Value.Definitions.GetValueOrDefault(cardId.Trim());
    public static string? ResolveText(string? cardId) => Resolve(cardId)?.Text;
    /// <summary>Definition mechanics, distinct from referenced terms and observed entity keyword tags.</summary>
    public static IReadOnlyList<string> ResolveMechanics(string? cardId) => Resolve(cardId)?.Mechanics ?? [];

    private static Catalog Load()
    {
        using var stream = typeof(CardDefinitionCatalog).Assembly.GetManifestResourceStream(ResourceName)
            ?? throw new InvalidOperationException("Embedded card definition catalog is missing.");
        using var document = JsonDocument.Parse(stream);
        var root = document.RootElement;
        var definitions = root.GetProperty("definitions").EnumerateObject().ToFrozenDictionary(
            entry => entry.Name,
            entry => new CardDefinition(entry.Name, Text(entry.Value, "name"), Text(entry.Value, "text"),
                Strings(entry.Value, "mechanics"), Strings(entry.Value, "referencedTags"),
                entry.Value.GetProperty("isDarkGift").GetBoolean()), StringComparer.Ordinal);
        return new(root.GetProperty("build").GetString()!, root.GetProperty("locale").GetString()!,
            root.GetProperty("sourceUrl").GetString()!, definitions);
    }
    private static string? Text(JsonElement element, string property) => element.GetProperty(property).GetString();
    private static IReadOnlyList<string> Strings(JsonElement element, string property) =>
        Array.AsReadOnly(element.GetProperty(property).EnumerateArray().Select(value => value.GetString()!).ToArray());
    private sealed record Catalog(string Build, string Locale, string SourceUrl,
        FrozenDictionary<string, CardDefinition> Definitions);
}
