using System.Diagnostics;
using System.Text.Json;

namespace Zoo.Desktop;

public sealed partial class AgentSession
{
    // Pipe readiness is not a login result: the remembered v2 device may still
    // be waiting for its first server verification. Never publish that interim
    // anonymous status as a completed startup.
    internal async Task<JsonElement> GetStartupStatusAsync(CancellationToken ct,
        TimeSpan? restoreTimeout = null)
    {
        var elapsed = Stopwatch.StartNew();
        var timeout = restoreTimeout ?? TimeSpan.FromSeconds(20);
        var startIfNeeded = true;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            var status = await SendAsync("getStatus", startIfNeeded: startIfNeeded);
            startIfNeeded = false;
            ct.ThrowIfCancellationRequested();
            if (!status.Flag("loginRestorePending")) return status;
            if (ConnectionPresentation.State(status) == "offline")
                throw new IOException("登录状态暂时无法确认，请重试连接。");
            if (elapsed.Elapsed >= timeout)
                throw new TimeoutException("登录状态确认超时，请重试连接。");
            await Task.Delay(TimeSpan.FromMilliseconds(150), ct);
        }
    }
}
