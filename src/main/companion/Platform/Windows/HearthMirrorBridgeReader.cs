using System.Diagnostics;
using System.Globalization;

namespace Zoo.Platform.Windows;

/// <summary>
/// 启动 x64 的身份读取程序（HearthMirror）读炉石内存。只负责进程：
/// 读取程序输出的 JSON 由平台无关的 IdentityBridgeClient 解析与校验。
/// </summary>
public sealed class HearthMirrorBridgeReader(string bridgeExecutablePath, string libraryDirectory, IGameEnvironment game)
    : IGameMemoryReader
{
    public async Task<GameMemoryResult> ReadAsync(GameMemoryQuery query, CancellationToken cancellationToken)
    {
        var start = CreateStart(out var failure);
        if (start is null) return new(null, failure);
        string? mode = query switch
        {
            GameMemoryQuery.Metadata => "--metadata-only",
            GameMemoryQuery.Party => "--party",
            _ => null
        };
        if (mode is not null) start.ArgumentList.Add(mode);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        using var process = new Process { StartInfo = start };
        try
        {
            if (!process.Start()) return new(null, "bridge_start_failed");
            // Drain both pipes concurrently to prevent a verbose dependency from blocking exit.
            var stdout = process.StandardOutput.ReadToEndAsync(timeout.Token);
            var stderr = process.StandardError.ReadToEndAsync(timeout.Token);
            await process.WaitForExitAsync(timeout.Token).ConfigureAwait(false);
            var json = (await stdout.ConfigureAwait(false)).Trim();
            await stderr.ConfigureAwait(false);
            if (process.ExitCode != 0) return new(null, "bridge_exit:" + process.ExitCode);
            return new(json, null);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return new(null, "bridge_timeout");
        }
        catch (Exception ex) when (ex is IOException or System.ComponentModel.Win32Exception or
            InvalidOperationException or UnauthorizedAccessException)
        {
            return new(null, "bridge_error:" + ex.GetType().Name);
        }
        finally
        {
            Kill(process);
        }
    }

    public async Task WatchPartyAsync(int intervalMs, Action<string> onLine, Action<string> onFailure,
        CancellationToken cancellationToken)
    {
        var start = CreateStart(out var failure);
        if (start is null)
        {
            onFailure(failure!);
            return;
        }
        start.ArgumentList.Add("--party-watch");
        start.ArgumentList.Add("--interval-ms");
        start.ArgumentList.Add(intervalMs.ToString(CultureInfo.InvariantCulture));
        start.ArgumentList.Add("--parent-pid");
        start.ArgumentList.Add(Environment.ProcessId.ToString(CultureInfo.InvariantCulture));
        using var process = new Process { StartInfo = start };
        Task? stderr = null;
        try
        {
            if (!process.Start())
            {
                onFailure("bridge_start_failed");
                return;
            }
            // Drain stderr so a verbose dependency cannot block the bridge.
            stderr = process.StandardError.ReadToEndAsync(cancellationToken);
            while (true)
            {
                var line = await process.StandardOutput.ReadLineAsync(cancellationToken).ConfigureAwait(false);
                if (line is null) break;
                if (string.IsNullOrWhiteSpace(line)) continue;
                onLine(line);
            }
            await process.WaitForExitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { }
        catch (Exception ex) when (ex is IOException or System.ComponentModel.Win32Exception or
            InvalidOperationException or UnauthorizedAccessException)
        {
            onFailure("bridge_error:" + ex.GetType().Name);
        }
        finally
        {
            Kill(process);
            if (stderr is not null)
            {
                try { await stderr.ConfigureAwait(false); }
                catch (Exception) { }
            }
        }
    }

    private ProcessStartInfo? CreateStart(out string? failure)
    {
        failure = null;
        if (!File.Exists(bridgeExecutablePath))
        {
            failure = "bridge_missing";
            return null;
        }
        if (string.IsNullOrWhiteSpace(libraryDirectory))
        {
            failure = "library_dir_required";
            return null;
        }
        var start = new ProcessStartInfo
        {
            FileName = Path.GetFullPath(bridgeExecutablePath),
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = System.Text.Encoding.UTF8,
            WorkingDirectory = Path.GetDirectoryName(Path.GetFullPath(bridgeExecutablePath))!
        };
        start.ArgumentList.Add("--library-dir");
        start.ArgumentList.Add(Path.GetFullPath(libraryDirectory));
        // The modern native-width host discovers the game. Legacy Framework process
        // enumeration can omit it, so the exact process is supplied when known.
        var games = game.GameProcessIds();
        if (games.Count > 1)
        {
            failure = "ambiguous_game_process";
            return null;
        }
        if (games.Count == 1)
        {
            start.ArgumentList.Add("--process-id");
            start.ArgumentList.Add(games[0].ToString(CultureInfo.InvariantCulture));
        }
        return start;
    }

    private static void Kill(Process process)
    {
        try
        {
            if (process.Id != 0 && !process.HasExited) process.Kill(entireProcessTree: true);
        }
        catch (InvalidOperationException) { }
        catch (System.ComponentModel.Win32Exception) { }
    }
}
