namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    // Only an explicit Player declaration in the Power log populates this map.
    // Identity/Zone lobby hydration must never supply the independent local anchor.
    private readonly Dictionary<int, (int PlayerId, AccountKey Account)> publicMemoryLogAccounts = [];
    private readonly Dictionary<(int OwnerId, int ListOrdinal), string> publicMemorySignatures = [];
    private readonly Dictionary<int, int> publicMemoryDeathRounds = [];

    private void ResetPublicCombatMemory()
    {
        publicMemoryLogAccounts.Clear();
        publicMemorySignatures.Clear();
        publicMemoryDeathRounds.Clear();
    }

    private void RememberPublicMemoryDeathCutoffs()
    {
        foreach (var death in lethalOutcomeLines.Where(p => p.Value.ProvenDeath))
            if (entities.TryGetValue(death.Key, out var hero) && hero.PlayerId is int player)
                publicMemoryDeathRounds[player] = Math.Min(publicMemoryDeathRounds.GetValueOrDefault(player, int.MaxValue), death.Value.Round);
    }

    private void ObservePublicCombatMemory(IdentityObservation observation)
    {
        if (observation.Source != "windows_hearthmirror_bridge" || observation.IsSpectating != false
            || spectating != false || sessionWasSpectated || historicalFeed
            || sessionId == null || string.IsNullOrEmpty(sessionGameUuid)
            || observation.GameUuid != sessionGameUuid || localPlayer is not int local
            || observation.Account is not { Lo: not "0" } account
            || observation.Players is not { Count: > 0 and <= 32 }
            || observation.Players.Any(p => p is null)
            || observation.CombatCache is not { Count: > 0 and <= 256 } cache) return;
        var anchors = publicMemoryLogAccounts.Values.Where(p => p.Account == account).ToArray();
        if (anchors.Length != 1 || anchors[0].PlayerId != local
            || observation.Players.Count(p => p.PlayerId == local && p.Account == account) != 1) return;

        // The list's ordinal has no verified relation to a game round. Once the
        // Power log has moved past a proven local death, none of its new entries
        // can be safely associated with the witness's playable window.
        RememberPublicMemoryDeathCutoffs();
        if (round > publicMemoryDeathRounds.GetValueOrDefault(local, int.MaxValue)) return;

        var identities = observation.Players.Where(p => p.PlayerId is > 0 and <= 100)
            .GroupBy(p => p.PlayerId!.Value).Where(group => group.Count() == 1)
            .Select(group => group.Key).ToHashSet();
        if (identities.Count is < 1 or > 8 || cache.Where(p => p is not null)
                .GroupBy(p => p.OwnerId).Any(group => group.Count() > 32)) return;
        var changed = cache.Where(p => p is not null && identities.Contains(p.OwnerId)
                && identities.Contains(p.OpponentId) && p.OwnerId != p.OpponentId
                && p.ListOrdinal is >= 0 and < 32 && (p.Damage is null or >= 0 and <= 1000000))
            .GroupBy(p => (p.OwnerId, p.ListOrdinal)).Where(group => group.Count() == 1)
            .Select(group => group.Single()).OrderBy(p => p.OwnerId).ThenBy(p => p.ListOrdinal)
            .Where(entry => publicMemorySignatures.GetValueOrDefault((entry.OwnerId, entry.ListOrdinal))
                != CollectorJson.Serialize(entry)).ToArray();
        if (changed.Length == 0) return;
        foreach (var entry in changed)
            publicMemorySignatures[(entry.OwnerId, entry.ListOrdinal)] = CollectorJson.Serialize(entry);
        Emit("public_combat_memory", new { GameUuid = sessionGameUuid, Entries = changed,
            Evidence = "client_public_combat_cache", Quality = "supplementary",
            GameBinding = "observed_current_game", RoundAssociation = "list_ordinal_unverified", AutoAdjudication = false });
    }
}
