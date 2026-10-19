using System.Diagnostics;
using System.Text.Json;
using Zoo.Agent;

namespace Zoo.Desktop;

public sealed class AgentSession
{
    private readonly SemaphoreSlim _requests = new(1, 1);
    private readonly AgentIpcClient _client;
    public string DataDirectory { get; }
    public string ServerUrl { get; }
    public string[] Arguments { get; }
    public AgentSession(string[] args)
    {
        Arguments = args;
        ServerUrl = CollectorApi.NormalizeServerUrl(ArgumentValue(args, "--fixed-server") ?? ArgumentValue(args, "--server") ?? "http://127.0.0.1:4180");
        DataDirectory = Path.GetFullPath(ArgumentValue(args, "--data-dir") ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Agent"));
        _client = new AgentIpcClient(DataDirectory, ServerUrl);
    }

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

    public Task StopAndShutdownAsync() => AgentExit.StopAndShutdownAsync(
        SendExitOperationAsync, () => AgentExit.IsRunning(DataDirectory));

    private async Task<JsonElement> SendExitOperationAsync(string operation)
    {
        EnsureLiveSession();
        await _requests.WaitAsync();
        try { return await SendCore(operation, null, AgentExit.IsRunning(DataDirectory) ? 30000 : 1800); }
        finally { _requests.Release(); }
    }

    public async Task<JsonElement> SendAsync(string operation, object? args = null, bool startIfNeeded = false)
    {
        EnsureLiveSession();
        await _requests.WaitAsync();
        try
        {
            var timeout = operation == "getStatus" ? 1800 : 30000;
            try { return await SendCore(operation, args, timeout); }
            catch (Exception e) when (startIfNeeded && e is IOException or TimeoutException or OperationCanceledException)
            {
                StartAgent();
                for (var attempt = 0; attempt < 12; attempt++)
                {
                    try { return await SendCore(operation, args, timeout); }
                    catch (Exception retry) when (retry is IOException or TimeoutException or OperationCanceledException)
                    { if (attempt == 11) throw; await Task.Delay(150); }
                }
                throw;
            }
        }
        finally { _requests.Release(); }
    }

    private async Task<JsonElement> SendCore(string operation, object? args, int timeout)
    {
        using var cancellation = new CancellationTokenSource(timeout);
        var result = await _client.SendAsync(operation, args, cancellation.Token);
        if (operation == "getStatus" && !ConnectionPresentation.SameServer(result.Text("serverUrl"), ServerUrl))
            throw new InvalidOperationException("正在运行的采集后台连接了不同的网站。请先从托盘退出旧伴侣，再打开当前程序；已保存的账号与待传事件会保留。");
        return result;
    }

    private void StartAgent()
    {
        DataDirectoryMigration.ThrowIfRetired(DataDirectory);
        var executable = Path.Combine(AppContext.BaseDirectory, "Zoo.Agent.exe");
        if (!File.Exists(executable))
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null)
            {
                var candidate = Path.Combine(dir.FullName, "src", "Zoo.Agent", "bin", "Debug", "net10.0", "Zoo.Agent.exe");
                if (File.Exists(candidate)) { executable = candidate; break; }
                dir = dir.Parent;
            }
        }
        if (!File.Exists(executable)) throw new FileNotFoundException("未找到采集后台。请保留主程序旁完整的 app 文件夹，再重试。", executable);
        var info = new ProcessStartInfo(executable) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = AppContext.BaseDirectory };
        info.ArgumentList.Add("--headless");
        info.ArgumentList.Add("--data-dir");
        info.ArgumentList.Add(DataDirectory);
        info.ArgumentList.Add("--fixed-server");
        info.ArgumentList.Add(ServerUrl);
        if (Arguments.Contains("--from-now")) info.ArgumentList.Add("--from-now");
        Process.Start(info)?.Dispose();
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
