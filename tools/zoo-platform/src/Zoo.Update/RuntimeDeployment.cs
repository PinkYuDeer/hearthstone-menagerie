// Shared with the Framework bootstrap. Keep this file compatible with C# 5.
#if NET
#pragma warning disable CS8600, CS8601, CS8602, CS8603, CS8604, CS8618, CS8625, CA1416
#endif
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.Serialization;
using System.Text.RegularExpressions;

namespace Zoo.Update
{
    [DataContract] public sealed class UpdateRuntime
    {
        [DataMember(Name = "minimumVersion", IsRequired = true)] public string MinimumVersion;
        [DataMember(Name = "bundledVersion", IsRequired = true)] public string BundledVersion;
    }

    public static class RuntimeDeployment
    {
        public const string DirectoryName = ".runtime";
        public const string Prefix = DirectoryName + "/";

        public static bool IsRuntimeFile(UpdateFile file)
        {
            return file != null && file.Path != null && file.Path.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase);
        }

        private static Version StableVersion(string text)
        {
            Version version;
            if (text == null || !Regex.IsMatch(text, @"^10\.0\.(0|[1-9][0-9]{0,5})$") || !Version.TryParse(text, out version))
                throw new InvalidDataException("不支持的可选运行环境版本。");
            return version;
        }

        public static void Validate(UpdateManifest manifest)
        {
            if (manifest == null || manifest.Files == null) throw new InvalidDataException("缺少运行环境签名清单。");
            HashSet<string> files = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (UpdateFile file in manifest.Files)
            {
                if (!IsRuntimeFile(file)) continue;
                UpdateSecurity.ValidatePath(file.Path);
                files.Add(file.Path);
            }
            if (manifest.Runtime == null)
            {
                if (files.Count != 0) throw new InvalidDataException("可选运行环境缺少签名版本信息。");
                return;
            }
            Version minimum = StableVersion(manifest.Runtime.MinimumVersion), bundled = StableVersion(manifest.Runtime.BundledVersion);
            if (bundled < minimum) throw new InvalidDataException("自带运行环境低于应用要求。");
            string framework = Prefix + "shared/Microsoft.NETCore.App/" + manifest.Runtime.BundledVersion + "/";
            foreach (string required in new[] {
                Prefix + "dotnet.exe", Prefix + "host/fxr/" + manifest.Runtime.BundledVersion + "/hostfxr.dll",
                framework + "coreclr.dll", framework + "hostpolicy.dll", framework + "System.Private.CoreLib.dll",
                framework + "Microsoft.NETCore.App.deps.json", framework + "Microsoft.NETCore.App.runtimeconfig.json" })
                if (!files.Contains(required)) throw new InvalidDataException("自带运行环境签名文件不完整：" + required);
            foreach (string name in new[] { "Zoo.Desktop.runtimeconfig.json", "Zoo.Agent.runtimeconfig.json", "runtime-layout.json" })
                if (Array.Find(manifest.Files, file => file != null && file.Path == name) == null)
                    throw new InvalidDataException("缺少已签名的应用运行环境配置：" + name);
        }

        public static bool UseGlobal(UpdateManifest manifest)
        {
            Validate(manifest);
            return manifest.Runtime != null && RuntimePrerequisite.DiagnoseGlobal(StableVersion(manifest.Runtime.MinimumVersion)) == RuntimeAvailability.Available;
        }

        internal static bool UseGlobal(UpdateManifest manifest, string globalRoot)
        {
            Validate(manifest);
            return manifest.Runtime != null && RuntimePrerequisite.IsAvailable(globalRoot, StableVersion(manifest.Runtime.MinimumVersion));
        }

        public static void RequireAvailable(string applicationDirectory)
        {
            RequireAvailable(applicationDirectory, RuntimePrerequisite.GlobalRoot());
        }

        public static void RequireAvailable(string applicationDirectory, VerifiedRelease release)
        {
            ValidateApp(applicationDirectory, release);
            RequireAvailable(applicationDirectory);
        }

        internal static void RequireAvailable(string applicationDirectory, string globalRoot)
        {
            Version required = RuntimePrerequisite.RequiredVersion(applicationDirectory);
            if (required == null) return; // Legacy self-contained packages remain supported.
            string bundled = Path.Combine(Path.GetFullPath(applicationDirectory), DirectoryName);
            UpdateSecurity.AssertNoLinks(bundled);
            // AppRelative wins over Global. A broken private host must not be
            // mistaken for a working global installation.
            if (Directory.Exists(bundled))
            {
                UpdateSecurity.AssertTreeNoLinks(bundled);
                if (RuntimePrerequisite.IsAvailable(bundled, required)) return;
                throw new RuntimeMissingException(RuntimeAvailability.IncompleteInstallation);
            }
            RuntimeAvailability availability = RuntimePrerequisite.Diagnose(globalRoot, required);
            if (availability != RuntimeAvailability.Available) throw new RuntimeMissingException(availability);
        }

        private static void VerifyConfigurations(string applicationDirectory, UpdateManifest manifest)
        {
            foreach (string name in new[] { "Zoo.Desktop.runtimeconfig.json", "Zoo.Agent.runtimeconfig.json" })
            {
                UpdateFile signed = Array.Find(manifest.Files, file => file != null && file.Path == name);
                string path = UpdateSecurity.SafePath(applicationDirectory, name);
                if (signed == null || !UpdateSecurity.Matches(path, signed)) throw new InvalidDataException("应用运行环境配置不符合签名清单。");
                RuntimeConfiguration configuration = UpdateSecurity.ReadJson<RuntimeConfiguration>(UpdateSecurity.ReadBounded(path, 65536));
                RuntimeOptions options = configuration == null ? null : configuration.Options;
                if (options == null || options.Framework == null || options.Frameworks != null || options.Included != null ||
                    options.RollForward != "LatestPatch" || options.Framework.Name != "Microsoft.NETCore.App" ||
                    options.Framework.Version != manifest.Runtime.MinimumVersion)
                    throw new InvalidDataException("应用运行环境配置与签名最低版本不一致。");
            }
        }

        public static void ValidateApp(string applicationDirectory, VerifiedRelease release)
        {
            if (release == null) throw new ArgumentNullException("release");
            UpdateManifest manifest = release.Manifest;
            Validate(manifest);
            if (manifest.Runtime == null) return;
            VerifyConfigurations(applicationDirectory, manifest);
            UpdateFile file = Array.Find(manifest.Files, entry => entry != null && entry.Path == "runtime-layout.json");
            string path = UpdateSecurity.SafePath(applicationDirectory, "runtime-layout.json");
            if (file == null || !UpdateSecurity.Matches(path, file)) throw new InvalidDataException("运行环境布局不符合签名清单。");
            UpdateRuntime layout = UpdateSecurity.ReadJson<UpdateRuntime>(UpdateSecurity.ReadBounded(path, 65536));
            if (layout == null || layout.MinimumVersion != manifest.Runtime.MinimumVersion || layout.BundledVersion != manifest.Runtime.BundledVersion)
                throw new InvalidDataException("运行环境布局与签名声明不一致。");
        }

        public static bool CleanupBundled(string applicationDirectory, VerifiedRelease release)
        {
            return CleanupBundled(applicationDirectory, release, RuntimePrerequisite.GlobalRoot());
        }

        internal static bool CleanupBundled(string applicationDirectory, VerifiedRelease release, string globalRoot)
        {
            if (release == null) throw new ArgumentNullException("release");
            UpdateManifest manifest = release.Manifest;
            if (!UseGlobal(manifest, globalRoot)) return false;
            string app = Path.GetFullPath(applicationDirectory), bundled = Path.Combine(app, DirectoryName);
            UpdateSecurity.AssertNoLinks(app);
            UpdateSecurity.AssertTreeNoLinks(bundled);
            ValidateApp(app, release);
            if (!Directory.Exists(bundled)) return false;
            Dictionary<string, UpdateFile> signed = new Dictionary<string, UpdateFile>(StringComparer.OrdinalIgnoreCase);
            HashSet<string> directories = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            directories.Add(bundled);
            foreach (UpdateFile file in manifest.Files)
            {
                if (!IsRuntimeFile(file)) continue;
                string path = UpdateSecurity.SafePath(app, file.Path);
                signed.Add(path, file);
                for (string directory = Path.GetDirectoryName(path); !String.Equals(directory, app, StringComparison.OrdinalIgnoreCase); directory = Path.GetDirectoryName(directory))
                    directories.Add(directory);
            }
            // Preflight the entire owned subtree before deleting anything.
            // An unknown file/directory or link preserves the whole subtree.
            string[] actualFiles = Directory.GetFiles(bundled, "*", SearchOption.AllDirectories);
            foreach (string path in actualFiles)
            {
                UpdateFile expected;
                if (!signed.TryGetValue(path, out expected) || !UpdateSecurity.Matches(path, expected))
                    throw new InvalidDataException("自带运行环境含有未知或不符合签名的文件，未清理。");
            }
            string[] actualDirectories = Directory.GetDirectories(bundled, "*", SearchOption.AllDirectories);
            foreach (string directory in actualDirectories)
                if (!directories.Contains(directory)) throw new InvalidDataException("自带运行环境含有未知目录，未清理。");
            // Never recursively delete. A new unexpected entry or a locked
            // file fails closed and can be retried after the processes exit.
            foreach (string path in actualFiles)
            {
                UpdateSecurity.AssertNoLinks(path);
                File.SetAttributes(path, File.GetAttributes(path) & ~FileAttributes.ReadOnly);
                File.Delete(path);
            }
            Array.Sort(actualDirectories, delegate(string left, string right) { return right.Length.CompareTo(left.Length); });
            foreach (string directory in actualDirectories) { UpdateSecurity.AssertNoLinks(directory); Directory.Delete(directory); }
            UpdateSecurity.AssertNoLinks(bundled);
            Directory.Delete(bundled);
            return true;
        }
    }
}
