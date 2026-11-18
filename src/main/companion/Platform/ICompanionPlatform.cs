namespace Zoo.Platform;

/// <summary>一个平台的全部实现；只有各程序的入口决定用哪个平台。</summary>
public interface ICompanionPlatform
{
    IGameEnvironment Game { get; }
    IFileIdentity Files { get; }
    ICredentialProtector Credentials { get; }
    ILocalChannels Channels { get; }
    IAppActivation Activation { get; }
    ICompanionPrograms Programs { get; }

    /// <summary>用读取程序与它的库目录建立内存读取。</summary>
    IGameMemoryReader CreateMemoryReader(string readerPath, string libraryDirectory);

    /// <summary>为安装在 applicationDirectory 的伴侣建立更新器。</summary>
    ICompanionUpdater CreateUpdater(string applicationDirectory, string? dataDirectory,
        Func<CancellationToken, Task<string>>? downloadAccess);
}
