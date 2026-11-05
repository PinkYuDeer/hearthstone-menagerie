namespace Zoo.Agent;

/// <summary>One bounded latest-launch record; never exception text, game logs or credentials.</summary>
public sealed class AgentRuntimeDiagnostics
{
    private readonly object gate = new();
    private readonly string path;
    private readonly string header;
    private bool finished;

    public AgentRuntimeDiagnostics(string dataDirectory, bool diagnosticRaw)
    {
        path = Path.Combine(dataDirectory, "agent.log");
        header = $"Zoo.Agent {AgentBuild.Version} started {DateTimeOffset.UtcNow:O}\nsemantic-only={(!diagnosticRaw)}\nprocess-id={Environment.ProcessId}\n";
        Write("running", null, null);
        AppDomain.CurrentDomain.ProcessExit += (_, _) => Finish("process_exit", null, Environment.ExitCode);
        AppDomain.CurrentDomain.UnhandledException += (_, args) => Finish("unhandled", args.ExceptionObject as Exception, 1);
    }

    public void Stopped() => Finish("stopped", null, 0);
    public void Failed(Exception error) => Finish("failed", error, 1);

    private void Finish(string state, Exception? error, int? exitCode)
    {
        lock (gate)
        {
            if (finished) return;
            finished = true;
            Write(state, error, exitCode);
        }
    }

    private void Write(string state, Exception? error, int? exitCode)
    {
        var record = header + $"runtime-state={state}\nobserved-at={DateTimeOffset.UtcNow:O}\n";
        if (error is not null)
            record += "failure-code=" + AgentStartupErrors.CodeFor(error) + "\nfailure-kind=" + FailureKind(error) + "\n";
        if (exitCode is not null) record += $"exit-code={exitCode.Value.ToString(System.Globalization.CultureInfo.InvariantCulture)}\n";
        try { File.WriteAllText(path, record); }
        catch (Exception failure) when (failure is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        { /* Diagnostics cannot interrupt capture or change its data ownership. */ }
    }

    // A fixed vocabulary distinguishes parser boundaries from other failures
    // without serializing exception names, messages, paths or stack traces.
    private static string FailureKind(Exception error) => error switch
    {
        InvalidDataException => "invalid_data",
        IOException => "io",
        UnauthorizedAccessException => "access",
        Microsoft.Data.Sqlite.SqliteException => "sqlite",
        System.Text.Json.JsonException => "json",
        OperationCanceledException => "cancelled",
        InvalidOperationException => "invalid_operation",
        _ => "other"
    };
}
