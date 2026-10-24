using System.Diagnostics;
using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Confirm stopped capture and process exit before removing the tray.</summary>
public static class AgentExit
{
    private static readonly TimeSpan DrainTimeout = TimeSpan.FromMinutes(2);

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

                // Stopping capture only prevents new reads. The Agent must stay
                // alive long enough to deliver the immutable local journal before
                // the UI asks it to exit; otherwise a normal tray exit strands
                // semantic events and blocks the next pairing forever.
                var drainUntil = DateTimeOffset.UtcNow + DrainTimeout;
                while (true)
                {
                    var status = await send("getStatus");
                    if (!status.TryGetProperty("pendingFrames", out var pending) ||
                        (pending.ValueKind != JsonValueKind.Number && pending.ValueKind != JsonValueKind.String) ||
                        !long.TryParse(pending.ToString(), out var count) || count <= 0) break;
                    if (DateTimeOffset.UtcNow >= drainUntil)
                        throw new InvalidOperationException("采集已停止，但旧会话仍有待同步数据。请保持应用运行并检查网络后重试；本地缓存已保留。");
                    await Task.Delay(500);
                }
            }

            var shutdown = await send(forUpdate ? "shutdownForUpdate" : "shutdown");
            if (!shutdown.TryGetProperty("shuttingDown", out var acknowledged) || acknowledged.ValueKind != JsonValueKind.True)
                throw new InvalidOperationException("后台未确认退出请求，请重试。");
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
