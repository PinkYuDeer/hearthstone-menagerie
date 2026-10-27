using System.Collections.Concurrent;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Desktop;

internal static class AgentRecoveryChecks
{
    private const string Website = "https://startup-check.example";
    private static JsonElement Status(string website = Website) => JsonSerializer.SerializeToElement(new
    { serverUrl = website, connectionState = "paused", captureEnabled = false, account = (object?)null, pendingFrames = 0 });
    private static TaskCompletionSource<AgentStartupException> ExitSource() => new(TaskCreationOptions.RunContinuationsAsynchronously);
    private static string[] Arguments(string root) => ["--data-dir", Path.Combine(root, "recovery-" + Guid.NewGuid().ToString("N")), "--fixed-server", Website];
    private static AgentStartupException Crash(string code = AgentStartupErrors.Unknown, int exitCode = 7) => new(code, exitCode);

    public static async Task RunAsync(string root, Action<bool, string> check)
    {
        PolicyChecks(check);
        RuntimeDiagnosticsChecks(root, check);
        await RecoverWithoutForegroundPoll(root, check);
        await BoundedFailures(root, check);
        await RecoveryFences(root, check);
        await StopFencesBeforeShutdown(root, check);
    }

    private static void PolicyChecks(Action<bool, string> check)
    {
        var policy = new AgentRecoveryPolicy();
        var delays = new List<TimeSpan>();
        while (policy.TrySchedule(Crash(), TimeSpan.Zero, out var delay)) delays.Add(delay);
        check(delays.SequenceEqual(new[] { 2, 10, 30 }.Select(seconds => TimeSpan.FromSeconds(seconds))), "background recovery uses three bounded, increasing retry delays");
        check(policy.TrySchedule(Crash(), TimeSpan.FromMinutes(5), out var renewed) && renewed == TimeSpan.FromSeconds(2),
            "only five minutes of stable process uptime renews the recovery budget");
        foreach (var code in new[] { "SERVER_SCOPE_MISMATCH", "DATA_IN_USE", "DATA_RETIRED", "ACCESS_DENIED", "CREDENTIAL_UNAVAILABLE", "INVALID_CONFIGURATION" })
            check(!new AgentRecoveryPolicy().TrySchedule(Crash(code), TimeSpan.Zero, out _), "background recovery respects " + code + " without relaunching");
        check(!new AgentRecoveryPolicy().TrySchedule(Crash(exitCode: 0), TimeSpan.Zero, out _), "a clean process exit is treated as intentional");
    }

    private static void RuntimeDiagnosticsChecks(string root, Action<bool, string> check)
    {
        var directory = Path.Combine(root, "runtime-diagnostic");
        Directory.CreateDirectory(directory);
        var diagnostics = new AgentRuntimeDiagnostics(directory, false);
        var path = Path.Combine(directory, "agent.log");
        check(File.ReadAllText(path).Contains("runtime-state=running"), "latest launch records that runtime completion has not been observed");
        diagnostics.Failed(new IOException("password=secret C:\\private\\account.dpapi"));
        var record = File.ReadAllText(path);
        diagnostics.Stopped();
        check(record.Contains("runtime-state=failed") && record.Contains("failure-code=LOCAL_STORAGE_FAILED") && record.Contains("exit-code=1")
            && record.Contains("failure-kind=io")
            && !record.Contains("secret") && !record.Contains("private") && record.Length < 1024 && File.ReadAllText(path) == record,
            "runtime exit diagnostics retain one bounded sanitized failure record without overwriting its cause during finalization");
        new AgentRuntimeDiagnostics(directory, false).Failed(new InvalidDataException("password=secret C:\\private\\Power.log"));
        record = File.ReadAllText(path);
        check(record.Contains("failure-kind=invalid_data") && record.Length < 1024 && !record.Contains("secret") && !record.Contains("private"),
            "invalid parser data has a fixed local diagnostic category without exception payload or growing logs");
        new AgentRuntimeDiagnostics(directory, true).Stopped();
        record = File.ReadAllText(path);
        check(record.Contains("runtime-state=stopped") && record.Contains("semantic-only=False") && !record.Contains("failure-code="),
            "a new launch replaces previous runtime diagnostics instead of accumulating history");
        var unavailable = Path.Combine(root, "diagnostic-is-a-file");
        File.WriteAllText(unavailable, "fixture");
        new AgentRuntimeDiagnostics(unavailable, false).Failed(new Exception("secret"));
        check(File.ReadAllText(unavailable) == "fixture", "unwritable diagnostic storage cannot fail capture or modify another file");
    }

    private static async Task RecoverWithoutForegroundPoll(string root, Action<bool, string> check)
    {
        var calls = new ConcurrentQueue<string>();
        var child = ExitSource();
        var replacement = ExitSource();
        var recovered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        int launches = 0, running = 0;
        using var session = new AgentSession(Arguments(root), (operation, _, _) =>
        {
            calls.Enqueue(operation);
            if (Volatile.Read(ref running) == 0) throw new IOException();
            if (Volatile.Read(ref launches) == 2) recovered.TrySetResult();
            return Task.FromResult(Status());
        }, () =>
        {
            var count = Interlocked.Increment(ref launches);
            Volatile.Write(ref running, 1);
            return count == 1 ? child.Task : replacement.Task;
        }, (_, ct) => { ct.ThrowIfCancellationRequested(); return Task.CompletedTask; });
        await session.SendAsync("getStatus", startIfNeeded: true);
        Volatile.Write(ref running, 0);
        child.SetResult(Crash());
        await recovered.Task.WaitAsync(TimeSpan.FromSeconds(3));
        var status = await session.SendAsync("getStatus");
        check(launches == 2 && calls.All(operation => operation == "getStatus") && status.Text("connectionState") == "paused"
            && status.Text("account") == "", "owned child recovery runs without a foreground poll and never replays login, handshake or capture authorization");
        check(session.ServerUrl == Website && session.Arguments.Contains("--data-dir"), "recovery retains the original session data and fixed server scope");
        session.Dispose();
        await session.BackgroundRecovery.WaitAsync(TimeSpan.FromSeconds(3));
    }

    private static async Task BoundedFailures(string root, Action<bool, string> check)
    {
        var child = ExitSource();
        var delays = new ConcurrentQueue<TimeSpan>();
        int launches = 0, running = 0;
        using var session = new AgentSession(Arguments(root), (_, _, _) =>
        {
            if (Volatile.Read(ref running) == 0) throw new IOException();
            return Task.FromResult(Status());
        }, () =>
        {
            if (Interlocked.Increment(ref launches) == 1) { Volatile.Write(ref running, 1); return child.Task; }
            return Task.FromResult(Crash());
        }, (delay, ct) => { ct.ThrowIfCancellationRequested(); delays.Enqueue(delay); return Task.CompletedTask; });
        await session.SendAsync("getStatus", startIfNeeded: true);
        Volatile.Write(ref running, 0);
        child.SetResult(Crash());
        await session.BackgroundRecovery.WaitAsync(TimeSpan.FromSeconds(3));
        check(launches == 4 && delays.Count == 3, "three failed background launches exhaust recovery without a crash loop");
    }

    private static async Task RecoveryFences(string root, Action<bool, string> check)
    {
        foreach (var fence in new[] { "dispose", "shutdown", "retired", "other-server", "other-owner", "clean-exit" })
        {
            var child = ExitSource();
            var waiting = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var arguments = Arguments(root);
            int launches = 0, running = 0;
            using var session = new AgentSession(arguments, (operation, _, _) =>
            {
                if (operation == "shutdown") return Task.FromResult(JsonSerializer.SerializeToElement(new { shuttingDown = true }));
                if (Volatile.Read(ref running) == 0) throw new IOException();
                return Task.FromResult(Status(fence == "other-server" && release.Task.IsCompleted ? "https://other.example" : Website));
            }, () => { Interlocked.Increment(ref launches); Volatile.Write(ref running, 1); return child.Task; }, async (_, ct) =>
            {
                waiting.TrySetResult();
                await release.Task.WaitAsync(ct);
            });
            await session.SendAsync("getStatus", startIfNeeded: true);
            Volatile.Write(ref running, 0);
            child.SetResult(Crash(exitCode: fence == "clean-exit" ? 0 : 7));
            if (fence != "clean-exit")
            {
                await waiting.Task.WaitAsync(TimeSpan.FromSeconds(3));
                if (fence == "dispose") session.Dispose();
                if (fence == "shutdown") await session.SendAsync("shutdown", startIfNeeded: true);
                if (fence == "retired")
                {
                    var directory = AgentSession.ArgumentValue(arguments, "--data-dir")!;
                    Directory.CreateDirectory(directory);
                    File.WriteAllText(Path.Combine(directory, DataDirectoryRetirement.RetirementFileName), "invalid fixture retirement marker");
                }
                if (fence is "other-server" or "other-owner") Volatile.Write(ref running, 1);
                release.TrySetResult();
            }
            await session.BackgroundRecovery.WaitAsync(TimeSpan.FromSeconds(3));
            check(launches == 1, "background recovery stops at the " + fence + " boundary");
        }
    }

    private static async Task StopFencesBeforeShutdown(string root, Action<bool, string> check)
    {
        var child = ExitSource();
        var stopping = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowStop = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        int launches = 0;
        using var session = new AgentSession(Arguments(root), async (operation, _, ct) =>
        {
            if (launches == 0) throw new IOException();
            if (operation == "stop") { stopping.TrySetResult(); await allowStop.Task.WaitAsync(ct); }
            return operation == "shutdown" ? JsonSerializer.SerializeToElement(new { shuttingDown = true, captureEnabled = false }) : Status();
        }, () => { Interlocked.Increment(ref launches); return child.Task; }, (_, ct) => { ct.ThrowIfCancellationRequested(); return Task.CompletedTask; });
        await session.SendAsync("getStatus", startIfNeeded: true);
        var exit = session.StopAndShutdownAsync();
        await stopping.Task.WaitAsync(TimeSpan.FromSeconds(3));
        child.SetResult(Crash());
        allowStop.SetResult();
        await exit.WaitAsync(TimeSpan.FromSeconds(3));
        await session.BackgroundRecovery.WaitAsync(TimeSpan.FromSeconds(3));
        check(launches == 1, "tray exit, update and migration fence recovery before stopped capture is acknowledged");
    }
}
