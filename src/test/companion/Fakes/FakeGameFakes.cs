using System.Security.Cryptography;

namespace Zoo.Companion.Tests.Fakes;

/// <summary>炉石位置由用例给定，不读注册表也不枚举进程。</summary>
public sealed class FakeGameEnvironment : IGameEnvironment
{
    public string LogConfigurationPath { get; set; } = Path.Combine(Path.GetTempPath(), "zoo-fake-log.config");
    public string? LogDirectory { get; set; }
    public HashSet<string> Installations { get; } = new(StringComparer.OrdinalIgnoreCase);
    public List<int> ProcessIds { get; } = [];

    public string? LocateLogDirectory() => LogDirectory;

    public bool IsGameInstallation(string directory) =>
        Installations.Contains(Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory)));

    public IReadOnlyList<int> GameProcessIds() => ProcessIds;
}

/// <summary>文件身份由用例给定；默认按文件名。</summary>
public sealed class FakeFileIdentity : IFileIdentity
{
    public Dictionary<string, string> Identities { get; } = new(StringComparer.OrdinalIgnoreCase);
    public int? Links { get; set; }

    public string Read(FileStream stream) =>
        Identities.TryGetValue(stream.Name, out var identity) ? identity : "fake:" + Path.GetFileName(stream.Name);

    public int? LinkCount(FileStream stream) => Links;
}

/// <summary>可逆的假加密；ForeignAccount 模拟换了系统账户后解不开。</summary>
public sealed class FakeCredentialProtector : ICredentialProtector
{
    public bool ForeignAccount { get; set; }

    public byte[] Protect(byte[] plain, byte[] purpose)
    {
        var output = new byte[plain.Length];
        for (int i = 0; i < plain.Length; i++) output[i] = (byte)(plain[i] ^ purpose[i % purpose.Length] ^ 0x5A);
        return output;
    }

    public byte[] Unprotect(byte[] protectedData, byte[] purpose)
    {
        if (ForeignAccount) throw new CryptographicException("fake: another account");
        return Protect(protectedData, purpose);
    }
}

/// <summary>按读取种类给出预设结果；组队名单逐行报告。</summary>
public sealed class FakeGameMemoryReader : IGameMemoryReader
{
    public Dictionary<GameMemoryQuery, GameMemoryResult> Results { get; } = [];
    public List<string> PartyLines { get; } = [];
    public string? WatchFailure { get; set; }
    public List<GameMemoryQuery> Queries { get; } = [];
    public TaskCompletionSource WatchStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public Task<GameMemoryResult> ReadAsync(GameMemoryQuery query, CancellationToken cancellationToken)
    {
        Queries.Add(query);
        return Task.FromResult(Results.TryGetValue(query, out var result) ? result : new(null, "fake_missing"));
    }

    public async Task WatchPartyAsync(int intervalMs, Action<string> onLine, Action<string> onFailure,
        CancellationToken cancellationToken)
    {
        WatchStarted.TrySetResult();
        foreach (var line in PartyLines) onLine(line);
        if (WatchFailure is not null)
        {
            onFailure(WatchFailure);
            return;
        }
        try { await Task.Delay(Timeout.Infinite, cancellationToken); }
        catch (OperationCanceledException) { }
    }
}
