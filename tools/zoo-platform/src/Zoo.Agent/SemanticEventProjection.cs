using System.Globalization;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Collector.Transport;

/// <summary>The observable event contract shared by local capture and the legacy raw worker.</summary>
public static class SemanticEventProjection
{
    // session_context/role_changed tell ingest the game type, role and local player;
    // without them a source can never be classified and produces no room facts.
    public static readonly string[] BaseKinds = ["game_started", "game_ended", "session_interrupted", "session_context", "role_changed",
        "round_changed", "combat_started", "combat_pairing", "combat_result", "player_registered",
        "player_name_observed", "player_names_restored", "player_snapshot", "player_changed",
        "tavern_upgraded", "player_activity", "identity_observed", "perspective_changed",
        "spectator_ended", "coverage_gap", "combat_start_protection", "player_outcome", "game_build_observed", "recruitment_counters", "public_combat_history", "public_combat_memory", "native_warband_summary", "coin_cap_snapshot"];
    public static readonly string[] DetailKinds = ["board_snapshot", "shop_snapshot", "shop_action",
        "recruitment_snapshot", "recruitment_trace", "selection_snapshot", "selection_picked", "dark_gift_opportunity",
        "economy_snapshot", "economy_changed", "combat_trace", "tavern_upgrade_affordability"];
    public const int MaximumTraceChanges = 64;
    public const int MaximumTraceSteps = 32;

    public static bool Supports(string kind) => BaseKinds.Contains(kind, StringComparer.Ordinal)
        || DetailKinds.Contains(kind, StringComparer.Ordinal);

    // Raw tag names are converted into a bounded vocabulary of observable fields.
    // Unknown diagnostic tags, replay blocks and complete before/after boards are absent.
    private static readonly Dictionary<string, string> ChangeFields = new(StringComparer.Ordinal)
    {
        ["ZONE"] = "zone", ["ZONE_POSITION"] = "position", ["CONTROLLER"] = "controller",
        ["ATK"] = "attack", ["HEALTH"] = "maxHealth", ["DAMAGE"] = "damage", ["ARMOR"] = "armor",
        ["PREMIUM"] = "golden", ["FROZEN"] = "frozen", ["PLAYER_TECH_LEVEL"] = "tavernTier",
        ["TECH_LEVEL"] = "tavernTier", ["TAUNT"] = "taunt", ["DIVINE_SHIELD"] = "divineShield",
        ["DIVINE_SHIELD_DAMAGE"] = "divineShieldDamage",
        ["WINDFURY"] = "windfury", ["MEGA_WINDFURY"] = "megaWindfury", ["REBORN"] = "reborn",
        ["POISONOUS"] = "poisonous", ["VENOMOUS"] = "venomous", ["STEALTH"] = "stealth",
        ["SPELLPOWER"] = "spellPower", ["HAS_DARK_GIFT"] = "hasDarkGift", ["DARK_GIFT_ENTITY"] = "darkGiftEntityId",
        ["COPIED_FROM_ENTITY_ID"] = "copiedFromEntityId", ["CREATOR"] = "creatorEntityId",
        ["DISPLAYED_CREATOR"] = "displayedCreatorEntityId", ["BACON_RALLY"] = "rally",
        ["DEATHRATTLE"] = "deathrattle", ["BATTLECRY"] = "battlecry", ["LIFESTEAL"] = "lifesteal",
        ["CANT_ATTACK"] = "cantAttack"
    };

    public static CollectorEvent Compact(CollectorEvent value) => value.Data switch
    {
        _ when value.Kind == "native_warband_summary" => value with { Data = NativeWarbandTransport.Compact(value.Data) },
        _ when value.Kind == "coin_cap_snapshot" => value with { Data = CompactCoinCap(value.Data) },
        BattleSnapshot b => value with { Data = b with { FriendlyBoard = b.FriendlyBoard.Select(CompactEntity).ToArray(), OpponentBoard = b.OpponentBoard.Select(CompactEntity).ToArray() } },
        ShopSnapshot s => value with { Data = s with { Offers = s.Offers.Select(CompactEntity).ToArray() } },
        TavernUpgradeAffordability { CanUpgrade: true } a => value with { Data = new { a.Round, a.PlayerId,
            a.Trigger, a.Quality, a.CanUpgrade, a.UpgradeCost, a.AvailableCoins, a.BoardMinionCount,
            a.HandMinionCount, a.CoinSpellCount, a.BloodCoinSpellCount, a.CorruptedCoinSpellCount,
            a.Shortfall, a.BoardComplete, a.HandComplete, a.Evidence, a.Perspective, a.PlayerAccountId,
            a.TavernTier, a.MaximumTavernTier } },
        TavernUpgradeAffordability a => value with { Data = a with { Board = a.Board.Select(CompactEntity).ToArray(), Hand = a.Hand.Select(CompactEntity).ToArray() } },
        RecruitmentStateFrame r => value with { Data = r with { Board = r.Board.Select(CompactEntity).ToArray(),
            Hand = r.Hand.Select(CompactEntity).ToArray(), Shop = r.Shop.Select(CompactEntity).ToArray() } },
        SelectionFrame s => value with { Data = s with { Source = s.Source is null ? null : CompactEntity(s.Source), Candidates = s.Candidates.Select(CompactEntity).ToArray(), Selected = s.Selected.Select(CompactEntity).ToArray() } },
        RecruitmentTrace t => value with { Data = new { t.Action, t.Observation, t.PlayerId, t.ActorEntityId,
            t.TargetEntityId, t.CardId, t.Name, t.TargetCardId, t.TargetName, t.Evidence, t.Refresh,
            t.After.ViewPlayerId, t.After.Quality, t.After.Perspective,
            Changes = CompactChanges(t.Changes), ChangeCount = ObservableChanges(t.Changes).Count(),
            ChangesTruncated = ObservableChanges(t.Changes).Skip(MaximumTraceChanges).Any(),
            Steps = CompactSteps(t.Steps), StepCount = t.Steps?.Count ?? 0,
            StepsTruncated = t.Steps?.Count > MaximumTraceSteps } },
        CombatTrace t => value with { Data = new { t.Action, t.ActorEntityId, t.TargetEntityId,
            t.ActorCardId, t.ActorName, t.TargetCardId, t.TargetName, t.Evidence, t.Timing,
            t.After.LocalPlayerId, t.After.OpponentPlayerId, t.After.Quality, t.After.Perspective,
            Changes = CompactChanges(t.Changes), ChangeCount = ObservableChanges(t.Changes).Count(),
            ChangesTruncated = ObservableChanges(t.Changes).Skip(MaximumTraceChanges).Any(),
            Steps = CompactSteps(t.Steps), StepCount = t.Steps?.Count ?? 0,
            StepsTruncated = t.Steps?.Count > MaximumTraceSteps } },
        _ => value
    };

    internal static CoinCapSnapshot CompactCoinCap(object value)
    {
        var data = JsonSerializer.SerializeToElement(value, CollectorJson.Options);
        string Text(string name) => data.TryGetProperty(name, out var field) && field.ValueKind == JsonValueKind.String
            && field.GetString() is { Length: > 0 and <= 128 } text ? text
            : throw new InvalidDataException("Invalid coin cap " + name);
        if (data.ValueKind != JsonValueKind.Object
            || !data.TryGetProperty("playerId", out var player) || player.ValueKind != JsonValueKind.Number
            || !player.TryGetInt32(out int playerId) || playerId < 1
            || !data.TryGetProperty("coinCap", out var raw) || raw.ValueKind != JsonValueKind.Null
                && (raw.ValueKind != JsonValueKind.Number || !raw.TryGetInt32(out int cap) || cap is < 0 or > 1000)
            || !data.TryGetProperty("final", out var final) || final.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            throw new InvalidDataException("Invalid coin cap observation");
        var coinCap = raw.ValueKind == JsonValueKind.Null ? (int?)null : raw.GetInt32();
        var evidence = data.TryGetProperty("coinCapEvidence", out var proof) && proof.ValueKind == JsonValueKind.String
            ? Text("coinCapEvidence") : null;
        return new(playerId, coinCap, evidence, Text("trigger"), Text("stateQuality"), final.GetBoolean());
    }

    private static IEnumerable<ReplayEntityDelta> ObservableChanges(IReadOnlyList<ReplayEntityDelta> changes)
        => changes.Where(change => change.Tag is not null && ChangeFields.ContainsKey(change.Tag));
    private static object[] CompactChanges(IReadOnlyList<ReplayEntityDelta> changes) => ObservableChanges(changes)
        .Take(MaximumTraceChanges).Select(change => (object)new { change.EntityId, change.CardId, change.Name,
            change.PlayerId, Field = ChangeFields[change.Tag!], PreviousValue = Scalar(change.PreviousValue), Value = Scalar(change.Value) }).ToArray();
    private static object? Scalar(string? value) => value is not null && int.TryParse(value, NumberStyles.Integer,
        CultureInfo.InvariantCulture, out int number) ? number : value;
    private static object[] CompactSteps(IReadOnlyList<CombatStep>? steps) => steps?.Take(MaximumTraceSteps)
        .Select(step => (object)new { step.Order, step.Kind, step.After.EntityId, step.After.CardId, step.After.Name,
            PlayerId = step.After.PlayerId ?? step.After.Controller, step.RelatedEntityId, step.SourceName, step.SourcePlayerId,
            step.Timing, step.Evidence, FromZone = step.Before?.Zone, ToZone = step.After.Zone,
            FromPosition = step.Before?.Position, ToPosition = step.After.Position,
            AttackBefore = step.Before?.Attack, AttackAfter = step.After.Attack,
            HealthBefore = step.Before?.Health, HealthAfter = step.After.Health,
            MaxHealthBefore = step.Before?.MaxHealth, MaxHealthAfter = step.After.MaxHealth,
            ArmorBefore = step.Before?.Armor, ArmorAfter = step.After.Armor }).ToArray() ?? [];

    private static EntitySnapshot CompactEntity(EntitySnapshot e)
    {
        bool nonMinion = e.CardType != null && e.CardType is not "MINION" and not "4";
        var gifts = nonMinion || string.IsNullOrEmpty(e.CardId) || e.Tags.GetValueOrDefault("HAS_DARK_GIFT") == "0" ? null
            : e.DarkGifts?.Where(id => !string.IsNullOrWhiteSpace(id) && id.Length <= 80
                && id.All(c => char.IsAsciiLetterOrDigit(c) || c == '_')).Take(EntityDarkGiftResolver.MaximumCardIds).ToArray();
        return e with
        {
            KeywordFlags = string.IsNullOrEmpty(e.CardId) ? null : EntityKeywordResolver.Resolve(e.Tags, e.KeywordFlags,
                nonMinion ? false : gifts?.Length > 0 ? true : null),
            DarkGifts = gifts is { Length: > 0 } ? gifts : null,
            Tags = new Dictionary<string, string>(), Effects = null, Origins = null, Enchantments = null
        };
    }
}
