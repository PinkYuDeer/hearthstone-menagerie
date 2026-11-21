namespace Zoo.Collector.Core;

// economy_snapshot, economy_changed: each player's gold, spent gold and gold cap as the server reports them.
public sealed partial class CollectorEngine
{
    private static readonly HashSet<string> EconomyTags = new(StringComparer.Ordinal)
        { "RESOURCES", "RESOURCES_USED", "TEMP_RESOURCES", "MAXRESOURCES", "3148", "BACON_MAX_GOLD" };
    private readonly HashSet<int> economyZeroDefaultPlayers = [];
    private readonly Dictionary<int, HashSet<string>> economyAfterGap = [];
    private void ResetEconomy() { economyZeroDefaultPlayers.Clear(); economyAfterGap.Clear(); ResetCoinCap(); }
    private void BeginEconomyDefinition(Entity entity)
    {
        // A fresh Player block is a replacement snapshot. Omitted resource
        // tags must not retain an earlier definition's values or zero grant.
        economyZeroDefaultPlayers.Remove(entity.Id);
        if (economyAfterGap.ContainsKey(entity.Id)) economyAfterGap[entity.Id].Clear();
        foreach (var tag in EconomyTags) entity.Tags.Remove(tag);
    }
    private void InvalidateEconomy()
    {
        economyZeroDefaultPlayers.Clear();
        foreach (var player in entities.Values.Where(RealPlayerEntity)) economyAfterGap[player.Id] = new(StringComparer.Ordinal);
        CaptureCoinCap("coverage_gap");
    }
    private void ConfirmEconomyDefinition(Entity entity, bool boundaryConfirmed)
    {
        if (!RealPlayerEntity(entity) || !boundaryConfirmed) return;
        economyZeroDefaultPlayers.Add(entity.Id); economyAfterGap.Remove(entity.Id);
    }
    private bool RefreshEconomyTag(Entity entity, string tag) => EconomyTags.Contains(tag)
        && RealPlayerEntity(entity) && economyAfterGap.TryGetValue(entity.Id, out var fresh) && fresh.Add(tag);
    private EconomySnapshot Economy(Entity player, string trigger)
    {
        var partial = economyAfterGap.TryGetValue(player.Id, out var fresh);
        bool Visible(string tag) => !partial || fresh!.Contains(tag);
        int? Observed(string tag) => Visible(tag) ? player.Number(tag) : null;
        var evidence = EconomyTags.Where(tag => Visible(tag) && player.Tags.ContainsKey(tag)).Order(StringComparer.Ordinal).ToList();
        int? Resource(string tag)
        {
            if (Observed(tag) is int value) return value;
            // The client and HDT's tag map return zero for omitted tags. Only
            // a Player definition closed by the next record establishes this;
            // a truncated EOF or an observation gap cannot establish defaults.
            if (!player.Tags.ContainsKey(tag) && economyZeroDefaultPlayers.Contains(player.Id))
            { evidence.Add("absent_" + tag.ToLowerInvariant() + "_default_zero"); return 0; }
            return null;
        }
        int? Alias(string numeric, string named)
        {
            var a = Observed(numeric); var b = Observed(named);
            return a != null && b != null && a != b ? null : a ?? b;
        }
        static int? Balance(int? total, int? temporary, int? spent)
        {
            if (total == null || temporary == null || spent == null || total < 0 || temporary < 0) return null;
            var result = Math.Max(0L, (long)total + temporary.Value - spent.Value);
            return result <= int.MaxValue ? (int)result : null;
        }
        var available = Balance(Resource("RESOURCES"), Resource("TEMP_RESOURCES"), Resource("RESOURCES_USED"));
        // HDT identifies 3148 as BaconMaxGold. MAXRESOURCES is the generic
        // ceiling (usually 99 in BG), not the player's actual gold cap.
        var cap = Alias("3148", "BACON_MAX_GOLD") is > 0 and var knownCap ? knownCap : (int?)null;
        if (partial) evidence.Add("resource_state_after_coverage_gap");
        return new(player.PlayerId!.Value, player.Id, Observed("RESOURCES"), Observed("RESOURCES_USED"),
            Observed("TEMP_RESOURCES"), available, cap, Observed("MAXRESOURCES"), trigger, evidence,
            cap != null ? "battlegrounds_gold_cap:3148" : null,
            available != null ? "server_resource_balance:R+T-U;excludes_client_queued_spend" : null,
            partial ? "post_gap_partial" : "observed_tag_state");
    }
    private void CaptureEconomy(string trigger, Entity? only = null)
    {
        if (!active) return;
        foreach (var player in entities.Values.Where(e => (only == null || e.Id == only.Id)
            && RealPlayerEntity(e) && EconomyTags.Any(e.Tags.ContainsKey)).OrderBy(e => e.PlayerId))
        {
            var economy = Economy(player, trigger);
            Emit(EventKinds.EconomySnapshot, economy);
            CaptureCoinCap(economy);
        }
        // A replacement Player definition may omit every economic tag. That
        // invalidates the old cap rather than retaining its last visible value.
        if (only == null || only.PlayerId == localPlayer) CaptureCoinCap(trigger);
    }
    // Called from AfterSemanticTag, which has already required an active game outside a definition.
    private void AfterEconomyTag(Entity entity, string tag, string value, string? previous)
    {
        if (EconomyTags.Contains(tag) && RealPlayerEntity(entity))
        {
            if (economyAfterGap.TryGetValue(entity.Id, out var fresh)) fresh.Add(tag);
            Emit(EventKinds.EconomyChanged, new EconomyChange(entity.PlayerId!.Value, entity.Id, tag, previous, value,
                Economy(entity, "tag_change"), previous == null ? "first_tag_observation" : "observed_tag_change"));
            CaptureCoinCap(Economy(entity, "tag_change"));
        }
    }
}
