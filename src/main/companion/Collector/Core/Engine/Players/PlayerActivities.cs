namespace Zoo.Collector.Core;

// player_activity, tavern_upgraded: tier increases, triples, armor gains and early minion plays.
public sealed partial class CollectorEngine
{
    private readonly HashSet<(int PlayerId, int From, int To, int Round)> upgrades = [];
    private readonly HashSet<(int Player, string Action, int From, int To, int Round)> observedPlayerActivities = [];
    private void AfterPlayerActivityTag(Entity entity, string tag, string value, string? old, int? tierBefore = null)
    {
        if (!active || current != null || !int.TryParse(value, out var to)) return;
        // A complete entity omits zero-valued counters. An attached partial
        // history still has no baseline, and an initial definition is not an action.
        var previous = old ?? (entity.DefinitionComplete
            && (tag == "PLAYER_TRIPLES" || tag == "ARMOR" && PersistentHistoryHero(entity)) ? "0" : null);
        if (tag is "PLAYER_TECH_LEVEL" or "TAVERN_TIER")
        {
            previous = tierBefore?.ToString(System.Globalization.CultureInfo.InvariantCulture);
            if (ObservedTavernTier(entity) is not int observedTier) return;
            to = observedTier;
        }
        if (!int.TryParse(previous, out var from) || to <= from) return;
        if (tag is "PLAYER_TECH_LEVEL" or "TAVERN_TIER" && from <= 0) return;
        if (!(PersistentHistoryHero(entity) || entity.Account is not null && entity.Account != new AccountKey("0", "0")
            && entity.Tag("BACON_DUMMY_PLAYER") != "1")) return;
        var action = tag switch { "PLAYER_TECH_LEVEL" or "TAVERN_TIER" => "upgrade_tavern", "PLAYER_TRIPLES" => "triple", "ARMOR" when PersistentHistoryHero(entity) => "gain_armor", _ => null };
        var player = entity.PlayerId ?? Owner(entity);
        if (action == null || player is not > 0) return;
        if (!observedPlayerActivities.Add((player.Value, action, from, to, round))) return;
        EmitPlayerActivity(new PlayerActivity(player.Value, HistoryPlayers().FirstOrDefault(p => p.PlayerId == player)?.Name,
            action, from, to, "persistent_" + tag.ToLowerInvariant() + "_increase", PlayerSource(entity), entity.CardId));
    }
    private void ObserveTavernUpgrade(Entity e, string tag, int? tierBefore)
    {
        // A tag update on an already known persistent hero confirms a tier increase.
        // Initial tags and new combat copies merely describe the existing tier.
        if (tag is "PLAYER_TECH_LEVEL" or "TAVERN_TIER" && current == null && RealHero(e)
            && phase == "recruit" && tierBefore is > 0 and var fromTier
            && ObservedTavernTier(e) is int toTier && toTier > fromTier && e.PlayerId is > 0 and var tierPlayer
            && upgrades.Add((tierPlayer, fromTier, toTier, round)))
            Emit(EventKinds.TavernUpgraded, new RecruitmentAction("upgrade_tavern", "tier_changed", tierPlayer,
                null, null, null, fromTier, toTier, "hero_" + tag.ToLowerInvariant() + "_change",
                Players().FirstOrDefault(p => p.PlayerId == tierPlayer)?.Name));
    }
    private void EmitPlayerActivity(PlayerActivity activity) => Emit(EventKinds.PlayerActivity, activity);
}
