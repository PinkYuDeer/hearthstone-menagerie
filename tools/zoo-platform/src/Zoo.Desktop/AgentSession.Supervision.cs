using Zoo.Agent;

namespace Zoo.Desktop;

/// <summary>Only an owned, previously ready child is eligible for recovery.</summary>
public sealed partial class AgentSession
{
    private readonly CancellationTokenSource _recoveryStopped = new();
    private readonly AgentRecoveryPolicy _recoveryPolicy = new();
    private readonly object _recoveryLaunchGate = new();
    private Func<TimeSpan, CancellationToken, Task> _recoveryDelay = Task.Delay;
    private CancellationTokenSource? _childObservation;
    private Task _backgroundRecovery = Task.CompletedTask;
    private int _recoveryDisabled;
    internal Task BackgroundRecovery => _backgroundRecovery;

    private void ObserveReadyChild(Task<AgentStartupException> child)
    {
        if (Volatile.Read(ref _recoveryDisabled) != 0) return;
        _childObservation?.Cancel();
        _childObservation?.Dispose();
        _childObservation = CancellationTokenSource.CreateLinkedTokenSource(_recoveryStopped.Token);
        var ct = _childObservation.Token;
        _backgroundRecovery = Task.Run(() => RecoverExitedChildAsync(child, ct));
    }

    private async Task RecoverExitedChildAsync(Task<AgentStartupException> child, CancellationToken ct)
    {
        var readyAt = DateTimeOffset.UtcNow;
        try
        {
            while (true)
            {
                var exit = await child.WaitAsync(ct).ConfigureAwait(false);
                if (!_recoveryPolicy.TrySchedule(exit, DateTimeOffset.UtcNow - readyAt, out var delay)) return;
                await _recoveryDelay(delay, ct).ConfigureAwait(false);
                await _requests.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    ct.ThrowIfCancellationRequested();
                    if (!ReferenceEquals(_startupExit, child)) return;
                    EnsureLiveSession();
                    // Another desktop may already have recovered the pipe. A
                    // validated status takes precedence over launching a child.
                    try
                    {
                        await SendCore("getStatus", null, 1800, ct).ConfigureAwait(false);
                        _startupExit = null;
                        return;
                    }
                    catch (Exception error) when (error is IOException or TimeoutException or OperationCanceledException)
                    { ct.ThrowIfCancellationRequested(); }

                    _startupPipeReady = false;
                    try
                    {
                        lock (_recoveryLaunchGate)
                        {
                            ct.ThrowIfCancellationRequested();
                            child = _start();
                        }
                        _startupExit = child;
                        await WaitForStartupAsync(child, ct).ConfigureAwait(false);
                        _startupPipeReady = true;
                        if (child.IsCompletedSuccessfully && child.Result.Code == "DATA_IN_USE")
                        { _startupExit = null; return; }
                    }
                    catch (AgentStartupException error)
                    {
                        // A synchronous launch failure has no process to await.
                        if (ReferenceEquals(_startupExit, child) && !child.IsCompleted) return;
                        child = Task.FromResult(error);
                        _startupExit = child;
                    }
                    catch (Exception error) when (error is IOException or TimeoutException or OperationCanceledException)
                    {
                        ct.ThrowIfCancellationRequested();
                        // Never spawn another process while a launched child is
                        // still alive but its pipe has not become ready.
                    }
                    readyAt = DateTimeOffset.UtcNow;
                }
                finally { _requests.Release(); }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception error) when (error is InvalidOperationException or UnauthorizedAccessException or IOException)
        { /* Preview, migration, server-scope and ownership fences end recovery. */ }
    }

    private void DisableBackgroundRecovery()
    {
        lock (_recoveryLaunchGate)
            if (Interlocked.Exchange(ref _recoveryDisabled, 1) == 0) _recoveryStopped.Cancel();
    }

    // Disposing the Desktop session only ends supervision; Agent exit/drain is
    // still performed by the explicit, existing StopAndShutdownAsync path.
    public void Dispose() => DisableBackgroundRecovery();
}

internal sealed class AgentRecoveryPolicy
{
    private static readonly TimeSpan[] Delays = [TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(30)];
    private int attempts;

    internal bool TrySchedule(AgentStartupException exit, TimeSpan uptime, out TimeSpan delay)
    {
        delay = default;
        // Successful process termination is intentional; authorization,
        // configuration and data ownership fences need an explicit user action.
        if (exit.ExitCode == 0 || exit.Code is not (AgentStartupErrors.Unknown or "LOCAL_STORAGE_FAILED")) return false;
        if (uptime >= TimeSpan.FromMinutes(5)) attempts = 0;
        if (attempts == Delays.Length) return false;
        delay = Delays[attempts++];
        return true;
    }
}
