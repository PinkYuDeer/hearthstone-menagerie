namespace Zoo.Collector.Core;

public sealed record UnusedLogEntry(string Category, string Operation, int? EntityId, int? PlayerId,
    string? Name, string? CardId, string? Tag, string? Value, string? PreviousValue,
    string RawText, string Reason, IReadOnlyList<ReplayBlock>? Context = null);

public sealed partial class CollectorEngine
{
    // This is an explicit inventory of fields used by collector features, not of
    // every field stored in replay_delta. Merely retaining a tag is not using it.
    private static readonly HashSet<string> UsedLogTags = new(StringComparer.Ordinal)
    {
        "CARDTYPE", "CONTROLLER", "ZONE", "ZONE_POSITION", "ATK", "HEALTH", "DAMAGE", "ARMOR", "PREMIUM",
        "PLAYER_ID", "HERO_ENTITY", "PLAYER_LEADERBOARD_PLACE", "PLAYER_TECH_LEVEL", "PLAYER_TRIPLES",
        "STATE", "TURN", "STEP", "PROPOSED_DEFENDER", "2022", "3533",
        "BACON_DUMMY_PLAYER", "BACON_BARTENDER_CARD_ID", "BACON_BOB_SKIN", "BACON_IS_KEL_THUZAD",
        "BACON_COMBAT_PHASE_HERO", "BACON_CURRENT_COMBAT_PLAYER_ID", "USE_LEADERBOARD_AS_SPAWN_ORIGIN", "TRANSIENT_ENTITY",
        "CREATOR", "CREATOR_DBID", "DISPLAYED_CREATOR", "COPIED_FROM_ENTITY_ID", "HAS_BEEN_REBORN",
        "HAS_DARK_GIFT", "DARK_GIFT_ENTITY", "BACON_IS_MAGIC_ITEM_DISCOVER",
        "FROZEN", "TAUNT", "DIVINE_SHIELD", "DIVINE_SHIELD_DAMAGE", "WINDFURY", "MEGA_WINDFURY", "REBORN", "POISONOUS", "VENOMOUS",
        "STEALTH", "SPELLPOWER", "BACON_RALLY", "DEATHRATTLE", "BATTLECRY", "TECH_LEVEL", "LIFESTEAL", "CANT_ATTACK",
        "MODULAR", "AVENGE", "START_OF_COMBAT", "END_OF_TURN_TRIGGER", "CARDRACE", "MAXRESOURCES", "IMMUNE", "PLAYSTATE"
    };
    private static bool UsesLogTag(Entity entity, string tag) => UsedLogTags.Contains(tag) || UsefulTags.Contains(tag)
        || tag == "TAG_SCRIPT_DATA_NUM_2" && entity.CardId == "BG36_Button_DarkGift"
        || tag == "TAG_SCRIPT_DATA_NUM_1" && entity.CardId == "BG_OldGod"
        || IsHeroPowerProgressTag(entity, tag) || IsTrinketProgressTag(entity, tag)
        || tag == "COST" && Reroll(entity.CardId)
        || tag == "BACON_FREE_REFRESH_COUNT" && (Reroll(entity.CardId) || entity.CardId == "Bacon_Free_Refresh_Player_Ench");
    private void ObserveUnusedTag(Entity entity, string tag, string value, string? previous)
    {
        if (IsGrowthField(entity, tag))
        {
            if (current == null && previous != value && CanObserveGrowth(entity, tag) && !GrowthCleanup(entity, tag, value, previous)) return;
            EmitUnused("classified_tag", current == null ? "TAG_CHANGE" : "ENTITY_TAG", entity, tag, value, previous,
                current != null ? "observed_initial_state" : previous == value ? "repeated_state" : "entity_cleanup_or_mirror_state");
            return;
        }
        if (UsesLogTag(entity, tag)) return;
        if (IsExtendedObservationTag(tag))
        {
            if (current == null && previous != value && entity.Tag("ZONE") is not "REMOVEDFROMGAME" and not "5" && entity.Tag("TRANSIENT_ENTITY") != "1") return;
            EmitUnused("classified_tag", current == null ? "TAG_CHANGE" : "ENTITY_TAG", entity, tag, value, previous,
                current != null ? "observed_initial_state" : previous == value ? "repeated_state" : "entity_cleanup_state");
            return;
        }
        EmitUnused("unused_tag", current == null ? "TAG_CHANGE" : "ENTITY_TAG", entity, tag, value, previous,
            "stored_in_entity_replay_without_feature_interpretation");
    }
    private void EmitUnused(string category, string operation, Entity? entity = null, string? tag = null,
        string? value = null, string? previous = null, string? reason = null)
    {
        Emit("unused_log_entry", new UnusedLogEntry(category, operation, entity?.Id,
            entity?.PlayerId ?? (entity == null || entity.Id == gameId ? null : Owner(entity)),
            CardNameCatalog.Resolve(entity?.CardId) ?? entity?.Name, entity?.CardId, tag, value, previous,
            input.Text, reason ?? "no_parser_for_line", blockContexts.Reverse().ToArray()));
    }
    private void ObserveUnparsedLine(string line)
    {
        if (string.IsNullOrWhiteSpace(line)) return;
        var payload = line.LastIndexOf("() - ", StringComparison.Ordinal) is int start && start >= 0 ? line[(start + 5)..].TrimStart() : line.TrimStart();
        var operation = Match(payload, @"^([A-Za-z_][A-Za-z_0-9]*)");
        var method = Match(line, @"([\w.]+)\(\)");
        EmitUnused("unparsed_line", operation.Success ? operation.Groups[1].Value
            : method.Success ? method.Groups[1].Value : "unknown");
    }
}
