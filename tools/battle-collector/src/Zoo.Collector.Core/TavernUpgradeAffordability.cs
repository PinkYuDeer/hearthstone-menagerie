namespace Zoo.Collector.Core;

// This is the agreed count estimate, not a liquidation simulator. In particular,
// golden minions and locked cards retain their observed state but count once.
public sealed record TavernUpgradeAffordability(int Round, int PlayerId, string Trigger, string Quality,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.Never)]
    bool? CanUpgrade, int? UpgradeCost, int? AvailableCoins, int BoardMinionCount, int HandMinionCount,
    int CoinSpellCount, int BloodCoinSpellCount, int CorruptedCoinSpellCount, int? Shortfall,
    IReadOnlyList<EntitySnapshot> Board, IReadOnlyList<EntitySnapshot> Hand,
    bool BoardComplete, bool HandComplete, IReadOnlyList<string> Evidence,
    ObservationPerspective? Perspective = null, AccountKey? PlayerAccountId = null, int? TavernTier = null,
    int? MaximumTavernTier = null);

public static class TavernUpgradeAffordabilityCalculator
{
    public static bool IsMinion(string? type) => type is "MINION" or "4";
    public static bool IsSpell(string? type) => type is "SPELL" or "5" or "BATTLEGROUND_SPELL" or "42";

    // Exact revealed IDs, verified against the fixed 254477 card data. Do not
    // match display names, coin portraits, enchantments, bags or next-turn gold.
    public static string? CoinKind(string? cardId) => cardId switch
    {
        "TB_BaconShop_HP_008a" or "BG28_810" => "coin",
        // The agreed colloquial "血铸币" is BG28_571 (拼命发掘),
        // the one-gold spell bought with health; it is not a Blood Gem.
        "BG28_571" => "blood_coin",
        "BG36_303" => "corrupted_coin",
        _ => null
    };

    public static TavernUpgradeAffordability Calculate(int round, int playerId, string trigger,
        int? upgradeCost, int? availableCoins, IReadOnlyList<EntitySnapshot> board,
        IReadOnlyList<EntitySnapshot> hand, bool boardComplete, bool handComplete,
        IReadOnlyList<string>? issues = null, ObservationPerspective? perspective = null,
        AccountKey? playerAccountId = null, int? tavernTier = null, int? maximumTavernTier = null)
    {
        var boardMinions = board.Count(e => IsMinion(e.CardType));
        var handMinions = hand.Count(e => IsMinion(e.CardType));
        int Spells(string kind) => hand.Count(e => IsSpell(e.CardType) && CoinKind(e.CardId) == kind);
        var coins = Spells("coin"); var blood = Spells("blood_coin"); var corrupted = Spells("corrupted_coin");
        tavernTier = tavernTier is >= 1 and <= 7 ? tavernTier : null;
        maximumTavernTier = maximumTavernTier is >= 1 and <= 7 ? maximumTavernTier : null;
        var atMaximumTier = tavernTier != null && maximumTavernTier != null && tavernTier >= maximumTavernTier;
        var evidence = new HashSet<string>(issues ?? [], StringComparer.Ordinal)
        {
            "estimate:upgrade_cost-available_coins-board_minions-hand_minions-coin_spells-blood_coin_spells-2*corrupted_coin_spells",
            "minions:one_per_entity_including_golden_and_locked",
            "coin_spells:exact_revealed_card_ids"
        };
        if (atMaximumTier) evidence.Add("maximum_tavern_tier_observed");
        if (!atMaximumTier && upgradeCost is null or < 0) evidence.Add("upgrade_cost_unknown");
        if (!atMaximumTier && availableCoins is null or < 0) evidence.Add("available_coins_unknown");
        if (!boardComplete) evidence.Add("board_incomplete");
        if (!handComplete) evidence.Add("hand_incomplete");
        // A directly observed tavern ceiling is independent of liquidation.
        // Preserve incomplete card evidence as-is instead of inventing complete
        // snapshots merely to prove that an upgrade target does not exist.
        var reliable = (issues?.Count ?? 0) == 0
            && (atMaximumTier || boardComplete && handComplete && upgradeCost is >= 0 && availableCoins is >= 0);
        int? shortfall = null;
        if (reliable && !atMaximumTier)
        {
            var value = (long)upgradeCost!.Value - availableCoins!.Value - boardMinions - handMinions - coins - blood - 2L * corrupted;
            if (value is >= int.MinValue and <= int.MaxValue) shortfall = (int)value;
            else { reliable = false; evidence.Add("estimate_out_of_range"); }
        }
        return new(round, playerId, trigger, reliable ? atMaximumTier ? "observed_maximum_tier" : "observed_complete" : "partial",
            reliable ? !atMaximumTier && shortfall <= 0 : null, upgradeCost, availableCoins, boardMinions, handMinions,
            coins, blood, corrupted, shortfall, board.ToArray(), hand.ToArray(), boardComplete, handComplete,
            evidence.Order(StringComparer.Ordinal).ToArray(), perspective, playerAccountId, tavernTier, maximumTavernTier);
    }
}

public sealed partial class CollectorEngine
{
    private int upgradeAffordabilityRound, upgradeAffordabilityTurn;
    private string upgradeAffordabilityPhase = "unknown";
    private bool upgradeAffordabilityPending, upgradeAffordabilitySealed, upgradeAffordabilityStartObserved;
    private bool upgradeTrinketOffered, upgradeTrinketCompleted;
    private readonly HashSet<int> completedUpgradeTrinketSources = [];
    private string? lastUpgradeAffordabilitySignature;

    private void ResetUpgradeAffordability()
    {
        upgradeAffordabilityRound = upgradeAffordabilityTurn = 0;
        upgradeAffordabilityPhase = "unknown";
        upgradeAffordabilityPending = upgradeAffordabilitySealed = upgradeAffordabilityStartObserved = false;
        upgradeTrinketOffered = upgradeTrinketCompleted = false;
        completedUpgradeTrinketSources.Clear();
        lastUpgradeAffordabilitySignature = null;
    }

    private void ObserveUpgradeAffordability(string kind, object data)
    {
        if (kind == "round_changed")
        {
            if (phase == "recruit" && round != upgradeAffordabilityRound)
            {
                upgradeAffordabilityStartObserved = rawTurn == 1 && upgradeAffordabilityTurn == 0
                    || rawTurn == upgradeAffordabilityTurn + 1 && upgradeAffordabilityPhase == "combat";
                upgradeAffordabilityRound = round;
                upgradeAffordabilityPending = true; upgradeAffordabilitySealed = false;
                upgradeTrinketOffered = upgradeTrinketCompleted = false;
                lastUpgradeAffordabilitySignature = null;
            }
            upgradeAffordabilityTurn = rawTurn; upgradeAffordabilityPhase = phase;
        }
        if (data is SelectionFrame { Category: "trinket" } selection && phase == "recruit"
            && !upgradeAffordabilitySealed && (selection.PlayerId == localPlayer || selection.PlayerId == null))
        {
            upgradeTrinketOffered = true;
            upgradeTrinketCompleted = kind == "selection_picked" && selection.Quality == "server_confirmed";
            if (upgradeTrinketCompleted && selection.Source is { } source) completedUpgradeTrinketSources.Add(source.EntityId);
            upgradeAffordabilityPending = true;
        }
    }

    private bool UpgradeTrinketChoicePending()
    {
        if (upgradeTrinketOffered) return !upgradeTrinketCompleted;
        // A countdown reaching zero can precede the choice packet in a later
        // read batch. Do not publish a verdict during that gap.
        // Chosen trinkets and discarded candidates can retain a zero countdown
        // forever. Only a live, unchosen slot can announce a pending offer.
        return entities.Values.Any(e => Owner(e) == localPlayer && !completedUpgradeTrinketSources.Contains(e.Id)
            && e.CardId is "BG30_Trinket_1st" or "BG30_Trinket_2nd" && e.Tag("ZONE") is "PLAY" or "1"
            && e.Number("BACON_TURNS_LEFT_TO_DISCOVER_TRINKET") == 0);
    }

    private void BeforeUpgradeAffordabilityAction(string type, Entity? actor)
    {
        if (type != "PLAY" || actor == null || actor.Id == gameId || Owner(actor) != localPlayer
            || phase != "recruit" || upgradeAffordabilitySealed) return;
        // PLAY is observed before its resource settlement and effects. This is
        // the final chance to record the start state; later purchases/gains must
        // never be substituted for a missing round-start observation.
        CaptureUpgradeAffordability(beforeAction: true);
        upgradeAffordabilitySealed = true;
    }

    private void CaptureUpgradeAffordability(bool beforeAction = false)
    {
        // TURN and even closed start-trigger blocks precede resource setup,
        // trinket offers and their chained choices. An observed STEP must reach
        // MAIN_ACTION before any read batch can freeze the recruitment start.
        if (!active || phase != "recruit" || !upgradeAffordabilityPending || upgradeAffordabilitySealed
            || round != upgradeAffordabilityRound || localPlayer is not > 0 || current != null
            || !beforeAction && !StableUpgradeAffordabilityBoundary() || UpgradeTrinketChoicePending()
            || entities.GetValueOrDefault(gameId)?.Tag("STEP") is { } step && step != "MAIN_ACTION") return;
        var playerId = localPlayer.Value;
        var players = entities.Values.Where(e => RealPlayerEntity(e) && e.PlayerId == playerId).ToArray();
        var player = players.Length == 1 ? players[0] : null;
        var issues = new List<string>();
        if (coverageGap) issues.Add("coverage_gap");
        if (!upgradeAffordabilityStartObserved) issues.Add("round_start_unobserved");
        if (player is not { DefinitionComplete: true }) issues.Add("player_definition_incomplete");
        if (spectating == true) issues.Add("spectator_perspective");
        var all = entities.Values.Where(e => e.Number("CONTROLLER") == playerId).ToArray();
        var board = all.Where(e => e.Tag("ZONE") is "PLAY" or "1"
            && (TavernUpgradeAffordabilityCalculator.IsMinion(e.Tag("CARDTYPE")) || e.Tag("CARDTYPE") == null))
            .OrderBy(e => e.Number("ZONE_POSITION")).ThenBy(e => e.Id).Select(Snapshot).ToArray();
        var hand = all.Where(e => e.Tag("ZONE") is "HAND" or "3")
            .OrderBy(e => e.Number("ZONE_POSITION")).ThenBy(e => e.Id).Select(Snapshot).ToArray();
        bool Complete(IReadOnlyList<EntitySnapshot> cards) => !coverageGap && cards.All(e => e.DefinitionComplete == true
            && !string.IsNullOrWhiteSpace(e.CardId) && e.CardType != null);
        var buttons = all.Where(e => e.Tag("ZONE") is "PLAY" or "1"
            && e.CardId != null && System.Text.RegularExpressions.Regex.IsMatch(e.CardId, @"^TB_BaconShopTechUp0[2-7]_Button$"))
            .ToArray();
        var button = buttons.Length == 1 && buttons[0].DefinitionComplete ? buttons[0] : null;
        var economy = player == null ? null : Economy(player, "upgrade_affordability");
        var startPlayer = HistoryPlayers().FirstOrDefault(p => p.PlayerId == playerId);
        var hero = startPlayer?.HeroEntityId is int heroId ? entities.GetValueOrDefault(heroId) : null;
        var observedMaximums = new[] { player, hero }.OfType<Entity>()
            .Select(e => e.Number("BACON_MAX_PLAYER_TECH_LEVEL")).Where(n => n is >= 1 and <= 7).Distinct().ToArray();
        if (observedMaximums.Length > 1) issues.Add("maximum_tavern_tier_conflicting");
        if (player != null && recruitmentCounters.TryGetValue(playerId, out var counter))
        {
            if (counter.AwaitingRoundResourceReset && counter.ResourcesUsed is not (null or 0)) issues.Add("round_resource_reset_pending");
            if (counter.AwaitingRoundTempReset && counter.TempResources is > 0) issues.Add("round_temporary_resource_reset_pending");
        }
        var frame = TavernUpgradeAffordabilityCalculator.Calculate(round, playerId,
            upgradeTrinketCompleted ? "trinket_selection_completed" : "round_start", button?.Number("COST"),
            economy?.AvailableCoins, board, hand, Complete(board), Complete(hand), issues, Perspective(), player?.Account,
            startPlayer?.TavernTier, observedMaximums.Length == 1 ? observedMaximums[0] : null);
        var signature = CollectorJson.Serialize(frame);
        if (signature == lastUpgradeAffordabilitySignature) return;
        lastUpgradeAffordabilitySignature = signature;
        if (frame.CanUpgrade != null) upgradeAffordabilityPending = false;
        Emit("tavern_upgrade_affordability", frame);
    }

    private bool StableUpgradeAffordabilityBoundary() => blocks.Count == 0
        // The client may retain GameEntity's root PLAY for the entire recruit
        // phase. A batch boundary after all nested effects closed is stable;
        // a still-open card POWER/TRIGGER is not.
        || blocks.Count == 1 && blockContexts.TryPeek(out var context)
            && context is { BlockType: "PLAY" } && context.ActorEntityId == gameId;
}
