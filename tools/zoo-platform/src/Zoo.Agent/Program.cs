using Zoo.Agent;

var values = new Dictionary<string, string>(StringComparer.Ordinal);
bool authorized = false;
bool fromNow = false;
bool diagnosticRaw = false;
for (int i = 0; i < args.Length; i++)
{
    if (args[i] is "--headless") continue;
    if (args[i] == "--from-now") { fromNow = true; continue; }
    if (args[i] == "--diagnostic-raw") { diagnosticRaw = true; continue; }
    if (args[i] == "--start-authorized") { authorized = true; continue; }
    if (args[i] is "--help" or "-h")
    {
        Console.WriteLine($"Zoo.Agent {AgentBuild.Version} --headless [--data-dir PATH] [--server HTTPS_URL] [--fixed-server HTTPS_URL] [--log-dir PATH] [--fixture-input FILE] [--from-now] [--start-authorized] [--diagnostic-raw] [--identity-bridge EXE --identity-library-dir DIR] | --ipc OP [--args-json JSON]");
        Console.WriteLine("默认首次同意隐私说明并使用网站账号登录，之后自动握手并在有授权房间时本地解析，仅上传订阅语义事件。--diagnostic-raw为显式原文诊断模式，绝不自动启用；--start-authorized仅保留兼容诊断入口。不需要管理员。");
        return;
    }
    if (args[i] is not ("--data-dir" or "--server" or "--fixed-server" or "--log-dir" or "--fixture-input" or "--identity-bridge" or "--identity-library-dir" or "--ipc" or "--args-json") || i + 1 >= args.Length) throw new ArgumentException("Unknown or incomplete option: " + args[i]);
    values[args[i]] = args[++i];
}
try
{
    if (values.TryGetValue("--ipc", out string? operation))
    {
        using var json = System.Text.Json.JsonDocument.Parse(values.GetValueOrDefault("--args-json") ?? "{}");
        var response = await new AgentIpcClient(values.GetValueOrDefault("--data-dir") ?? AgentPaths.DefaultDataDirectory).SendAsync(operation, json.RootElement);
        Console.WriteLine(response.GetRawText()); return;
    }
    var options = new AgentOptions { DataDirectory = values.GetValueOrDefault("--data-dir") ?? AgentPaths.DefaultDataDirectory, ServerUrl = values.GetValueOrDefault("--server") ?? "http://127.0.0.1:4180", FixedServerUrl = values.GetValueOrDefault("--fixed-server"), LogDirectory = values.GetValueOrDefault("--log-dir"), FixtureInput = values.GetValueOrDefault("--fixture-input"), StartFromEnd = fromNow, DiagnosticRaw = diagnosticRaw, IdentityBridgePath = values.GetValueOrDefault("--identity-bridge"), IdentityLibraryDirectory = values.GetValueOrDefault("--identity-library-dir") };
    await using var host = new AgentHost(options);
    // One small diagnostic file for this launch; no game log text or credentials.
    File.WriteAllText(Path.Combine(options.DataDirectory, "agent.log"), $"Zoo.Agent {AgentBuild.Version} started {DateTimeOffset.UtcNow:O}\nsemantic-only={(!diagnosticRaw)}\n");
    Console.CancelKeyPress += (_, e) => { e.Cancel = true; host.Shutdown.Cancel(); };
    if (authorized) await host.ExecuteAsync("start", AgentJson.Element(new { authorized = true }));
    await host.RunAsync();
    File.AppendAllText(Path.Combine(options.DataDirectory, "agent.log"), $"Stopped {DateTimeOffset.UtcNow:O}\n");
}
catch (Exception ex)
{
    // Include the exception type and code locations so a background failure is
    // diagnosable even when the exception message is empty. No arguments/logs.
    Console.Error.WriteLine($"{ex.GetType().Name}: {ex.Message}\n{ex.StackTrace}");
    Environment.ExitCode = 1;
}
