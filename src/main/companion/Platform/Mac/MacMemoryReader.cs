using System.Diagnostics;

namespace Zoo.Platform.Mac;

internal sealed class MacMemoryReader(string executable, string frameworks) : IGameMemoryReader
{
    public string Source => "mac_hearthmirror_bridge";
    private const string PartyUnavailable = "Mac 暂不支持开局前组队名单：HearthMirror 3.7.4 未提供此接口。";

    public async Task<GameMemoryResult> ReadAsync(GameMemoryQuery query, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (query == GameMemoryQuery.Party) return new(null, PartyUnavailable);
        if (query == GameMemoryQuery.Metadata) return new(null, "Mac 暂不支持大厅元数据。");
        if (!File.Exists(executable) || !Directory.Exists(Path.Combine(frameworks, "HearthMirror.framework")))
            return new(null, "Mac 暂不支持此次身份读取：缺少读取程序或 HSTracker 3.7.4。");

        using var child = new Process { StartInfo = new ProcessStartInfo(executable)
            { UseShellExecute = false, RedirectStandardOutput = true, ArgumentList = { frameworks } } };
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            child.Start();
            var output = child.StandardOutput.ReadToEndAsync(timeout.Token);
            await child.WaitForExitAsync(timeout.Token);
            string json = (await output).Trim();
            return child.ExitCode switch
            {
                0 when json.Length > 0 => new(json, null),
                2 => new(null, "not_running"),
                3 => new(null, "ambiguous_game_process"),
                4 => new(null, "mac_framework_hash_mismatch"),
                5 => new(null, "mac_framework_load_failed"),
                6 => new(null, "mac_account_unavailable"),
                8 => new(null, "mac_local_seat_unconfirmed"),
                _ => new(null, "mac_identity_read_failed")
            };
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { return new(null, "bridge_timeout"); }
        catch (Exception e) when (e is IOException or System.ComponentModel.Win32Exception)
        { return new(null, "mac_bridge_start_failed"); }
        finally
        {
            try { if (!child.HasExited) child.Kill(); }
            catch (InvalidOperationException) { }
        }
    }

    public Task WatchPartyAsync(int intervalMs, Action<string> onLine, Action<string> onFailure, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        onFailure(PartyUnavailable);
        return Task.CompletedTask;
    }
}
