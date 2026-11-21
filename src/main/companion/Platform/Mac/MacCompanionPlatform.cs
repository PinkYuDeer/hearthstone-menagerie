using System.Diagnostics;

namespace Zoo.Platform.Mac;

public sealed class MacCompanionPlatform : ICompanionPlatform
{
    public IGameEnvironment Game { get; } = new MacGameEnvironment();
    public IFileIdentity Files { get; } = new MacFileIdentity();
    public ICredentialProtector Credentials { get; } = new MacCredentials();
    public ILocalChannels Channels { get; } = new MacLocalChannels();
    public IAppActivation Activation { get; }
    public ICompanionPrograms Programs { get; } = new MacPrograms();

    public MacCompanionPlatform() => Activation = new MacActivation(Channels);

    public IGameMemoryReader CreateMemoryReader(string readerPath, string libraryDirectory) => new MacMemoryReader();
    public ICompanionUpdater CreateUpdater(string applicationDirectory, string? dataDirectory,
        Func<CancellationToken, Task<string>>? downloadAccess) => new MacUpdater();
}

internal sealed class MacPrograms : ICompanionPrograms
{
    public string ExecutableName(string program) => program;
    public void OpenFolder(string directory) => Open(Path.GetFullPath(directory));
    public void OpenUrl(Uri target) => Open(target.AbsoluteUri);
    private static void Open(string target)
    {
        using var process = Process.Start(new ProcessStartInfo("/usr/bin/open")
            { UseShellExecute = false, ArgumentList = { target } });
    }
}

internal sealed class MacMemoryReader : IGameMemoryReader
{
    private const string Reason = "Mac 暂不支持内存读取：尚无已核验的 HearthMirror 运行库。";
    public Task<GameMemoryResult> ReadAsync(GameMemoryQuery query, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(new GameMemoryResult(null, Reason));
    }
    public Task WatchPartyAsync(int intervalMs, Action<string> onLine, Action<string> onFailure, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        onFailure(Reason);
        return Task.CompletedTask;
    }
}

internal sealed class MacUpdater : ICompanionUpdater
{
    public string CurrentVersion => System.Reflection.Assembly.GetEntryAssembly()?.GetName().Version?.ToString(3) ?? "unknown";
    public long CurrentBuild => 0;
    public string? ReadyVersion => null;
    public bool HasUpdateChannel => false;
    public bool IsAvailable => false;
    public string AvailabilityError => "Mac 暂不支持自动更新：缺少独立签名清单。";

    // The bundle launcher is part of this build. There is no separately staged launcher.
    public Task RefreshLauncherAsync(CancellationToken cancellationToken) =>
        cancellationToken.IsCancellationRequested ? Task.FromCanceled(cancellationToken) : Task.CompletedTask;
    public Task<CompanionRelease?> CheckAsync(CancellationToken cancellationToken) =>
        Task.FromException<CompanionRelease?>(new PlatformNotSupportedException(AvailabilityError));
    public Task<CompanionUpdateProgress> PrepareAsync(CompanionRelease release, IProgress<CompanionUpdateProgress>? progress,
        CancellationToken cancellationToken) => Task.FromException<CompanionUpdateProgress>(new PlatformNotSupportedException(AvailabilityError));
    public void StartInstaller() => throw new PlatformNotSupportedException(AvailabilityError);
    public string? ReadLastResult() => null;
}
