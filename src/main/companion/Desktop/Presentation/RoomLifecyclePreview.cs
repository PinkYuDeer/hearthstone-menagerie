using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Opt-in display fixtures; no account assets, server calls or game data.</summary>
internal static class RoomLifecyclePreview
{
    public static bool IsScene(string scene) => scene is "eliminated-needs-info" or "waiting-players" or "postgame" or "settlement" or "finished";

    public static JsonElement Context(string scene) => JsonSerializer.SerializeToElement(new
    {
        accountId = "preview-account", roomId = "preview-room", playerId = "preview-player", roundNumber = 2,
        phase = scene is "eliminated-needs-info" or "waiting-players" ? "playing" : scene,
        lifecycleState = scene.Replace('-', '_'), ownPlacement = 6,
        pendingOwnInformationCount = scene == "eliminated-needs-info" ? 2 : 0,
        standingsProvisional = scene is "eliminated-needs-info" or "waiting-players" or "postgame",
        // Retaining fixture identity deliberately verifies final phases clear stale animals locally.
        animalKey = "preview-active", animalName = "兔子", skillDescription = "旧动物技能，不应出现在赛后界面。",
        webPath = "/?room=preview-room&view=information",
        standings = new[]
        {
            new { playerId = "preview-first", name = "小鹿#1120", rank = 1, total = 29.5m, roundScore = 8m },
            new { playerId = "preview-second", name = "小猫#5231", rank = 2, total = 25m, roundScore = 7m },
            new { playerId = "preview-player", name = "小鹿#5210", rank = 3, total = 22m, roundScore = 3m },
            new { playerId = "preview-fourth", name = "小熊#7281", rank = 4, total = 20m, roundScore = 6m },
            new { playerId = "preview-fifth", name = "小兔#9210", rank = 5, total = 18m, roundScore = 5m },
            new { playerId = "preview-sixth", name = "小鱼#1420", rank = 6, total = 15m, roundScore = 4m },
            new { playerId = "preview-seventh", name = "小鸟#8110", rank = 7, total = 12m, roundScore = 2m },
            new { playerId = "preview-eighth", name = "小羊#6620", rank = 8, total = 9m, roundScore = 1m }
        }
    });
}
