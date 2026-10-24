using System.Diagnostics;
using System.Reflection;
using System.Text.Json;

static Task NoDelay(TimeSpan _) => Task.CompletedTask;
static void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}
static async Task ExpectFailure(Func<Task> operation, string? message = null)
{
    try { await operation(); }
    catch (Exception error)
    {
        if (message is not null) Check(error.Message == message, "unexpected_failure_code");
        return;
    }
    throw new Exception("expected_failure");
}
static void Pending(string filename, object? value = null) => File.WriteAllText(filename,
    JsonSerializer.Serialize(value ?? new { id = TunnelRestartProtocol.TargetId, domain = TunnelRestartProtocol.Domain, wasEnabled = true }));

if (args.Length == 2 && args[0] == "--crash-after-marker")
{
    await TunnelRestartProtocol.RunAsync(true, true, args[1], enabled =>
    {
        if (!enabled) Environment.Exit(23);
        return Task.CompletedTask;
    }, NoDelay);
    throw new Exception("crash_was_not_injected");
}

var temporary = Path.Combine(Path.GetTempPath(), "zoo-sakura-restart-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(temporary);
var passed = 0;
try
{
    async Task Run(string name, Func<string, Task> body)
    {
        var directory = Path.Combine(temporary, name);
        Directory.CreateDirectory(directory);
        await body(Path.Combine(directory, "pending.json"));
        passed++;
    }
    await Run("normal", async pending =>
    {
        var states = new List<bool>();
        await TunnelRestartProtocol.RunAsync(true, true, pending, enabled =>
        {
            Check(File.Exists(pending), "marker_must_exist_before_off_and_until_on_ack");
            using var document = JsonDocument.Parse(File.ReadAllText(pending));
            Check(document.RootElement.EnumerateObject().Count() == 3, "marker_contains_unexpected_fields");
            states.Add(enabled);
            return Task.CompletedTask;
        }, NoDelay);
        Check(states.SequenceEqual(new[] { false, true }), "normal_restart_sequence");
        Check(!File.Exists(pending), "marker_not_cleared_after_ack");
    });
    await Run("manually_disabled", async pending =>
    {
        var called = false;
        await ExpectFailure(() => TunnelRestartProtocol.RunAsync(false, true, pending,
            _ => { called = true; return Task.CompletedTask; }, NoDelay), "target_not_ready_for_restart");
        Check(!called && !File.Exists(pending), "manual_disable_was_changed");
    });
    await Run("restore_only", async pending =>
    {
        Pending(pending);
        var states = new List<bool>();
        await TunnelRestartProtocol.RunAsync(false, true, pending,
            enabled => { states.Add(enabled); return Task.CompletedTask; }, NoDelay);
        Check(states.SequenceEqual(new[] { true }), "recovery_must_not_disable_again");
        Check(!File.Exists(pending), "recovery_marker_not_cleared");
    });
    await Run("reject_foreign_marker", async pending =>
    {
        foreach (var marker in new object[] {
            new { id = 1, domain = TunnelRestartProtocol.Domain, wasEnabled = true },
            new { id = TunnelRestartProtocol.TargetId, domain = "other.example", wasEnabled = true },
            new { id = TunnelRestartProtocol.TargetId, domain = TunnelRestartProtocol.Domain, wasEnabled = false } })
        {
            Pending(pending, marker);
            await ExpectFailure(() => TunnelRestartProtocol.RunAsync(false, true, pending,
                _ => throw new Exception("foreign_marker_changed_target"), NoDelay), "invalid_restart_pending");
        }
    });
    await Run("off_ack_failure", async pending =>
    {
        var states = new List<bool>();
        await ExpectFailure(() => TunnelRestartProtocol.RunAsync(true, true, pending, enabled =>
        {
            states.Add(enabled);
            if (!enabled) throw new Exception("off_ack_failed");
            return Task.CompletedTask;
        }, NoDelay), "off_ack_failed");
        Check(states.SequenceEqual(new[] { false, true }), "off_failure_did_not_restore_on");
        Check(!File.Exists(pending), "successful_restore_did_not_clear_marker");
    });
    await Run("on_ack_retries", async pending =>
    {
        var tries = 0;
        await TunnelRestartProtocol.RunAsync(true, true, pending, enabled =>
        {
            if (enabled && ++tries < 3) throw new Exception("temporary_on_failure");
            return Task.CompletedTask;
        }, NoDelay);
        Check(tries == 3 && !File.Exists(pending), "on_ack_was_not_retried");
    });
    await Run("failed_restore_remains_recoverable", async pending =>
    {
        await ExpectFailure(() => TunnelRestartProtocol.RunAsync(true, true, pending,
            enabled => enabled ? throw new Exception("on_unavailable") : Task.CompletedTask, NoDelay));
        Check(File.Exists(pending), "failure_lost_recovery_marker");
        var states = new List<bool>();
        await TunnelRestartProtocol.RunAsync(false, true, pending,
            enabled => { states.Add(enabled); return Task.CompletedTask; }, NoDelay);
        Check(states.SequenceEqual(new[] { true }) && !File.Exists(pending), "later_run_did_not_recover");
    });
    await Run("crash_recovery", async pending =>
    {
        var start = new ProcessStartInfo("dotnet") { UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardError = true, RedirectStandardOutput = true };
        foreach (var argument in new[] { Assembly.GetExecutingAssembly().Location, "--crash-after-marker", pending }) start.ArgumentList.Add(argument);
        using var child = Process.Start(start)!;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await child.WaitForExitAsync(timeout.Token);
        Check(child.ExitCode == 23 && File.Exists(pending), "crash_did_not_preserve_marker");
        var states = new List<bool>();
        await TunnelRestartProtocol.RunAsync(false, true, pending,
            enabled => { states.Add(enabled); return Task.CompletedTask; }, NoDelay);
        Check(states.SequenceEqual(new[] { true }) && !File.Exists(pending), "crashed_owner_was_not_recovered");
    });
    await Run("concurrent_controllers", async pending =>
    {
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var proceed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var first = TunnelRestartProtocol.RunAsync(true, true, pending, async enabled =>
        {
            if (!enabled) { entered.SetResult(); await proceed.Task; }
        }, NoDelay);
        await entered.Task;
        await ExpectFailure(() => TunnelRestartProtocol.RunAsync(true, true, pending,
            _ => throw new Exception("concurrent_controller_changed_target"), NoDelay));
        proceed.SetResult();
        await first;
    });
    Console.WriteLine(JsonSerializer.Serialize(new { tests = passed, passed, status = "ready" }));
}
finally { Directory.Delete(temporary, recursive: true); }
