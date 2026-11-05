using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using System.Security.Principal;
using Microsoft.Win32;

namespace Zoo.Collector.Windows;

internal static partial class WindowsLogPlatform
{
    public static string LogConfigPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Blizzard", "Hearthstone", "log.config");

    public static IReadOnlyList<string> FindInstallDirectories()
    {
        var candidates = new List<string>();
        foreach (var process in Process.GetProcessesByName("Hearthstone"))
        {
            using (process)
            {
                try { if (process.MainModule?.FileName is { } exe) candidates.Add(Path.GetDirectoryName(exe)!); }
                catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException) { }
            }
        }
        foreach (var hive in new[] { RegistryHive.LocalMachine, RegistryHive.CurrentUser })
        foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        {
            try
            {
                using var root = RegistryKey.OpenBaseKey(hive, view);
                using var uninstall = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall");
                if (uninstall is null) continue;
                foreach (var name in uninstall.GetSubKeyNames())
                {
                    using var key = uninstall.OpenSubKey(name);
                    if (key?.GetValue("DisplayName")?.ToString()?.Contains("Hearthstone", StringComparison.OrdinalIgnoreCase) == true)
                    {
                        if (key.GetValue("InstallLocation") is string location) candidates.Add(location);
                        if (key.GetValue("DisplayIcon") is string icon)
                        {
                            var executable = icon.Trim('"').Split(',')[0].Trim('"');
                            if (File.Exists(executable)) candidates.Add(Path.GetDirectoryName(executable)!);
                        }
                    }
                }
            }
            catch (Exception ex) when (ex is UnauthorizedAccessException or System.Security.SecurityException or IOException) { }
        }
        foreach (var drive in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed))
        foreach (var relative in new[] { "Hearthstone", "Games/Hearthstone", "Program Files/Hearthstone", "Program Files (x86)/Hearthstone", "Battle.net/Hearthstone" })
            candidates.Add(Path.Combine(drive.RootDirectory.FullName, relative.Replace('/', Path.DirectorySeparatorChar)));
        return candidates.Where(Directory.Exists).Select(Path.GetFullPath).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    }

    public static string DescribeProcess()
    {
        var processes = Process.GetProcessesByName("Hearthstone");
        try { return processes.Length == 0 ? "炉石未运行；等待游戏启动或选择现有日志。" : $"炉石正在运行（PID {string.Join(", ", processes.Select(p => p.Id))}）。"; }
        finally { foreach (var process in processes) process.Dispose(); }
    }

    public static string NormalizeLogDirectory(string directory)
    {
        var full = Path.GetFullPath(directory);
        if (File.Exists(Path.Combine(full, "Hearthstone.exe")) || Directory.Exists(Path.Combine(full, "Logs")))
            return Path.Combine(full, "Logs");
        return full;
    }

    public static bool IsElevated()
    {
        using var identity = WindowsIdentity.GetCurrent();
        return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
    }

    public static string DescribeLogDirectory(string directory)
    {
        try
        {
            File.GetAttributes(directory); // Directory.Exists hides UnauthorizedAccessException.
            using var items = Directory.EnumerateFileSystemEntries(directory).GetEnumerator();
            _ = items.MoveNext();
            return $"日志目录可读取：{directory}。读取日志不要求管理员；身份读取取决于炉石进程权限。";
        }
        catch (DirectoryNotFoundException) { return $"日志目录尚未生成：{directory}。请检查安装目录和 Power 配置；首次进入对局后会继续自动查找。"; }
        catch (FileNotFoundException) { return $"日志目录尚未生成：{directory}。请检查安装目录和 Power 配置；首次进入对局后会继续自动查找。"; }
        catch (UnauthorizedAccessException ex)
        { return $"日志目录访问被拒绝：{directory}（{ex.GetType().Name}）。检查此目录的读取权限，必要时点击管理员重试。"; }
        catch (IOException ex) { return $"日志目录暂不可读：{directory}（{ex.GetType().Name}: {ex.Message}）。"; }
    }

    public static IReadOnlyList<string> FindPowerLogs(string directory, Action<string>? diagnostic = null)
    {
        try
        {
            File.GetAttributes(directory);
            return Directory.EnumerateFiles(directory, "Power.log", new EnumerationOptions
            {
                RecurseSubdirectories = true, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint,
                MaxRecursionDepth = 3, MatchCasing = MatchCasing.CaseInsensitive
            }).OrderBy(f => File.GetCreationTimeUtc(f)).ThenBy(f => f, StringComparer.OrdinalIgnoreCase).ToArray();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            diagnostic?.Invoke(DescribeLogDirectory(directory));
            return [];
        }
    }

    public static string CheckLogConfig()
    {
        if (!File.Exists(LogConfigPath)) return $"未找到日志配置：{LogConfigPath}。可点击启用，只修改 Power 项。";
        var text = File.ReadAllText(LogConfigPath);
        return PowerLogEnabled(text) ? $"Power 配置已就绪：{LogConfigPath}。可直接开始采集；当前进程是否已加载，以实际日志为准。"
            : $"Power 配置未完整启用：{LogConfigPath}。点击启用；若在炉石运行期间修改，需重启炉石加载新配置。";
    }
    private static bool PowerLogEnabled(string text)
    {
        var power = PowerSection().Match(text);
        if (!power.Success) return false;
        // INI readers commonly use the last value. A previous True must not mask
        // a later False left by another tracker or a manual edit.
        string? Last(string key) => Regex.Matches(power.Value, @"(?im)^[ \t]*" + key + @"[ \t]*=[ \t]*([^\r\n]*)\r?$")
            .Cast<Match>().LastOrDefault()?.Groups[1].Value.Trim();
        return string.Equals(Last("FilePrinting"), "true", StringComparison.OrdinalIgnoreCase)
            && Last("LogLevel") == "1" && string.Equals(Last("Verbose"), "true", StringComparison.OrdinalIgnoreCase);
    }

    public static string EnablePowerLog() => EnablePowerLog(LogConfigPath, HearthstoneRunning());
    private static bool HearthstoneRunning()
    {
        var processes = Process.GetProcessesByName("Hearthstone");
        try { return processes.Length > 0; }
        finally { foreach (var process in processes) process.Dispose(); }
    }
    internal static string EnablePowerLog(string configPath, bool gameRunning)
    {
        var existing = File.Exists(configPath) ? File.ReadAllText(configPath) : "";
        if (PowerLogEnabled(existing))
            return "Power 配置已经就绪，未修改文件，无需因本次检查重启炉石；已有日志可直接采集。若刚由其他程序启用，仍需确认当前进程已加载。";
        Directory.CreateDirectory(Path.GetDirectoryName(configPath)!);
        string? backup = null;
        if (File.Exists(configPath))
        {
            backup = configPath + ".backup-" + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff");
            File.Copy(configPath, backup);
        }
        var newline = existing.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : Environment.NewLine;
        var section = PowerSection().Match(existing);
        var powerText = section.Success ? section.Value.TrimEnd('\r', '\n') : "[Power]";
        foreach (var pair in new[] { ("LogLevel", "1"), ("FilePrinting", "True"), ("Verbose", "True") })
        {
            var pattern = new Regex(@"(?im)^\s*" + Regex.Escape(pair.Item1) + @"\s*=.*$");
            powerText = pattern.IsMatch(powerText) ? pattern.Replace(powerText, pair.Item1 + "=" + pair.Item2) : powerText + newline + pair.Item1 + "=" + pair.Item2;
        }
        var updated = section.Success ? existing[..section.Index] + powerText + newline + existing[(section.Index + section.Length)..] : existing.TrimEnd('\r', '\n') + (existing.Length == 0 ? "" : newline) + powerText + newline;
        File.WriteAllText(configPath, updated, new UTF8Encoding(false));
        return (gameRunning ? "Power 配置已更新；炉石正在运行，请在本局结束后重启一次加载新配置。采集器会继续等待日志。"
            : "Power 配置已更新；下次正常启动炉石即可生效，可先开始采集并等待游戏。")
            + (backup is null ? "" : $" 原配置备份：{backup}");
    }

    [GeneratedRegex(@"(?ims)^\s*\[Power\]\s*\r?\n.*?(?=^\s*\[|\z)")]
    private static partial Regex PowerSection();
}
