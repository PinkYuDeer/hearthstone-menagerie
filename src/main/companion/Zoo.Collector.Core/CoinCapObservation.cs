using System.Text.Json.Serialization;

namespace Zoo.Collector.Core;

/// <summary>The player's observed Battlegrounds coin ceiling, never their balance or a peak.</summary>
public sealed record CoinCapSnapshot(int PlayerId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? CoinCap,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? CoinCapEvidence,
    string Trigger, string StateQuality, bool Final);

public sealed partial class CollectorEngine
{
    private string? lastCoinCapSignature;
    private CoinCapSnapshot? finalCoinCap;

    private void ResetCoinCap() { lastCoinCapSignature = null; finalCoinCap = null; }

    private Entity? OwnCoinCapPlayer()
    {
        if (!active || spectating == true || localPlayer is not int local) return null;
        var players = entities.Values.Where(e => RealPlayerEntity(e) && e.PlayerId == local).ToArray();
        return players.Length == 1 ? players[0] : null;
    }

    private void CaptureCoinCap(string trigger)
    {
        var player = OwnCoinCapPlayer();
        if (player != null) CaptureCoinCap(Economy(player, trigger));
    }

    private void CaptureCoinCap(EconomySnapshot economy)
    {
        if (finalCoinCap != null || OwnCoinCapPlayer()?.Id != economy.EntityId) return;
        var cap = economy.CoinCap is >= 0 and <= 1000 ? economy.CoinCap : null;
        var proof = cap.HasValue ? economy.CoinCapEvidence : null;
        // A new trigger alone does not change the observed fact. Invalidation
        // to unknown is a real change and must leave the machine as explicit null.
        var signature = CollectorJson.Serialize(new { cap, proof, economy.StateQuality });
        if (lastCoinCapSignature == signature) return;
        lastCoinCapSignature = signature;
        Emit("coin_cap_snapshot", new CoinCapSnapshot(economy.PlayerId, cap, proof,
            economy.Trigger, economy.StateQuality, false));
    }

    private void CaptureFinalCoinCap(string trigger, int? playerId = null)
    {
        // The first reliable own endpoint fixes the sampling time, including
        // an unknown cap. Later tags or endpoints cannot reconstruct that
        // earlier value; unknown remains available for a judge to resolve.
        if (finalCoinCap != null) return;
        var player = OwnCoinCapPlayer();
        if (player == null || playerId.HasValue && player.PlayerId != playerId) return;
        var economy = Economy(player, trigger);
        var cap = economy.CoinCap is >= 0 and <= 1000 ? economy.CoinCap : null;
        var next = new CoinCapSnapshot(economy.PlayerId, cap,
            cap.HasValue ? economy.CoinCapEvidence : null, trigger, economy.StateQuality, true);
        finalCoinCap = next;
        Emit("coin_cap_snapshot", next);
    }
}
