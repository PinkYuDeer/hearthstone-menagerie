using System.IO.Pipes;

namespace Zoo.Companion.Tests.Fakes;

/// <summary>不设访问控制的命名管道；Owned 决定对方是否算当前账户。</summary>
public sealed class FakeLocalChannels : ILocalChannels
{
    public bool Owned { get; set; } = true;
    public string CurrentUserKey { get; set; } = "fake-user-" + Guid.NewGuid().ToString("N");

    private static string PipeName(string name) => OperatingSystem.IsMacOS()
        ? Path.Combine("/tmp", "zoo-test-" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(name))))
        : name;

    public NamedPipeServerStream CreateServer(string name, int maxInstances) =>
        new(PipeName(name), PipeDirection.InOut, maxInstances, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);

    public NamedPipeClientStream CreateClient(string name) =>
        new(".", PipeName(name), PipeDirection.InOut, PipeOptions.Asynchronous);

    public bool IsOwnedByCurrentUser(PipeStream pipe) => Owned;
}

/// <summary>进程内的单实例锁、浏览器回调登记与就绪信号。</summary>
public sealed class FakeAppActivation : IAppActivation
{
    private readonly HashSet<string> held = [];
    private readonly Dictionary<string, ManualResetEventSlim> signals = [];
    public List<(string Scheme, string Launcher)> Registrations { get; } = [];

    public bool RegisterBrowserCallback(string scheme, string description, string launcherPath)
    {
        Registrations.Add((scheme, launcherPath));
        return true;
    }

    public IDisposable? TryAcquireInstance(string name)
    {
        lock (held)
        {
            if (!held.Add(name)) return null;
        }
        return new Lease(() => { lock (held) held.Remove(name); });
    }

    public IReadySignal CreateReadySignal(string name)
    {
        lock (signals)
        {
            if (signals.ContainsKey(name)) throw new InvalidOperationException("signal exists");
            var signal = new ManualResetEventSlim();
            signals.Add(name, signal);
            return new Signal(signal, () => { lock (signals) signals.Remove(name); });
        }
    }

    public IReadySignal OpenReadySignal(string name)
    {
        lock (signals)
        {
            if (!signals.TryGetValue(name, out var signal)) throw new WaitHandleCannotBeOpenedException(name);
            return new Signal(signal, () => { });
        }
    }

    private sealed class Lease(Action release) : IDisposable
    {
        public void Dispose() => release();
    }

    private sealed class Signal(ManualResetEventSlim handle, Action close) : IReadySignal
    {
        public void Set() => handle.Set();

        public bool Wait(TimeSpan timeout) => handle.Wait(timeout);

        public void Dispose() => close();
    }
}

/// <summary>可执行文件名带 .fake；打开目录和网址只记录。</summary>
public sealed class FakeCompanionPrograms : ICompanionPrograms
{
    public List<string> Folders { get; } = [];
    public List<Uri> Urls { get; } = [];

    public string ExecutableName(string program) => program + ".fake";

    public void OpenFolder(string directory) => Folders.Add(directory);

    public void OpenUrl(Uri target) => Urls.Add(target);
}

/// <summary>检查得到一个版本，准备时按给定进度报告。</summary>
public sealed class FakeCompanionUpdater : ICompanionUpdater
{
    public CompanionRelease? Available { get; set; } = new("9.9.9", 999, "fake-release", 64);
    public List<CompanionUpdateProgress> Steps { get; } = [];
    public int InstallerStarts { get; private set; }
    public string CurrentVersion => "0.0.1";
    public long CurrentBuild => 1;
    public string? ReadyVersion { get; private set; }
    public bool IsAvailable => true;
    public string? AvailabilityError => null;

    public Task RefreshLauncherAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

    public Task<CompanionRelease?> CheckAsync(CancellationToken cancellationToken = default) => Task.FromResult(Available);

    public Task<CompanionUpdateProgress> PrepareAsync(CompanionRelease release, IProgress<CompanionUpdateProgress>? progress,
        CancellationToken cancellationToken = default)
    {
        foreach (var step in Steps) progress?.Report(step);
        ReadyVersion = release.Version;
        return Task.FromResult(Steps[^1]);
    }

    public void StartInstaller() => InstallerStarts++;

    public string? ReadLastResult() => null;
}
