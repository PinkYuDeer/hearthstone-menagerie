using System.Diagnostics;
using Microsoft.Win32;

namespace Zoo.Platform.Windows;

/// <summary>从注册表和 Program Files 找炉石；log.config 在本机应用数据目录。</summary>
public sealed class WindowsGameEnvironment : IGameEnvironment
{
    private const string UninstallKey = @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Hearthstone";

    public string LogConfigurationPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Blizzard", "Hearthstone", "log.config");

    public string? LocateLogDirectory()
    {
        var roots = new List<string>
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Hearthstone", "Logs"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Hearthstone", "Logs")
        };
        using var key = Registry.LocalMachine.OpenSubKey(UninstallKey);
        if (key?.GetValue("InstallLocation") is string install) roots.Insert(0, Path.Combine(install, "Logs"));
        return roots.FirstOrDefault(Directory.Exists);
    }

    public bool IsGameInstallation(string directory)
    {
        if (File.Exists(Path.Combine(directory, "Hearthstone.exe"))) return true;
        string name = Path.GetFileName(Path.TrimEndingDirectorySeparator(directory));
        return name.Equals("Hearthstone", StringComparison.OrdinalIgnoreCase);
    }

    public IReadOnlyList<int> GameProcessIds()
    {
        var games = Process.GetProcessesByName("Hearthstone");
        try
        {
            return games.Select(game => game.Id).ToArray();
        }
        finally
        {
            foreach (var game in games) game.Dispose();
        }
    }
}
