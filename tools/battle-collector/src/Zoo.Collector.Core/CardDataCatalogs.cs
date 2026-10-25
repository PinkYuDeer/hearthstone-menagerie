using System.Collections.Frozen;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

/// <summary>A validated immutable pair. Parsing never changes the process catalogs.</summary>
public sealed class CardDataBundle
{
    public CardMetadataSource Source { get; }
    public int Revision { get; }
    public string Fingerprint { get; }
    internal FrozenDictionary<string, CardMetadataDefinition> Metadata { get; }
    internal FrozenDictionary<string, CardDefinition> Definitions { get; }
    private CardDataBundle(CardMetadataSource source, int revision, string fingerprint,
        Dictionary<string, CardMetadataDefinition> metadata, Dictionary<string, CardDefinition> definitions)
    { Source = source; Revision = revision; Fingerprint = fingerprint; Metadata = metadata.ToFrozenDictionary(StringComparer.Ordinal); Definitions = definitions.ToFrozenDictionary(StringComparer.Ordinal); }

    public static CardDataBundle Parse(byte[] metadataBytes, byte[] definitionBytes, string build, int revision)
    {
        if (!CoreRegex.CardBuild(build).Success || revision < 1 || metadataBytes.Length is < 1 or > 2097152 || definitionBytes.Length is < 1 or > 2097152)
            throw new InvalidDataException("Card-data bounds are invalid.");
        using var metadataJson = JsonDocument.Parse(metadataBytes);
        using var definitionJson = JsonDocument.Parse(definitionBytes);
        var metadata = metadataJson.RootElement; var definitions = definitionJson.RootElement;
        string sourceUrl = $"https://api.hearthstonejson.com/v1/{build}/zhCN/cards.json";
        string hash = Required(metadata, "sourceSha256", 64);
        int count = metadata.GetProperty("sourceCardCount").GetInt32();
        if (!CoreRegex.Sha256(hash).Success || count is < 1 or > 100000 || metadata.GetProperty("schemaVersion").GetInt32() != 2)
            throw new InvalidDataException("Card-data metadata identity is invalid.");
        foreach (var value in new[] { metadata, definitions })
            if (Required(value, "build") != build || Required(value, "locale") != "zhCN" || Required(value, "sourceUrl", 512) != sourceUrl
                || Required(value, "sourceSha256", 64) != hash || value.GetProperty("sourceCardCount").GetInt32() != count)
                throw new InvalidDataException("Card-data catalogs do not share the same pinned source.");
        var cards = new Dictionary<string, CardMetadataDefinition>(StringComparer.Ordinal);
        var groups = metadata.GetProperty("groups");
        if (groups.ValueKind != JsonValueKind.Array || groups.GetArrayLength() is < 1 or > 100000) throw new InvalidDataException("Card-data profiles are invalid.");
        foreach (var group in groups.EnumerateArray())
        {
            string? race = Nullable(group, "race", 128), rarity = Nullable(group, "rarity", 128);
            var races = Strings(group.GetProperty("races"), 32);
            var tierValue = group.GetProperty("tavernTier");
            int? tier = tierValue.ValueKind == JsonValueKind.Null ? null : tierValue.GetInt32();
            if (race is not null && !races.Contains(race, StringComparer.Ordinal) || tier is < 1 or > 100
                || rarity is not (null or "COMMON" or "FREE" or "RARE" or "EPIC" or "LEGENDARY")) throw new InvalidDataException("Card-data profile is invalid.");
            var ids = group.GetProperty("cardIds");
            if (ids.ValueKind != JsonValueKind.Array || ids.GetArrayLength() < 1) throw new InvalidDataException("Card IDs are invalid.");
            var profile = new CardMetadataDefinition(race, races, tier, rarity);
            foreach (var id in ids.EnumerateArray())
                if (cards.Count >= 100000 || !cards.TryAdd(String(id, 128), profile)) throw new InvalidDataException("Duplicate or excessive card IDs.");
        }
        if (cards.Count != count) throw new InvalidDataException("Card-data metadata is incomplete.");
        var effects = new Dictionary<string, CardDefinition>(StringComparer.Ordinal);
        var values = definitions.GetProperty("definitions");
        if (values.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Card definitions are invalid.");
        foreach (var entry in values.EnumerateObject())
        {
            if (effects.Count >= 10000 || !cards.ContainsKey(entry.Name)) throw new InvalidDataException("Card definition does not belong to metadata.");
            var value = entry.Value;
            if (!effects.TryAdd(entry.Name, new(entry.Name, DefinitionText(value, "name", 2048), DefinitionText(value, "text", 32768),
                Strings(value.GetProperty("mechanics"), 128), Strings(value.GetProperty("referencedTags"), 128), value.GetProperty("isDarkGift").GetBoolean())))
                throw new InvalidDataException("Duplicate card definition.");
        }
        var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            Convert.ToHexString(SHA256.HashData(metadataBytes)) + ":" + Convert.ToHexString(SHA256.HashData(definitionBytes)))));
        return new(new(build, sourceUrl, hash, count), revision, fingerprint, cards, effects);
    }
    private static string Required(JsonElement value, string key, int maximum = 128) => String(value.GetProperty(key), maximum);
    private static string String(JsonElement value, int maximum)
    {
        string? text = value.GetString();
        if (string.IsNullOrEmpty(text) || text.Length > maximum || text.Any(char.IsControl)) throw new InvalidDataException("Invalid card-data string.");
        return text;
    }
    private static string? Nullable(JsonElement value, string key, int maximum) => value.GetProperty(key).ValueKind == JsonValueKind.Null ? null : Required(value, key, maximum);
    private static string? DefinitionText(JsonElement value, string key, int maximum)
    {
        var item = value.GetProperty(key); if (item.ValueKind == JsonValueKind.Null) return null;
        string text = item.GetString() ?? throw new InvalidDataException("Invalid definition text.");
        if (text.Length > maximum || text.Any(c => char.IsControl(c) && c is not ('\n' or '\r' or '\t'))) throw new InvalidDataException("Invalid definition text.");
        return text;
    }
    private static IReadOnlyList<string> Strings(JsonElement value, int maximum)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() > maximum) throw new InvalidDataException("Invalid card-data string list.");
        var result = value.EnumerateArray().Select(v => String(v, 128)).ToArray();
        if (result.Distinct(StringComparer.Ordinal).Count() != result.Length) throw new InvalidDataException("Duplicate card-data strings.");
        return Array.AsReadOnly(result);
    }
}

/// <summary>Atomic registration replaces both catalogs together; no partially parsed data becomes visible.</summary>
public static class CardDataCatalogs
{
    private static readonly object Sync = new();
    private static FrozenDictionary<string, CardDataBundle> bundles = new Dictionary<string, CardDataBundle>().ToFrozenDictionary(StringComparer.Ordinal);
    private sealed record Selection(string? Build, CardDataBundle? Bundle);
    private static readonly AsyncLocal<Selection?> SelectedBuild = new();
    internal static CardDataBundle? Current => SelectedBuild.Value?.Bundle;
    public static CardDataBundle? Find(string? build) => build is null ? null : SelectedBuild.Value is { } selected && selected.Build == build
        ? selected.Bundle : Volatile.Read(ref bundles).GetValueOrDefault(build);
    public static void Install(CardDataBundle bundle)
    {
        lock (Sync)
        {
            var old = bundles.GetValueOrDefault(bundle.Source.Build);
            if (old is not null && (old.Revision > bundle.Revision || old.Revision == bundle.Revision && old.Fingerprint != bundle.Fingerprint))
                throw new InvalidDataException("Card-data revision cannot roll back or change without a revision increment.");
            var next = bundles.ToDictionary(entry => entry.Key, entry => entry.Value, StringComparer.Ordinal);
            next[bundle.Source.Build] = bundle;
            if (next.Count > 8) next.Remove(next.Keys.First(key => key != bundle.Source.Build));
            Volatile.Write(ref bundles, next.ToFrozenDictionary(StringComparer.Ordinal));
        }
    }
    public static IDisposable UseBuild(string? build)
    {
        var previous = SelectedBuild.Value;
        SelectedBuild.Value = new(build, build is null ? null : Volatile.Read(ref bundles).GetValueOrDefault(build));
        return new Scope(previous);
    }
    private sealed class Scope(Selection? previous) : IDisposable { public void Dispose() => SelectedBuild.Value = previous; }
}
