namespace Zoo.Collector.Core;

// Small observations for consumers that do not need the entity replay. Missing
// tags remain unknown; none of these records apply tournament or animal rules.
public static class EntityMetadataResolver
{
    internal static readonly string[] Tags = ["CARDRACE", "TECH_LEVEL", "COST", "INTERACTABLE_OBJECT_COST", "BACON_SELL_VALUE"];
    public static EntityMetadata? Resolve(string? cardId, IReadOnlyDictionary<string, string> tags, string? gameBuild = null)
    {
        if (string.IsNullOrEmpty(cardId)) return null;
        var evidence = Tags.Where(tags.ContainsKey).ToList();
        gameBuild = string.IsNullOrWhiteSpace(gameBuild) ? null : gameBuild.Trim();
        var source = CardMetadataCatalog.SourceFor(gameBuild);
        var definition = CardMetadataCatalog.Resolve(cardId, source.Build);
        if (definition == null && evidence.Count == 0) return null;
        var version = definition == null ? "card_unknown" : gameBuild == null ? "game_build_unverified"
            : gameBuild == source.Build ? "build_match" : "build_mismatch";
        var fallback = definition != null && version != "build_mismatch";
        int? Number(string key) => tags.TryGetValue(key, out var value) && int.TryParse(value, out var number) ? number : null;
        var hasRace = tags.TryGetValue("CARDRACE", out var observedRace);
        var race = hasRace ? observedRace : fallback ? definition!.Race : null;
        IReadOnlyList<string>? races = null;
        string? raceSource = null;
        if (hasRace)
        {
            raceSource = "log_primary_tag";
            // Raw numeric/unknown race values remain raw. Do not decode an enum
            // from another client build or append the old definition's tribes
            // when a dynamic CARDRACE observation changes the primary race.
            races = string.IsNullOrWhiteSpace(observedRace) ? null
                : observedRace is "BLANK" or "INVALID" ? []
                : new[] { observedRace! };
            if (fallback && observedRace == definition!.Race)
            {
                races = definition.Races;
                raceSource = "log_primary_tag_with_catalog_races";
                evidence.Add("catalog:races");
            }
        }
        else if (fallback)
        {
            races = definition!.Races; raceSource = "catalog";
            evidence.Add("catalog:races");
        }
        var hasTier = tags.ContainsKey("TECH_LEVEL");
        var tier = hasTier ? Number("TECH_LEVEL") : fallback ? definition!.TavernTier : null;
        var tierSource = hasTier ? "log_tag" : tier != null ? "catalog" : null;
        if (tierSource == "catalog") evidence.Add("catalog:TECH_LEVEL");
        evidence.Add("catalog:" + version);
        // Costs remain exclusively log observations. TECH_LEVEL is this card's
        // tier, never its owner's tavern level. Build match cannot prove hotfix parity.
        return new(race, tier, Number("COST"), Number("INTERACTABLE_OBJECT_COST"), Number("BACON_SELL_VALUE"),
            evidence, races, raceSource, tierSource, source.Build, source.SourceSha256,
            gameBuild, version);
    }
}

// Shared player predicates; tag changes and completed definitions go to the economy and outcome trackers.
public sealed partial class CollectorEngine
{
    private static bool RealPlayerEntity(Entity entity) => entity.Account != null && entity.PlayerId is > 0
        && entity.Account != new AccountKey("0", "0") && entity.Tag("BACON_DUMMY_PLAYER") != "1";
    private static bool? ExplicitBoolean(Entity? entity, string tag) => entity?.Tag(tag) switch
        { "1" => true, "0" => false, _ => null };

    private void AfterSemanticTag(Entity entity, string tag, string value, string? previous)
    {
        if (!active || current != null) return;
        AfterEconomyTag(entity, tag, value, previous);
        AfterOutcomeTag(entity, tag, previous);
    }
    private void ObserveSemanticDefinition(Entity entity)
    {
        CaptureEconomy("entity_definition", entity);
        ObserveOutcomeDefinition(entity);
    }
}
