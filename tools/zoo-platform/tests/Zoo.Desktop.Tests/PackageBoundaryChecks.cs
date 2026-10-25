using System.IO.Pipes;
using System.Text;
using Zoo.Agent;
using Zoo.Desktop;

internal static class PackageBoundaryChecks
{
    public static async Task RunAsync(Action<bool, string> check)
    {
        var desktopReferences = typeof(AgentSession).Assembly.GetReferencedAssemblies().Select(value => value.Name).ToArray();
        check(desktopReferences.Contains("Zoo.Agent.Contracts") &&
            !desktopReferences.Any(value => value is "Zoo.Agent" or "Zoo.Collector.Core" or "Microsoft.Data.Sqlite"),
            "Desktop assembly references Contracts without the Agent, parser or SQLite");
        var contracts = typeof(AgentIpcClient).Assembly;
        check(contracts.GetName().Name == "Zoo.Agent.Contracts" &&
            typeof(AgentStatus).Assembly == contracts && typeof(AgentJson).Assembly == contracts &&
            typeof(StartupFailureException).Assembly == contracts && typeof(AgentPaths).Assembly == contracts,
            "IPC messages, client and startup boundaries share the Contracts assembly");
        check(!contracts.GetReferencedAssemblies().Any(value =>
            value.Name is "Zoo.Agent" or "Zoo.Collector.Core" or "Microsoft.Data.Sqlite"),
            "Contracts has no collection or storage dependency");

        string[] urls = ["https://EXAMPLE.com:443/room?q=1#result", " https://example.com:8443/path ",
            "http://localhost:4180/room", "http://127.0.0.1:4180", "http://[::1]:4180/path",
            "http://public.example/path", "https://account:password@example.com", "ftp://example.com", "invalid", ""];
        foreach (var url in urls)
            check(Normalize(AgentServerUrl.Normalize, url) == Normalize(CollectorApi.NormalizeServerUrl, url),
                "shared and compatibility URL normalization agree for " + (url.Length == 0 ? "empty input" : url));
        await LiteralWireAsync(check);
    }

    private static string Normalize(Func<string, string> normalize, string value)
    {
        try { return "ok:" + normalize(value); }
        catch (ArgumentException error) { return "error:" + error.Message; }
    }

    private static async Task LiteralWireAsync(Action<bool, string> check)
    {
        // No directory or player data is created: the path only scopes this test's pipe name.
        string data = Path.Combine(Path.GetTempPath(), "zoo-m2-package-boundary", Guid.NewGuid().ToString("N"));
        using var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var server = new AgentIpcServer(data, (operation, arguments, _) =>
        {
            if (operation == "fail") throw new InvalidOperationException("fixture_error");
            return Task.FromResult(AgentJson.Element(new { operation, arguments }));
        });
        var running = server.RunAsync(cancellation.Token);
        try
        {
            check(await Exchange("{\"id\":\"wire-v1\",\"operation\":\"probe\",\"args\":{\"value\":7}}") ==
                "{\"id\":\"wire-v1\",\"ok\":true,\"result\":{\"operation\":\"probe\",\"arguments\":{\"value\":7}}}",
                "literal IPC v1 request retains the exact success response envelope");
            check(await Exchange("{\"id\":\"wire-v1\",\"operation\":\"probe\",\"args\":null}") ==
                "{\"id\":\"wire-v1\",\"ok\":true,\"result\":{\"operation\":\"probe\",\"arguments\":{}}}",
                "IPC v1 non-object arguments retain the empty object fallback");
            check(await Exchange("{\"id\":\"wire-v1\",\"operation\":\"fail\",\"args\":{}}") ==
                "{\"id\":\"wire-v1\",\"ok\":false,\"error\":\"fixture_error\"}",
                "literal IPC v1 failure retains its exact error envelope");
        }
        finally { cancellation.Cancel(); await running; }

        async Task<string?> Exchange(string request)
        {
            using var pipe = new NamedPipeClientStream(".", AgentIpcClient.GetPipeName(data), PipeDirection.InOut, PipeOptions.Asynchronous);
            await pipe.ConnectAsync(1500, cancellation.Token);
            using var writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, true) { AutoFlush = true };
            using var reader = new StreamReader(pipe, Encoding.UTF8, false, 4096, true);
            await writer.WriteLineAsync(request.AsMemory(), cancellation.Token);
            return await reader.ReadLineAsync(cancellation.Token);
        }
    }
}
