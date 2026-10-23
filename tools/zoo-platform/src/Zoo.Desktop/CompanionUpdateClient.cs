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
    internal CompanionUpdateRelease(VerifiedRelease release) => Release = release;
}

public sealed record CompanionUpdateProgress(long CompletedBytes, long TotalBytes, string FileName);

public sealed class CompanionUpdateClient
{
    private readonly UpdateEngine engine;
    public string CurrentVersion { get; private set; } = typeof(CompanionUpdateClient).Assembly.GetName().Version?.ToString(3) ?? "0.1.4";
    public long CurrentBuild { get; private set; }
    public string? ReadyVersion { get; private set; }
    public bool IsAvailable { get; private set; }
    public string? AvailabilityError { get; private set; }

    public CompanionUpdateClient(string applicationDirectory, string? dataDirectory = null)
    {
        string app = Path.GetFullPath(applicationDirectory).TrimEnd(Path.DirectorySeparatorChar);
        engine = new UpdateEngine(Path.GetDirectoryName(app) ?? throw new IOException("无法识别应用安装目录。"));
        try
        {
            engine.ValidateDataLocation(dataDirectory ?? "");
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

    public async Task<CompanionUpdateRelease?> CheckAsync(CancellationToken cancellationToken = default)
    {
        if (!IsAvailable) throw new InvalidOperationException(AvailabilityError);
        var release = await Task.Run(() => engine.Check(cancellationToken), cancellationToken).ConfigureAwait(false);
        if (release is not null && ReadyVersion is not null)
        {
            // A cached older candidate must not hide the download button for
            // the server's newer build (including corrections of one version).
            var prepared = engine.Prepared();
            if (prepared is null || prepared.Manifest.Build < release.Manifest.Build) ReadyVersion = null;
        }
        return release is null ? null : new CompanionUpdateRelease(release);
    }

    public async Task PrepareAsync(CompanionUpdateRelease release, IProgress<CompanionUpdateProgress>? progress,
        CancellationToken cancellationToken = default)
    {
        if (!IsAvailable) throw new InvalidOperationException(AvailabilityError);
        ReadyVersion = null;
        await Task.Run(() => engine.Prepare(release.Release,
            update => progress?.Report(new CompanionUpdateProgress(update.CompletedBytes, update.TotalBytes, update.FileName)), cancellationToken),
            cancellationToken).ConfigureAwait(false);
        ReadyVersion = release.Version;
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
            RuntimePrerequisite.RequireAvailable(engine.ReadyApp);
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
