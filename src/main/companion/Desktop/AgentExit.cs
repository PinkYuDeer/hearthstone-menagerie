using System.Diagnostics;
using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Confirm stopped capture and process exit before removing the tray.</summary>
public static class AgentExit
{
    public static bool IsRunning(string dataDirectory)
    {
        try
        {
            using var instanceLock = new FileStream(Path.Combine(dataDirectory, "agent.lock"),
                FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            return false;
        }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
        catch (IOException) { return true; }
    }

    public static Task StopAndShutdownAsync(Func<string, Task<JsonElement>> send, Func<bool> isRunning)
        => ShutdownAsync(send, isRunning, forUpdate: false);

    // Update keeps the durable outbox and authorization intact. It must not
    // depend on network delivery or turn a restart into a manual capture pause.
    public static Task ShutdownForUpdateAsync(Func<string, Task<JsonElement>> send, Func<bool> isRunning)
        => ShutdownAsync(send, isRunning, forUpdate: true);

    private static async Task ShutdownAsync(Func<string, Task<JsonElement>> send, Func<bool> isRunning, bool forUpdate)
    {
        try
        {
            if (!forUpdate)
            {
                var stopped = await send("stop");
                if (!stopped.TryGetProperty("captureEnabled", out var capture) || capture.ValueKind != JsonValueKind.False)
                    throw new InvalidOperationException("后台尚未确认停止采集，请重试。");

                // The durable outbox belongs to the next launch as well. An
                // offline receiver or a local-only control record must not keep
                // the application open. Agent shutdown still refuses any parsed
                // evidence that it has not safely committed to local storage.
            }

            var shutdown = await send(forUpdate ? "shutdownForUpdate" : "shutdown");
            if (!shutdown.TryGetProperty("shuttingDown", out var acknowledged) || acknowledged.ValueKind != JsonValueKind.True)
                throw new InvalidOperationException("后台未确认退出请求，请重试。");
            // Older Agents acknowledge only shuttingDown. The preceding stop
            // already confirmed capture is disabled; still reject an explicit
            // contradictory response and wait for process/lock release below.
            if (!forUpdate && shutdown.TryGetProperty("captureEnabled", out var captureStopped) && captureStopped.ValueKind != JsonValueKind.False)
                throw new InvalidOperationException("后台尚未确认停止采集，请重试。");
        }
        catch (Exception e) when (e is IOException or TimeoutException or OperationCanceledException)
        {
            // A disconnected UI is not evidence that capture stopped. The same
            // exclusive lock held by AgentHost must be available before exiting.
            if (isRunning()) throw;
            return;
        }
        var elapsed = Stopwatch.StartNew();
        while (isRunning())
        {
            if (elapsed.Elapsed > TimeSpan.FromSeconds(5))
                throw new InvalidOperationException("停止请求已发送，但采集后台仍在退出中。请稍后重试；本地缓存已保留。");
            await Task.Delay(100);
        }
    }
}
