namespace Zoo.Collector.Core;

public sealed record GameStateSnapshot(string State, string? Scene, int? Round,
    bool? IsSpectating, string Evidence, DateTimeOffset ObservedAt, string? GameType = null);

public sealed class GameStateTracker
{
    private GameStateSnapshot snapshot = new("not_running", null, null, null, "initial", DateTimeOffset.UnixEpoch);

    public GameStateSnapshot Snapshot => snapshot;

    public GameStateSnapshot? Observe(LogInput input, int? round)
    {
        var text = input.Text;
        var state = snapshot.State;
        var scene = snapshot.Scene;
        var spectating = snapshot.IsSpectating;
        var evidence = snapshot.Evidence;
        var gameType = snapshot.GameType;
        var gameTypeMatch = System.Text.RegularExpressions.Regex.Match(text,
            @"\bGameType\s*[=:]\s*(?<type>[A-Za-z0-9_]+)");
        if (gameTypeMatch.Success) gameType = gameTypeMatch.Groups["type"].Value;

        if (text.Contains("Begin Spectating", StringComparison.Ordinal)
            || text.Contains("Start Spectator", StringComparison.Ordinal)
            || text.Contains("BeginSpectating", StringComparison.Ordinal))
        { state = "spectating"; spectating = true; evidence = "power_spectator_marker"; }
        else if (text.Contains("End Spectator", StringComparison.Ordinal)
            || text.Contains("End Spectating", StringComparison.Ordinal)
            || text.Contains("EndSpectating", StringComparison.Ordinal))
        { spectating = false; state = "in_game"; evidence = "power_spectator_marker"; }

        var loaded = System.Text.RegularExpressions.Regex.Match(text,
            @"LoadingScreen\.OnSceneLoaded\(\)\s+-\s+prevMode=(?<prev>\S+)\s+currMode=(?<curr>\S+)");
        if (loaded.Success)
        {
            scene = loaded.Groups["curr"].Value;
            state = SceneState(scene);
            evidence = "loading_screen_scene";
        }

        if (text.Contains("CREATE_GAME", StringComparison.Ordinal))
        { state = spectating == true ? "spectating" : "in_game"; evidence = "power_create_game"; }
        if (ContainsAny(text, "HERO_SELECTION", "CHOOSE_HERO", "BATTLEGROUNDS_HERO_SELECTION"))
        { state = "hero_select"; evidence = "power_hero_selection"; }
        if (ContainsAny(text, "combat_setup_complete", "combat_started", "BATTLE_START", "COMBAT_START"))
        { state = "combat"; evidence = "power_combat_boundary"; }
        if (ContainsAny(text, "combat_result", "COMBAT_END", "BATTLE_END"))
        { state = "shop"; evidence = "power_combat_result"; }
        if (ContainsAny(text, "game_end", "GAME_END", "GAME_COMPLETE")
            || text.Contains("tag=STATE value=COMPLETE", StringComparison.Ordinal))
        { state = "game_over"; evidence = "power_game_end"; }
        if (text.Contains("tag=STEP value=MAIN_ACTION", StringComparison.Ordinal)
            || text.Contains("tag=STEP value=MAIN_END", StringComparison.Ordinal))
        { state = "shop"; evidence = "power_step"; }

        // A round number is context carried by a transition, not a state
        // transition by itself. Power.log emits many lines per round and must
        // not turn each one into a duplicate desktop status event.
        if (state == snapshot.State && scene == snapshot.Scene
            && spectating == snapshot.IsSpectating && gameType == snapshot.GameType) return null;
        snapshot = new(state, scene, round, spectating, evidence, input.ObservedAt, gameType);
        return snapshot;
    }

    private static bool ContainsAny(string text, params string[] values) =>
        values.Any(value => text.Contains(value, StringComparison.OrdinalIgnoreCase));

    private static string SceneState(string scene) => scene.ToUpperInvariant() switch
    {
        "LOGIN" => "login",
        "HUB" or "JOURNAL" => "hub",
        "BACON" => "bg_lobby",
        "GAMEPLAY" => "in_game",
        "FATAL_ERROR" => "unknown",
        _ => "unknown",
    };
}
