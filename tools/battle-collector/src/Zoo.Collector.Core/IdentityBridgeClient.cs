using System.Diagnostics;
using System.Text.Json;

namespace Zoo.Collector.Core;

/// <summary>Subprocess protocol adapter, with no Windows or third party library references.</summary>
public sealed class IdentityBridgeClient
{
    public async Task<IdentityObservation> ReadAsync(string bridgeExecutablePath, string libraryDirectory,
        CancellationToken cancellationToken = default, bool metadataOnly = false)
    {
        var run = await RunAsync(bridgeExecutablePath, libraryDirectory, metadataOnly ? "--metadata-only" : null, cancellationToken)
            .ConfigureAwait(false);
        if(run.Failure is not null) return Failure(run.Failure);
        try
        {
            var observation = JsonSerializer.Deserialize<IdentityObservation>(run.Json!, CollectorJson.Options);
            if(observation?.Players == null || string.IsNullOrWhiteSpace(observation.Source))
                return Failure("bridge_protocol_invalid");
            // Completeness is required for direct identities; display names never stand in for IDs.
            if(observation.Account != null && !ValidAccount(observation.Account))
                return Failure("bridge_account_invalid");
            if(observation.Players.Any(p => p.Account != null && !ValidAccount(p.Account)))
                return Failure("bridge_lobby_account_invalid");
            return observation;
        }
        catch(Exception ex) when(ex is JsonException or InvalidOperationException) { return Failure("bridge_error:" + ex.GetType().Name); }
    }

    /// <summary>
    /// Reads the pre-game Battlegrounds party roster with <c>--party</c>. Protocol, process and
    /// timeout problems return a failure observation with a diagnostic; only caller cancellation throws.
    /// </summary>
    public async Task<PartyRosterObservation> ReadPartyAsync(string bridgeExecutablePath, string libraryDirectory,
        CancellationToken cancellationToken = default)
    {
        var run = await RunAsync(bridgeExecutablePath, libraryDirectory, "--party", cancellationToken).ConfigureAwait(false);
        if(run.Failure is not null) return PartyRosterObservation.Failure(run.Failure);
        try
        {
            return PartyRosterValidation.Validate(
                JsonSerializer.Deserialize<PartyRosterObservation>(run.Json!, CollectorJson.Options));
        }
        catch(Exception ex) when(ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
        {
            return PartyRosterObservation.Failure("party_protocol_invalid:" + ex.GetType().Name);
        }
    }

    private static async Task<(string? Json, string? Failure)> RunAsync(string bridgeExecutablePath, string libraryDirectory,
        string? mode, CancellationToken cancellationToken)
    {
        if(!File.Exists(bridgeExecutablePath)) return (null, "bridge_missing");
        if(string.IsNullOrWhiteSpace(libraryDirectory)) return (null, "library_dir_required");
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
        if(OperatingSystem.IsWindows())
        {
            var games = Process.GetProcessesByName("Hearthstone");
            try
            {
                if(games.Length > 1) return (null, "ambiguous_game_process");
                if(games.Length == 1)
                {
                    start.ArgumentList.Add("--process-id");
                    start.ArgumentList.Add(games[0].Id.ToString(System.Globalization.CultureInfo.InvariantCulture));
                }
            }
            finally { foreach(var game in games) game.Dispose(); }
        }
        if(mode is not null) start.ArgumentList.Add(mode);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        using var process = new Process { StartInfo = start };
        try
        {
            if(!process.Start()) return (null, "bridge_start_failed");
            // Drain both pipes concurrently to prevent a verbose dependency from blocking exit.
            var stdout = process.StandardOutput.ReadToEndAsync(timeout.Token);
            var stderr = process.StandardError.ReadToEndAsync(timeout.Token);
            await process.WaitForExitAsync(timeout.Token).ConfigureAwait(false);
            var json = (await stdout.ConfigureAwait(false)).Trim();
            await stderr.ConfigureAwait(false);
            if(process.ExitCode != 0) return (null, "bridge_exit:" + process.ExitCode);
            return (json, null);
        }
        catch(OperationCanceledException) when(!cancellationToken.IsCancellationRequested)
        {
            return (null, "bridge_timeout");
        }
        catch(OperationCanceledException) { throw; }
        catch(Exception ex) when(ex is IOException or System.ComponentModel.Win32Exception or
            InvalidOperationException or UnauthorizedAccessException)
        {
            return (null, "bridge_error:" + ex.GetType().Name);
        }
        finally
        {
            try { if(process.Id != 0 && !process.HasExited) process.Kill(entireProcessTree: true); }
            catch(InvalidOperationException) { }
            catch(System.ComponentModel.Win32Exception) { }
        }
    }

    private static bool ValidAccount(AccountKey account) =>
        ulong.TryParse(account.Hi, out _) && ulong.TryParse(account.Lo, out var lo) && lo != 0;

    private static IdentityObservation Failure(string diagnostic) =>
        new(null, null, null, Array.Empty<LobbyParticipant>(), "windows_hearthmirror_bridge",
            DateTimeOffset.UtcNow, diagnostic);
}
