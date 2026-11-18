namespace Zoo.Platform;

/// <summary>启动入口的登记、单实例与重启确认。</summary>
public interface IAppActivation
{
    /// <summary>把浏览器回调地址登记到启动入口；做不到时返回 false。</summary>
    bool RegisterBrowserCallback(string scheme, string description, string launcherPath);

    /// <summary>取得同名的单实例锁；已有实例持有时返回 null。须在取得它的线程上释放。</summary>
    IDisposable? TryAcquireInstance(string name);

    /// <summary>由等待的一方创建就绪信号；同名信号已存在时抛出 InvalidOperationException。</summary>
    IReadySignal CreateReadySignal(string name);

    /// <summary>
    /// 打开已有的就绪信号。不存在时抛出 WaitHandleCannotBeOpenedException，
    /// 不属于当前账户时抛出 UnauthorizedAccessException。
    /// </summary>
    IReadySignal OpenReadySignal(string name);
}

/// <summary>跨进程的一次性就绪信号。</summary>
public interface IReadySignal : IDisposable
{
    void Set();

    bool Wait(TimeSpan timeout);
}
