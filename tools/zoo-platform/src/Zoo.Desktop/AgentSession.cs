using System.Diagnostics;
using System.Text.Json;
using Zoo.Agent;

[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Zoo.Desktop.Tests")]

namespace Zoo.Desktop;

public sealed partial class AgentSession : IDisposable
{
    private readonly SemaphoreSlim _requests = new(1, 1);
    private readonly Func<string, object?, CancellationToken, Task<JsonElement>> _send;
    private readonly Func<Task<AgentStartupException>> _start;
    // At most one observed launch, with only a safe code and exit status retained.
    private Task<AgentStartupException>? _startupExit;
    private bool _startupPipeReady;
    private int _exitState;
    public string DataDirectory { get; }
    public string ServerUrl { get; }
    public string[] Arguments { get; }
    public AgentSession(string[] args)
    {
        Arguments = args;
        ServerUrl = AgentServerUrl.Normalize(ArgumentValue(args, "--fixed-server") ?? ArgumentValue(args, "--server") ?? "http://127.0.0.1:4180");
        DataDirectory = AgentPaths.ResolveDataDirectory(ArgumentValue(args, "--data-dir"), ArgumentValue(args, "--fixed-server"));
        _send = new AgentIpcClient(DataDirectory, ServerUrl).SendAsync;
        _start = StartAgent;
    }

    internal AgentSession(string[] args, Func<string, object?, CancellationToken, Task<JsonElement>> send,
        Func<Task<AgentStartupException>> start, Func<TimeSpan, CancellationToken, Task>? recoveryDelay = null) : this(args)
    { _send = send; _start = start; if (recoveryDelay is not null) _recoveryDelay = recoveryDelay; }

    public static string? ArgumentValue(string[] args, string key)
    {
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i].StartsWith(key + "=", StringComparison.Ordinal)) return args[i][(key.Length + 1)..];
            if (args[i] == key && i + 1 < args.Length) return args[i + 1];
        }
        return null;
    }

    private void EnsureLiveSession()
    {
        if (ArgumentValue(Arguments, "--preview-scene") is not null)
            throw new InvalidOperationException("界面预览不连接采集后台，也不会提交操作。");
        DataDirectoryMigration.ThrowIfRetired(DataDirectory);
    }

    public Task StopAndShutdownAsync() => ExitAsync(forUpdate: false);

    public Task ShutdownForUpdateAsync() => ExitAsync(forUpdate: true);

    private async Task ExitAsync(bool forUpdate)
    {
        EnsureLiveSession();
        lock (_recoveryLaunchGate)
        {
            if (_exitState == 2) return;
            if (_exitState != 0) throw new InvalidOperationException("应用正在退出，请稍候。");
            _exitState = 1;
            DisableBackgroundRecovery();
        }
        try
        {
            if (forUpdate) await AgentExit.ShutdownForUpdateAsync(SendExitOperationAsync, AgentProcessRunning);
            else await AgentExit.StopAndShutdownAsync(SendExitOperationAsync, AgentProcessRunning);
            Volatile.Write(ref _exitState, 2);
        }
        catch { Volatile.Write(ref _exitState, 0); throw; }
    }

    private async Task<JsonElement> SendExitOperationAsync(string operation)
    {
        EnsureLiveSession();
        // Exit must reach the Agent while a login poll or task request is still
        // awaiting the network. These commands use the same guarded IPC client,
        // with the Agent's own gate enforcing local storage serialization.
        return await SendCore(operation, operation == "stop" ? new { forExit = true } : null,
            AgentProcessRunning() ? 30000 : 1800);
    }

    // A child can be alive before creating its data lock. Do not dismiss that
    // startup window as an absent Agent after a disconnected exit request.
    private bool AgentProcessRunning() => AgentExit.IsRunning(DataDirectory)
        || Volatile.Read(ref _startupExit) is { IsCompleted: false };

    private void ThrowIfExiting()
    {
        if (Volatile.Read(ref _exitState) != 0) throw new InvalidOperationException("应用正在退出，请稍候。");
    }

    // Agent may already be stopped when a later update, migration or window
    // shutdown callback fails. The restored UI must allow an explicit reconnect.
    internal void ResumeAfterFailedExit() => Interlocked.CompareExchange(ref _exitState, 0, 2);

    public async Task<JsonElement> SendAsync(string operation, object? args = null, bool startIfNeeded = false)
    {
        EnsureLiveSession();
        if (operation is "shutdown" or "shutdownForUpdate") { DisableBackgroundRecovery(); startIfNeeded = false; }
        ThrowIfExiting();
        await _requests.WaitAsync();
        try
        {
            ThrowIfExiting();
            var timeout = operation == "getStatus" ? 1800 : 30000;
            try
            {
                using var request = new CancellationTokenSource();
                var response = SendCore(operation, args, timeout, request.Token);
                if (_startupExit is { } observed && await Task.WhenAny(response, observed) == observed && !response.IsCompleted)
                {
                    if (_startupPipeReady && (await observed).Code == "DATA_IN_USE") _startupExit = null;
                    else request.CancelAfter(100);
                }
                var result = await response;
                if (_startupExit is { IsCompletedSuccessfully: true } completed && completed.Result.Code == "DATA_IN_USE")
                    _startupExit = null;
                return result;
            }
            catch (Exception e) when (e is IOException or TimeoutException or OperationCanceledException)
            {
                if (!startIfNeeded)
                {
                    if (_startupExit is { IsCompletedSuccessfully: true })
                    {
                        var failure = await _startupExit;
                        if (!_startupPipeReady || failure.Code != "DATA_IN_USE") throw failure;
                        _startupExit = null;
                    }
                    throw;
                }
                lock (_recoveryLaunchGate)
                {
                    // An in-flight or queued foreground refresh must not undo
                    // tray exit after the Agent releases its process lock.
                    ThrowIfExiting();
                    _startupExit = null;
                    _startupPipeReady = false;
                    _startupExit = _start();
                }
                var status = await WaitForStartupAsync(_startupExit);
                _startupPipeReady = true;
                if (_startupExit.IsCompletedSuccessfully && _startupExit.Result.Code == "DATA_IN_USE") _startupExit = null;
                else ObserveReadyChild(_startupExit);
                return operation == "getStatus" ? status : await SendCore(operation, args, timeout);
            }
        }
        finally { _requests.Release(); }
    }

    private async Task<JsonElement> WaitForStartupAsync(Task<AgentStartupException> exited, CancellationToken ct = default)
    {
        for (var attempt = 0; ; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            using var readiness = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var probe = SendCore("getStatus", null, 1800, readiness.Token);
            // A concurrent launch can lose the lock while the other Agent owns
            // a valid pipe. Always allow that authenticated status probe to win.
            if (await Task.WhenAny(probe, exited) == exited && !probe.IsCompleted)
            {
                var failure = await exited;
                readiness.CancelAfter(failure.Code == "DATA_IN_USE" ? 1500 : 100);
            }
            try { return await probe; }
            catch (Exception error) when (error is IOException or TimeoutException or OperationCanceledException)
            {
                ct.ThrowIfCancellationRequested();
                if (exited.IsCompletedSuccessfully) throw await exited;
                if (attempt == 11) throw;
                await Task.WhenAny(Task.Delay(150, ct), exited);
            }
        }
    }

    internal async Task<JsonElement> CancelWebLoginAsync(string authorizationId)
    {
        EnsureLiveSession();
        if (string.IsNullOrWhiteSpace(authorizationId)) throw new ArgumentException("缺少当前网页登录授权。");
        // Cancellation must reach the Agent while an ordinary serialized poll
        // is still awaiting HTTP. It carries only this attempt's opaque ID.
        return await SendCore("cancelWebLogin", new { authorizationId }, 1800);
    }

    private async Task<JsonElement> SendCore(string operation, object? args, int timeout, CancellationToken ct = default)
    {
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cancellation.CancelAfter(timeout);
        var result = await _send(operation, args, cancellation.Token);
        if (operation == "getStatus" && !ConnectionPresentation.SameServer(result.Text("serverUrl"), ServerUrl))
            throw new InvalidOperationException("正在运行的采集后台连接了不同的网站。请先从托盘退出旧伴侣，再打开当前程序；已保存的账号与待传事件会保留。");
        return result;
    }

    private Task<AgentStartupException> StartAgent()
    {
        DataDirectoryMigration.ThrowIfRetired(DataDirectory);
        var executable = Path.Combine(AppContext.BaseDirectory, "Zoo.Agent.exe");
        if (!File.Exists(executable))
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null)
            {
                foreach (var configuration in new[] { "Debug", "Release" })
                {
                    var candidate = Path.Combine(dir.FullName, "src", "Zoo.Agent", "bin", configuration, "net10.0", "Zoo.Agent.exe");
                    if (File.Exists(candidate)) { executable = candidate; break; }
                }
                if (File.Exists(executable)) break;
                dir = dir.Parent;
            }
        }
        if (!File.Exists(executable)) throw new AgentStartupException("INVALID_CONFIGURATION", null);
        var info = new ProcessStartInfo(executable) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = AppContext.BaseDirectory };
        info.ArgumentList.Add("--headless");
        info.ArgumentList.Add("--data-dir");
        info.ArgumentList.Add(DataDirectory);
        info.ArgumentList.Add("--fixed-server");
        info.ArgumentList.Add(ServerUrl);
        if (Arguments.Contains("--from-now")) info.ArgumentList.Add("--from-now");
        // Fixture input is an explicit isolated-test boundary. Forwarding it
        // through the same Desktop launch path lets end-to-end tests exercise
        // the exact packaged child-process startup without adding a second
        // Agent launcher or a transport-only shortcut.
        if (ArgumentValue(Arguments, "--fixture-input") is { } fixtureInput)
        {
            info.ArgumentList.Add("--fixture-input");
            info.ArgumentList.Add(fixtureInput);
        }
        // Optional memory reader for the pre-game party roster. Absent files simply
        // leave the Agent on log-only capture.
        if (LocateIdentityBridge() is var (bridge, libraryDirectory))
        {
            info.ArgumentList.Add("--identity-bridge");
            info.ArgumentList.Add(bridge);
            info.ArgumentList.Add("--identity-library-dir");
            info.ArgumentList.Add(libraryDirectory);
        }
        return AgentStartupProcess.Start(info).Exited;
    }

    /// <summary>
    /// Packaged layout: app/IdentityBridge holds the bridge and its x64 libraries. Development
    /// runs from a bin folder fall back to the bridge build output plus the shared
    /// zoo-work/dependencies/IdentityLibraries folder (ZOO_WORK_ROOT overrides).
    /// </summary>
    internal static (string Bridge, string LibraryDirectory)? LocateIdentityBridge()
    {
        const string exe = "Zoo.Collector.IdentityBridge.exe";
        var packaged = Path.Combine(AppContext.BaseDirectory, "IdentityBridge");
        if (File.Exists(Path.Combine(packaged, exe)) && File.Exists(Path.Combine(packaged, "HearthMirror.dll")))
            return (Path.Combine(packaged, exe), packaged);
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (!File.Exists(Path.Combine(dir.FullName, "AGENTS.md"))) continue;
            var output = Path.Combine(dir.FullName, "tools", "battle-collector", "src", "Zoo.Collector.IdentityBridge", "bin");
            var work = Environment.GetEnvironmentVariable("ZOO_WORK_ROOT");
            var libraries = Path.Combine(string.IsNullOrWhiteSpace(work) ? Path.Combine(dir.Parent?.FullName ?? dir.FullName, "zoo-work") : work,
                "dependencies", "IdentityLibraries");
            if (!File.Exists(Path.Combine(libraries, "HearthMirror.dll"))) return null;
            foreach (var configuration in new[] { "Release", "Debug" })
            {
                var candidate = Path.Combine(output, configuration, "net472", exe);
                if (File.Exists(candidate)) return (candidate, libraries);
            }
            return null;
        }
        return null;
    }

    public void OpenBrowser(string serverUrl, string? path = null)
    {
        EnsureLiveSession();
        var target = TaskPresentation.ResolveWebUri(serverUrl, path);
        if (target is null) throw new InvalidOperationException("无法打开当前服务页面，请检查伴侣的部署配置。");
        Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
    }

    public void OpenFolder()
    {
        EnsureLiveSession();
        Directory.CreateDirectory(DataDirectory);
        Process.Start(new ProcessStartInfo("explorer.exe") { ArgumentList = { DataDirectory }, UseShellExecute = true });
    }

    public void OpenOverlay()
    {
        EnsureLiveSession();
        var executable = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "Zoo.Desktop.exe");
        var info = new ProcessStartInfo(executable) { UseShellExecute = false, CreateNoWindow = true };
        if (Path.GetFileNameWithoutExtension(executable).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
            info.ArgumentList.Add(typeof(AgentSession).Assembly.Location);
        info.ArgumentList.Add("--overlay");
        using var owner = Process.GetCurrentProcess();
        info.ArgumentList.Add("--owner-pid");
        info.ArgumentList.Add(owner.Id.ToString(System.Globalization.CultureInfo.InvariantCulture));
        info.ArgumentList.Add("--owner-start-ticks");
        info.ArgumentList.Add(owner.StartTime.ToUniversalTime().Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture));
        info.ArgumentList.Add("--data-dir");
        info.ArgumentList.Add(DataDirectory);
        info.ArgumentList.Add("--fixed-server");
        info.ArgumentList.Add(ServerUrl);
        if (Arguments.Contains("--from-now")) info.ArgumentList.Add("--from-now");
        Process.Start(info)?.Dispose();
    }

    public static string FriendlyError(Exception exception) => exception switch
    {
        AgentStartupException => exception.Message,
        StartupFailureException failure => new AgentStartupException(failure.Code, null).Message,
        UnauthorizedAccessException => "采集后台与当前 Windows 账户或权限上下文不一致。请从托盘退出旧伴侣，再使用主目录的 Zoo.exe 以管理员权限启动。已保存的登录和待传事件会保留。",
        OperationCanceledException => "后台暂时没有响应。请点击“重新连接”重试；已保存的采集缓存不会因此删除。",
        TimeoutException => "尚未连接采集后台。点击“重新连接”即可启动并连接。",
        IOException => "尚未连接采集后台。点击“重新连接”即可启动并连接。",
        _ => exception.Message
    };
}

public static class JsonView
{
    public static string Text(this JsonElement element, string name, string fallback = "") =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind is not JsonValueKind.Null and not JsonValueKind.Undefined
            ? value.ValueKind == JsonValueKind.String ? value.GetString() ?? fallback : value.ToString() : fallback;
    public static bool Flag(this JsonElement element, string name) => element.Text(name) == "True" || element.Text(name) == "true";
    public static long Number(this JsonElement element, string name) => long.TryParse(element.Text(name), out var n) ? n : 0;
    public static JsonElement[] Items(this JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Array ? value.EnumerateArray().ToArray() : [];
}
