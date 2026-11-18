namespace Zoo.Companion.Tests.Fakes;

/// <summary>每个平台接口一个假实现，组合成一个不碰操作系统的平台。</summary>
public sealed class FakeCompanionPlatform : ICompanionPlatform
{
    public FakeGameEnvironment FakeGame { get; } = new();
    public FakeFileIdentity FakeFiles { get; } = new();
    public FakeCredentialProtector FakeCredentials { get; } = new();
    public FakeLocalChannels FakeChannels { get; } = new();
    public FakeAppActivation FakeActivation { get; } = new();
    public FakeCompanionPrograms FakePrograms { get; } = new();
    public FakeGameMemoryReader FakeMemory { get; } = new();
    public FakeCompanionUpdater FakeUpdater { get; } = new();
    public List<(string Reader, string Libraries)> MemoryReaders { get; } = [];

    public IGameEnvironment Game => FakeGame;
    public IFileIdentity Files => FakeFiles;
    public ICredentialProtector Credentials => FakeCredentials;
    public ILocalChannels Channels => FakeChannels;
    public IAppActivation Activation => FakeActivation;
    public ICompanionPrograms Programs => FakePrograms;

    public IGameMemoryReader CreateMemoryReader(string readerPath, string libraryDirectory)
    {
        MemoryReaders.Add((readerPath, libraryDirectory));
        return FakeMemory;
    }

    public ICompanionUpdater CreateUpdater(string applicationDirectory, string? dataDirectory,
        Func<CancellationToken, Task<string>>? downloadAccess) => FakeUpdater;
}
