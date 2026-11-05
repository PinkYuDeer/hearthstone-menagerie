using System.Text.Json;

namespace Zoo.Desktop;

internal enum CloseBehavior { Exit, MinimizeToTray }

internal sealed record CloseChoice(CloseBehavior Behavior, bool Remember);

/// <summary>A UI preference belongs to the selected profile, without contacting Agent.</summary>
internal sealed class CloseBehaviorStore(string dataDirectory)
{
    internal const string FileName = "desktop-close-behavior.json";
    internal string FilePath { get; } = Path.Combine(dataDirectory, FileName);

    internal CloseBehavior? Load()
    {
        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(FilePath));
            var root = document.RootElement;
            if (!root.TryGetProperty("version", out var version) || version.GetInt32() != 1 ||
                !root.TryGetProperty("behavior", out var behavior)) return null;
            return behavior.GetString() switch
            {
                "exit" => CloseBehavior.Exit,
                "minimizeToTray" => CloseBehavior.MinimizeToTray,
                _ => null
            };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or FormatException)
        { return null; }
    }

    internal void Save(CloseBehavior behavior)
    {
        var value = behavior switch
        {
            CloseBehavior.Exit => "exit",
            CloseBehavior.MinimizeToTray => "minimizeToTray",
            _ => throw new ArgumentOutOfRangeException(nameof(behavior))
        };
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(FilePath))!);
        var temporary = FilePath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temporary, JsonSerializer.Serialize(new { version = 1, behavior = value }));
            File.Move(temporary, FilePath, overwrite: true);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
}
