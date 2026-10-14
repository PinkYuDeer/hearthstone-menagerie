namespace Zoo.Collector.Core;

public sealed record LogObservation(string Category, int EntityId, int? PlayerId,
    string? Name, string Tag, string? BeforeValue, string Value,
    IReadOnlyDictionary<string, string> Fields, string Evidence, string? CardId = null);

public sealed partial class CollectorEngine
{
    // These fields were confirmed in local logs. Values describe observations;
    // a first value does not claim that a purchase, quest, or opponent change occurred.
    private static readonly HashSet<string> UsefulTags = new(StringComparer.Ordinal)
    {
        "RESOURCES", "RESOURCES_USED", "TEMP_RESOURCES", "QUEST_PROGRESS", "QUEST_PROGRESS_TOTAL", "QUEST_HIDE_PROGRESS",
        "BACON_COMBAT_DAMAGE_CAP", "BACON_COMBAT_DAMAGE_CAP_ENABLED", "NEXT_OPPONENT_PLAYER_ID",
        "BACON_HERO_POWER_ACTIVATED"
    };
    private void AfterUsefulTag(Entity entity, string tag, string value, string? before)
    {
        var extended = IsExtendedObservationTag(tag);
        if (!active || current != null || !UsefulTags.Contains(tag) && !extended && !(entity.CardId == "BG_OldGod" && tag == "TAG_SCRIPT_DATA_NUM_1")) return;
        if (entity.Tag("ZONE") is "REMOVEDFROMGAME" or "5" || entity.Tag("TRANSIENT_ENTITY") == "1") return;
        var resource = tag is "RESOURCES" or "RESOURCES_USED" or "TEMP_RESOURCES";
        if (resource && (entity.Account == null || entity.Tag("BACON_DUMMY_PLAYER") == "1" || entity.Account == new AccountKey("0", "0"))) return;
        if (tag == "BACON_HERO_POWER_ACTIVATED" && !PersistentHistoryHero(entity)) return;
        var category = extended ? LogFieldCatalog.Describe(tag).Category : resource ? "resources" : entity.CardId == "BG_OldGod" && (tag.StartsWith("QUEST_", StringComparison.Ordinal) || tag == "TAG_SCRIPT_DATA_NUM_1") ? "objective"
            : tag.StartsWith("QUEST_", StringComparison.Ordinal) ? "quest"
            : tag.StartsWith("BACON_COMBAT_DAMAGE_CAP", StringComparison.Ordinal) ? "damage_cap"
            : tag == "NEXT_OPPONENT_PLAYER_ID" ? "next_opponent" : "hero_power";
        var fields = entity.Tags.Where(pair => extended ? pair.Key == tag : resource ? pair.Key is "RESOURCES" or "RESOURCES_USED" or "TEMP_RESOURCES"
            : category is "quest" or "objective" ? pair.Key is "QUEST_PROGRESS" or "QUEST_PROGRESS_TOTAL" or "QUEST_HIDE_PROGRESS" or "TAG_SCRIPT_DATA_NUM_1" or "BACON_EVOLUTION_CARD_ID"
            : category == "damage_cap" ? pair.Key is "BACON_COMBAT_DAMAGE_CAP" or "BACON_COMBAT_DAMAGE_CAP_ENABLED"
            : pair.Key == tag).ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal);
        var owner = entity.Id == gameId ? null : entity.PlayerId ?? Owner(entity);
        var name = entity.Account != null ? Players().FirstOrDefault(player => player.PlayerId == owner)?.Name : Snapshot(entity).Name;
        if (!extended && category is "quest" or "objective" && entity.DefinitionComplete && !fields.ContainsKey("QUEST_PROGRESS")) fields["QUEST_PROGRESS"] = "0";
        Emit("log_observation", new LogObservation(category, entity.Id, owner, name, tag, before, value,
            fields, before == null ? "first_tag_observation" : "observed_tag_change", entity.CardId));
    }
    private static bool IsExtendedObservationTag(string tag) => !UsedLogTags.Contains(tag) && !UsefulTags.Contains(tag)
        && LogFieldCatalog.Describe(tag).Observable;
    private void ObserveUsefulDefinition(Entity entity)
    {
        if (!active || entity.Number("QUEST_PROGRESS_TOTAL") is not > 0 || string.IsNullOrEmpty(entity.CardId)
            || entity.Tag("ZONE") is "REMOVEDFROMGAME" or "5" or "SETASIDE" or "6") return;
        // Publish once the full definition is stable, never in the middle of its tag list.
        var prior = current; current = null;
        try { AfterUsefulTag(entity, "QUEST_PROGRESS_TOTAL", entity.Tag("QUEST_PROGRESS_TOTAL")!, null); }
        finally { current = prior; }
    }
}
