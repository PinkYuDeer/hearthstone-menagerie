using System.Diagnostics;

namespace Zoo.Platform.Mac;

public sealed class MacGameEnvironment : IGameEnvironment
{
    public string LogConfigurationPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        "Library", "Preferences", "Blizzard", "Hearthstone", "log.config");

    public string? LocateLogDirectory()
    {
        var logs = "/Applications/Hearthstone/Logs";
        return Directory.Exists(logs) ? logs : null;
    }

    public bool IsGameInstallation(string directory) =>
        File.Exists(Path.Combine(directory, "Hearthstone.app", "Contents", "MacOS", "Hearthstone"));

    public IReadOnlyList<int> GameProcessIds()
    {
        var games = Process.GetProcessesByName("Hearthstone");
        try { return games.Select(game => game.Id).ToArray(); }
        finally { foreach (var game in games) game.Dispose(); }
    }
}
