using System.Collections.Frozen;
using System.Text.Json;

namespace Zoo.Collector.Core;

/// <summary>Static definition in the named catalog build; not proof of current entity tags or hotfixes.</summary>
public sealed record CardMetadataDefinition(string? Race, IReadOnlyList<string> Races, int? TavernTier, string? Rarity);
public sealed record GameBuildObservation(string Build, string Source);
public sealed record CardMetadataSource(string Build, string SourceUrl, string SourceSha256, int Count);

/// <summary>All source card IDs, sharing race/tier/rarity profiles to keep the offline catalog small.</summary>
public static class CardMetadataCatalog
{
    private const string DefaultBuild = "254477";
    private static readonly FrozenDictionary<string, Lazy<Catalog>> Catalogs = new Dictionary<string, Lazy<Catalog>>
    {
        ["253932"] = new(() => Load("253932")),
        ["254477"] = new(() => Load("254477"))
    }.ToFrozenDictionary(StringComparer.Ordinal);
    public static IReadOnlyList<string> AvailableBuilds { get; } = Array.AsReadOnly(new[] { "253932", "254477" });
    public static int Count => Catalogs[DefaultBuild].Value.Source.Count;
    public static string Build => DefaultBuild;
    public static string SourceUrl => Catalogs[DefaultBuild].Value.Source.SourceUrl;
    public static string SourceSha256 => Catalogs[DefaultBuild].Value.Source.SourceSha256;

    /// <summary>Unsupported/absent builds use the default source identity; this does not imply a version match.</summary>
    public static CardMetadataSource SourceFor(string? gameBuild) =>
        CardDataCatalogs.Find(gameBuild?.Trim())?.Source
        ?? Catalogs.GetValueOrDefault(gameBuild?.Trim() ?? DefaultBuild, Catalogs[DefaultBuild]).Value.Source;

    /// <summary>Unknown IDs/builds return null. An absent build requests the explicitly unverified default catalog.</summary>
    public static CardMetadataDefinition? Resolve(string? cardId, string? gameBuild = null)
    {
        if (string.IsNullOrWhiteSpace(cardId)) return null;
        if (CardDataCatalogs.Find(gameBuild?.Trim()) is { } installed)
            return installed.Metadata.GetValueOrDefault(cardId.Trim());
        return Catalogs.TryGetValue(gameBuild?.Trim() ?? DefaultBuild, out var catalog)
            ? catalog.Value.Definitions.GetValueOrDefault(cardId.Trim()) : null;
    }

    private static Catalog Load(string build)
    {
        using var stream = typeof(CardMetadataCatalog).Assembly.GetManifestResourceStream($"Zoo.Collector.Core.CardMetadata.{build}.json")
            ?? throw new InvalidOperationException("Embedded card metadata catalog is missing.");
        using var document = JsonDocument.Parse(stream);
        var root = document.RootElement;
        if (root.GetProperty("schemaVersion").GetInt32() != 2)
            throw new InvalidOperationException("Unsupported card metadata catalog schema.");
        if (root.GetProperty("build").GetString() != build)
            throw new InvalidOperationException("Card metadata resource build does not match its registration.");
        var definitions = new Dictionary<string, CardMetadataDefinition>(StringComparer.Ordinal);
        foreach (var group in root.GetProperty("groups").EnumerateArray())
        {
            var races = Array.AsReadOnly(group.GetProperty("races").EnumerateArray()
                .Select(value => value.GetString()!).ToArray());
            var tier = group.GetProperty("tavernTier");
            var profile = new CardMetadataDefinition(group.GetProperty("race").GetString(), races,
                tier.ValueKind == JsonValueKind.Null ? null : tier.GetInt32(), group.GetProperty("rarity").GetString());
            foreach (var card in group.GetProperty("cardIds").EnumerateArray())
                definitions.Add(card.GetString()!, profile);
        }
        if (definitions.Count != root.GetProperty("sourceCardCount").GetInt32())
            throw new InvalidOperationException("Incomplete card metadata catalog.");
        return new(new(build, root.GetProperty("sourceUrl").GetString()!,
            root.GetProperty("sourceSha256").GetString()!, definitions.Count), definitions.ToFrozenDictionary(StringComparer.Ordinal));
    }

    private sealed record Catalog(CardMetadataSource Source, FrozenDictionary<string, CardMetadataDefinition> Definitions);
}
