using System.Security.Cryptography;

namespace Zoo.Agent;

/// <summary>Finds the current game session inside a selected log directory.</summary>
public static class GameLogSessions
{
    // Only immediate session names are inspected; historical trees are never traversed.
    public static string? CurrentSession(string selectedDirectory)
    {
        if (!Directory.Exists(selectedDirectory)) return null;
        if (new[] { "Power.log", "Bob.log", "Zone.log", "LoadingScreen.log" }.Any(f => File.Exists(Path.Combine(selectedDirectory, f)))) return selectedDirectory;
        return Directory.EnumerateDirectories(selectedDirectory, "Hearthstone_*", SearchOption.TopDirectoryOnly)
            .OrderByDescending(Path.GetFileName, StringComparer.Ordinal).FirstOrDefault();
    }
}

/// <summary>Content fingerprints that detect truncated or rewritten log files.</summary>
public static class LogFileFingerprint
{
    public static string Fingerprint(FileStream stream, int? count = null)
    {
        long position = stream.Position;
        try
        {
            stream.Position = 0;
            int size = count ?? (int)Math.Min(4096, stream.Length);
            byte[] prefix = new byte[size]; int read = 0;
            while (read < size) { int n = stream.Read(prefix, read, size - read); if (n == 0) break; read += n; }
            return $"{read}:{Convert.ToHexStringLower(SHA256.HashData(prefix.AsSpan(0, read)))}";
        }
        finally { stream.Position = position; }
    }
    public static bool MatchesFingerprint(FileStream stream, string expected)
        => Fingerprint(stream, int.Parse(expected.AsSpan(0, expected.IndexOf(':')))) == expected;
    public static bool MatchesCursor(FileStream stream, SourceState state)
    {
        if (state.CursorFingerprint.Length == 0) return true;
        long position = stream.Position;
        try
        {
            int count = int.Parse(state.CursorFingerprint.AsSpan(0, state.CursorFingerprint.IndexOf(':')));
            if (state.SpooledOffset < count || stream.Length < state.SpooledOffset) return false;
            byte[] bytes = new byte[count]; stream.Position = state.SpooledOffset - count;
            stream.ReadExactly(bytes);
            return $"{count}:{Convert.ToHexStringLower(SHA256.HashData(bytes))}" == state.CursorFingerprint;
        }
        finally { stream.Position = position; }
    }
}

public sealed class SourceCollector : ILocalCollector
{
    private sealed class ActiveSource(FileStream stream, SourceState state) : IDisposable
    {
        public FileStream Stream { get; } = stream;
        public SourceState State { get; set; } = state;
        public void Dispose() => Stream.Dispose();
    }
    private readonly SpoolStore store;
    private readonly AgentOptions options;
    private readonly Func<FileStream, string> identity;
    private readonly Dictionary<string, ActiveSource> active = new(StringComparer.OrdinalIgnoreCase);
    private readonly byte[] buffer;
    private bool firstTick = true;
    private string? lastCaptureId;
    private readonly bool fromNow;
    public SourceCollector(SpoolStore store, AgentOptions options, Func<FileStream, string> identity)
    {
        this.store = store; this.options = options; this.identity = identity; buffer = new byte[options.FrameBytes];
        fromNow = options.StartFromEnd || store.GetSetting("startFromEnd") == "true";
        if (options.StartFromEnd) store.SetSetting("startFromEnd", "true");
    }

    public void Tick(string? selectedDirectory)
    {
        bool captureChanged = lastCaptureId != store.CaptureId;
        if (!firstTick && captureChanged) Stop();
        bool tailExisting = fromNow && (firstTick || captureChanged);
        lastCaptureId = store.CaptureId;
        firstTick = false;
        string? session = options.FixtureInput is null && selectedDirectory is not null
            ? GameLogSessions.CurrentSession(selectedDirectory) : null;
        var desired = options.FixtureInput is string fixture
            ? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { [Path.GetFullPath(fixture)] = "power-log" }
            : session is null ? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) : new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            { [Path.Combine(session, "Power.log")] = "power-log", [Path.Combine(session, "Bob.log")] = "bob-log", [Path.Combine(session, "Zone.log")] = "zone-log", [Path.Combine(session, "LoadingScreen.log")] = "loading-screen-log" };

        // Existing handles survive rename/delete. Drain at most one frame per tick before reopening.
        foreach (var pair in active.ToArray())
        {
            var item = pair.Value;
            if (item.Stream.Length < item.State.SpooledOffset
                || !LogFileFingerprint.MatchesFingerprint(item.Stream, item.State.Fingerprint)
                || !LogFileFingerprint.MatchesCursor(item.Stream, item.State))
            { Close(pair.Key, "source_truncated_or_rewritten", true); continue; }
            string? currentIdentity = null;
            if (File.Exists(pair.Key)) { using var current = Open(pair.Key); currentIdentity = identity(current); }
            bool rotated = currentIdentity != item.State.FileIdentity || !desired.ContainsKey(pair.Key);
            ReadOne(item);
            if (rotated && item.Stream.Position >= item.Stream.Length) Close(pair.Key, "source_rotated", false);
        }
        foreach (var pair in desired)
        {
            if (active.ContainsKey(pair.Key) || !File.Exists(pair.Key)) continue;
            var stream = Open(pair.Key);
            try
            {
                string id = identity(stream);
                var old = store.GetSources().LastOrDefault(s => s.Path.Equals(pair.Key, StringComparison.OrdinalIgnoreCase));
                SourceState state;
                bool sameFile = old is not null && old.FileIdentity == id && stream.Length >= old.SpooledOffset
                    && LogFileFingerprint.MatchesFingerprint(stream, old.Fingerprint) && LogFileFingerprint.MatchesCursor(stream, old);
                if (sameFile && old!.Status == "open") state = old;
                else
                {
                    if (old?.Status == "open") store.CloseSource(old, "source_unavailable_after_restart", true);
                    // A new capture starts at a known previous boundary, avoiding duplicate historical input.
                    long initial = tailExisting ? TailBoundary(stream)
                        : sameFile && old!.Status == "archived" ? old.SpooledOffset : Math.Max(0, stream.Length - options.CandidatePrefixBytes);
                    string coverage = initial == 0 ? "from_start" : "partial";
                    string fingerprint = LogFileFingerprint.Fingerprint(stream);
                    state = store.OpenSource(pair.Key, pair.Value, id, fingerprint, initial, coverage, old?.SourceEpoch);
                }
                var source = new ActiveSource(stream, state); active.Add(pair.Key, source); ReadOne(source);
            }
            catch { stream.Dispose(); throw; }
        }
        // A source that disappeared while the process was down cannot be silently forgotten.
        foreach (var stale in store.GetSources().Where(s => s.Status == "open" && !active.ContainsKey(s.Path)))
            if (!File.Exists(stale.Path) || !desired.ContainsKey(stale.Path)) store.CloseSource(stale, "source_missing_after_restart", true);
    }
    private static FileStream Open(string path) => new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 4096, FileOptions.SequentialScan);
    private static long TailBoundary(FileStream stream)
    {
        if (stream.Length == 0) return 0;
        // Re-read only a final LF so the parser can discard its partial prefix
        // without dropping the first complete, newly appended CREATE_GAME line.
        stream.Position = stream.Length - 1;
        return stream.ReadByte() == 10 ? stream.Length - 1 : stream.Length;
    }
    private void ReadOne(ActiveSource source)
    {
        source.Stream.Position = source.State.SpooledOffset;
        int count = source.Stream.Read(buffer, 0, buffer.Length);
        if (count == 0) return;
        store.AppendFrame(source.State, buffer.AsSpan(0, count));
        source.State = store.GetSources().Single(s => s.SourceEpoch == source.State.SourceEpoch);
    }
    private void Close(string path, string reason, bool gap) { var source = active[path]; store.CloseSource(source.State, reason, gap); source.Dispose(); active.Remove(path); }
    public void Stop()
    {
        // Revoking reads is a pause, not proof that a game source has ended.
        // Preserve durable epoch/cursor so the next authorized start resumes without replay.
        foreach (var source in active.Values) source.Dispose();
        active.Clear();
    }
    public void Dispose() { foreach (var source in active.Values) source.Dispose(); active.Clear(); }
}
