using System.Text.Json;

namespace Zoo.Agent;

/// <summary>Shared final fence for retired native data directories.</summary>
public static class DataDirectoryRetirement
{
    public const string RetirementFileName = ".zoo-data-directory-migration.json";
    private static readonly StringComparer Paths = OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;

    public static void ThrowIfRetired(string dataDirectory)
    {
        string source = FullPath(dataDirectory);
        string marker = Path.Combine(source, RetirementFileName);
        string target;
        try
        {
            FileAttributes attributes;
            try { attributes = File.GetAttributes(marker); }
            catch (FileNotFoundException) { return; }
            catch (DirectoryNotFoundException) { return; }
            NoReparsePoints(marker);
            if ((attributes & FileAttributes.Directory) != 0) throw new InvalidDataException("迁移记录不是普通文件。");
            // File.ReadAllText detects BOMs, matching the desktop launcher's
            // configuration reader without rewriting the original bytes.
            using var migration = JsonDocument.Parse(File.ReadAllText(marker));
            var metadata = migration.RootElement;
            string config = MetadataPath(metadata, "configurationPath");
            string recordedSource = MetadataPath(metadata, "sourceDirectory");
            target = MetadataPath(metadata, "targetDirectory");
            if (!Paths.Equals(source, recordedSource) || Paths.Equals(source, target))
                throw new InvalidDataException("迁移记录与当前数据目录不一致。");
            NoReparsePoints(config); NoReparsePoints(target);
            var packageDirectory = Path.GetDirectoryName(config)!;
            NoReparsePoints(Path.Combine(packageDirectory, "app", "deployment.json"));
            string? configured = null;
            if (File.Exists(config))
            {
                using var configuration = JsonDocument.Parse(File.ReadAllText(config));
                if (configuration.RootElement.ValueKind != JsonValueKind.Object) throw new InvalidDataException("根配置必须是 JSON 对象。");
                if (configuration.RootElement.TryGetProperty("dataDirectory", out var directory) && !string.IsNullOrWhiteSpace(directory.GetString()))
                    configured = FullPath(Path.GetFullPath(directory.GetString()!, Path.GetDirectoryName(config)!));
            }
            configured ??= FullPath(AgentPaths.DeploymentDataDirectory(packageDirectory));
            // Recovery is explicit: after all processes stop, restoring the
            // root configuration to this source permits its next Agent to run.
            if (Paths.Equals(configured, source)) return;
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or JsonException or ArgumentException or InvalidOperationException or NotSupportedException)
        {
            throw new StartupFailureException("DATA_RETIRED", "此目录保留了数据迁移记录或不安全的路径，暂时不能作为活动目录。请从应用主目录的 Zoo.exe 打开伴侣，并检查 Zoo.data-directory-recovery.json；原数据已保留。", error);
        }
        throw new StartupFailureException("DATA_RETIRED", $"本机数据已迁移到 {target}。请关闭旧窗口，从应用主目录的 Zoo.exe 重新打开；原目录仍保留用于恢复。");
    }

    private static string MetadataPath(JsonElement metadata, string key)
    {
        if (metadata.ValueKind != JsonValueKind.Object || !metadata.TryGetProperty(key, out var value)
            || value.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(value.GetString()) || !Path.IsPathFullyQualified(value.GetString()!))
            throw new InvalidDataException("迁移记录缺少有效绝对路径：" + key);
        return FullPath(value.GetString()!);
    }

    private static string FullPath(string path) => Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));

    private static void NoReparsePoints(string path)
    {
        string? current = Path.GetFullPath(path);
        while (!string.IsNullOrEmpty(current))
        {
            try
            {
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("数据迁移路径不能包含重解析点。");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
            current = Path.GetDirectoryName(current);
        }
    }
}
