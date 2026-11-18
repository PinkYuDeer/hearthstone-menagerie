using System.Runtime.Versioning;

[assembly: SupportedOSPlatform("windows")]

namespace Zoo.Platform.Windows;

/// <summary>Windows 上伴侣用到的全部平台实现。</summary>
public sealed class WindowsCompanionPlatform : ICompanionPlatform
{
    public IGameEnvironment Game { get; } = new WindowsGameEnvironment();
    public IFileIdentity Files { get; } = new WindowsFileIdentity();
    public ICredentialProtector Credentials { get; } = new DpapiCredentialProtector();
    public ILocalChannels Channels { get; } = new WindowsLocalChannels();
    public IAppActivation Activation { get; } = new WindowsAppActivation();
    public ICompanionPrograms Programs { get; } = new WindowsCompanionPrograms();

    public IGameMemoryReader CreateMemoryReader(string readerPath, string libraryDirectory) =>
        new HearthMirrorBridgeReader(readerPath, libraryDirectory, Game);

    public ICompanionUpdater CreateUpdater(string applicationDirectory, string? dataDirectory,
        Func<CancellationToken, Task<string>>? downloadAccess) =>
        new WindowsCompanionUpdater(applicationDirectory, dataDirectory, downloadAccess);
}
