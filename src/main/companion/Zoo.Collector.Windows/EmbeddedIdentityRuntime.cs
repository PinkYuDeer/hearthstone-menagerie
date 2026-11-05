using System.Reflection;
using System.Security.Cryptography;
using System.Text;

namespace Zoo.Collector.Windows;

// Native readers need real files. The user receives one EXE; its versioned, embedded
// helper is materialized privately under LocalAppData, never configured in the UI.
internal static class EmbeddedIdentityRuntime
{
    private static readonly object Gate = new();
    private static (string BridgeExecutable, string LibraryDirectory)? cached;
    public static (string BridgeExecutable, string LibraryDirectory) GetPaths(string? verificationRoot = null)
    {
        lock (Gate)
        {
            if (cached is { } paths) return paths;
            var assembly = Assembly.GetExecutingAssembly();
            var payload = assembly.GetManifestResourceNames().Where(n => n.StartsWith("IdentityPayload/", StringComparison.Ordinal))
                .Order(StringComparer.Ordinal).Select(name =>
                {
                    using var stream = assembly.GetManifestResourceStream(name)!;
                    using var bytes = new MemoryStream(); stream.CopyTo(bytes);
                    return (Name: name["IdentityPayload/".Length..], Bytes: bytes.ToArray());
                }).ToArray();
            if (!payload.Any(p => p.Name == "Zoo.Collector.IdentityBridge.exe") || !payload.Any(p => p.Name == "HearthMirror.dll"))
                throw new IOException("本地测试程序缺少内嵌身份组件，请使用 build-local.ps1 重新构建。");
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            foreach (var file in payload) { hash.AppendData(Encoding.UTF8.GetBytes(file.Name)); hash.AppendData(file.Bytes); }
            var version = Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant()[..24];
            var directory = verificationRoot is null
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ZooBattleCollector", "runtime", version)
                : Path.Combine(Path.GetFullPath(verificationRoot), version);
            Directory.CreateDirectory(directory);
            foreach (var file in payload)
            {
                if (file.Name != Path.GetFileName(file.Name)) throw new IOException("身份组件名称无效。");
                var destination = Path.Combine(directory, file.Name);
                if (File.Exists(destination) && File.ReadAllBytes(destination).AsSpan().SequenceEqual(file.Bytes)) continue;
                var temporary = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
                File.WriteAllBytes(temporary, file.Bytes);
                File.Move(temporary, destination, true);
            }
            cached = (Path.Combine(directory, "Zoo.Collector.IdentityBridge.exe"), directory);
            return cached.Value;
        }
    }
}
