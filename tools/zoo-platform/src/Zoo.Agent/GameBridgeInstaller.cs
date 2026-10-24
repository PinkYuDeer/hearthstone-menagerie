using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

namespace Zoo.Agent;

public sealed record BridgeUpdateResult(string Status, string Message);
public interface IGameBridgeInstaller
{
    BridgeUpdateResult TryInstall(string? identifiedLogDirectory);
}

/// <summary>Installs only the bundled, release-signed bridge into the identified game's fixed plugin path.</summary>
public sealed class GameBridgeInstaller : IGameBridgeInstaller
{
    private const string BridgeName = "Zoo.GameBridge.dll";
    private const string ManagedPath = "bundled-plugins/" + BridgeName;
    private const int MaximumBridgeBytes = 1024 * 1024 - 1;
    private readonly string applicationDirectory;
    private readonly Func<bool> gameRunning;

    public GameBridgeInstaller() : this(AppContext.BaseDirectory, HearthstoneRunning) { }

    // The host always uses the fixed application directory. This overload lets
    // isolated fixtures provide a fake signed package and fake process state.
    public GameBridgeInstaller(string applicationDirectory, Func<bool> gameRunning)
    {
        this.applicationDirectory = Path.GetFullPath(applicationDirectory);
        this.gameRunning = gameRunning;
    }

    public BridgeUpdateResult TryInstall(string? identifiedLogDirectory)
    {
        string? temporary = null;
        try
        {
            if (string.IsNullOrWhiteSpace(identifiedLogDirectory) || !Path.IsPathFullyQualified(identifiedLogDirectory))
                return new("unavailable", "等待识别炉石日志目录后更新采集桥接。");
            string logs = Path.TrimEndingDirectorySeparator(Path.GetFullPath(identifiedLogDirectory));
            if (!Path.GetFileName(logs).Equals("Logs", StringComparison.OrdinalIgnoreCase) || !Directory.Exists(logs))
                return new("unavailable", "采集桥接仅可安装到已识别的炉石 Logs 所属游戏目录。");
            NoLinks(logs);
            string game = Path.GetDirectoryName(logs) ?? throw new InvalidDataException("无法识别炉石安装目录。");
            string executable = FixedPath(game, "Hearthstone.exe");
            string loader = FixedPath(game, "BepInEx/core/BepInEx.dll");
            if (!File.Exists(executable)) return new("unavailable", "日志目录的上级不是炉石安装目录，未安装采集桥接。");
            // A normal Hearthstone installation uses logs. The optional plugin
            // is updated only when its loader already exists; never install a
            // loader or present its absence as a collection prerequisite.
            if (!File.Exists(loader)) return new("log_only", "使用标准游戏日志采集；未启用可选身份增强，完整战网后缀以实际取得的信息为准。");
            using (var stream = OpenRegular(executable)) { if (stream.Length == 0) throw new InvalidDataException("炉石程序文件为空。"); }
            using (var stream = OpenRegular(loader)) { if (stream.Length == 0) throw new InvalidDataException("BepInEx 程序文件为空。"); }

            var expected = VerifiedBridge();
            string source = FixedPath(applicationDirectory, ManagedPath);
            byte[] bridge = ReadBounded(source, MaximumBridgeBytes);
            if (bridge.LongLength != expected.Bytes || Hash(bridge) != expected.Hash)
                throw new InvalidDataException("内置采集桥接的长度或校验值与签名清单不一致。");

            string target = FixedPath(game, "BepInEx/plugins/" + BridgeName);
            if (File.Exists(target))
            {
                using var installed = OpenRegular(target);
                if (installed.Length == expected.Bytes && Convert.ToHexStringLower(SHA256.HashData(installed)) == expected.Hash)
                    return new("current", "采集桥接文件已是最新版本；加载情况请查看本局身份桥状态。");
            }
            if (gameRunning()) return WaitForExit();

            string plugins = Path.GetDirectoryName(target)!;
            if (!Directory.Exists(Path.GetDirectoryName(plugins)))
                return new("unavailable", "BepInEx 安装目录已变化，采集桥接稍后重试。");
            NoLinks(plugins); Directory.CreateDirectory(plugins); NoLinks(plugins);
            temporary = FixedPath(plugins, ".zoo-bridge-" + Guid.NewGuid().ToString("N") + ".tmp");
            using (var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                output.Write(bridge); output.Flush(true);
            }
            // Check again immediately before committing: the user may have
            // launched Hearthstone or the directory may have changed meanwhile.
            NoLinks(logs); NoLinks(loader); NoLinks(executable); NoLinks(target); NoLinks(temporary);
            if (gameRunning()) return WaitForExit();
            File.Move(temporary, target, overwrite: true); temporary = null;
            return new("updated", "采集桥接已更新，下次启动炉石时生效。");
        }
        catch (IOException error) when ((error.HResult & 0xffff) is 32 or 33)
        { return WaitForExit(); }
        catch (Exception error) when (error is InvalidDataException or JsonException or CryptographicException
            or FormatException or ArgumentException or InvalidOperationException or KeyNotFoundException)
        { return new("blocked", "采集桥接安全校验未通过，请重新下载完整伴侣安装包；原文件已保留：" + error.Message); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or Win32Exception)
        { return new("blocked", "采集桥接暂未更新，原文件已保留：" + error.Message); }
        finally
        {
            if (temporary is not null)
            {
                try { NoLinks(temporary); File.Delete(temporary); }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidDataException) { }
            }
        }
    }

    private (long Bytes, string Hash) VerifiedBridge()
    {
        using var deployment = JsonDocument.Parse(ReadBounded(FixedPath(applicationDirectory, "deployment.json"), 65536));
        var key = deployment.RootElement.GetProperty("updatePublicKey");
        byte[] modulus = Convert.FromBase64String(key.GetProperty("modulus").GetString()!);
        byte[] exponent = Convert.FromBase64String(key.GetProperty("exponent").GetString()!);
        using var envelope = JsonDocument.Parse(ReadBounded(FixedPath(applicationDirectory, "update-installed.json"), 4 * 1024 * 1024));
        var signed = envelope.RootElement;
        if (signed.GetProperty("schemaVersion").GetInt32() != 1) throw new InvalidDataException("不支持的更新签名格式。");
        byte[] payload = Convert.FromBase64String(signed.GetProperty("payload").GetString()!);
        byte[] signature = Convert.FromBase64String(signed.GetProperty("signature").GetString()!);
        if (payload.Length > 3 * 1024 * 1024 || modulus.Length is < 256 or > 1024 || exponent.Length is < 1 or > 8 || signature.Length != modulus.Length)
            throw new InvalidDataException("更新签名密钥或数据长度无效。");
        using var rsa = RSA.Create();
        rsa.ImportParameters(new RSAParameters { Modulus = modulus, Exponent = exponent });
        if (!rsa.VerifyData(payload, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
            throw new InvalidDataException("内置采集桥接的发布签名验证失败。");
        using var manifest = JsonDocument.Parse(payload);
        var value = manifest.RootElement;
        if (value.GetProperty("schemaVersion").GetInt32() != 1 || value.GetProperty("product").GetString() != "Zoo Companion"
            || value.GetProperty("rid").GetString() != "win-x64" || value.GetProperty("channel").GetString() != "stable")
            throw new InvalidDataException("发布签名不适用于当前伴侣。");
        var files = value.GetProperty("files");
        if (files.ValueKind != JsonValueKind.Array || files.GetArrayLength() is < 1 or > 4096)
            throw new InvalidDataException("发布文件清单无效。");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        (long Bytes, string Hash)? match = null;
        foreach (var file in files.EnumerateArray())
        {
            string name = file.GetProperty("path").GetString() ?? "";
            ValidateRelativePath(name);
            long length = file.GetProperty("bytes").GetInt64();
            string hash = file.GetProperty("sha256").GetString() ?? "";
            if (!names.Add(name) || length < 0 || length > 512L * 1024 * 1024 || !Regex.IsMatch(hash, "^[a-f0-9]{64}$"))
                throw new InvalidDataException("发布文件重复或校验字段无效。");
            if (name == ManagedPath)
            {
                if (length is < 1 or > MaximumBridgeBytes) throw new InvalidDataException("内置采集桥接大小无效。");
                match = (length, hash);
            }
        }
        return match ?? throw new InvalidDataException("发布签名未包含内置采集桥接。");
    }

    private static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    private static BridgeUpdateResult WaitForExit() => new("waiting_game_exit", "请完全退出炉石，伴侣会自动更新采集桥接；现有采集可继续。");
    private static bool HearthstoneRunning()
    {
        var processes = Process.GetProcessesByName("Hearthstone");
        try { return processes.Length > 0; }
        finally { foreach (var process in processes) process.Dispose(); }
    }
    private static byte[] ReadBounded(string path, int maximum)
    {
        using var file = OpenRegular(path);
        if (file.Length > maximum) throw new InvalidDataException("采集桥接文件超过大小限制。");
        byte[] bytes = new byte[checked((int)file.Length)]; file.ReadExactly(bytes); return bytes;
    }
    private static FileStream OpenRegular(string path)
    {
        NoLinks(path);
        var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try
        {
            if (OperatingSystem.IsWindows())
            {
                if (!GetFileInformationByHandle(stream.SafeFileHandle, out var info)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (info.NumberOfLinks != 1) throw new InvalidDataException("采集桥接路径不能包含硬链接。");
            }
            return stream;
        }
        catch { stream.Dispose(); throw; }
    }
    private static string FixedPath(string root, string relative)
    {
        ValidateRelativePath(relative);
        string prefix = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root)) + Path.DirectorySeparatorChar;
        string full = Path.GetFullPath(Path.Combine(prefix, relative.Replace('/', Path.DirectorySeparatorChar)));
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("采集桥接路径越过固定目录。");
        NoLinks(full); return full;
    }
    private static void ValidateRelativePath(string path)
    {
        if (path.Length is < 1 or > 200 || path.IndexOfAny(['\\', ':', '<', '>', '"', '|', '?', '*']) >= 0)
            throw new InvalidDataException("采集桥接发布路径不规范。");
        foreach (string part in path.Split('/'))
            if (part.Length is < 1 or > 100 || part is "." or ".." || part.EndsWith('.') || part.EndsWith(' ') || part.Any(char.IsControl)
                || Regex.IsMatch(part.Split('.')[0], "^(CON|PRN|AUX|NUL|CLOCK\\$|CONIN\\$|CONOUT\\$|COM[1-9¹²³]|LPT[1-9¹²³])$", RegexOptions.IgnoreCase))
                throw new InvalidDataException("采集桥接发布路径包含不安全片段。");
    }
    private static void NoLinks(string path)
    {
        string? current = Path.GetFullPath(path);
        while (!string.IsNullOrEmpty(current))
        {
            try
            {
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("采集桥接路径不能包含链接或重解析点。");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
            current = Path.GetDirectoryName(current);
        }
    }
    [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInformation info);
    [StructLayout(LayoutKind.Sequential)] private struct FileInformation
    {
        public uint Attributes; public System.Runtime.InteropServices.ComTypes.FILETIME Creation, Access, Write;
        public uint Volume, SizeHigh, SizeLow, NumberOfLinks, IndexHigh, IndexLow;
    }
}
