using System.Diagnostics;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Win32.SafeHandles;

namespace Zoo.Desktop;

/// <summary>A prepared move never changes files. Execute only after Agent has stopped.</summary>
public sealed class DataDirectoryMigrationPlan
{
    internal DataDirectoryMigrationPlan(string root, string source, string target, byte[]? configuration)
    {
        ApplicationRoot = root; SourceDirectory = source; TargetDirectory = target;
        OriginalConfiguration = configuration;
    }

    public string ApplicationRoot { get; }
    public string SourceDirectory { get; }
    public string TargetDirectory { get; }
    public string ConfigurationPath => Path.Combine(ApplicationRoot, "Zoo.config.json");
    public string RecoveryPath => Path.Combine(ApplicationRoot, "Zoo.data-directory-recovery.json");
    public string RestartExecutable => Path.Combine(ApplicationRoot, "Zoo.exe");
    public string DesktopExecutable => Path.Combine(ApplicationRoot, "app", "Zoo.Desktop.exe");
    internal byte[]? OriginalConfiguration { get; }
}

/// <summary>A replacement may be running, so reverting to the old source is unsafe.</summary>
public sealed class DataDirectoryRestartUnconfirmedException(string message, Exception? innerException = null)
    : Exception(message, innerException) { }

/// <summary>
/// Keep the original data as a fallback, copy opaque credentials and SQLite sidecars,
/// and switch the small root configuration only after verifying the complete copy.
/// </summary>
public static class DataDirectoryMigration
{
    public const string RetirementFileName = Zoo.Agent.DataDirectoryRetirement.RetirementFileName;
    public const string RestartTokenArgument = "--data-directory-restart-token";
    public const string RestartTargetArgument = "--data-directory-restart-target";
    private static readonly StringComparer Paths = OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };
    private sealed record CopiedFile(string RelativePath, long Length, string Hash);
    private sealed record Inventory(string[] Directories, string[] Files);

    public static DataDirectoryMigrationPlan Prepare(string applicationDirectory, string sourceDirectory, string targetDirectory)
    {
        var app = CanonicalDirectory(applicationDirectory);
        var root = Directory.GetParent(app)?.FullName ?? throw new InvalidOperationException("无法确认应用主目录。");
        if (!Paths.Equals(Path.GetFileName(app), "app") || !File.Exists(Path.Combine(app, "deployment.json")) ||
            !File.Exists(Path.Combine(app, "Zoo.Desktop.exe")) || !File.Exists(Path.Combine(root, "Zoo.exe")))
            throw new InvalidOperationException("请从完整应用主目录的 Zoo.exe 打开伴侣后更改数据目录。");
        var source = CanonicalDirectory(sourceDirectory);
        var target = CanonicalDirectory(targetDirectory);
        var plan = new DataDirectoryMigrationPlan(root, source, target, ReadConfiguration(Path.Combine(root, "Zoo.config.json")));
        ValidateLocations(plan);
        ThrowIfRetired(source);
        var configured = ConfiguredDirectory(root, plan.OriginalConfiguration);
        if (!Paths.Equals(configured, source))
            throw new InvalidOperationException("当前运行目录与 Zoo.config.json 不一致。请从主目录的 Zoo.exe 重新打开伴侣后更改。");
        _ = ReadInventory(source);
        return plan;
    }

    /// <summary>
    /// Refuse old explicit command lines and overlays after a successful migration.
    /// A recovery that points the root config back to the source re-enables it.
    /// </summary>
    public static void ThrowIfRetired(string dataDirectory) => Zoo.Agent.DataDirectoryRetirement.ThrowIfRetired(dataDirectory);

    public static string RestartEventName(string token, string targetDirectory)
    {
        if (!Guid.TryParseExact(token, "N", out _)) throw new InvalidOperationException("数据目录重启校验参数无效。");
        var target = CanonicalDirectory(targetDirectory);
        if (OperatingSystem.IsWindows()) target = target.ToUpperInvariant();
        return "Local\\Zoo.DataDirectoryRestart." + token + "." + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(target)));
    }

    [SupportedOSPlatform("windows")]
    public static EventWaitHandle CreateRestartReadyEvent(string token, string targetDirectory)
    {
        using var identity = WindowsIdentity.GetCurrent();
        var user = identity.User ?? throw new UnauthorizedAccessException("无法确认当前 Windows 账户。");
        // An elevated token's default owner can be the administrators group.
        // Bind the handshake to the account SID, as we do for Agent IPC.
        var security = new EventWaitHandleSecurity();
        security.SetOwner(user);
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new EventWaitHandleAccessRule(user, EventWaitHandleRights.FullControl, AccessControlType.Allow));
        var ready = EventWaitHandleAcl.Create(false, EventResetMode.ManualReset,
            RestartEventName(token, targetDirectory), out var created, security);
        try
        {
            if (!created) throw new InvalidOperationException("重启确认信号已存在，请重新尝试更改数据目录。");
            // Workspace executables can inherit a low integrity label. Permit
            // that same account's replacement to acknowledge an elevated UI;
            // the protected SID-only DACL still excludes all other accounts.
            // EventWaitHandleSecurity drops mandatory-label ACEs, so apply only
            // this object's label through the native security API.
            var label = new RawSecurityDescriptor("S:(ML;;NW;;;LW)").SystemAcl!;
            var bytes = new byte[label.BinaryLength];
            label.GetBinaryForm(bytes, 0);
            var pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
            try
            {
                var error = SetSecurityInfo(ready.SafeWaitHandle, 6 /* SE_KERNEL_OBJECT */, 0x10 /* LABEL_SECURITY_INFORMATION */,
                    IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, pinned.AddrOfPinnedObject());
                if (error != 0) throw new Win32Exception((int)error, "无法设置重启确认信号的完整性权限。");
            }
            finally { pinned.Free(); }
            return ready;
        }
        catch { ready.Dispose(); throw; }
    }

    [DllImport("advapi32.dll", ExactSpelling = true)]
    private static extern uint SetSecurityInfo(SafeWaitHandle handle, uint objectType, uint securityInformation,
        IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);

    [SupportedOSPlatform("windows")]
    private static EventWaitHandle OpenRestartReadyEvent(string token, string targetDirectory, EventWaitHandleRights rights)
    {
        var ready = EventWaitHandleAcl.OpenExisting(RestartEventName(token, targetDirectory), rights | EventWaitHandleRights.ReadPermissions);
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            if (identity.User is null || !identity.User.Equals(ready.GetAccessControl().GetOwner(typeof(SecurityIdentifier))))
                throw new UnauthorizedAccessException("重启确认信号不属于当前 Windows 账户。");
            return ready;
        }
        catch { ready.Dispose(); throw; }
    }

    [SupportedOSPlatform("windows")]
    public static bool IsRestartReady(string token, string targetDirectory)
    {
        using var ready = OpenRestartReadyEvent(token, targetDirectory, EventWaitHandleRights.Synchronize);
        return ready.WaitOne(0);
    }

    /// <summary>Called when the replacement main window has actually opened.</summary>
    public static void SignalRestartReady(string[] arguments, string actualDataDirectory, Action<Exception>? reportFailure = null)
    {
        if (!OperatingSystem.IsWindows()) return;
        var token = AgentSession.ArgumentValue(arguments, RestartTokenArgument);
        var target = AgentSession.ArgumentValue(arguments, RestartTargetArgument);
        if (token is null || target is null || !Guid.TryParseExact(token, "N", out _)) return;
        try
        {
            if (!Paths.Equals(CanonicalDirectory(target), CanonicalDirectory(actualDataDirectory))) return;
            using var ready = OpenRestartReadyEvent(token, target, EventWaitHandleRights.Modify);
            ready.Set();
        }
        catch (WaitHandleCannotBeOpenedException error) { reportFailure?.Invoke(error); }
        catch (UnauthorizedAccessException error) { reportFailure?.Invoke(error); }
    }

    /// <summary>Zero exit proves launcher success; a window handshake proves the selected data path was opened.</summary>
    public static void ConfirmRestart(Func<TimeSpan, bool> waitForLauncherExit, Func<int> launcherExitCode,
        Func<TimeSpan, bool> waitForDesktopReady)
    {
        var timeout = TimeSpan.FromSeconds(30);
        var elapsed = Stopwatch.StartNew();
        bool exited;
        int code;
        bool ready;
        try
        {
            exited = waitForLauncherExit(timeout);
            if (!exited) throw new DataDirectoryRestartUnconfirmedException("启动器在 30 秒内尚未退出，新窗口可能仍在启动。");
            code = launcherExitCode();
            ready = waitForDesktopReady(TimeSpan.Zero);
            if (code == 0 && !ready)
                ready = waitForDesktopReady(TimeSpan.FromMilliseconds(Math.Max(0, (timeout - elapsed.Elapsed).TotalMilliseconds)));
        }
        catch (DataDirectoryRestartUnconfirmedException) { throw; }
        catch (Exception error) { throw new DataDirectoryRestartUnconfirmedException("无法确认新窗口的启动结果，新窗口可能已启动。", error); }
        if (code != 0)
        {
            if (ready) throw new DataDirectoryRestartUnconfirmedException($"启动器返回错误代码 {code}，但新窗口已经打开。");
            // The launcher returns nonzero only when recovery or child creation
            // failed. No child has been handed off in this branch.
            throw new InvalidOperationException($"启动器未能重新打开应用（错误代码 {code}），保留当前窗口并恢复原数据目录。");
        }
        if (!ready) throw new DataDirectoryRestartUnconfirmedException("启动器已退出，但 30 秒内尚未收到新窗口的就绪确认。");
    }

    public static void Execute(DataDirectoryMigrationPlan plan, Action restart)
    {
        ArgumentNullException.ThrowIfNull(restart);
        ValidateLocations(plan);
        VerifyConfigurationUnchanged(plan);
        ThrowIfRetired(plan.SourceDirectory);

        // This is the exact lock held by AgentHost. Holding it also stops a late
        // overlay launch from reopening a database while the copy is in progress.
        using var sourceLock = new FileStream(Path.Combine(plan.SourceDirectory, "agent.lock"), FileMode.OpenOrCreate,
            FileAccess.ReadWrite, FileShare.None);
        var stage = Path.Combine(Path.GetDirectoryName(plan.TargetDirectory)!, ".zoo-data-move-" + Guid.NewGuid().ToString("N"));
        var targetExisted = Directory.Exists(plan.TargetDirectory);
        var markerPath = Path.Combine(plan.SourceDirectory, RetirementFileName);
        var previousMarker = File.Exists(markerPath) ? File.ReadAllBytes(markerPath) : null;
        var marker = JsonSerializer.SerializeToUtf8Bytes(new { configurationPath = plan.ConfigurationPath,
            sourceDirectory = plan.SourceDirectory, targetDirectory = plan.TargetDirectory }, JsonOptions);
        var configObject = plan.OriginalConfiguration is null ? new JsonObject()
            : JsonNode.Parse(DecodeConfiguration(plan.OriginalConfiguration))?.AsObject() ?? throw new InvalidOperationException("根配置必须是 JSON 对象。");
        configObject["dataDirectory"] = plan.TargetDirectory;
        var newConfiguration = JsonSerializer.SerializeToUtf8Bytes(configObject, JsonOptions);
        var copied = new List<CopiedFile>();
        Inventory? inventory = null;
        var published = false;
        var configurationSwitched = false;
        var markerWritten = false;
        try
        {
            inventory = ReadInventory(plan.SourceDirectory);
            Directory.CreateDirectory(stage);
            foreach (var directory in inventory.Directories) Directory.CreateDirectory(Path.Combine(stage, directory));
            foreach (var relative in inventory.Files)
                copied.Add(CopyFile(plan.SourceDirectory, stage, relative));
            VerifyCopy(plan.SourceDirectory, stage, inventory, copied);

            // Recovery is bounded to one journal. It contains the exact previous
            // config bytes, including unknown properties and original formatting.
            AtomicWrite(plan.RecoveryPath, JsonSerializer.SerializeToUtf8Bytes(new
            {
                sourceDirectory = plan.SourceDirectory, targetDirectory = plan.TargetDirectory,
                configurationPath = plan.ConfigurationPath,
                originalConfigurationExisted = plan.OriginalConfiguration is not null,
                originalConfigurationBase64 = plan.OriginalConfiguration is null ? null : Convert.ToBase64String(plan.OriginalConfiguration),
                createdAtUtc = DateTimeOffset.UtcNow,
                recovery = "停止所有伴侣与采集后台后，可将原配置字节恢复到 configurationPath。sourceDirectory 保留了迁移前的全部数据。"
            }, JsonOptions));
            ValidateLocations(plan);
            VerifyConfigurationUnchanged(plan);
            if (Directory.Exists(plan.TargetDirectory)) Directory.Delete(plan.TargetDirectory, recursive: false);
            Directory.Move(stage, plan.TargetDirectory);
            published = true;
            VerifyCopy(plan.SourceDirectory, plan.TargetDirectory, inventory, copied);
            AtomicWrite(markerPath, marker);
            markerWritten = true;
            AtomicWrite(plan.ConfigurationPath, newConfiguration);
            configurationSwitched = true;
            // No writes follow a successful launch: a running replacement must
            // never observe its configuration being rolled back afterwards.
            restart();
        }
        catch (DataDirectoryRestartUnconfirmedException) when (configurationSwitched)
        {
            // A late child can still open the new directory. Keep the verified
            // target and retirement fence until the user has seen the notice.
            throw;
        }
        catch (Exception error)
        {
            Exception? recoveryError = null;
            try
            {
                if (configurationSwitched || SameFileBytes(plan.ConfigurationPath, newConfiguration))
                {
                    if (!SameFileBytes(plan.ConfigurationPath, newConfiguration))
                        throw new IOException("根配置已被其他程序更改，未覆盖该配置。");
                    if (plan.OriginalConfiguration is null) File.Delete(plan.ConfigurationPath);
                    else AtomicWrite(plan.ConfigurationPath, plan.OriginalConfiguration);
                }
                if (markerWritten || SameFileBytes(markerPath, marker))
                {
                    if (!SameFileBytes(markerPath, marker)) throw new IOException("原目录的迁移记录已被其他程序更改。");
                    if (previousMarker is null) File.Delete(markerPath);
                    else AtomicWrite(markerPath, previousMarker);
                }
            }
            catch (Exception restoreError) { recoveryError = restoreError; }
            TryDeleteStage(stage);
            if (published && recoveryError is null && inventory is not null)
            {
                try
                {
                    if (File.Exists(Path.Combine(plan.TargetDirectory, "agent.lock")) || File.Exists(Path.Combine(plan.TargetDirectory, RetirementFileName)))
                        throw new IOException("新目录已被使用，保留迁移副本供恢复。");
                    VerifyCopy(plan.SourceDirectory, plan.TargetDirectory, inventory, copied);
                    DeletePlainTree(plan.TargetDirectory);
                    if (targetExisted) Directory.CreateDirectory(plan.TargetDirectory);
                }
                catch { /* A changed destination is preserved, never overwritten or deleted. */ }
            }
            else if (targetExisted && !Directory.Exists(plan.TargetDirectory))
            {
                try { Directory.CreateDirectory(plan.TargetDirectory); } catch { }
            }
            var recovery = recoveryError is null ? "原配置与原数据已保留。" : $"原数据已保留；请依据 {plan.RecoveryPath} 恢复配置。{recoveryError.Message}";
            throw new InvalidOperationException($"数据目录未能更改：{error.Message} {recovery}", error);
        }
    }

    private static void ValidateLocations(DataDirectoryMigrationPlan plan)
    {
        NoReparsePoints(plan.ApplicationRoot);
        NoReparsePoints(plan.SourceDirectory);
        NoReparsePoints(plan.TargetDirectory);
        NoReparsePoints(plan.ConfigurationPath);
        NoReparsePoints(plan.RecoveryPath);
        NoReparsePoints(plan.RestartExecutable);
        NoReparsePoints(plan.DesktopExecutable);
        if (!Directory.Exists(plan.SourceDirectory)) throw new InvalidOperationException("原数据目录不存在，未更改配置。");
        if (Overlap(plan.SourceDirectory, plan.TargetDirectory)) throw new InvalidOperationException("新旧数据目录不能相同或互相包含。");
        if (Overlap(plan.ApplicationRoot, plan.TargetDirectory) || Contains(plan.SourceDirectory, plan.ApplicationRoot))
            throw new InvalidOperationException("请选择应用安装目录之外的数据目录，且不能把应用目录包含在数据目录中。");
        if (File.Exists(plan.TargetDirectory)) throw new InvalidOperationException("新数据路径是文件，请选择空文件夹。");
        if (Directory.Exists(plan.TargetDirectory) && Directory.EnumerateFileSystemEntries(plan.TargetDirectory).Any())
            throw new InvalidOperationException("新数据目录必须为空，现有文件不会被覆盖。");
        var parent = Path.GetDirectoryName(plan.TargetDirectory)!;
        if (!Directory.Exists(parent)) throw new InvalidOperationException("新数据目录的上级目录不存在，请先选择或创建文件夹。");
        if (!File.Exists(plan.RestartExecutable)) throw new InvalidOperationException("未找到应用主目录的 Zoo.exe，无法安全重启。");
        if (!File.Exists(plan.DesktopExecutable)) throw new InvalidOperationException("未找到 app 文件夹中的 Zoo.Desktop.exe，无法安全重启。");
    }

    private static string CanonicalDirectory(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || path.StartsWith("\\\\?\\", StringComparison.Ordinal) || path.StartsWith("\\\\.\\", StringComparison.Ordinal))
            throw new InvalidOperationException("请选择普通文件夹路径。");
        var full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        var root = Path.GetPathRoot(full)!;
        if (Paths.Equals(Path.TrimEndingDirectorySeparator(root), full)) throw new InvalidOperationException("不能把磁盘或网络共享根目录用作数据目录。");
        foreach (var part in full[root.Length..].Split([Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar], StringSplitOptions.RemoveEmptyEntries))
        {
            if (part.EndsWith(' ') || part.EndsWith('.') || (OperatingSystem.IsWindows() && part.Contains(':')))
                throw new InvalidOperationException("目录名称不能以空格、句点结尾，也不能使用设备路径。");
            if (OperatingSystem.IsWindows())
            {
                var name = part.Split('.')[0].ToUpperInvariant();
                if (name is "CON" or "PRN" or "AUX" or "NUL" ||
                    (name.Length == 4 && (name.StartsWith("COM", StringComparison.Ordinal) || name.StartsWith("LPT", StringComparison.Ordinal)) && name[3] is >= '1' and <= '9'))
                    throw new InvalidOperationException("不能使用 Windows 设备名称作为目录。");
            }
        }
        return full;
    }

    private static bool Contains(string parent, string child) => Paths.Equals(parent, child) || child.StartsWith(
        parent + Path.DirectorySeparatorChar, OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);
    private static bool Overlap(string first, string second) => Contains(first, second) || Contains(second, first);

    private static void NoReparsePoints(string path)
    {
        var current = Path.GetFullPath(path);
        while (!string.IsNullOrEmpty(current))
        {
            try
            {
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("迁移路径不能包含符号链接、目录联接或其他重解析点。");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
            current = Path.GetDirectoryName(current);
        }
    }

    private static byte[]? ReadConfiguration(string path)
    {
        NoReparsePoints(path);
        if (!File.Exists(path)) return null;
        var bytes = File.ReadAllBytes(path);
        using var document = JsonDocument.Parse(DecodeConfiguration(bytes));
        if (document.RootElement.ValueKind != JsonValueKind.Object) throw new InvalidOperationException("Zoo.config.json 必须是 JSON 对象，未更改配置。");
        return bytes;
    }

    private static string ConfiguredDirectory(string root, byte[]? bytes)
    {
        if (bytes is not null)
        {
            using var document = JsonDocument.Parse(DecodeConfiguration(bytes));
            if (document.RootElement.TryGetProperty("dataDirectory", out var value) && !string.IsNullOrWhiteSpace(value.GetString()))
                return CanonicalDirectory(Path.GetFullPath(value.GetString()!, root));
        }
        return CanonicalDirectory(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Agent"));
    }

    private static string DecodeConfiguration(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes, writable: false);
        using var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
        return reader.ReadToEnd();
    }

    private static void VerifyConfigurationUnchanged(DataDirectoryMigrationPlan plan)
    {
        var current = ReadConfiguration(plan.ConfigurationPath);
        if ((current is null) != (plan.OriginalConfiguration is null) || current is not null && !current.AsSpan().SequenceEqual(plan.OriginalConfiguration))
            throw new InvalidOperationException("Zoo.config.json 已被更改，请重新选择目录后重试。");
    }

    private static Inventory ReadInventory(string root)
    {
        NoReparsePoints(root);
        var directories = new List<string>();
        var files = new List<string>();
        var pending = new Stack<string>();
        pending.Push(root);
        while (pending.TryPop(out var directory))
        {
            foreach (var path in Directory.EnumerateFileSystemEntries(directory))
            {
                var attributes = File.GetAttributes(path);
                if ((attributes & FileAttributes.ReparsePoint) != 0) throw new InvalidOperationException("数据目录中包含重解析点，未迁移任何文件。");
                var relative = Path.GetRelativePath(root, path);
                if ((attributes & FileAttributes.Directory) != 0) { directories.Add(relative); pending.Push(path); }
                else if (!Paths.Equals(relative, "agent.lock") && !Paths.Equals(relative, RetirementFileName)) files.Add(relative);
            }
        }
        return new Inventory(directories.Order(Paths).ToArray(), files.Order(Paths).ToArray());
    }

    private static CopiedFile CopyFile(string source, string target, string relative)
    {
        var from = Path.Combine(source, relative);
        var to = Path.Combine(target, relative);
        NoReparsePoints(from); NoReparsePoints(to);
        using var input = new FileStream(from, FileMode.Open, FileAccess.Read, FileShare.Read, 131072, FileOptions.SequentialScan);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[131072];
        long length = 0;
        using (var output = new FileStream(to, FileMode.CreateNew, FileAccess.Write, FileShare.None, 131072, FileOptions.WriteThrough))
        {
            int read;
            while ((read = input.Read(buffer)) > 0) { output.Write(buffer, 0, read); hash.AppendData(buffer, 0, read); length += read; }
            output.Flush(flushToDisk: true);
        }
        File.SetLastWriteTimeUtc(to, File.GetLastWriteTimeUtc(from));
        return new CopiedFile(relative, length, Convert.ToHexString(hash.GetHashAndReset()));
    }

    private static void VerifyCopy(string source, string target, Inventory expected, List<CopiedFile> files)
    {
        foreach (var root in new[] { source, target })
        {
            var actual = ReadInventory(root);
            if (!expected.Directories.SequenceEqual(actual.Directories, Paths) || !expected.Files.SequenceEqual(actual.Files, Paths))
                throw new IOException("迁移期间目录内容发生变化，未切换到新目录。");
            foreach (var file in files)
            {
                var path = Path.Combine(root, file.RelativePath);
                using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
                if (stream.Length != file.Length || Convert.ToHexString(SHA256.HashData(stream)) != file.Hash)
                    throw new IOException("迁移文件校验失败，原文件已保留。");
            }
        }
    }

    private static bool SameFileBytes(string path, byte[] bytes) => File.Exists(path) && File.ReadAllBytes(path).AsSpan().SequenceEqual(bytes);

    private static void AtomicWrite(string path, byte[] bytes)
    {
        NoReparsePoints(path);
        var temporary = path + ".tmp-" + Guid.NewGuid().ToString("N");
        try
        {
            using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            { file.Write(bytes); file.Flush(flushToDisk: true); }
            NoReparsePoints(path);
            if (File.Exists(path)) File.Replace(temporary, path, destinationBackupFileName: null);
            else File.Move(temporary, path);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private static void TryDeleteStage(string stage)
    {
        try { if (Directory.Exists(stage)) DeletePlainTree(stage); } catch { }
    }

    private static void DeletePlainTree(string root)
    {
        NoReparsePoints(root);
        // Enumerate the entire tree first so deletion never follows a link.
        var inventory = ReadInventory(root);
        foreach (var file in inventory.Files) File.Delete(Path.Combine(root, file));
        foreach (var directory in inventory.Directories.OrderByDescending(value => value.Length)) Directory.Delete(Path.Combine(root, directory), recursive: false);
        Directory.Delete(root, recursive: false);
    }
}
