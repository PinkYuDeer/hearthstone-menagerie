using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Zoo.Agent;

// This is a connection continuity proof, never a Hearthstone game UUID. Raw
// network fields and spectator capabilities stay inside this bounded reader.
public sealed partial class NativeConnectionIdentity(Func<FileStream, string>? fileIdentity = null)
{
    public const int MaximumScanBytes = 256 * 1024;
    public const int MaximumScanLines = 4096;
    public const int MaximumConnectionDelaySeconds = 30;
    private readonly Func<FileStream, string> identity = fileIdentity ?? WindowsFileIdentity.Read;
    private sealed record FileFence(string Id, long Length, string Prefix, string Tail, bool Reset);
    private readonly Dictionary<string, FileFence> fences = new(StringComparer.OrdinalIgnoreCase);
    private static readonly UTF8Encoding Utf8 = new(false, true);

    [GeneratedRegex(@"^[DIW] (?<time>\d{2}:\d{2}:\d{2}\.\d{1,7}) (?:\[GameNetLogger\] )?Network\.GotoGameServe\(\) - address=\s*(?<address>[^,\s]+),\s*game=(?<game>\d+),\s*client=(?<client>\d+),\s*spectateKey=[^\s]*\s+reconnecting=(?<reconnect>False|True)\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex ConnectionLine();
    [GeneratedRegex(@"^[DIW] (?<time>\d{2}:\d{2}:\d{2}\.\d{1,7}) ", RegexOptions.CultureInvariant)]
    private static partial Regex ClockLine();
    [GeneratedRegex(@"^[DIW] \d{2}:\d{2}:\d{2}\.\d{1,7} (?:\[GameNetLogger\] )?Network\.GotoGameServe\(\) - gameConnectionDisconnected (?:True|False), IsRestoringGameState: (?:True|False)\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex ConnectionStatusLine();

    // sourcePath is the exact staged Power source, not today's latest launch.
    public string? Resolve(string sourcePath, string createGameLogTime)
    {
        if (!TryClock(createGameLogTime, out var gameTime)) return null;
        try
        {
            string directory = Path.GetDirectoryName(Path.GetFullPath(sourcePath))!;
            string primary = Path.Combine(directory, "GameNetLogger.log"), fallback = Path.Combine(directory, "Hearthstone.log");
            string? path = File.Exists(primary) && new FileInfo(primary).Length > 0 ? primary : File.Exists(fallback) ? fallback : null;
            if (path is null) return null;
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            string id = identity(stream); long end = stream.Length;
            if (fences.TryGetValue(path, out var prior) && (prior.Reset || prior.Id != id || end < prior.Length
                || WindowsFileIdentity.Fingerprint(stream, int.Parse(prior.Prefix.AsSpan(0, prior.Prefix.IndexOf(':')), CultureInfo.InvariantCulture)) != prior.Prefix
                || Tail(stream, prior.Length) != prior.Tail))
            {
                fences[path] = prior with { Reset = true }; return null;
            }
            string prefix = WindowsFileIdentity.Fingerprint(stream), tail = Tail(stream, end);
            long start = Math.Max(0, end - MaximumScanBytes);
            byte[] bytes = new byte[(int)(end - start)]; stream.Position = start; stream.ReadExactly(bytes);
            using (var current = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                if (identity(current) != id || current.Length < end || Tail(current, end) != tail) return null;
            if (fences.Count >= 4 && !fences.ContainsKey(path)) fences.Clear();
            fences[path] = new(id, end, prefix, tail, false);
            int from = start == 0 ? 0 : Array.IndexOf(bytes, (byte)10) + 1;
            int through = Array.LastIndexOf(bytes, (byte)10);
            if (from < 0 || through < from) return null;
            string[] lines = Utf8.GetString(bytes, from, through - from).Split('\n');
            if (lines.Length > MaximumScanLines) return null;
            string? originalTuple = null, originalTime = null, selected = null;
            double? lastClock = null;
            foreach (string raw in lines)
            {
                string line = raw.TrimEnd('\r').TrimStart('\uFEFF');
                bool connection = line.Contains("Network.GotoGameServe() -", StringComparison.Ordinal) && !ConnectionStatusLine().IsMatch(line);
                bool spectator = line.Contains("Begin Spectating", StringComparison.Ordinal)
                    || line.Contains("IsSpectating=True", StringComparison.Ordinal) || line.Contains("IsSpectating: True", StringComparison.Ordinal);
                if (!connection && !spectator) continue;
                var clock = ClockLine().Match(line);
                if (!clock.Success || !TryClock(clock.Groups["time"].Value, out var logTime))
                { originalTuple = originalTime = selected = null; continue; }
                double seconds = (logTime - gameTime).TotalSeconds;
                if (seconds > 43200) seconds -= 86400;
                if (seconds < -43200) seconds += 86400;
                // Later network activity cannot choose the identity of an older
                // staged CREATE_GAME. A new false record still changes its key.
                if (seconds > 0) continue;
                if (lastClock is double last && seconds < last)
                { originalTuple = originalTime = selected = null; }
                lastClock = seconds;
                var match = ConnectionLine().Match(line);
                if (spectator || line.Length > 4096 || !match.Success
                    || !ulong.TryParse(match.Groups["game"].Value, CultureInfo.InvariantCulture, out ulong game) || game == 0
                    || !ulong.TryParse(match.Groups["client"].Value, CultureInfo.InvariantCulture, out ulong client) || client == 0
                    || NormalizeAddress(match.Groups["address"].Value) is not string address)
                { originalTuple = originalTime = selected = null; continue; }
                string tuple = Hash(address + "\n" + game.ToString(CultureInfo.InvariantCulture) + "\n" + client.ToString(CultureInfo.InvariantCulture));
                if (match.Groups["reconnect"].Value == "False")
                { originalTuple = tuple; originalTime = logTime.ToString("c", CultureInfo.InvariantCulture); }
                else if (tuple != originalTuple)
                { originalTuple = originalTime = selected = null; continue; }
                selected = seconds >= -MaximumConnectionDelaySeconds && originalTime is not null
                    ? Hash("zoo-native-connection-v1\n" + SemanticSourceContext.SessionId(sourcePath) + "\n" + originalTime + "\n" + tuple) : null;
            }
            return selected;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or DecoderFallbackException or ArgumentException)
        { return null; }
    }

    public void Reset() => fences.Clear();
    private static bool TryClock(string value, out TimeSpan clock) => TimeSpan.TryParseExact(value,
        new[] { @"hh\:mm\:ss\.f", @"hh\:mm\:ss\.ff", @"hh\:mm\:ss\.fff", @"hh\:mm\:ss\.ffff", @"hh\:mm\:ss\.fffff", @"hh\:mm\:ss\.ffffff", @"hh\:mm\:ss\.fffffff" },
        CultureInfo.InvariantCulture, out clock) && clock >= TimeSpan.Zero && clock < TimeSpan.FromDays(1);
    private static string Hash(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    private static string Tail(FileStream stream, long end)
    {
        int count = (int)Math.Min(64, end); byte[] bytes = new byte[count]; stream.Position = end - count;
        stream.ReadExactly(bytes); return Convert.ToHexStringLower(SHA256.HashData(bytes));
    }
    private static string? NormalizeAddress(string address)
    {
        if (address.Length > 255 || address.Any(char.IsControl) || !Uri.TryCreate("tcp://" + address, UriKind.Absolute, out var uri)
            || uri.Port is < 1 or > 65535 || uri.AbsolutePath != "/" || uri.Query.Length != 0 || uri.Fragment.Length != 0 || uri.UserInfo.Length != 0
            || Uri.CheckHostName(uri.Host) is UriHostNameType.Unknown) return null;
        string host = IPAddress.TryParse(uri.Host.Trim('[', ']'), out var ip) ? ip.ToString() : uri.IdnHost.ToLowerInvariant();
        return host + ":" + uri.Port.ToString(CultureInfo.InvariantCulture);
    }
}

public sealed partial class LocalSemanticCollector
{
    private NativeConnectionIdentity? nativeConnectionIdentity;
    private string? nativeConnectionPendingSession, nativeConnectionPendingKey;
    private string? nativeConnectionBoundSession, nativeConnectionBoundKey;
    private string? savedBoundarySourceEpoch;
    private string? savedBoundaryConnectionKey;
    private long savedBoundaryStart;
    public string? PendingGameConnectionKey => PendingGameSessionId is string session && session == nativeConnectionPendingSession
        ? nativeConnectionPendingKey : null;

    // The host calls only under its privacy/login gate, including a room wait
    // which paused ordinary capture. Simulations and fixture inputs never read
    // an adjacent network channel implicitly.
    public void RefreshPendingNativeConnectionIdentity(string? selectedDirectory)
    {
        nativeConnectionPendingSession = nativeConnectionPendingKey = null;
        if (HasPendingCommit || !nativeRouting || options.FixtureInput is not null || options.SimulationRunId is not null
            || PendingGameSessionId is not string session || nativePending is not { } pending
            || engine.GetStatus().Perspective?.IsSpectating == true) return;
        try
        {
            var source = pending.Source;
            var start = pending.Events.LastOrDefault(value => value.Kind == "game_started");
            bool savedBoundary = source.State.Epoch == savedBoundarySourceEpoch && start?.Offset >= savedBoundaryStart;
            string? available = ExistingSourcePath(source.State.Path, source.State.Kind, source.State);
            if (start?.LogTime is not string clock || !DesiredSources(selectedDirectory).ContainsKey(source.State.Path)
                || available is null || !Matches(source.Stream, pending.After)
                || !savedBoundary && FindCurrentGameStart(source.Stream, VisibleLength(source.Stream)) != start.Offset) return;
            using (var current = Open(available))
                if (identity(current) != source.State.FileIdentity) return;
            string? proof = (nativeConnectionIdentity ??= new(identity)).Resolve(source.State.Path, clock);
            if (proof is null || savedBoundary && proof != savedBoundaryConnectionKey) return;
            nativeConnectionPendingSession = session; nativeConnectionPendingKey = proof;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public string? GameConnectionKeyForSession(string sessionId) => sessionId == PendingGameSessionId ? PendingGameConnectionKey
        : sessionId == nativeConnectionBoundSession ? nativeConnectionBoundKey : null;

    private void CommitNativeConnectionIdentity(string sessionId, string? connectionKey)
    {
        nativeConnectionBoundKey = connectionKey;
        nativeConnectionBoundSession = nativeConnectionBoundKey is null ? null : sessionId;
        nativeConnectionPendingSession = nativeConnectionPendingKey = null;
    }

    private void ResetNativeConnectionIdentity()
    {
        nativeConnectionIdentity?.Reset();
        nativeConnectionPendingSession = nativeConnectionPendingKey = nativeConnectionBoundSession = nativeConnectionBoundKey = null;
        savedBoundarySourceEpoch = savedBoundaryConnectionKey = null; savedBoundaryStart = 0;
    }
}
