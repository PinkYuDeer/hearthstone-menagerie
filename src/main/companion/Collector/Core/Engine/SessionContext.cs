using System.Text.RegularExpressions;
using System.Text.Json.Serialization;

namespace Zoo.Collector.Core;

// session_context, role_changed, perspective_changed, spectator_ended: what game this is and whose view the log shows.
public sealed partial class CollectorEngine
{
    // Raw headers and spectator markers can precede CREATE_GAME. Keep them by
    // physical log source, independently of the entity/session reset.
    private sealed class RawSessionContext
    {
        public string? GameType, FormatType, ScenarioId;
        public bool? Spectating;
    }
    private sealed record SessionContextObservation(string? GameType, string? FormatType, string? ScenarioId,
        string LocalRole,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? LocalPlayerId,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? PerspectiveOwner,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] bool? IsSpectating,
        string RoleBasis, string Quality, string Source = "raw_power_context");
    private readonly Dictionary<string, RawSessionContext> rawSessionContexts = new(StringComparer.Ordinal);
    private string? contextSignature, roleSignature, watchedSignature;
    private string? publishedContextSource, publishedContextSession;
    private int? publishedContextLocal;
    private bool? publishedContextSpectating;
    private bool contextRefreshRequested;

    private void ObserveRawSessionContext(string line)
    {
        contextRefreshRequested = line.Contains("CREATE_GAME", StringComparison.Ordinal)
            || line.Contains("Player EntityID=", StringComparison.Ordinal)
            || line.Contains("BACON_DUMMY_PLAYER", StringComparison.Ordinal)
            || line.Contains("BACON_BARTENDER_CARD_ID", StringComparison.Ordinal);
        if (!rawSessionContexts.TryGetValue(input.SourceId, out var context))
            rawSessionContexts[input.SourceId] = context = new();
        foreach (Match match in Regex.Matches(line,
            @"\b(GameType|FormatType|ScenarioID)\s*[=:]\s*([A-Za-z0-9_]+)", RegexOptions.CultureInvariant))
        {
            contextRefreshRequested = true;
            var value = match.Groups[2].Value;
            switch (match.Groups[1].Value)
            {
                case "GameType": context.GameType = value; break;
                case "FormatType": context.FormatType = value; break;
                case "ScenarioID": context.ScenarioId = value; break;
            }
        }
        if (line.Contains("Begin Spectating", StringComparison.Ordinal)
            || line.Contains("Start Spectator", StringComparison.Ordinal)
            || line.Contains("BeginSpectating", StringComparison.Ordinal))
        { context.Spectating = true; contextRefreshRequested = true; }
        if (line.Contains("End Spectator", StringComparison.Ordinal)
            || line.Contains("End Spectating", StringComparison.Ordinal)
            || line.Contains("EndSpectating", StringComparison.Ordinal))
        { context.Spectating = false; contextRefreshRequested = true; }
    }

    private void PublishSessionContext()
    {
        // Ordinary combat/tag lines cannot change context. Avoid scanning every
        // entity and serializing a signature on the high-volume Power stream.
        if (!contextRefreshRequested && publishedContextSource == input.SourceId
            && publishedContextSession == sessionId && publishedContextLocal == localPlayer
            && publishedContextSpectating == spectating) return;
        publishedContextSource = input.SourceId; publishedContextSession = sessionId;
        publishedContextLocal = localPlayer; publishedContextSpectating = spectating;
        var context = rawSessionContexts[input.SourceId];
        var contextSpectating = context.Spectating ?? (!input.Historical ? spectating : null);
        var structural = sessionSourceId == input.SourceId ? BattlegroundsPerspectivePlayer() : null;
        // An explicit unique real-player + dummy-player pair establishes the
        // logged perspective. A nonzero account alone never establishes a role.
        var role = contextSpectating == true ? "spectator"
            : !sessionWasSpectated && structural != null && localPlayer == structural.PlayerId ? "player" : "unknown";
        var basis = contextSpectating == true ? "power_spectator_marker"
            : role == "player" ? "unique_battlegrounds_player_dummy_structure" : "insufficient_evidence";
        int? owner = contextSpectating == true ? structural?.PlayerId : role == "player" ? localPlayer : null;
        var data = new SessionContextObservation(context.GameType, context.FormatType, context.ScenarioId,
            role, role == "player" ? localPlayer : null, owner, contextSpectating ?? (role == "player" ? false : null), basis,
            role == "unknown" ? "unknown" : "observed");
        var signature = sessionId + ":" + input.SourceId + ":" + CollectorJson.Serialize(data);
        if (signature != contextSignature)
        {
            contextSignature = signature;
            Emit(EventKinds.SessionContext, data);
        }
        var nextRole = sessionId + ":" + input.SourceId + ":" + role + ":" + basis;
        if (nextRole != roleSignature)
        {
            roleSignature = nextRole;
            Emit(EventKinds.RoleChanged, data);
        }
        var nextWatched = sessionId + ":" + input.SourceId + ":" + spectating + ":" + Perspective().WatchedPlayerId;
        if (spectating == true && nextWatched != watchedSignature)
        {
            watchedSignature = nextWatched;
            // Also publish when the watched participant becomes known after its
            // definitions arrive, rather than only on the initial begin marker.
            EmitPerspectiveChanged();
        }
    }

    private bool ObserveSpectatorMarker(string line)
    {
        // These Power.log markers are also used by HDT's Power watcher. They can
        // precede CREATE_GAME; the observer's signed-in account is not a game participant.
        if (line.Contains("Begin Spectating", StringComparison.Ordinal)
            || line.Contains("Start Spectator", StringComparison.Ordinal)
            || line.Contains("BeginSpectating", StringComparison.Ordinal))
        {
            SetSpectating(true, "power_spectator_marker");
            return true;
        }
        if (line.Contains("End Spectator", StringComparison.Ordinal)
            || line.Contains("End Spectating", StringComparison.Ordinal)
            || line.Contains("EndSpectating", StringComparison.Ordinal))
        {
            if (spectating == true)
            {
                EndCombat();
                Emit(EventKinds.SpectatorEnded, Perspective());
                active = false; phase = "complete";
            }
            SetSpectating(false, "power_spectator_marker");
            return true;
        }
        return false;
    }
    private void SetSpectating(bool value, string source)
    {
        var changed = spectating != value;
        if (changed) nativeWarbandSignatures.Clear();
        if (changed && (value || spectating == true)) ClearZoneLobbyAccounts(clearPending: true);
        spectating = value; perspectiveSource = source;
        if (value) sessionWasSpectated = true;
        if (value && identity?.Source == "battlegrounds_log_local")
        {
            // Discard an earlier inferred log perspective; it was not a verified account read.
            identity = null;
        }
        ResolveLocal();
        if (changed)
        {
            EmitPerspectiveChanged();
            watchedSignature = sessionId + ":" + input.SourceId + ":" + spectating + ":" + Perspective().WatchedPlayerId;
        }
    }
    private ObservationPerspective Perspective()
    {
        var viewed = spectating == true ? BattlegroundsPerspectivePlayer() : null;
        return new(spectating, viewed?.PlayerId, viewed?.Name, viewed?.Account, perspectiveSource);
    }
    private void EmitPerspectiveChanged() => Emit(EventKinds.PerspectiveChanged, Perspective());
}
