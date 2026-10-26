using System.Text;

namespace Zoo.Agent;

public static class LogConfiguration
{
    public static string DefaultPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Blizzard", "Hearthstone", "log.config");
    private static readonly string[] Sections = ["Power", "Bob", "Zone", "LoadingScreen"];
    public static object Check(string? overridePath = null)
    {
        string path = overridePath ?? DefaultPath;
        bool exists = File.Exists(path); string text = exists ? File.ReadAllText(path) : "";
        bool enabled = Sections.All(section => HasEnabledSection(text, section));
        return new { path, exists, enabled, message = enabled ? "日志配置已启用；修改配置后需要重启炉石。" : "需要启用炉石日志；只有明确点击启用才会备份并修改配置。" };
    }
    public static object Enable(string? overridePath = null)
    {
        string path = overridePath ?? DefaultPath;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string text = File.Exists(path) ? File.ReadAllText(path) : "";
        string? backupPath = null;
        if (File.Exists(path))
        {
            backupPath = path + ".zoo-backup-" + DateTimeOffset.UtcNow.ToString("yyyyMMddHHmmssfff") + "-" + Guid.NewGuid().ToString("N")[..8];
            File.Copy(path, backupPath, false);
        }
        string updated = text;
        foreach (string section in Sections) updated = EnableSection(updated, section);
        string temporary = path + ".zoo-tmp";
        using (var stream = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
        { byte[] bytes = new UTF8Encoding(false).GetBytes(updated); stream.Write(bytes); stream.Flush(true); }
        File.Move(temporary, path, true);
        return new { path, enabled = true, backupPath, restartRequired = true, message = "已备份并启用日志。请重启炉石后开始采集。" };
    }
    private static bool HasEnabledSection(string text, string section)
    {
        bool active = false; var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (string line in text.Replace("\r\n", "\n").Split('\n'))
        {
            string trimmed = line.Trim();
            if (trimmed.StartsWith('[') && trimmed.EndsWith(']')) { active = trimmed[1..^1].Equals(section, StringComparison.OrdinalIgnoreCase); continue; }
            if (!active || trimmed.StartsWith('#') || trimmed.StartsWith(';')) continue;
            int equals = trimmed.IndexOf('='); if (equals > 0) values[trimmed[..equals].Trim()] = trimmed[(equals + 1)..].Trim();
        }
        return values.GetValueOrDefault("LogLevel") == "1" && string.Equals(values.GetValueOrDefault("FilePrinting"), "True", StringComparison.OrdinalIgnoreCase) && string.Equals(values.GetValueOrDefault("Verbose"), "True", StringComparison.OrdinalIgnoreCase);
    }
    private static string EnableSection(string text, string section)
    {
        var lines = text.Replace("\r\n", "\n").Split('\n').ToList(); bool active = false; bool found = false;
        for (int i = 0; i < lines.Count; i++)
        {
            string trimmed = lines[i].Trim();
            if (trimmed.StartsWith('[') && trimmed.EndsWith(']')) { active = trimmed[1..^1].Equals(section, StringComparison.OrdinalIgnoreCase); found |= active; continue; }
            if (active && trimmed.Contains('='))
            {
                string key = trimmed[..trimmed.IndexOf('=')].Trim();
                if (key.Equals("LogLevel", StringComparison.OrdinalIgnoreCase) || key.Equals("FilePrinting", StringComparison.OrdinalIgnoreCase) || key.Equals("Verbose", StringComparison.OrdinalIgnoreCase)) lines.RemoveAt(i--);
            }
        }
        if (!found) { if (lines.Count != 0 && lines[^1].Length != 0) lines.Add(""); lines.Add("[" + section + "]"); }
        int header = lines.FindIndex(line => line.Trim().Equals("[" + section + "]", StringComparison.OrdinalIgnoreCase));
        lines.InsertRange(header + 1, ["LogLevel=1", "FilePrinting=True", "Verbose=True"]);
        return string.Join("\r\n", lines).TrimEnd('\r', '\n') + "\r\n";
    }
}
