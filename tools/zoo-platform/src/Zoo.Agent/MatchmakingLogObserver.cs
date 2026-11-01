using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Zoo.Agent;

// Pregame has no Power game session yet. Keep only a bounded file cursor and
// the latest semantic state; never spool the network log or its contents.
public sealed record MatchmakingObservation(string Stage, DateTimeOffset ObservedAt, string AttemptId, long Sequence);

public sealed partial class MatchmakingLogObserver(Func<FileStream, string>? fileIdentity = null,
    Func<DateTimeOffset>? clock = null) : IDisposable
{
    private readonly Func<FileStream, string> identity = fileIdentity ?? WindowsFileIdentity.Read;
    private readonly Func<DateTimeOffset> now = clock ?? (() => DateTimeOffset.Now);
    private readonly byte[] buffer = new byte[32768];
    private FileStream? stream;
    private string? path, fileId, directory;
    private long offset, sequence;
    private readonly List<byte> pending = [];
    private bool armed, discardLine;
    private DateTimeOffset consentAt, lastLogAt;
    public MatchmakingObservation? Current { get; private set; }
    // A mid-game concession reaches only this log; Power.log keeps no final
    // state for the conceder. The collector takes it once.
    private DateTimeOffset? concededAt;
    public DateTimeOffset? TakeConcession() { var value = concededAt; concededAt = null; return value; }

    [GeneratedRegex(@"^[DIW] (?<time>\d{2}:\d{2}:\d{2}\.\d{1,7}) (?:\[GameNetLogger\] )?GameMgr\.ChangeFindGameState\(\) - state: (?<state>[A-Z_]+), previous state: (?<previous>[A-Z_]+)\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex StateLine();
    [GeneratedRegex(@"^[DIW] (?<time>\d{2}:\d{2}:\d{2}\.\d{1,7}) (?:\[GameNetLogger\] )?Player conceded the game\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex ConcedeLine();

    private static FileStream Open(string value) => new(value, FileMode.Open, FileAccess.Read,
        FileShare.ReadWrite | FileShare.Delete, 4096, FileOptions.SequentialScan);

    private static string? SelectPath(string? selectedDirectory)
    {
        var session = selectedDirectory is null ? null : WindowsLogLocator.CurrentSession(selectedDirectory);
        if (session is null) return null;
        var primary = Path.Combine(session, "GameNetLogger.log");
        // Some game builds keep this channel only in the combined log.
        if (File.Exists(primary) && new FileInfo(primary).Length > 0) return primary;
        var fallback = Path.Combine(session, "Hearthstone.log");
        return File.Exists(fallback) ? fallback : File.Exists(primary) ? primary : null;
    }

    public void Arm(string? selectedDirectory)
    {
        if (armed) return;
        armed = true; consentAt = now(); directory = selectedDirectory;
        try
        {
            var selected = SelectPath(selectedDirectory);
            if (selected is not null) Attach(selected, tail: true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { CloseStream(); }
    }

    private void Attach(string selected, bool tail)
    {
        CloseStream();
        var opened = Open(selected);
        try
        {
            var id = identity(opened);
            path = selected; fileId = id; stream = opened; offset = tail ? opened.Length : 0;
            if (offset > 0) { opened.Position = offset - 1; discardLine = opened.ReadByte() != 10; }
        }
        catch { opened.Dispose(); throw; }
    }

    public void Tick(string? selectedDirectory)
    {
        if (!armed) return;
        if (!string.Equals(directory, selectedDirectory, StringComparison.OrdinalIgnoreCase))
        { Stop(); Arm(selectedDirectory); return; }
        try
        {
            var selected = SelectPath(selectedDirectory);
            if (selected is null) { CloseStream(); Clear(); return; }
            if (!string.Equals(selected, path, StringComparison.OrdinalIgnoreCase))
            {
                // Channel fallback may change during the same launch. Re-reading
                // it is fenced by consent and log-time watermarks below.
                bool newSession = path is not null && !string.Equals(Path.GetDirectoryName(path), Path.GetDirectoryName(selected), StringComparison.OrdinalIgnoreCase);
                if (newSession) { Clear(); lastLogAt = consentAt; }
                Attach(selected, tail: false);
            }
            else
            {
                using var current = Open(selected);
                if (identity(current) != fileId || current.Length < offset)
                {
                    // A rotation does not cancel an already observed queue.
                    // Preserve its attempt and log-time fence so a fresh
                    // connecting line can continue it while old bytes dedupe.
                    Attach(selected, tail: false);
                }
            }
            if (stream is null) return;
            stream.Position = offset;
            int count = stream.Read(buffer, 0, buffer.Length); offset += count;
            for (int i = 0; i < count; i++)
            {
                byte value = buffer[i];
                if (value == 10)
                {
                    if (!discardLine && pending.Count > 0) Observe(Encoding.UTF8.GetString(pending.ToArray()).TrimEnd('\r'));
                    pending.Clear(); discardLine = false;
                }
                else if (!discardLine)
                {
                    if (pending.Count >= 4096) { pending.Clear(); discardLine = true; }
                    else pending.Add(value);
                }
            }
            // The server hides stale display observations. Keep the local
            // attempt so a long queue can still progress when a fresh line
            // finally arrives; do not synthesize a cancellation on silence.
        }
        // Optional progress telemetry must never block the battle parser.
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { CloseStream(); }
    }

    private void Observe(string line)
    {
        if (ConcedeLine().Match(line) is { Success: true } conceded)
        {
            // Only a fresh line read after consent counts; old lines never end a game.
            if (LogTime(conceded) is DateTimeOffset when && when >= consentAt) concededAt = when;
            return;
        }
        var match = StateLine().Match(line);
        if (!match.Success || !TimeSpan.TryParse(match.Groups["time"].Value, CultureInfo.InvariantCulture, out var time)) return;
        var currentTime = now();
        var at = new DateTimeOffset(currentTime.Date + time, currentTime.Offset);
        if (at - currentTime > TimeSpan.FromHours(12)) at = at.AddDays(-1);
        if (currentTime - at > TimeSpan.FromHours(12)) at = at.AddDays(1);
        if (at < consentAt || at < lastLogAt || at > currentTime.AddSeconds(5) || currentTime - at > TimeSpan.FromSeconds(90)) return;
        string state = match.Groups["state"].Value;
        if (state is "BNET_QUEUE_ENTERED" or "BNET_QUEUE_DELAYED" or "BNET_QUEUE_UPDATED")
        {
            // A queue state straight after CLIENT_STARTED is a fresh queue too:
            // current clients requeue as CLIENT_STARTED -> BNET_QUEUE_DELAYED
            // without BNET_QUEUE_ENTERED. CLIENT_STARTED alone is not a queue
            // (spectating starts the same way).
            bool entry = state == "BNET_QUEUE_ENTERED" || match.Groups["previous"].Value == "CLIENT_STARTED";
            // A late queue update cannot resurrect an explicitly ended attempt.
            // First attach may observe only a delay/update; once retired, require
            // a new queue entry before accepting those progress-only signals.
            if (Current is { Stage: "idle" } && !entry) return;
            bool newAttempt = Current is null or { Stage: "idle" } || entry && Current.Stage != "matching";
            if (!newAttempt && Current!.Stage != "matching") return;
            Publish("matching", at, newAttempt ? Guid.NewGuid().ToString("N") : Current!.AttemptId);
        }
        else if (state == "SERVER_GAME_CONNECTING" && Current?.Stage == "matching") Publish("connecting", at, Current.AttemptId);
        else if (state == "SERVER_GAME_STARTED" && Current?.Stage is "matching" or "connecting") Publish("waiting_hero_selection", at, Current.AttemptId);
        // FindGameState's explicit cancel/error states terminate this attempt.
        // CLIENT_CANCELED need not emit INVALID; the others normally do. Close
        // on the explicit signal so a subsequent queue gets a fresh identity.
        else if (state is "CLIENT_CANCELED" or "CLIENT_ERROR" or "BNET_QUEUE_CANCELED" or "BNET_ERROR" or "SERVER_GAME_CANCELED"
            && Current is { Stage: not "idle" }) Publish("idle", at, Current.AttemptId);
        // INVALID immediately after SERVER_GAME_STARTED is normal, not cancel.
        else if (state == "INVALID" && Current?.Stage is "matching" or "connecting") Publish("idle", at, Current.AttemptId);
    }

    private DateTimeOffset? LogTime(Match match)
    {
        if (!TimeSpan.TryParse(match.Groups["time"].Value, CultureInfo.InvariantCulture, out var time)) return null;
        var currentTime = now();
        var at = new DateTimeOffset(currentTime.Date + time, currentTime.Offset);
        if (at - currentTime > TimeSpan.FromHours(12)) at = at.AddDays(-1);
        if (currentTime - at > TimeSpan.FromHours(12)) at = at.AddDays(1);
        return at > currentTime.AddSeconds(5) || currentTime - at > TimeSpan.FromSeconds(90) ? null : at;
    }

    private void Publish(string stage, DateTimeOffset at, string attemptId)
    {
        if (Current is { } previous && previous.Stage == stage && previous.ObservedAt == at) return;
        lastLogAt = at; Current = new(stage, at, attemptId, ++sequence);
    }

    public void Clear()
    {
        if (Current is { Stage: not "idle" } previous)
        {
            lastLogAt = now(); Current = new("idle", lastLogAt, previous.AttemptId, ++sequence);
        }
    }

    private void CloseStream()
    {
        stream?.Dispose(); stream = null; path = fileId = null; offset = 0;
        pending.Clear(); discardLine = false;
    }
    public void Stop() { CloseStream(); armed = false; Current = null; directory = null; lastLogAt = default; concededAt = null; }
    public void Dispose() => Stop();
}
