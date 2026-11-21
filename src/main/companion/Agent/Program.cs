using Zoo.Agent;

var values = new Dictionary<string, string>(StringComparer.Ordinal);
bool authorized = false;
bool fromNow = false;
bool diagnosticRaw = false;
bool requestUpdateShutdown = false;
AgentRuntimeDiagnostics? runtimeDiagnostics = null;
try
{
    for (int i = 0; i < args.Length; i++)
    {
        if (args[i] is "--headless") continue;
        if (args[i] == "--from-now") { fromNow = true; continue; }
        if (args[i] == "--diagnostic-raw") { diagnosticRaw = true; continue; }
        if (args[i] == "--start-authorized") { authorized = true; continue; }
        if (args[i] == "--request-shutdown-for-update") { requestUpdateShutdown = true; continue; }
        if (args[i] is "--help" or "-h")
        {
            Console.WriteLine($"Zoo.Agent {AgentBuild.Version} --headless [--data-dir PATH] [--server HTTPS_URL] [--fixed-server HTTPS_URL] [--log-dir PATH] [--fixture-input FILE] [--from-now] [--start-authorized] [--diagnostic-raw] [--identity-bridge EXE --identity-library-dir DIR] | --ipc OP [--args-json JSON] | --request-shutdown-for-update [--data-dir PATH]");
            Console.WriteLine("默认首次同意隐私说明并使用网站账号登录，之后自动握手并在有授权房间时本地解析，仅上传订阅语义事件。--diagnostic-raw为显式原文诊断模式，绝不自动启用；--start-authorized仅保留兼容诊断入口。不需要管理员。");
            return;
        }
        if (args[i] is not ("--data-dir" or "--server" or "--fixed-server" or "--log-dir" or "--fixture-input" or "--identity-bridge" or "--identity-library-dir" or "--ipc" or "--args-json") || i + 1 >= args.Length) throw new ArgumentException("Unknown or incomplete option: " + args[i]);
        values[args[i]] = args[++i];
    }
    var dataDirectory = AgentPaths.ResolveDataDirectory(values.GetValueOrDefault("--data-dir"), values.GetValueOrDefault("--fixed-server"));
    var platform = AgentPlatforms.Current();
    if (requestUpdateShutdown)
    {
        if (values.ContainsKey("--ipc") || authorized || diagnosticRaw || fromNow)
            throw new ArgumentException("Update shutdown cannot be combined with capture or another IPC operation.");
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var response = await new AgentIpcClient(dataDirectory, platform.Channels, values.GetValueOrDefault("--fixed-server"))
            .SendAsync("shutdownForUpdate", ct: timeout.Token);
        if (!response.TryGetProperty("shuttingDown", out var stopped) || stopped.ValueKind != System.Text.Json.JsonValueKind.True)
            throw new InvalidDataException("The running Agent did not acknowledge update shutdown.");
        Console.WriteLine(response.GetRawText()); return;
    }
    if (values.TryGetValue("--ipc", out string? operation))
    {
        using var json = System.Text.Json.JsonDocument.Parse(values.GetValueOrDefault("--args-json") ?? "{}");
        var client = new AgentIpcClient(dataDirectory, platform.Channels, values.GetValueOrDefault("--fixed-server"));
        var response = await client.SendAsync(operation, json.RootElement);
        Console.WriteLine(response.GetRawText()); return;
    }
    var options = new AgentOptions { DataDirectory = dataDirectory, ServerUrl = values.GetValueOrDefault("--server") ?? "http://127.0.0.1:4180", FixedServerUrl = values.GetValueOrDefault("--fixed-server"), LogDirectory = values.GetValueOrDefault("--log-dir"), FixtureInput = values.GetValueOrDefault("--fixture-input"), StartFromEnd = fromNow, DiagnosticRaw = diagnosticRaw, IdentityBridgePath = values.GetValueOrDefault("--identity-bridge"), IdentityLibraryDirectory = values.GetValueOrDefault("--identity-library-dir") };
    await using (var host = new AgentHost(AgentPlatforms.WithPackagedMemoryReader(options), platform))
    {
        // Created only after the Agent has acquired and validated its data scope.
        runtimeDiagnostics = new AgentRuntimeDiagnostics(options.DataDirectory, diagnosticRaw);
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; host.Shutdown.Cancel(); };
        if (authorized) await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true }));
        await host.RunAsync();
    }
    runtimeDiagnostics.Stopped();
}
catch (Exception ex)
{
    runtimeDiagnostics?.Failed(ex);
    // This is the complete stderr contract: no exception text, paths or secrets.
    Console.Error.WriteLine(AgentStartupErrors.Record(ex));
    Environment.ExitCode = 1;
}
