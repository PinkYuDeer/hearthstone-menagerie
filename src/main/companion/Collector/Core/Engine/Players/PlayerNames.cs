using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

// player_registered, player_name_observed, player_names_restored: who sits in which seat and what they are called.
public sealed partial class CollectorEngine
{
    private readonly Dictionary<int, string> combatPlayerNames = [];
    // DebugPrintGame may list lobby players before their heroes/account entities.
    // PlayerID is meaningful only within this CREATE_GAME and its log source.
    private readonly Dictionary<int, string> powerPlayerNames = [];
    private void ObservePlayerRegistration(Match m)
    {
        EnsureSession(); current = Get(int.Parse(m.Groups[1].Value)); current.PlayerId = int.Parse(m.Groups[2].Value);
        BeginEconomyDefinition(current);
        current.DefinitionStarted = true; current.DefinitionComplete = false;
        current.Account = new(m.Groups[3].Value, m.Groups[4].Value);
        publicMemoryLogAccounts[current.Id] = (current.PlayerId.Value, current.Account);
        if (input.SourceId == sessionSourceId)
            current.Name = ParticipantName(powerPlayerNames.GetValueOrDefault(current.PlayerId.Value), current.Name);
        zoneLobbyRevalidate = true; ResolveLocal();
        Emit(EventKinds.PlayerRegistered, new { entityId = current.Id, playerId = current.PlayerId, account = current.Account }); EmitDelta(current, "create");
    }
    private void ObservePowerPlayerName(Match m)
    {
        if (input.SourceId != sessionSourceId || !int.TryParse(m.Groups[1].Value, out var id) || id <= 0) return;
        var name = ParticipantName(m.Groups[2].Value.Trim(), powerPlayerNames.GetValueOrDefault(id));
        if (name == null) return;
        var changed = powerPlayerNames.GetValueOrDefault(id) != name;
        powerPlayerNames[id] = name;
        var previousPerspective = spectating == true ? Perspective() : null;
        // A restored CREATE_GAME lists heroes before DebugPrintGame emits PlayerName.
        // PLAYER_ID is shared by those heroes; only the declared player entity owns a BattleTag.
        foreach (var e in entities.Values.Where(e => e.Account != null && e.PlayerId == id)) e.Name = ParticipantName(name, e.Name);
        if (changed) Emit(EventKinds.PlayerNameObserved, new { playerId = id, name, source = "power_debug_print_game" });
        pendingPlayerHistoryObservation = true;
        ResolveLocal();
        if (previousPerspective != null && previousPerspective != Perspective()) Emit("perspective_changed", Perspective());
        if (changed && !initialPlayerFrame)
        {
            // Names can arrive before any hero. Publish them over the existing
            // snapshot channel without claiming the first stable life-total frame.
            var players = HistoryPlayers();
            if (players.Any(p => p.PlayerId == id))
                EmitPlayerSnapshot(new PlayerStateFrame("identity_observed", players, Perspective(), PlayerHistoryQuality(players)));
        }
    }
    // This named tag supplies a real lobby player id even though the BG log only
    // declares two controller accounts. Zero clears the combat side, not a name.
    private void ObserveCombatPlayerName(string text, string tag, string value)
    {
        if (tag == "BACON_CURRENT_COMBAT_PLAYER_ID" && int.TryParse(value, out var namedPlayer)
            && namedPlayer > 0 && !text.StartsWith("[", StringComparison.Ordinal)
            && !int.TryParse(text, out _) && NameResolution.HasDisplayName(text) && text != "GameEntity"
            && !entities.Values.Any(x => x.Hero && CardNameCatalog.Resolve(x.CardId) == text))
        {
            var name = ParticipantName(text, combatPlayerNames.GetValueOrDefault(namedPlayer));
            if (combatPlayerNames.GetValueOrDefault(namedPlayer) != name)
            {
                combatPlayerNames[namedPlayer] = name!;
                pendingPlayerHistoryObservation = true;
                Emit(EventKinds.PlayerNameObserved, new { playerId = namedPlayer, name, source = "combat_player_tag" });
            }
        }
    }
    // Name selection prefers a verified BattleTag, then any useful display name.
    private static string? ParticipantName(params string?[] observed) => observed
        .FirstOrDefault(name => NameResolution.HasDisplayName(name) && CoreRegex.BattleTag(name!).Success)
        ?? observed.FirstOrDefault(NameResolution.HasDisplayName);
    public bool RestoreRecordedPlayerNames(string expectedSessionId, IReadOnlyList<LobbyParticipant> participants)
    {
        lock (gate)
        {
            // A status file is metadata for exactly one recorded log session. Its
            // identity and names must not migrate to another CREATE_GAME or observer.
            if (sessionId == null || sessionId != expectedSessionId || participants.Count == 0) return false;
            var confirmed = participants.Where(p => NameResolution.HasDisplayName(p.Name)
                && (p.PlayerId is > 0 || p.Account != null || p.HeroCardId != null)).ToArray();
            if (confirmed.Length == 0) return false;
            lobbyPlayers = lobbySessionId == sessionId
                ? MergeLobbyParticipants(lobbyPlayers, confirmed) : confirmed;
            lobbySessionId = sessionId;
            var previousInput = input; var previousTime = logTime; var previousOrdinal = ordinal;
            var restoredAt = DateTimeOffset.UtcNow;
            input = new("", "recorded_session_names", restoredAt.UtcTicks, restoredAt, historicalFeed);
            logTime = null; ordinal = 0;
            try
            {
                Emit(EventKinds.PlayerNamesRestored, new { source = "same_session_status", expectedSessionId, players = confirmed });
                if (initialPlayerFrame) ObservePlayerChanges("recorded_session_names");
            }
            finally { input = previousInput; logTime = previousTime; ordinal = previousOrdinal; }
            return true;
        }
    }
    private static IReadOnlyList<LobbyParticipant> MergeLobbyParticipants(
        IReadOnlyList<LobbyParticipant> previous, IReadOnlyList<LobbyParticipant> observed)
    {
        var merged = previous.ToList();
        foreach (var item in observed)
        {
            var matches = merged.Select((value, index) => (value, index)).Where(x =>
                item.Account != null ? x.value.Account == item.Account :
                item.PlayerId != null ? x.value.PlayerId == item.PlayerId :
                item.HeroCardId != null && x.value.HeroCardId == item.HeroCardId).ToArray();
            if (matches.Length != 1) { merged.Add(item); continue; }
            var known = matches[0].value;
            merged[matches[0].index] = item with
            {
                PlayerId = item.PlayerId ?? known.PlayerId,
                Account = item.Account ?? known.Account,
                Name = ParticipantName(item.Name, known.Name),
                HeroCardId = item.HeroCardId ?? known.HeroCardId
            };
        }
        return merged;
    }
}
