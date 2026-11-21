namespace Zoo.Platform;

/// <summary>一次内存读取要读什么。</summary>
public enum GameMemoryQuery
{
    /// <summary>本人与对局玩家的身份。</summary>
    Identity,
    /// <summary>只读身份元数据。</summary>
    Metadata,
    /// <summary>开局前的组队名单。</summary>
    Party
}

/// <summary>一次读取的结果：成功时是一行 JSON，失败时是诊断代码。</summary>
public sealed record GameMemoryResult(string? Json, string? Failure);

/// <summary>读取游戏进程内存（身份与组队名单）。输出是读取程序的 JSON 行，解析在平台无关的代码里。</summary>
public interface IGameMemoryReader
{
    /// <summary>读取失败时仍保留实际的观测来源。</summary>
    string Source => "windows_hearthmirror_bridge";

    /// <summary>读取一次；超时、启动失败等返回带诊断的结果，只有调用方取消才抛出。</summary>
    Task<GameMemoryResult> ReadAsync(GameMemoryQuery query, CancellationToken cancellationToken);

    /// <summary>持续读取组队名单，名单变化时报告一行 JSON；读取程序退出或取消时返回。</summary>
    Task WatchPartyAsync(int intervalMs, Action<string> onLine, Action<string> onFailure,
        CancellationToken cancellationToken);
}
