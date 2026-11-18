using System.Diagnostics;
using Zoo.Update;

namespace Zoo.Platform.Windows;

/// <summary>
/// Windows 安装布局：顶层 Zoo.exe，app/ 下是各程序与签名清单。下载、校验由
/// UpdateEngine 完成，替换文件交给独立的更新器 Zoo.Update.exe。
/// </summary>
public sealed class WindowsCompanionUpdater : ICompanionUpdater
{
    private readonly UpdateEngine engine;
    private readonly Func<CancellationToken, Task<string>>? downloadAccess;
    private readonly string actualDataDirectory;
    // Without an installed manifest the running program's own version applies.
    public string CurrentVersion { get; private set; } =
        (System.Reflection.Assembly.GetEntryAssembly() ?? typeof(WindowsCompanionUpdater).Assembly)
            .GetName().Version?.ToString(3) ?? "0.1.3";
    public long CurrentBuild { get; private set; }
    public string? ReadyVersion { get; private set; }
    public bool IsAvailable { get; private set; }
    public string? AvailabilityError { get; private set; }

    public WindowsCompanionUpdater(string applicationDirectory, string? dataDirectory = null,
        Func<CancellationToken, Task<string>>? downloadAccess = null)
    {
        this.downloadAccess = downloadAccess;
        actualDataDirectory = dataDirectory ?? "";
        string app = Path.GetFullPath(applicationDirectory).TrimEnd(Path.DirectorySeparatorChar);
        engine = new UpdateEngine(Path.GetDirectoryName(app) ?? throw new IOException("无法识别应用安装目录。"));
        try
        {
            engine.ValidateDataLocation(actualDataDirectory);
            // The installer holds its lock during the new process's startup
            // observation. These are read-only, atomically installed metadata;
            // taking that same lock here would disable updates after every upgrade.
            var installed = engine.Installed();
            CurrentVersion = installed.Manifest.Version;
            CurrentBuild = installed.Manifest.Build;
            IsAvailable = File.Exists(Path.Combine(engine.Root, "Zoo.exe"));
            if (!IsAvailable) AvailabilityError = "请通过完整安装包中的 Zoo.exe 启动伴侣。";
            try { ReadyVersion = engine.Prepared()?.Manifest.Version; }
            catch (Exception) { ReadyVersion = null; }
        }
        catch (Exception error)
        {
            AvailabilityError = "此安装暂不能安全更新：" + error.Message;
        }
    }

    public async Task RefreshLauncherAsync(CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        // The Agent's actual --data-dir may override an empty root config.
        // Never turn a local-data safety refusal into availability merely by
        // repairing the root launcher. Validate before touching any root file.
        engine.ValidateDataLocation(actualDataDirectory);
        // Unpackaged development builds have no installed signed payload.
        // Historical signed releases without a launcher remain a verified no-op.
        if (!File.Exists(Path.Combine(engine.App, "update-installed.json")) &&
            !File.Exists(Path.Combine(engine.App, "Zoo.Launcher.exe"))) return;
        var watch = Stopwatch.StartNew();
        var retryWindow = TimeSpan.FromSeconds(8);
        while (true)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                await Task.Run(engine.RefreshInstalledLauncher, cancellationToken).ConfigureAwait(false);
                IsAvailable = File.Exists(Path.Combine(engine.Root, "Zoo.exe"));
                if (IsAvailable) AvailabilityError = null;
                return;
            }
            catch (IOException error) when (IsSharingViolation(error) && watch.Elapsed < retryWindow)
            {
                // Only OS sharing/lock conflicts can clear without changing the
                // trusted payload. Invalid signatures, paths and hashes fail once.
                var remaining = retryWindow - watch.Elapsed;
                if (remaining <= TimeSpan.Zero) throw;
                var pause = remaining < TimeSpan.FromMilliseconds(200) ? remaining : TimeSpan.FromMilliseconds(200);
                await Task.Delay(pause, cancellationToken).ConfigureAwait(false);
            }
        }
    }

    private static bool IsSharingViolation(IOException error)
    {
        for (Exception? current = error; current is not null; current = current.InnerException)
        {
            var code = current.HResult & 0xffff;
            if (current is IOException && (code == 32 || code == 33)) return true;
        }
        return false;
    }

    private async Task<string> ReadDownloadAccessAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        try
        {
            // Some Agent IPC providers cannot cancel their in-flight request.
            // Bound our wait as well, so cancellation always releases the update
            // lock and a late read-only ticket response cannot resume a download.
            return await downloadAccess!(cancellationToken)
                .WaitAsync(TimeSpan.FromSeconds(30), cancellationToken).ConfigureAwait(false);
        }
        catch (TimeoutException error)
        {
            cancellationToken.ThrowIfCancellationRequested();
            throw new IOException("获取更新下载授权超时。请检查采集后台和网络连接后重试。", error);
        }
    }

    public async Task<CompanionRelease?> CheckAsync(CancellationToken cancellationToken = default)
    {
        if (!IsAvailable) throw new InvalidOperationException(AvailabilityError);
        if (downloadAccess is null) throw new InvalidOperationException("请先登录网站账户，再检查伴侣更新。");
        engine.DownloadAccessProvider = () => ReadDownloadAccessAsync(cancellationToken).GetAwaiter().GetResult();
        VerifiedRelease? release;
        try { release = await Task.Run(() => engine.Check(cancellationToken), cancellationToken).ConfigureAwait(false); }
        finally { engine.DownloadAccessProvider = null; }
        if (release is not null && ReadyVersion is not null)
        {
            // A cached older candidate must not hide the download button for
            // the server's newer build (including corrections of one version).
            var prepared = engine.Prepared();
            if (prepared is null || prepared.Manifest.Build < release.Manifest.Build) ReadyVersion = null;
        }
        return release is null ? null : new VerifiedCompanionRelease(release);
    }

    public async Task<CompanionUpdateProgress> PrepareAsync(CompanionRelease release, IProgress<CompanionUpdateProgress>? progress,
        CancellationToken cancellationToken = default)
    {
        if (!IsAvailable) throw new InvalidOperationException(AvailabilityError);
        if (downloadAccess is null) throw new InvalidOperationException("请先登录网站账户，再下载伴侣更新。");
        var verified = release as VerifiedCompanionRelease
            ?? throw new ArgumentException("只能准备由本更新器检查得到的版本。", nameof(release));
        ReadyVersion = null;
        // Refresh for each missing file. A long download does not persist a
        // bearer or require sending the account session to the update worker.
        engine.DownloadAccessProvider = () => ReadDownloadAccessAsync(cancellationToken).GetAwaiter().GetResult();
        CompanionUpdateProgress? completed = null;
        try
        {
            await Task.Run(() => engine.Prepare(verified.Release,
                update =>
                {
                    completed = new CompanionUpdateProgress(update.CompletedBytes, update.TotalBytes, update.FileName,
                        update.PreparedBytes, update.ApplicationBytes, update.ReusedBytes, update.Phase);
                    progress?.Report(completed);
                }, cancellationToken),
                cancellationToken).ConfigureAwait(false);
        }
        finally { engine.DownloadAccessProvider = null; }
        ReadyVersion = release.Version;
        return completed ?? throw new IOException("更新准备结果缺失，请重试。");
    }

    public void StartInstaller()
    {
        using (engine.Acquire())
        {
            var ready = engine.Prepared() ?? throw new IOException("请先完成更新下载。");
            // An interrupted install can leave preserved files in staging. The
            // installer discards and recopies these from the current app before
            // its strict verification; allow that same retry from the UI.
            engine.VerifyTree(engine.ReadyApp, ready, true);
            RuntimeDeployment.RequireAvailable(engine.ReadyApp, ready);
        }
        using var current = Process.GetCurrentProcess();
        var start = new ProcessStartInfo
        {
            // The signed worker ships with app updates. The original outer
            // launcher cannot otherwise receive fixes through an app-only feed.
            FileName = engine.StageInstaller(),
            WorkingDirectory = engine.Root,
            UseShellExecute = false,
            Arguments = $"--apply-update {current.Id} {current.StartTime.ToUniversalTime().Ticks}"
        };
        using var installer = Process.Start(start) ?? throw new IOException("无法启动更新安装程序。");
    }

    public string? ReadLastResult()
    {
        try
        {
            var result = engine.LastResult();
            if (result is null) return null;
            string stage = result.Stage is null ? ""
                : $"\n阶段：{result.Stage} · 错误代码：{result.ErrorCode} / Windows {result.NativeError}";
            return $"{result.Utc} · {result.Message}" + stage;
        }
        catch (Exception) { return "上次更新记录无法读取。"; }
    }

    private sealed class VerifiedCompanionRelease(VerifiedRelease release) : CompanionRelease(release.Manifest.Version,
        release.Manifest.Build, release.Manifest.ReleaseId, release.Manifest.Files.Sum(file => file.Bytes))
    {
        public VerifiedRelease Release { get; } = release;

        public override long DownloadBytes => Release.DownloadBytes;
    }
}
