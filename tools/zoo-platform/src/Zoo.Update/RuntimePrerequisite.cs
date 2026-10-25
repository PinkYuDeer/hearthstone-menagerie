// Shared by the .NET Framework bootstrap and the self-contained Desktop.
#if NET
#pragma warning disable CS8600, CS8601, CS8602, CS8603, CS8604, CS8618, CS8625, SYSLIB0014, CA1416
#endif
#pragma warning disable CS0649
using System;
using System.IO;
using System.Runtime.Serialization;

namespace Zoo.Update
{
    [DataContract] internal sealed class RuntimeConfiguration
    {
        [DataMember(Name = "runtimeOptions")] public RuntimeOptions Options;
    }
    [DataContract] internal sealed class RuntimeOptions
    {
        [DataMember(Name = "framework")] public RuntimeFramework Framework;
        [DataMember(Name = "frameworks")] public RuntimeFramework[] Frameworks;
        [DataMember(Name = "includedFrameworks")] public RuntimeFramework[] Included;
        [DataMember(Name = "rollForward")] public string RollForward;
    }
    [DataContract] internal sealed class RuntimeFramework
    {
        [DataMember(Name = "name")] public string Name;
        [DataMember(Name = "version")] public string Version;
    }
    public sealed class RuntimeMissingException : IOException
    {
        public RuntimeMissingException() : base("需要安装 .NET 10 Runtime（Windows x64）。安装后重新打开伴侣即可；无需 SDK。") { }
    }
    public static class RuntimePrerequisite
    {
        public const string DownloadUrl = "https://dotnet.microsoft.com/zh-cn/download/dotnet/10.0";

        public static string GlobalRoot()
        {
            using (var hive = Microsoft.Win32.RegistryKey.OpenBaseKey(Microsoft.Win32.RegistryHive.LocalMachine, Microsoft.Win32.RegistryView.Registry32))
            using (var key = hive.OpenSubKey(@"SOFTWARE\dotnet\Setup\InstalledVersions\x64"))
            {
                string location = key == null ? null : key.GetValue("InstallLocation") as string;
                if (!String.IsNullOrWhiteSpace(location)) return Path.GetFullPath(location);
            }
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "dotnet");
        }
        public static Version RequiredVersion(string applicationDirectory)
        {
            Version required = null;
            foreach (string application in new[] { "Zoo.Desktop", "Zoo.Agent" })
            {
                string path = Path.Combine(applicationDirectory, application + ".runtimeconfig.json");
                if (!File.Exists(path)) continue;
                RuntimeOptions options = UpdateSecurity.ReadJson<RuntimeConfiguration>(UpdateSecurity.ReadBounded(path, 65536)).Options;
                if (options == null) throw new InvalidDataException("缺少应用运行环境配置。");
                if (options.Framework == null && options.Frameworks == null && options.Included != null) continue;
                RuntimeFramework[] frameworks = options.Frameworks ?? new[] { options.Framework };
                if (options.RollForward != "LatestPatch" || frameworks.Length != 1 || frameworks[0] == null ||
                    frameworks[0].Name != "Microsoft.NETCore.App") throw new InvalidDataException("不支持的应用运行环境配置。");
                Version version;
                if (!Version.TryParse(frameworks[0].Version, out version) || version.Major != 10 || version.Minor != 0 || version.Build < 0)
                    throw new InvalidDataException("不支持的应用运行环境版本。");
                if (required == null || version > required) required = version;
            }
            return required;
        }
        public static bool IsAvailable(string root, Version required)
        {
            if (required == null) return true;
            try
            {
                if (!IsX64Image(Path.Combine(root, "dotnet.exe"))) return false;
                string hosts = Path.Combine(root, "host", "fxr");
                bool hostAvailable = false;
                if (Directory.Exists(hosts)) foreach (string host in Directory.GetDirectories(hosts))
                {
                    Version version;
                    if (Version.TryParse(Path.GetFileName(host), out version) && version.Major >= required.Major && IsX64Image(Path.Combine(host, "hostfxr.dll"))) hostAvailable = true;
                }
                if (!hostAvailable) return false;
                string shared = Path.Combine(root, "shared", "Microsoft.NETCore.App");
                if (!Directory.Exists(shared)) return false;
                string selected = null;
                Version selectedVersion = null;
                foreach (string runtime in Directory.GetDirectories(shared))
                {
                    Version version;
                    if (!Version.TryParse(Path.GetFileName(runtime), out version) || version.Major != required.Major || version.Minor != required.Minor || version < required) continue;
                    if (selectedVersion == null || version > selectedVersion) { selected = runtime; selectedVersion = version; }
                }
                return selected != null && IsX64Image(Path.Combine(selected, "coreclr.dll")) &&
                    IsX64Image(Path.Combine(selected, "hostpolicy.dll")) && File.Exists(Path.Combine(selected, "System.Private.CoreLib.dll"));
            }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }
        private static bool IsX64Image(string path)
        {
            if (!File.Exists(path)) return false;
            using (var stream = File.OpenRead(path))
            using (var reader = new BinaryReader(stream))
            {
                if (stream.Length < 64 || reader.ReadUInt16() != 0x5a4d) return false;
                stream.Position = 60;
                int header = reader.ReadInt32();
                if (header < 64 || header > stream.Length - 6) return false;
                stream.Position = header;
                return reader.ReadUInt32() == 0x00004550 && reader.ReadUInt16() == 0x8664;
            }
        }
        public static void RequireAvailable(string applicationDirectory)
        {
            Version required = RequiredVersion(applicationDirectory);
            if (required != null && !IsAvailable(GlobalRoot(), required)) throw new RuntimeMissingException();
        }
    }
}
