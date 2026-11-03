using System.Diagnostics;
using Zoo.Update;

namespace Zoo.Desktop;

public sealed class CompanionUpdateRelease
{
    internal VerifiedRelease Release { get; }
    public string Version => Release.Manifest.Version;
    public long Build => Release.Manifest.Build;
    public string ReleaseId => Release.Manifest.ReleaseId;
    public long DownloadBytes => Release.DownloadBytes;
    public long ApplicationBytes => Release.Manifest.Files.Sum(file => file.Bytes);
    internal CompanionUpdateRelease(VerifiedRelease release) => Release = release;
}

public sealed record CompanionUpdateProgress(long CompletedBytes, long TotalBytes, string FileName,
    long PreparedBytes, long ApplicationBytes, long ReusedBytes, string Phase)
{
    public double DownloadPercent => Phase == "ready" || TotalBytes == 0 ? 100
        : Math.Clamp(CompletedBytes * 100d / TotalBytes, 0, 100);
    public double PreparationPercent => Phase == "ready" ? 100
        : ApplicationBytes > 0 ? Math.Clamp(PreparedBytes * 100d / ApplicationBytes, 0, 100) : 0;
    public string Description => $"已下载 {TaskPresentation.FormatBytes(CompletedBytes)} / {TaskPresentation.FormatBytes(TotalBytes)} · 本地复用 {TaskPresentation.FormatBytes(ReusedBytes)}" +
        (Phase == "verifying" ? " · 正在校验" : Phase == "preparing" ? " · 正在整理文件" : Phase == "retrying" ? " · 连接中断，正在重试当前文件" : "");
}

public sealed class CompanionUpdateClient
{
    private readonly UpdateEngine engine;
    private readonly Func<CancellationToken, Task<string>>? downloadAccess;
    private readonly string actualDataDirectory;
    public string CurrentVersion { get; private set; } = typeof(CompanionUpdateClient).Assembly.GetName().Version?.ToString(3) ?? "0.1.3";
    public long CurrentBuild { get; private set; }
    public string? ReadyVersion { get; private set; }
    public bool IsAvailable { get; private set; }
    public string? AvailabilityError { get; private set; }

    public CompanionUpdateClient(string applicationDirectory, string? dataDirectory = null,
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
                await Task.Delay(remaining < TimeSpan.FromMilliseconds(200) ? remaining : TimeSpan.FromMilliseconds(200),
                    cancellationToken).ConfigureAwait(false);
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

    public async Task<CompanionUpdateRelease?> CheckAsync(CancellationToken cancellationToken = default)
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
        return release is null ? null : new CompanionUpdateRelease(release);
    }

    public async Task<CompanionUpdateProgress> PrepareAsync(CompanionUpdateRelease release, IProgress<CompanionUpdateProgress>? progress,
        CancellationToken cancellationToken = default)
    {
        if (!IsAvailable) throw new InvalidOperationException(AvailabilityError);
        if (downloadAccess is null) throw new InvalidOperationException("请先登录网站账户，再下载伴侣更新。");
        ReadyVersion = null;
        // Refresh for each missing file. A long download does not persist a
        // bearer or require sending the account session to the update worker.
        engine.DownloadAccessProvider = () => ReadDownloadAccessAsync(cancellationToken).GetAwaiter().GetResult();
        CompanionUpdateProgress? completed = null;
        try
        {
            await Task.Run(() => engine.Prepare(release.Release,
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
            return result is null ? null : $"{result.Utc} · {result.Message}" +
                (result.Stage is null ? "" : $"\n阶段：{result.Stage} · 错误代码：{result.ErrorCode} / Windows {result.NativeError}");
        }
        catch (Exception) { return "上次更新记录无法读取。"; }
    }
}
