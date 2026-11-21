namespace Zoo.Platform;

/// <summary>服务器上一个已验签的伴侣版本。</summary>
public class CompanionRelease(string version, long build, string releaseId, long applicationBytes)
{
    public string Version { get; } = version;
    public long Build { get; } = build;
    public string ReleaseId { get; } = releaseId;
    public long ApplicationBytes { get; } = applicationBytes;

    /// <summary>还需要下载的字节数；检查更新时按本地已有文件算出。</summary>
    public virtual long DownloadBytes => 0;
}

/// <summary>下载与整理更新文件的进度。</summary>
public sealed record CompanionUpdateProgress(long CompletedBytes, long TotalBytes, string FileName,
    long PreparedBytes, long ApplicationBytes, long ReusedBytes, string Phase)
{
    public double DownloadPercent => Phase == "ready" || TotalBytes == 0 ? 100
        : Math.Clamp(CompletedBytes * 100d / TotalBytes, 0, 100);

    public double PreparationPercent => Phase == "ready" ? 100
        : ApplicationBytes > 0 ? Math.Clamp(PreparedBytes * 100d / ApplicationBytes, 0, 100) : 0;
}

/// <summary>伴侣自身的更新：检查、下载，再交给独立的更新器替换文件。</summary>
public interface ICompanionUpdater
{
    string CurrentVersion { get; }
    long CurrentBuild { get; }
    string? ReadyVersion { get; }
    /// <summary>此平台是否有发布更新的渠道。渠道异常仍须按原规则检查。</summary>
    bool HasUpdateChannel => true;
    bool IsAvailable { get; }
    string? AvailabilityError { get; }

    /// <summary>用已安装的签名版本刷新顶层启动入口。</summary>
    Task RefreshLauncherAsync(CancellationToken cancellationToken = default);

    Task<CompanionRelease?> CheckAsync(CancellationToken cancellationToken = default);

    Task<CompanionUpdateProgress> PrepareAsync(CompanionRelease release, IProgress<CompanionUpdateProgress>? progress,
        CancellationToken cancellationToken = default);

    /// <summary>启动独立的更新器；它在本程序退出后替换文件。</summary>
    void StartInstaller();

    string? ReadLastResult();
}
