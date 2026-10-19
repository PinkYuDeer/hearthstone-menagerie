using System;
using System.Collections.Generic;
using System.Linq;

namespace Zoo.GameBridge
{
    /// <summary>Retain confirmed presence values only for exact accounts in this live lobby.</summary>
    public sealed class LobbyIdentityCache
    {
        private string? gameInstanceId;
        private readonly Dictionary<int, Participant> players = new Dictionary<int, Participant>();

        public void Begin(string currentGameInstanceId)
        {
            if (string.IsNullOrEmpty(currentGameInstanceId)) throw new ArgumentException("Game instance is required.", nameof(currentGameInstanceId));
            if (gameInstanceId == currentGameInstanceId) return;
            Clear(); gameInstanceId = currentGameInstanceId;
        }

        public Participant Observe(Participant observed)
        {
            if (gameInstanceId == null) throw new InvalidOperationException("Begin the current lobby before observing identities.");
            var fullTag = SnapshotRules.FullBattleTag(observed.FullBattleTag) ?? SnapshotRules.FullBattleTag(observed.Name);
            if (fullTag == null && observed.Account != null && players.TryGetValue(observed.PlayerId, out var previous)
                && previous.Account != null && previous.Account.SameAs(observed.Account))
                fullTag = previous.FullBattleTag;
            var result = new Participant { PlayerId = observed.PlayerId, Account = observed.Account,
                Name = fullTag ?? observed.Name, FullBattleTag = fullTag, HeroCardId = observed.HeroCardId };
            // A missing or changed account removes the previous association; a
            // display name alone never carries a cached suffix to another ID.
            players[observed.PlayerId] = result;
            return result;
        }

        public void Complete(IEnumerable<Participant> currentPlayers)
        {
            var present = new HashSet<int>(currentPlayers.Select(player => player.PlayerId));
            foreach (var removed in players.Keys.Where(id => !present.Contains(id)).ToArray()) players.Remove(removed);
        }

        public void Clear() { players.Clear(); gameInstanceId = null; }
    }
}
