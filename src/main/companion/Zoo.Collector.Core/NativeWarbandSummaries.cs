namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private readonly Dictionary<int, string> nativeWarbandSignatures = [];

    private void ObserveNativeWarbandSummaries(IdentityObservation observation)
    {
        if (!active || observation.Source != "windows_hearthmirror_bridge" || observation.IsSpectating != false
            || spectating != false || sessionWasSpectated || historicalFeed || sessionId == null
            || string.IsNullOrEmpty(sessionGameUuid) || observation.GameUuid != sessionGameUuid
            || localPlayer is not int local || observation.Account is not { Lo: not "0" } account
            || observation.Players is not { Count: >= 2 and <= 8 } players || players.Any(p => p is null
                || p.PlayerId is not (> 0 and <= 32) || !ValidNativeWarbandAccount(p.Account))
            || players.Select(p => p.PlayerId).Distinct().Count() != players.Count
            || players.Select(p => p.Account).Distinct().Count() != players.Count
            || observation.WarbandSummaries is not { Count: > 0 and <= 8 } summaries) return;

        // The local account must have an independent Power declaration. An optional
        // memory roster cannot manufacture its own log anchor or contradict known IDs.
        var anchors = publicMemoryLogAccounts.Values.Where(p => p.Account == account).ToArray();
        if (anchors.Length != 1 || anchors[0].PlayerId != local
            || players.Count(p => p.PlayerId == local && p.Account == account) != 1) return;
        RememberPublicMemoryDeathCutoffs();
        if (publicMemoryDeathRounds.ContainsKey(local)) return;
        foreach (var player in players)
            if (publicMemoryLogAccounts.Values.Any(p => p.PlayerId == player.PlayerId && p.Account != player.Account
                || p.Account == player.Account && p.PlayerId != player.PlayerId)) return;

        var ids = players.Select(p => p.PlayerId!.Value).ToHashSet();
        var valid = summaries.Where(p => p is not null).GroupBy(p => p.PlayerId)
            .Where(group => group.Count() == 1).Select(group => group.Single())
            .Where(p => ids.Contains(p.PlayerId) && p.Races is { Count: <= 32 }
                && p.Races.All(r => r is not null)
                && NativeWarbandRaceRules.Valid(p.Races.Select(r => new KeyValuePair<int, int>(r.RaceId, r.Count))))
            .Select(p => p with { Races = p.Races.OrderBy(r => r.RaceId).ToArray() })
            .OrderBy(p => p.PlayerId).ToArray();
        var changed = valid.Where(p => nativeWarbandSignatures.GetValueOrDefault(p.PlayerId) != CollectorJson.Serialize(p)).ToArray();
        if (changed.Length == 0) return;
        foreach (var value in changed) nativeWarbandSignatures[value.PlayerId] = CollectorJson.Serialize(value);
        // Packet 36 contains no source round. The event wrapper's round/phase and
        // observedAt describe this read only; empty race maps remain unknown.
        Emit("native_warband_summary", new { GameUuid = sessionGameUuid, Players = changed,
            Evidence = "client_native_race_counts", Quality = "supplementary",
            RoundAssociation = "unknown", AutoAdjudication = false });
    }

    private static bool ValidNativeWarbandAccount(AccountKey? value) => value is not null
        && ulong.TryParse(value.Hi, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out _)
        && ulong.TryParse(value.Lo, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var lo) && lo != 0;
}
