// Shared by the .NET Framework bootstrap and the Desktop.
// Keep this file compatible with the Windows Framework C# 5 compiler.
#if NET
// Nullable directives are not understood by the Framework C# 5 compiler even
// in excluded branches; suppress only this legacy shared file's annotations.
#pragma warning disable CS8600, CS8601, CS8602, CS8603, CS8604, CS8618, CS8625, SYSLIB0014, CA1416
#endif
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace Zoo.Update
{
    [DataContract] public sealed class UpdateKey
    {
        [DataMember(Name = "modulus", IsRequired = true)] public string Modulus;
        [DataMember(Name = "exponent", IsRequired = true)] public string Exponent;
    }
    [DataContract] public sealed class Deployment
    {
        [DataMember(Name = "serverUrl", IsRequired = true)] public string ServerUrl;
        [DataMember(Name = "updatePublicKey", IsRequired = true)] public UpdateKey PublicKey;
    }
    [DataContract] internal sealed class LocalConfiguration
    {
        [DataMember(Name = "dataDirectory")] public string DataDirectory;
    }
    [DataContract] public sealed class UpdateEnvelope
    {
        [DataMember(Name = "schemaVersion", IsRequired = true)] public int SchemaVersion;
        [DataMember(Name = "payload", IsRequired = true)] public string Payload;
        [DataMember(Name = "signature", IsRequired = true)] public string Signature;
    }
    [DataContract] public sealed class UpdateFile
    {
        [DataMember(Name = "path", IsRequired = true)] public string Path;
        [DataMember(Name = "bytes", IsRequired = true)] public long Bytes;
        [DataMember(Name = "sha256", IsRequired = true)] public string Sha256;
    }
    [DataContract] public sealed class UpdateManifest
    {
        [DataMember(Name = "schemaVersion", IsRequired = true)] public int SchemaVersion;
        [DataMember(Name = "product", IsRequired = true)] public string Product;
        [DataMember(Name = "rid", IsRequired = true)] public string Rid;
        [DataMember(Name = "channel", IsRequired = true)] public string Channel;
        [DataMember(Name = "version", IsRequired = true)] public string Version;
        [DataMember(Name = "build", IsRequired = true)] public long Build;
        [DataMember(Name = "releaseId", IsRequired = true)] public string ReleaseId;
        [DataMember(Name = "files", IsRequired = true)] public UpdateFile[] Files;
    }
    public sealed class VerifiedRelease
    {
        public UpdateManifest Manifest { get; private set; }
        public byte[] EnvelopeBytes { get; private set; }
        public long DownloadBytes { get; internal set; }
        internal VerifiedRelease(UpdateManifest manifest, byte[] envelope) { Manifest = manifest; EnvelopeBytes = envelope; }
    }
    public sealed class DownloadProgress
    {
        public string FileName;
        public long CompletedBytes;
        public long TotalBytes;
    }
    [DataContract] internal sealed class Transaction
    {
        [DataMember(Name = "state", IsRequired = true)] public string State;
        [DataMember(Name = "releaseId", IsRequired = true)] public string ReleaseId;
    }
    [DataContract] public sealed class UpdateResult
    {
        [DataMember(Name = "success")] public bool Success;
        [DataMember(Name = "message")] public string Message;
        [DataMember(Name = "utc")] public string Utc;
        [DataMember(Name = "stage", EmitDefaultValue = false)] public string Stage;
        [DataMember(Name = "errorCode", EmitDefaultValue = false)] public int ErrorCode;
        [DataMember(Name = "nativeError", EmitDefaultValue = false)] public int NativeError;
    }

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

        // The release apphosts use AppHostDotNetSearch=Global. Use that same
        // registered/default x64 location; PATH and per-user overrides cannot
        // make detection disagree with the apphost (or load an elevated host).
        public static string GlobalRoot()
        {
            // The native .NET host reads the 32-bit registry view even for x64.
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
                if (!File.Exists(path)) continue; // Legacy self-contained/test fixture.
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
                    if (Version.TryParse(Path.GetFileName(host), out version) && version.Major >= required.Major &&
                        IsX64Image(Path.Combine(host, "hostfxr.dll"))) hostAvailable = true;
                }
                if (!hostAvailable) return false;
                string shared = Path.Combine(root, "shared", "Microsoft.NETCore.App");
                if (!Directory.Exists(shared)) return false;
                foreach (string runtime in Directory.GetDirectories(shared))
                {
                    Version version;
                    if (!Version.TryParse(Path.GetFileName(runtime), out version) || version.Major != required.Major ||
                        version.Minor != required.Minor || version < required) continue;
                    if (IsX64Image(Path.Combine(runtime, "coreclr.dll")) && IsX64Image(Path.Combine(runtime, "hostpolicy.dll")) &&
                        File.Exists(Path.Combine(runtime, "System.Private.CoreLib.dll"))) return true;
                }
                return false;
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

    public static class UpdateSecurity
    {
        public const int MaxEnvelopeBytes = 4 * 1024 * 1024;
        public const int MaxPayloadBytes = 3 * 1024 * 1024;
        public const long MaxFileBytes = 512L * 1024 * 1024;
        public const long MaxTotalBytes = 2L * 1024 * 1024 * 1024;
        public const int MaxFiles = 4096;
        private static readonly UTF8Encoding StrictUtf8 = new UTF8Encoding(false, true);

        public static T ReadJson<T>(byte[] bytes)
        {
            // Reject invalid Unicode before the serializer can replace it.
            StrictUtf8.GetString(bytes);
            using (MemoryStream stream = new MemoryStream(bytes))
                return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(stream);
        }
        public static byte[] Json<T>(T value)
        {
            using (MemoryStream stream = new MemoryStream())
            {
                new DataContractJsonSerializer(typeof(T)).WriteObject(stream, value);
                return stream.ToArray();
            }
        }
        public static byte[] ReadBounded(string path, int maximum)
        {
            AssertNoLinks(path);
            using (FileStream input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (input.Length > maximum) throw new InvalidDataException("更新元数据超过大小限制。");
                return ReadBoundedStream(input, maximum, CancellationToken.None);
            }
        }
        internal static byte[] ReadBoundedStream(Stream stream, int maximum, CancellationToken token)
        {
            using (MemoryStream output = new MemoryStream())
            {
                byte[] buffer = new byte[32768];
                int count;
                while ((count = stream.Read(buffer, 0, buffer.Length)) != 0)
                {
                    token.ThrowIfCancellationRequested();
                    if (output.Length + count > maximum) throw new InvalidDataException("更新响应超过大小限制。");
                    output.Write(buffer, 0, count);
                }
                return output.ToArray();
            }
        }
        public static Uri ValidateSource(string value)
        {
            Uri uri;
            if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || !String.IsNullOrEmpty(uri.UserInfo) ||
                !String.IsNullOrEmpty(uri.Query) || !String.IsNullOrEmpty(uri.Fragment) ||
                (uri.AbsolutePath != "/" && uri.AbsolutePath != "") ||
                (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)))
                throw new InvalidDataException("更新源必须是部署中固定的 HTTPS 地址或本机回环 HTTP 地址。");
            return uri;
        }
        public static void ValidatePath(string path)
        {
            if (String.IsNullOrEmpty(path) || path.Length > 200 || path.IndexOf('\\') >= 0 || path.IndexOf(':') >= 0 ||
                path.StartsWith("/", StringComparison.Ordinal) || path.IndexOfAny(new[] { '<', '>', '"', '|', '?', '*' }) >= 0)
                throw new InvalidDataException("更新清单包含不安全的相对路径。");
            string[] segments = path.Split('/');
            foreach (string segment in segments)
            {
                if (segment.Length == 0 || segment.Length > 100 || segment == "." || segment == ".." ||
                    segment.EndsWith(".", StringComparison.Ordinal) || segment.EndsWith(" ", StringComparison.Ordinal))
                    throw new InvalidDataException("更新路径不是规范 Windows 路径。");
                foreach (char ch in segment)
                    if (Char.IsControl(ch) || ch == '\0') throw new InvalidDataException("更新路径包含控制字符。");
                string device = segment.Split('.')[0].TrimEnd(' ');
                if (Regex.IsMatch(device, "^(CON|PRN|AUX|NUL|CLOCK\\$|CONIN\\$|CONOUT\\$|COM[1-9¹²³]|LPT[1-9¹²³])$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
                    throw new InvalidDataException("更新路径包含 Windows 保留设备名。");
            }
            string first = segments[0];
            if (first.Equals("plugins", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("补丁不能包含已移除的游戏插件目录。");
            if (IsPreserved(first) || first.Equals("release-manifest.json", StringComparison.OrdinalIgnoreCase) ||
                first.Equals("update-installed.json", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("补丁不能覆盖部署、用户配置或更新元数据。");
        }
        internal static bool IsPreserved(string first)
        {
            return first.Equals("deployment.json", StringComparison.OrdinalIgnoreCase) || first.Equals("legacy", StringComparison.OrdinalIgnoreCase);
        }
        public static void AssertNoLinks(string path)
        {
            string current = Path.GetFullPath(path);
            while (!String.IsNullOrEmpty(current))
            {
                // GetAttributes also sees dangling junctions unlike File.Exists.
                try
                {
                    if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                        throw new InvalidDataException("更新目录不能包含链接或重解析点。");
                }
                catch (FileNotFoundException) { }
                catch (DirectoryNotFoundException) { }
                current = Path.GetDirectoryName(current);
            }
        }
        public static void AssertTreeNoLinks(string root)
        {
            AssertNoLinks(root);
            if (!Directory.Exists(root)) return;
            foreach (string child in Directory.GetFileSystemEntries(root))
            {
                AssertNoLinks(child);
                if (Directory.Exists(child)) AssertTreeNoLinks(child);
            }
        }
        public static string SafePath(string root, string relative)
        {
            ValidatePath(relative);
            string fullRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string full = Path.GetFullPath(Path.Combine(fullRoot, relative.Replace('/', Path.DirectorySeparatorChar)));
            if (!full.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("更新路径越过应用目录。");
            AssertNoLinks(full);
            return full;
        }
        public static VerifiedRelease VerifyEnvelope(byte[] envelopeBytes, UpdateKey key)
        {
            if (envelopeBytes == null || envelopeBytes.Length > MaxEnvelopeBytes) throw new InvalidDataException("更新清单过大。");
            UpdateEnvelope envelope = ReadJson<UpdateEnvelope>(envelopeBytes);
            if (envelope == null || envelope.SchemaVersion != 1 || envelope.Payload == null || envelope.Signature == null || key == null)
                throw new InvalidDataException("不支持的更新签名信封。");
            byte[] payload = Convert.FromBase64String(envelope.Payload);
            byte[] signature = Convert.FromBase64String(envelope.Signature);
            byte[] modulus = Convert.FromBase64String(key.Modulus);
            byte[] exponent = Convert.FromBase64String(key.Exponent);
            if (payload.Length > MaxPayloadBytes || modulus.Length < 256 || modulus.Length > 1024 ||
                signature.Length != modulus.Length || exponent.Length == 0 || exponent.Length > 8)
                throw new InvalidDataException("更新签名密钥或数据长度不符合要求。");
            // Framework's default provider can lack SHA256. PROV_RSA_AES (24)
            // supports it on the same Windows versions as the Desktop runtime.
            CspParameters parameters = new CspParameters(24);
            parameters.Flags = CspProviderFlags.CreateEphemeralKey;
            using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider(parameters))
            {
                rsa.PersistKeyInCsp = false;
                rsa.ImportParameters(new RSAParameters { Modulus = modulus, Exponent = exponent });
                if (!rsa.VerifyData(payload, CryptoConfig.MapNameToOID("SHA256"), signature))
                    throw new InvalidDataException("更新签名验证失败。");
            }
            UpdateManifest manifest = ReadJson<UpdateManifest>(payload);
            ValidateManifest(manifest);
            return new VerifiedRelease(manifest, (byte[])envelopeBytes.Clone());
        }
        private static void ValidateManifest(UpdateManifest manifest)
        {
            if (manifest == null || manifest.SchemaVersion != 1 || manifest.Product != "Zoo Companion" || manifest.Rid != "win-x64" ||
                manifest.Channel != "stable" || !Regex.IsMatch(manifest.Version ?? "", "^[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}$") ||
                manifest.Build <= 0 || manifest.Build > 253402300799999L || !Regex.IsMatch(manifest.ReleaseId ?? "", "^[a-f0-9]{32}$") ||
                manifest.Files == null || manifest.Files.Length == 0 || manifest.Files.Length > MaxFiles)
                throw new InvalidDataException("更新清单不适用于本伴侣或超过限制。");
            HashSet<string> paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            long total = 0;
            foreach (UpdateFile file in manifest.Files)
            {
                if (file == null) throw new InvalidDataException("更新清单包含空文件。");
                ValidatePath(file.Path);
                if (!paths.Add(file.Path) || file.Bytes < 0 || file.Bytes > MaxFileBytes ||
                    !Regex.IsMatch(file.Sha256 ?? "", "^[a-f0-9]{64}$")) throw new InvalidDataException("更新文件重复或校验字段无效。");
                total += file.Bytes;
                if (total > MaxTotalBytes) throw new InvalidDataException("更新总量超过限制。");
            }
            foreach (string path in paths)
            {
                int separator = path.IndexOf('/');
                while (separator >= 0)
                {
                    if (paths.Contains(path.Substring(0, separator))) throw new InvalidDataException("更新文件与目录路径冲突。");
                    separator = path.IndexOf('/', separator + 1);
                }
            }
            if (!paths.Contains("Zoo.Desktop.exe")) throw new InvalidDataException("更新清单缺少伴侣入口。");
        }
        public static bool Matches(string path, UpdateFile file)
        {
            AssertNoLinks(path);
            if (!File.Exists(path)) return false;
            using (FileStream input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (input.Length != file.Bytes) return false;
                using (SHA256 sha = SHA256.Create()) return Hex(sha.ComputeHash(input)) == file.Sha256;
            }
        }
        public static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }
        public static void RequireNewer(VerifiedRelease candidate, VerifiedRelease installed)
        {
            if (candidate.Manifest.Build <= installed.Manifest.Build || candidate.Manifest.ReleaseId == installed.Manifest.ReleaseId)
                throw new InvalidDataException("更新版本已安装或早于当前构建。");
        }
    }

    public sealed class UpdateEngine
    {
        public string Stage { get; private set; }
        public readonly string Root;
        public string App { get { return Path.Combine(Root, "app"); } }
        public string Work { get { return Path.Combine(Root, ".update"); } }
        public string Ready { get { return Path.Combine(Work, "ready"); } }
        public string ReadyApp { get { return Path.Combine(Ready, "app"); } }
        public string Previous { get { return Path.Combine(Work, "previous-app"); } }
        private string Journal { get { return Path.Combine(Work, "transaction.json"); } }
        public UpdateEngine(string root)
        {
            Root = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar);
            if (Root.Length <= 3 || Root == Path.GetPathRoot(Root)) throw new InvalidDataException("无效的伴侣安装目录。");
            UpdateSecurity.AssertNoLinks(Root);
        }
        public IDisposable Acquire()
        {
            UpdateSecurity.AssertNoLinks(Work);
            Directory.CreateDirectory(Work);
            string path = Path.Combine(Work, "install.lock");
            UpdateSecurity.AssertNoLinks(path);
            try { return new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException) { throw new IOException("另一个更新操作正在进行，请稍后重试。"); }
        }
        public Deployment LoadDeployment()
        {
            Deployment deployment = UpdateSecurity.ReadJson<Deployment>(UpdateSecurity.ReadBounded(Path.Combine(App, "deployment.json"), 65536));
            UpdateSecurity.ValidateSource(deployment.ServerUrl);
            if (deployment.PublicKey == null) throw new InvalidDataException("此安装包尚未配置更新公钥，请先安装完整新版。");
            return deployment;
        }
        public void ValidateDataLocation(string dataDirectory)
        {
            if (String.IsNullOrWhiteSpace(dataDirectory)) return;
            string absolute = Path.GetFullPath(Path.IsPathRooted(dataDirectory) ? dataDirectory : Path.Combine(Root, dataDirectory)).TrimEnd(Path.DirectorySeparatorChar);
            if (String.Equals(absolute, Root, StringComparison.OrdinalIgnoreCase) ||
                absolute.StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new IOException("本地数据目录位于应用安装目录内，无法安全更新；请先将数据迁移到安装目录之外并修改 Zoo.config.json。");
        }
        private void ValidateConfiguredDataLocation()
        {
            string path = Path.Combine(Root, "Zoo.config.json");
            if (File.Exists(path)) ValidateDataLocation(UpdateSecurity.ReadJson<LocalConfiguration>(UpdateSecurity.ReadBounded(path, 65536)).DataDirectory);
        }
        public VerifiedRelease Installed()
        {
            Deployment deployment = LoadDeployment();
            return UpdateSecurity.VerifyEnvelope(UpdateSecurity.ReadBounded(Path.Combine(App, "update-installed.json"), UpdateSecurity.MaxEnvelopeBytes), deployment.PublicKey);
        }
        public VerifiedRelease Prepared()
        {
            string metadata = Path.Combine(Ready, "update.json");
            if (!File.Exists(metadata)) return null;
            VerifiedRelease release = UpdateSecurity.VerifyEnvelope(UpdateSecurity.ReadBounded(metadata, UpdateSecurity.MaxEnvelopeBytes), LoadDeployment().PublicKey);
            UpdateSecurity.RequireNewer(release, Installed());
            return release;
        }
        public VerifiedRelease Check(CancellationToken token)
        {
            using (Acquire())
            {
                Deployment deployment = LoadDeployment();
                VerifiedRelease installed = Installed();
                byte[] envelope = Fetch(new Uri(UpdateSecurity.ValidateSource(deployment.ServerUrl), "/companion/v1/updates/windows-x64/stable"), UpdateSecurity.MaxEnvelopeBytes, token);
                VerifiedRelease release = UpdateSecurity.VerifyEnvelope(envelope, deployment.PublicKey);
                if (release.Manifest.Build <= installed.Manifest.Build || release.Manifest.ReleaseId == installed.Manifest.ReleaseId) return null;
                long missing = 0;
                foreach (UpdateFile file in release.Manifest.Files)
                {
                    token.ThrowIfCancellationRequested();
                    if (!UpdateSecurity.Matches(UpdateSecurity.SafePath(App, file.Path), file)) missing += file.Bytes;
                }
                release.DownloadBytes = missing;
                return release;
            }
        }
        public void Prepare(VerifiedRelease candidate, Action<DownloadProgress> progress, CancellationToken token)
        {
            using (Acquire())
            {
                if (File.Exists(Journal)) throw new IOException("上次安装需要由启动入口先恢复。");
                Deployment deployment = LoadDeployment();
                VerifiedRelease release = UpdateSecurity.VerifyEnvelope(candidate.EnvelopeBytes, deployment.PublicKey);
                UpdateSecurity.RequireNewer(release, Installed());
                UpdateSecurity.AssertTreeNoLinks(Ready);
                string pending = Path.Combine(Ready, "pending.json");
                bool reuse = false;
                if (File.Exists(pending))
                {
                    try { reuse = UpdateSecurity.VerifyEnvelope(UpdateSecurity.ReadBounded(pending, UpdateSecurity.MaxEnvelopeBytes), deployment.PublicKey).Manifest.ReleaseId == release.Manifest.ReleaseId; }
                    catch (Exception) { reuse = false; }
                }
                if (!reuse) DeleteOwnedDirectory(Ready);
                Directory.CreateDirectory(ReadyApp);
                // An interrupted install may have copied preserved data before
                // its first journal write; rebuild those only during installation.
                // Also discard obsolete plugin copies left by older updaters.
                foreach (string reserved in new[] { "plugins", "legacy" }) DeleteOwnedDirectory(Path.Combine(ReadyApp, reserved));
                DeleteOwnedFile(Path.Combine(ReadyApp, "deployment.json"));
                DeleteOwnedFile(Path.Combine(ReadyApp, "update-installed.json"));
                DeleteOwnedFile(Path.Combine(Ready, "update.json"));
                AtomicWrite(pending, release.EnvelopeBytes);
                long total = 0;
                foreach (UpdateFile file in release.Manifest.Files) total += file.Bytes;
                // One complete staging tree, no archive/unbounded global blob cache.
                long needed = total + 16 * 1024 * 1024;
                DriveInfo drive = new DriveInfo(Path.GetPathRoot(Root));
                if (drive.AvailableFreeSpace < needed) throw new IOException("磁盘剩余空间不足以准备完整更新。");
                long done = 0;
                try
                {
                    foreach (UpdateFile file in release.Manifest.Files)
                    {
                        token.ThrowIfCancellationRequested();
                        string target = UpdateSecurity.SafePath(ReadyApp, file.Path);
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        if (!UpdateSecurity.Matches(target, file))
                        {
                            DeleteOwnedFile(target);
                            string source = UpdateSecurity.SafePath(App, file.Path);
                            if (UpdateSecurity.Matches(source, file))
                            {
                                File.Copy(source, target, false);
                                if (!UpdateSecurity.Matches(target, file)) throw new InvalidDataException("复用文件校验失败，请重试。");
                            }
                            else DownloadFile(new Uri(UpdateSecurity.ValidateSource(deployment.ServerUrl), "/companion/v1/updates/blobs/" + file.Sha256), target, file, done, total, progress, token);
                        }
                        done += file.Bytes;
                        if (progress != null) progress(new DownloadProgress { FileName = file.Path, CompletedBytes = done, TotalBytes = total });
                    }
                    VerifyTree(ReadyApp, release, false);
                    token.ThrowIfCancellationRequested();
                    AtomicWrite(Path.Combine(Ready, "update.json"), release.EnvelopeBytes);
                }
                finally
                {
                    // Completed, verified files are reused on retry; only a single
                    // in-flight .part file is ever created, and always removed.
                    foreach (string part in Directory.GetFiles(Ready, "*.part", SearchOption.TopDirectoryOnly)) DeleteOwnedFile(part);
                }
            }
        }
        private static HttpWebRequest Request(Uri uri)
        {
            UpdateSecurity.ValidateSource(new Uri(uri.GetLeftPart(UriPartial.Authority)).AbsoluteUri);
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(uri);
            request.Method = "GET";
            request.AllowAutoRedirect = false;
            request.AutomaticDecompression = DecompressionMethods.None;
            request.Timeout = 30000;
            request.ReadWriteTimeout = 30000;
            request.UseDefaultCredentials = false;
            request.Proxy = null;
            return request;
        }
        private static byte[] Fetch(Uri uri, int maximum, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
#if NET
            // The desktop runtime must cancel both response headers and body
            // reads. HttpWebRequest's synchronous Abort path can wait for its
            // 30-second socket timeout on a silent peer in modern .NET.
            UpdateSecurity.ValidateSource(new Uri(uri.GetLeftPart(UriPartial.Authority)).AbsoluteUri);
            using (System.Net.Http.HttpClientHandler handler = new System.Net.Http.HttpClientHandler())
            {
                handler.AllowAutoRedirect = false;
                handler.AutomaticDecompression = DecompressionMethods.None;
                handler.UseDefaultCredentials = false;
                handler.UseProxy = false;
                handler.MaxResponseHeadersLength = 64;
                using (System.Net.Http.HttpClient client = new System.Net.Http.HttpClient(handler))
                {
                    client.Timeout = TimeSpan.FromSeconds(30);
                    try
                    {
                        using (System.Net.Http.HttpRequestMessage request = new System.Net.Http.HttpRequestMessage(System.Net.Http.HttpMethod.Get, uri))
                        using (System.Net.Http.HttpResponseMessage response = client.SendAsync(request,
                            System.Net.Http.HttpCompletionOption.ResponseHeadersRead, token).GetAwaiter().GetResult())
                        {
                            if (response.StatusCode != HttpStatusCode.OK || response.Content.Headers.ContentLength > maximum)
                                throw new InvalidDataException("更新服务返回无效响应。");
                            using (Stream input = response.Content.ReadAsStream(token))
                            using (MemoryStream output = new MemoryStream())
                            {
                                byte[] buffer = new byte[16384]; int count;
                                while ((count = input.ReadAsync(buffer, 0, buffer.Length, token).GetAwaiter().GetResult()) > 0)
                                {
                                    if (output.Length + count > maximum) throw new InvalidDataException("更新服务返回无效响应。");
                                    output.Write(buffer, 0, count);
                                }
                                return output.ToArray();
                            }
                        }
                    }
                    catch (System.Net.Http.HttpRequestException) { token.ThrowIfCancellationRequested(); throw new IOException("无法连接更新服务，请稍后重试。"); }
                }
            }
#else
            HttpWebRequest request = Request(uri);
            using (token.Register(delegate { request.Abort(); }))
            {
                try
                {
                    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                    {
                        if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > maximum) throw new InvalidDataException("更新服务返回无效响应。");
                        using (Stream input = response.GetResponseStream()) return UpdateSecurity.ReadBoundedStream(input, maximum, token);
                    }
                }
                catch (WebException) { token.ThrowIfCancellationRequested(); throw new IOException("无法连接更新服务，请稍后重试。"); }
            }
#endif
        }
        private void DownloadFile(Uri uri, string target, UpdateFile file, long prior, long total, Action<DownloadProgress> progress, CancellationToken token)
        {
            string partial = Path.Combine(Ready, "download.part");
            DeleteOwnedFile(partial);
            HttpWebRequest request = Request(uri);
            try
            {
                using (token.Register(delegate { request.Abort(); }))
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    if (response.StatusCode != HttpStatusCode.OK || (response.ContentLength >= 0 && response.ContentLength != file.Bytes))
                        throw new InvalidDataException("下载文件长度与签名清单不符。");
                    using (Stream input = response.GetResponseStream())
                    using (FileStream output = new FileStream(partial, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        byte[] buffer = new byte[65536];
                        long received = 0;
                        int count;
                        while ((count = input.Read(buffer, 0, buffer.Length)) != 0)
                        {
                            token.ThrowIfCancellationRequested();
                            received += count;
                            if (received > file.Bytes) throw new InvalidDataException("下载文件超出签名清单长度。");
                            output.Write(buffer, 0, count);
                            if (progress != null) progress(new DownloadProgress { FileName = file.Path, CompletedBytes = prior + received, TotalBytes = total });
                        }
                        if (received != file.Bytes) throw new InvalidDataException("更新文件下载不完整。");
                        output.Flush(true);
                    }
                }
                if (!UpdateSecurity.Matches(partial, file)) throw new InvalidDataException("下载文件 SHA256 校验失败。");
                token.ThrowIfCancellationRequested();
                UpdateSecurity.AssertNoLinks(target);
                File.Move(partial, target);
            }
            catch (WebException) { token.ThrowIfCancellationRequested(); throw new IOException("更新下载中断，请重试。"); }
            finally { DeleteOwnedFile(partial); }
        }
        public void VerifyTree(string tree, VerifiedRelease release, bool withPreserved)
        {
            UpdateSecurity.AssertTreeNoLinks(tree);
            HashSet<string> expected = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (UpdateFile file in release.Manifest.Files)
            {
                expected.Add(file.Path);
                if (!UpdateSecurity.Matches(UpdateSecurity.SafePath(tree, file.Path), file)) throw new InvalidDataException("待安装文件不符合签名清单：" + file.Path);
            }
            foreach (string path in Directory.GetFiles(tree, "*", SearchOption.AllDirectories))
            {
                string relative = path.Substring(tree.TrimEnd(Path.DirectorySeparatorChar).Length + 1).Replace('\\', '/');
                if (expected.Contains(relative)) continue;
                string first = relative.Split('/')[0];
                if (withPreserved && (UpdateSecurity.IsPreserved(first) || relative == "update-installed.json")) continue;
                throw new InvalidDataException("准备目录含有未签名文件。");
            }
        }
        public void WaitForDesktopExit(int pid, long startTicks, int timeoutMilliseconds)
        {
            if (pid <= 0 || startTicks <= 0) throw new InvalidDataException("无效的原进程标识。");
            Stage = "waiting-desktop-exit";
            // Pin one kernel process object. MainModule reads remote module
            // memory and throws ERROR_PARTIAL_COPY while a Desktop exits.
            // Limited-information queries still work on an exited process and
            // retaining this handle also prevents PID reuse during validation.
            Stopwatch elapsed = Stopwatch.StartNew();
            IntPtr process;
            while ((process = OpenProcess(0x00100000 | 0x1000, false, pid)) == IntPtr.Zero)
            {
                int error = Marshal.GetLastWin32Error();
                if (error == 87) return; // This process no longer exists.
                // Windows can temporarily deny all new process handles while
                // the final thread exits. Never treat access denied as proof of
                // exit: retry until the PID disappears or a handle is obtained.
                if (error == 5 && elapsed.ElapsedMilliseconds < timeoutMilliseconds)
                {
                    Thread.Sleep((int)Math.Min(25, Math.Max(1, timeoutMilliseconds - elapsed.ElapsedMilliseconds)));
                    continue;
                }
                throw new Win32Exception(error);
            }
            try
            {
                Stage = "waiting-desktop-identity";
                long created, exited, kernel, user;
                if (!GetProcessTimes(process, out created, out exited, out kernel, out user)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (DateTime.FromFileTimeUtc(created).Ticks != startTicks) return;
                if (WaitForSingleObject(process, 0) == 0) return;
                Stage = "waiting-desktop-image";
                StringBuilder image = new StringBuilder(32768);
                int size = image.Capacity;
                while (!QueryFullProcessImageName(process, 0, image, ref size))
                {
                    int error = Marshal.GetLastWin32Error();
                    // During termination the handle remains unsignalled for a
                    // few scheduler ticks after image queries become denied.
                    // Wait on that same object; never infer exit from the error.
                    uint state = WaitForSingleObject(process, (uint)Math.Min(25, Math.Max(0, timeoutMilliseconds - elapsed.ElapsedMilliseconds)));
                    if (state == 0) return;
                    if (state == 258 && (error == 5 || error == 299) && elapsed.ElapsedMilliseconds < timeoutMilliseconds)
                    { size = image.Capacity; continue; }
                    throw new Win32Exception(error);
                }
                if (!String.Equals(Path.GetFullPath(image.ToString()), Path.Combine(App, "Zoo.Desktop.exe"), StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("退出等待目标不是此安装的伴侣程序。");
                Stage = "waiting-desktop-exit";
                uint wait = WaitForSingleObject(process, (uint)Math.Max(0, timeoutMilliseconds - elapsed.ElapsedMilliseconds));
                if (wait == 258) throw new IOException("伴侣尚未退出，更新已保留，请退出后重试。");
                if (wait != 0) throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            finally { CloseHandle(process); }
        }
        [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder image, ref int size);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
        [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);

        public string StageInstaller()
        {
            using (Acquire())
            {
                VerifiedRelease installed = Installed();
                UpdateFile worker = Array.Find(installed.Manifest.Files, file => file.Path == "Zoo.Update.exe");
                if (worker == null) throw new InvalidDataException("此安装缺少签名更新器，请通过完整安装包修复。");
                string source = Path.Combine(App, "Zoo.Update.exe");
                if (!UpdateSecurity.Matches(source, worker)) throw new InvalidDataException("更新器不符合已安装版本的签名清单。");
                string staged = Path.Combine(Work, "Zoo.Update.exe");
                if (!UpdateSecurity.Matches(staged, worker))
                {
                    DeleteOwnedFile(staged);
                    File.Copy(source, staged, false);
                }
                if (!UpdateSecurity.Matches(staged, worker)) throw new InvalidDataException("更新器复制校验失败。");
                return staged;
            }
        }
        public void ApplyAndLaunch()
        {
            using (Acquire())
            {
                Stage = "validating-installation";
                ValidateConfiguredDataLocation();
                RecoverLocked();
                VerifiedRelease installed = Installed();
                VerifiedRelease release = Prepared();
                if (release == null) throw new IOException("没有已完成下载的更新。");
                UpdateSecurity.RequireNewer(release, installed);
                // A crash before the first transaction write can leave locally
                // copied preserved files in staging. Rebuild them only from the
                // current trusted app; never accept staging as a trust source.
                // Obsolete plugins are discarded and never copied into the new app.
                UpdateSecurity.AssertTreeNoLinks(ReadyApp);
                foreach (string reserved in new[] { "plugins", "legacy" }) DeleteOwnedDirectory(Path.Combine(ReadyApp, reserved));
                DeleteOwnedFile(Path.Combine(ReadyApp, "deployment.json"));
                DeleteOwnedFile(Path.Combine(ReadyApp, "update-installed.json"));
                VerifyTree(ReadyApp, release, false);
                // Check before moving either app directory. Runtime installation
                // is a separate user action and must never leave a half-update.
                Stage = "checking-runtime";
                RuntimePrerequisite.RequireAvailable(ReadyApp);
                UpdateSecurity.AssertTreeNoLinks(App);
                Stage = "waiting-files-unlocked";
                WaitUntilUnlocked(App, 15000);
                DeleteOwnedDirectory(Previous);
                CopyPreserved();
                AtomicWrite(Path.Combine(ReadyApp, "update-installed.json"), release.EnvelopeBytes);
                VerifyTree(ReadyApp, release, true);
                // The trusted deployment bytes were copied from the current app,
                // never accepted from the download or installer arguments.
                WriteTransaction("prepared", release.Manifest.ReleaseId);
                bool committed = false;
                try
                {
                    Stage = "switching-application";
                    Directory.Move(App, Previous);
                    WriteTransaction("old-moved", release.Manifest.ReleaseId);
                    Directory.Move(ReadyApp, App);
                    WriteTransaction("new-moved", release.Manifest.ReleaseId);
                    Stage = "starting-updated-application";
                    LaunchAndObserve();
                    Stage = "committing-installation";
                    WriteTransaction("committed", release.Manifest.ReleaseId);
                    committed = true;
                    WriteResult(true, "已安装版本 " + release.Manifest.Version + "。上一个应用目录保留用于恢复。");
                    DeleteOwnedFile(Journal);
                    DeleteOwnedDirectory(Ready);
                }
                catch (Exception)
                {
                    if (!committed)
                    {
                        RecoverLocked();
                        WriteResult(false, "更新启动或替换失败，已恢复原版本；可以重新下载后重试。");
                    }
                    throw;
                }
            }
        }
        private void LaunchAndObserve()
        {
            using (Process process = Process.Start(new ProcessStartInfo {
                FileName = Path.Combine(App, "Zoo.Desktop.exe"), WorkingDirectory = App, UseShellExecute = false }))
            {
                if (process == null) throw new IOException("无法启动更新后的伴侣。");
                if (process.WaitForExit(2000)) throw new IOException("更新后的伴侣在启动检查期间退出。");
            }
        }
        private void CopyPreserved()
        {
            long bytes = 0;
            int files = 0;
            foreach (string name in new[] { "deployment.json", "legacy" })
            {
                string source = Path.Combine(App, name);
                if (File.Exists(source)) CopyPreservedFile(source, Path.Combine(ReadyApp, name), ref bytes, ref files);
                else if (Directory.Exists(source))
                {
                    Directory.CreateDirectory(Path.Combine(ReadyApp, name));
                    foreach (string file in Directory.GetFiles(source, "*", SearchOption.AllDirectories))
                    {
                        string suffix = file.Substring(App.Length + 1);
                        CopyPreservedFile(file, Path.Combine(ReadyApp, suffix), ref bytes, ref files);
                    }
                }
            }
        }
        private static void CopyPreservedFile(string source, string target, ref long bytes, ref int files)
        {
            UpdateSecurity.AssertNoLinks(source);
            UpdateSecurity.AssertNoLinks(target);
            bytes += new FileInfo(source).Length;
            files++;
            if (bytes > UpdateSecurity.MaxTotalBytes || files > UpdateSecurity.MaxFiles) throw new IOException("保留的配置或旧数据超过更新空间限制，请使用完整安装包。");
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            File.Copy(source, target, false);
        }
        private static void CheckUnlocked(string directory)
        {
            foreach (string file in Directory.GetFiles(directory, "*", SearchOption.AllDirectories))
            {
                try { using (FileStream stream = new FileStream(file, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } }
                catch (IOException) { throw new IOException("应用文件正在使用，更新未安装；请退出伴侣后重试。"); }
            }
        }
        private static void WaitUntilUnlocked(string directory, int milliseconds)
        {
            Stopwatch watch = Stopwatch.StartNew();
            while (true)
            {
                try { CheckUnlocked(directory); return; }
                catch (IOException)
                {
                    if (watch.ElapsedMilliseconds >= milliseconds) throw;
                    Thread.Sleep(250);
                }
            }
        }
        public void Recover()
        {
            using (Acquire()) RecoverLocked();
        }
        private void RecoverLocked()
        {
            if (!File.Exists(Journal)) return;
            ValidateConfiguredDataLocation();
            Transaction transaction = UpdateSecurity.ReadJson<Transaction>(UpdateSecurity.ReadBounded(Journal, 16384));
            if (transaction == null || !Regex.IsMatch(transaction.ReleaseId ?? "", "^[a-f0-9]{32}$") ||
                (transaction.State != "prepared" && transaction.State != "old-moved" && transaction.State != "new-moved" && transaction.State != "committed"))
                throw new InvalidDataException("上次更新事务记录无效，未改变任何应用文件。");
            UpdateSecurity.AssertTreeNoLinks(App);
            UpdateSecurity.AssertTreeNoLinks(Previous);
            UpdateSecurity.AssertTreeNoLinks(Ready);
            if (transaction.State == "committed" && Directory.Exists(App))
            {
                // A crash after the durable commit must never roll back a release
                // that already passed startup. Validate its installed metadata.
                if (Installed().Manifest.ReleaseId != transaction.ReleaseId) throw new InvalidDataException("已提交安装与事务版本不符。");
                DeleteOwnedFile(Journal);
                DeleteOwnedDirectory(Ready);
                return;
            }
            if (Directory.Exists(Previous))
            {
                if (Directory.Exists(App))
                {
                    CheckUnlocked(App);
                    DeleteOwnedDirectory(ReadyApp);
                    Directory.CreateDirectory(Ready);
                    Directory.Move(App, ReadyApp);
                }
                Directory.Move(Previous, App);
                // Failed candidate is never considered ready; preparation verifies
                // or replaces it on retry. Keep only one candidate, bounded by the
                // signed manifest plus bounded preserved contents.
                DeleteOwnedDirectory(Ready);
                WriteResult(false, "已恢复上次更新前的应用版本。");
            }
            else if (!Directory.Exists(App)) throw new IOException("更新恢复缺少原应用目录，请使用完整安装包恢复。");
            DeleteOwnedFile(Journal);
        }
        private void WriteTransaction(string state, string release)
        {
            AtomicWrite(Journal, UpdateSecurity.Json(new Transaction { State = state, ReleaseId = release }));
        }
        public void WriteResult(bool success, string message)
        {
            // Messages are deliberately fixed text, never raw network bodies,
            // command lines, deployment secrets, or exception stack traces.
            if (message.Length > 2000) message = message.Substring(0, 2000);
            AtomicWrite(Path.Combine(Work, "result.json"), UpdateSecurity.Json(new UpdateResult { Success = success, Message = message, Utc = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) }));
        }
        public string RecordFailure(Exception error)
        {
            string phase = Stage ?? "starting-updater";
            string message = phase.StartsWith("waiting-desktop-", StringComparison.Ordinal) ? "等待旧版退出时失败，更新文件已保留。"
                : phase == "waiting-files-unlocked" ? "程序文件仍被占用，更新文件已保留。"
                : phase == "starting-updated-application" ? "新版启动失败，已尝试恢复原版。"
                : "更新未完成，原应用或已下载更新已保留。";
            Win32Exception native = error as Win32Exception;
            AtomicWrite(Path.Combine(Work, "result.json"), UpdateSecurity.Json(new UpdateResult {
                Success = false, Message = message, Utc = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
                Stage = phase, ErrorCode = error.HResult, NativeError = native == null ? 0 : native.NativeErrorCode }));
            return message + "\n阶段：" + phase + "\n错误代码：" + error.HResult +
                (native == null ? "" : " / Windows " + native.NativeErrorCode);
        }
        public UpdateResult LastResult()
        {
            string path = Path.Combine(Work, "result.json");
            return File.Exists(path) ? UpdateSecurity.ReadJson<UpdateResult>(UpdateSecurity.ReadBounded(path, 16384)) : null;
        }
        private void AtomicWrite(string path, byte[] bytes)
        {
            AssertOwned(path);
            UpdateSecurity.AssertNoLinks(path);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            string temporary = path + ".tmp";
            DeleteOwnedFile(temporary);
            using (FileStream output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            { output.Write(bytes, 0, bytes.Length); output.Flush(true); }
            if (File.Exists(path)) File.Replace(temporary, path, null);
            else File.Move(temporary, path);
        }
        private void AssertOwned(string path)
        {
            string full = Path.GetFullPath(path);
            if (!full.StartsWith(Work + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("更新工作路径越界。");
        }
        private void DeleteOwnedFile(string path)
        {
            AssertOwned(path);
            UpdateSecurity.AssertNoLinks(path);
            if (File.Exists(path)) File.Delete(path);
        }
        private void DeleteOwnedDirectory(string path)
        {
            AssertOwned(path);
            UpdateSecurity.AssertTreeNoLinks(path);
            if (Directory.Exists(path)) Directory.Delete(path, true);
        }
    }
}
