// Shared by the .NET Framework bootstrap and the self-contained Desktop.
#if NET
#pragma warning disable CS8600, CS8601, CS8602, CS8603, CS8604, CS8618, CS8625, SYSLIB0014, CA1416
#endif
#pragma warning disable 649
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
    public enum RuntimeAvailability
    {
        Available, Missing, AspNetCoreOnly, WrongArchitecture, IncompleteInstallation
    }
    public sealed class RuntimeMissingException : IOException
    {
        public RuntimeMissingException() : this(RuntimeAvailability.Missing) { }
        public RuntimeMissingException(RuntimeAvailability availability) : base(RuntimePrerequisite.StatusMessage(availability)) { }
    }
    public static class RuntimePrerequisite
    {
        // Microsoft's stable .NET 10 base-runtime x64 installer redirect.
        public const string DownloadUrl = "https://aka.ms/dotnet/10.0/dotnet-runtime-win-x64.exe";

        public static string GlobalRoot()
        {
            return RegisteredRoot("x64", Environment.SpecialFolder.ProgramFiles);
        }
        private static string RegisteredRoot(string architecture, Environment.SpecialFolder fallback)
        {
            // The native apphost reads this architecture-specific key in the
            // 32-bit registry view, even for an x64 app on x64 Windows.
            using (var hive = Microsoft.Win32.RegistryKey.OpenBaseKey(Microsoft.Win32.RegistryHive.LocalMachine, Microsoft.Win32.RegistryView.Registry32))
            using (var key = hive.OpenSubKey(@"SOFTWARE\dotnet\Setup\InstalledVersions\" + architecture))
            {
                string location = key == null ? null : key.GetValue("InstallLocation") as string;
                if (!String.IsNullOrWhiteSpace(location)) return Path.GetFullPath(location);
            }
            return Path.Combine(Environment.GetFolderPath(fallback), "dotnet");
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
            return IsAvailable(root, required, 0x8664);
        }
        private static bool IsAvailable(string root, Version required, ushort architecture)
        {
            if (required == null) return true;
            try
            {
                if (ImageMachine(Path.Combine(root, "dotnet.exe")) != architecture) return false;
                string hosts = Path.Combine(root, "host", "fxr");
                bool hostAvailable = false;
                if (Directory.Exists(hosts)) foreach (string host in Directory.GetDirectories(hosts))
                {
                    Version version;
                    if (Version.TryParse(Path.GetFileName(host), out version) && version.Major >= required.Major &&
                        ImageMachine(Path.Combine(host, "hostfxr.dll")) == architecture) hostAvailable = true;
                }
                if (!hostAvailable) return false;
                string selected = CompatibleFramework(root, "Microsoft.NETCore.App", required);
                return selected != null && ImageMachine(Path.Combine(selected, "coreclr.dll")) == architecture &&
                    ImageMachine(Path.Combine(selected, "hostpolicy.dll")) == architecture && File.Exists(Path.Combine(selected, "System.Private.CoreLib.dll"));
            }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }
        public static RuntimeAvailability DiagnoseGlobal(Version required)
        {
            if (required == null) return RuntimeAvailability.Available;
            string root = GlobalRoot();
            RuntimeAvailability availability = Diagnose(root, required);
            if (availability != RuntimeAvailability.Missing) return availability;
            // This x86 location is a diagnostic hint only. It is never used
            // to satisfy the x64 apphost's Global runtime search.
            return DiagnoseWithX86Hint(root, RegisteredRoot("x86", Environment.SpecialFolder.ProgramFilesX86), required);
        }
        internal static RuntimeAvailability DiagnoseWithX86Hint(string root, string x86Root, Version required)
        {
            RuntimeAvailability availability = Diagnose(root, required);
            return availability == RuntimeAvailability.Missing && !String.IsNullOrWhiteSpace(x86Root) &&
                IsAvailable(x86Root, required, 0x014c) ? RuntimeAvailability.WrongArchitecture : availability;
        }
        public static RuntimeAvailability Diagnose(string root, Version required)
        {
            if (IsAvailable(root, required)) return RuntimeAvailability.Available;
            try
            {
                string selected = CompatibleFramework(root, "Microsoft.NETCore.App", required);
                foreach (string path in selected == null ? new[] { Path.Combine(root, "dotnet.exe") } : new[] {
                    Path.Combine(root, "dotnet.exe"), Path.Combine(selected, "coreclr.dll"), Path.Combine(selected, "hostpolicy.dll") })
                {
                    ushort machine = ImageMachine(path);
                    if (machine != 0 && machine != 0x8664) return RuntimeAvailability.WrongArchitecture;
                }
                if (selected != null)
                {
                    string hosts = Path.Combine(root, "host", "fxr");
                    bool x64Host = false, otherHost = false;
                    if (Directory.Exists(hosts)) foreach (string host in Directory.GetDirectories(hosts))
                    {
                        Version version;
                        if (!Version.TryParse(Path.GetFileName(host), out version) || version.Major < required.Major) continue;
                        ushort machine = ImageMachine(Path.Combine(host, "hostfxr.dll"));
                        x64Host |= machine == 0x8664;
                        otherHost |= machine != 0 && machine != 0x8664;
                    }
                    return !x64Host && otherHost ? RuntimeAvailability.WrongArchitecture : RuntimeAvailability.IncompleteInstallation;
                }
                return CompatibleFramework(root, "Microsoft.AspNetCore.App", required) != null
                    ? RuntimeAvailability.AspNetCoreOnly : RuntimeAvailability.Missing;
            }
            catch (IOException) { return RuntimeAvailability.IncompleteInstallation; }
            catch (UnauthorizedAccessException) { return RuntimeAvailability.IncompleteInstallation; }
        }
        public static string StatusMessage(RuntimeAvailability availability)
        {
            switch (availability)
            {
                case RuntimeAvailability.Available: return "运行环境已就绪。";
                case RuntimeAvailability.AspNetCoreOnly: return "已检测到 ASP.NET Core，仍缺少基础 .NET 10 Runtime（Windows x64）。请下载并安装后重新检测。";
                case RuntimeAvailability.WrongArchitecture: return "检测到的运行时架构不匹配。请安装 Windows x64 版 .NET 10 Runtime 后重新检测。";
                case RuntimeAvailability.IncompleteInstallation: return "基础 .NET 10 Runtime 安装不完整或无法读取。请使用 x64 安装器修复或重新安装后检测。";
                default: return "尚未安装所需的基础 .NET 10 Runtime（Windows x64）。请下载并安装后重新检测；无需 SDK。";
            }
        }
        private static string CompatibleFramework(string root, string framework, Version required)
        {
            string shared = Path.Combine(root, "shared", framework);
            if (!Directory.Exists(shared)) return null;
            string selected = null;
            Version selectedVersion = null;
            foreach (string runtime in Directory.GetDirectories(shared))
            {
                Version version;
                if (!Version.TryParse(Path.GetFileName(runtime), out version) || version.Major != required.Major || version.Minor != required.Minor || version < required) continue;
                if (selectedVersion == null || version > selectedVersion) { selected = runtime; selectedVersion = version; }
            }
            return selected;
        }
        private static ushort ImageMachine(string path)
        {
            if (!File.Exists(path)) return 0;
            using (var stream = File.OpenRead(path))
            using (var reader = new BinaryReader(stream))
            {
                if (stream.Length < 64 || reader.ReadUInt16() != 0x5a4d) return 0;
                stream.Position = 60;
                int header = reader.ReadInt32();
                if (header < 64 || header > stream.Length - 6) return 0;
                stream.Position = header;
                return reader.ReadUInt32() == 0x00004550 ? reader.ReadUInt16() : (ushort)0;
            }
        }
        public static void RequireAvailable(string applicationDirectory)
        {
            Version required = RequiredVersion(applicationDirectory);
            if (required == null) return;
            RuntimeAvailability availability = DiagnoseGlobal(required);
            if (availability != RuntimeAvailability.Available) throw new RuntimeMissingException(availability);
        }
    }
}
