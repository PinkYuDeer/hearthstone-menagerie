using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Collector.Windows;

// A game observation cache, never a global identity library. A file's exact
// CREATE_GAME observation is required so a truncated/reused log cannot match by
// session id or hero alone. Only names and their game-local bindings are restored.
internal static class RecordedPlayerNames
{
    private sealed record NameRecord(string? SessionId, string CaptureKey, IReadOnlyList<LobbyParticipant> Players);
    public static string CaptureKey(LogInput start) => Convert.ToHexString(SHA256.HashData(
        Encoding.UTF8.GetBytes($"{start.SourceId}:{start.Offset}:{start.Text}"))).ToLowerInvariant();
    public static void Save(string directory, LogInput start, CollectorStatus status)
    {
        var players = status.Players.Where(p => !string.IsNullOrWhiteSpace(p.Name))
            .Select(p => new LobbyParticipant(p.PlayerId, p.Name, p.Account, p.HeroCardId)).ToArray();
        var text = CollectorJson.Serialize(new NameRecord(status.SessionId, CaptureKey(start), players));
        var path = Path.Combine(directory, "player-names.json");
        if (File.Exists(path) && File.ReadAllText(path) == text) return;
        File.WriteAllText(path + ".tmp", text, new UTF8Encoding(false)); File.Move(path + ".tmp", path, true);
    }
    public static IReadOnlyList<LobbyParticipant> Load(string root, string currentDirectory, string? sessionId, LogInput start)
    {
        if (sessionId is null || !Directory.Exists(root)) return [];
        var captureKey = CaptureKey(start);
        var result = new Dictionary<int, LobbyParticipant>();
        foreach (var directory in Directory.EnumerateDirectories(root).OrderDescending().Take(64))
        {
            if (Path.GetFullPath(directory).Equals(Path.GetFullPath(currentDirectory), StringComparison.OrdinalIgnoreCase)) continue;
            try
            {
                IReadOnlyList<LobbyParticipant>? players = null;
                var recordPath = Path.Combine(directory, "player-names.json");
                if (File.Exists(recordPath))
                {
                    var record = JsonSerializer.Deserialize<NameRecord>(File.ReadAllText(recordPath), CollectorJson.Options);
                    if (record?.SessionId == sessionId && record.CaptureKey == captureKey) players = record.Players;
                }
                else
                {
                    var statusPath = Path.Combine(directory, "status.json");
                    if (!File.Exists(statusPath)) continue;
                    var status = JsonSerializer.Deserialize<CollectorStatus>(File.ReadAllText(statusPath), CollectorJson.Options);
                    if (status?.SessionId != sessionId || !VerifyLegacyStart(directory, sessionId, start, captureKey)) continue;
                    players = status.Players.Select(p => new LobbyParticipant(p.PlayerId, p.Name, p.Account, p.HeroCardId)).ToArray();
                }
                foreach (var player in players ?? [])
                    if (player.PlayerId is int id && !string.IsNullOrWhiteSpace(player.Name)
                        && (!result.TryGetValue(id, out var previous) || !IsFullTag(previous.Name) && IsFullTag(player.Name)))
                        result[id] = player;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        }
        return result.Values.OrderBy(p => p.PlayerId).ToArray();
    }
    private static bool IsFullTag(string? name) => name is not null && System.Text.RegularExpressions.Regex.IsMatch(name, @"^.+#\d+$");
    private static bool VerifyLegacyStart(string directory, string sessionId, LogInput current, string key)
    {
        var events = Path.Combine(directory, "events.jsonl"); var raw = Path.Combine(directory, "raw.jsonl");
        if (!File.Exists(events) || !File.Exists(raw)) return false;
        var startEvent = ReadCaptureLines(events).Select(line => JsonSerializer.Deserialize<CollectorEvent>(line, CollectorJson.Options))
            .FirstOrDefault(e => e?.Kind == "game_started" && e.SessionId == sessionId);
        if (startEvent?.SourceId != current.SourceId || startEvent.Offset != current.Offset) return false;
        foreach (var line in ReadCaptureLines(raw))
        {
            var observed = JsonSerializer.Deserialize<LogInput>(line, CollectorJson.Options);
            if (observed?.SourceId == current.SourceId && observed.Offset == current.Offset)
                return observed.Text.Contains("CREATE_GAME", StringComparison.Ordinal) && CaptureKey(observed) == key;
        }
        return false;
    }
    private static IEnumerable<string> ReadCaptureLines(string path)
    {
        // Another collector window may still hold these streams open for writing.
        // Match that writer's sharing without interrupting its capture.
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        while (reader.ReadLine() is { } line) yield return line;
    }
}
