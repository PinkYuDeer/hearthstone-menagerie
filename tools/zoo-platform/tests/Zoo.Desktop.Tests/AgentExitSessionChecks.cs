using System.Collections.Concurrent;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Desktop;

internal static class AgentExitSessionChecks
{
    private const string Website = "https://exit-check.example";
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value);
    private static string[] Arguments(string root) => ["--data-dir", root, "--fixed-server", Website];

    public static async Task RunAsync(string root, Action<bool, string> check)
    {
        await SlowRequestCannotBlockExit(root, check);
        await FailedExitAllowsRetry(root, check);
        await StartingChildMustNotOutliveExit(root, check);
    }

    private static async Task SlowRequestCannotBlockExit(string root, Action<bool, string> check)
    {
        var calls = new ConcurrentQueue<string>();
        var polling = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finishPoll = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var stopping = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finishStop = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var launches = 0;
        using var session = new AgentSession(Arguments(root), async (operation, arguments, ct) =>
        {
            calls.Enqueue(operation);
            if (operation == "pollWebLogin")
            {
                polling.TrySetResult();
                await finishPoll.Task.WaitAsync(ct);
                throw new IOException();
            }
            if (operation == "stop")
            {
                check(Json(arguments!).GetProperty("forExit").GetBoolean(),
                    "application exit stops capture without replacing the user's reconnect choice with a persistent pause");
                stopping.TrySetResult();
                await finishStop.Task.WaitAsync(ct);
                return Json(new { captureEnabled = false, pendingFrames = 3 });
            }
            if (operation == "shutdown") return Json(new { shuttingDown = true, captureEnabled = false });
            throw new IOException();
        }, () => { Interlocked.Increment(ref launches); return Task.FromResult(new AgentStartupException("LOCAL_STORAGE_FAILED", 7)); });
        var poll = session.SendAsync("pollWebLogin", startIfNeeded: true);
        await polling.Task.WaitAsync(TimeSpan.FromSeconds(3));
        var queuedRefresh = session.SendAsync("getStatus", startIfNeeded: true);
        var exit = session.StopAndShutdownAsync();
        await stopping.Task.WaitAsync(TimeSpan.FromSeconds(3));
        check(!poll.IsCompleted && !queuedRefresh.IsCompleted,
            "exit reaches the Agent while a network poll and queued foreground refresh are outstanding");
        try { await session.SendAsync("getStatus", startIfNeeded: true); check(false, "exiting session should reject new refreshes"); }
        catch (InvalidOperationException) { check(true, "new foreground refresh cannot start an Agent while exit is pending"); }
        try { await session.StopAndShutdownAsync(); check(false, "duplicate exit should reject"); }
        catch (InvalidOperationException) { check(true, "a concurrent exit cannot issue another stop operation"); }
        finishStop.SetResult();
        await exit.WaitAsync(TimeSpan.FromSeconds(3));
        finishPoll.SetResult();
        foreach (var request in new[] { poll, queuedRefresh })
        {
            try { await request; check(false, "old foreground requests cannot restart a successfully closed session"); }
            catch (InvalidOperationException) { check(true, "in-flight and queued refreshes respect confirmed application exit"); }
        }
        await session.StopAndShutdownAsync();
        check(launches == 0 && calls.SequenceEqual(["pollWebLogin", "stop", "shutdown"]),
            "successful exit never replays queued requests or launches a replacement Agent");
    }

    private static async Task FailedExitAllowsRetry(string root, Action<bool, string> check)
    {
        var child = new TaskCompletionSource<AgentStartupException>(TaskCreationOptions.RunContinuationsAsynchronously);
        var running = false;
        var launches = 0;
        var stopAttempts = 0;
        using var session = new AgentSession(Arguments(root), (operation, _, _) =>
        {
            if (operation == "stop") return Task.FromResult(Json(new { captureEnabled = stopAttempts++ == 0 }));
            if (operation == "shutdown")
            {
                running = false;
                child.TrySetResult(new AgentStartupException(AgentStartupErrors.Unknown, 0));
                return Task.FromResult(Json(new { shuttingDown = true, captureEnabled = false }));
            }
            if (!running) throw new IOException();
            return Task.FromResult(Json(new { serverUrl = Website }));
        }, () => { launches++; running = true; return child.Task; });
        try { await session.StopAndShutdownAsync(); check(false, "unconfirmed stop should reject"); }
        catch (InvalidOperationException) { }
        var status = await session.SendAsync("getStatus", startIfNeeded: true);
        check(launches == 1 && status.Text("serverUrl") == Website,
            "a rejected exit restores explicit foreground reconnect without silently discarding the session");
        await session.StopAndShutdownAsync();
        check(stopAttempts == 2, "a rejected exit can be retried through the normal stop and shutdown path");
        try { await session.SendAsync("getStatus", startIfNeeded: true); check(false, "confirmed exit should block foreground restart"); }
        catch (InvalidOperationException) { check(launches == 1, "confirmed exit remains fenced until the desktop reports a later failure"); }
        session.ResumeAfterFailedExit();
        status = await session.SendAsync("getStatus", startIfNeeded: true);
        check(launches == 2 && status.Text("serverUrl") == Website,
            "failed migration, update or window shutdown can restore explicit reconnect after the Agent has stopped");
        await session.StopAndShutdownAsync();
    }

    private static async Task StartingChildMustNotOutliveExit(string root, Action<bool, string> check)
    {
        var child = new TaskCompletionSource<AgentStartupException>(TaskCreationOptions.RunContinuationsAsynchronously);
        var probing = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finishProbe = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var statusRequests = 0;
        using var session = new AgentSession(Arguments(root), async (operation, _, ct) =>
        {
            if (operation != "getStatus") throw new TimeoutException();
            if (Interlocked.Increment(ref statusRequests) == 1) throw new IOException();
            probing.TrySetResult();
            await finishProbe.Task.WaitAsync(ct);
            return Json(new { serverUrl = Website });
        }, () => child.Task);
        var startup = session.SendAsync("getStatus", startIfNeeded: true);
        await probing.Task.WaitAsync(TimeSpan.FromSeconds(3));
        try { await session.StopAndShutdownAsync(); check(false, "an owned starting process must prevent an unconfirmed exit"); }
        catch (TimeoutException)
        {
            check(!AgentExit.IsRunning(root) && !startup.IsCompleted,
                "an owned child without a data lock is still treated as alive when exit IPC times out");
        }
        child.SetResult(new AgentStartupException(AgentStartupErrors.Unknown, 0));
        finishProbe.SetResult();
        await startup;
        await session.StopAndShutdownAsync();
        check(true, "a confirmed child exit permits retry after an interrupted startup");
    }
}
