namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    /// <summary>The local player conceded: the game's network log records
    /// "Player conceded the game". A mid-game concession writes no terminal
    /// PLAYSTATE or final rank to Power.log, so without this the local game
    /// stays open at the round it was left. The conceder is eliminated in the
    /// current round at the worst place still open, which is the place the
    /// game assigns; the local game then ends.</summary>
    public bool ObserveLocalConcession(DateTimeOffset observedAt)
    {
        lock (gate)
        {
            if (!active || spectating == true || localPlayer is not int local || round < 1) return false;
            input = new("", "game-net-log", observedAt.UtcTicks, observedAt); ordinal = 0; logTime = null;
            var players = HistoryPlayers();
            var self = players.FirstOrDefault(p => p.PlayerId == local);
            if (self is null) return false;
            bool Out(PlayerSnapshot player) => player.Health is <= 0
                || finalOutcomes.TryGetValue(player.PlayerId, out var known) && known.Eliminated;
            // Only a complete eight-player roster proves which places are open.
            int open = players.Count(p => !Out(p));
            int? placement = players.Count == 8 && !Out(self) && open is >= 2 and <= 8 ? open : null;
            string[] evidence = placement is null
                ? ["game_net_log:player_conceded"]
                : ["game_net_log:player_conceded", "complete_eight_player_roster_worst_open_place"];
            if (placement is int place) finalOutcomes[local] = new(place, true, evidence);
            var entityId = entities.Values.FirstOrDefault(e => RealPlayerEntity(e) && e.PlayerId == local)?.Id ?? self.HeroEntityId ?? 0;
            var outcome = new PlayerOutcome(local, entityId, "CONCEDED", true, placement,
                placement is null ? "unknown" : "final", evidence, placement, null, round);
            lastOutcomeSignatures[local] = CollectorJson.Serialize(outcome with { EntityId = 0 });
            EndCombat();
            CaptureFinalCoinCap("local_concession", local);
            Emit("player_outcome", outcome);
            Emit("game_ended", new { players = Players(), reason = "local_concession" });
            active = false; phase = "complete";
            return true;
        }
    }
}
