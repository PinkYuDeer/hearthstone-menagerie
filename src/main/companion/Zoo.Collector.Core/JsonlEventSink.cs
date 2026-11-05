using System.Text;

namespace Zoo.Collector.Core;

public sealed class JsonlEventSink : IEventSink, IDisposable
{
    private readonly StreamWriter events;
    private readonly StreamWriter raw;
    private readonly StreamWriter replay;
    private readonly StreamWriter unusedLogs;
    private readonly object gate = new();
    private readonly Queue<CollectorEvent> recent = new();
    private readonly Queue<CollectorEvent> playerHistory = new();
    private readonly Queue<CollectorEvent> viewHistory = new();
    private readonly Queue<CollectorEvent> unusedLogHistory = new();
    private readonly Queue<CollectorEvent> packetHistory = new();
    private long packetHistorySequence, packetTotal;
    public long PacketHistorySequence { get { lock (gate) return packetHistorySequence; } }
    public long PacketTotal { get { lock (gate) return packetTotal; } }
    private long unusedLogHistorySequence, unusedLogTotal;
    public long UnusedLogHistorySequence { get { lock (gate) return unusedLogHistorySequence; } }
    public long UnusedLogTotal { get { lock (gate) return unusedLogTotal; } }
    private long playerHistorySequence;
    public long PlayerHistorySequence { get { lock (gate) return playerHistorySequence; } }
    private long viewHistorySequence;
    public long ViewHistorySequence { get { lock (gate) return viewHistorySequence; } }
    private bool? lastInputHistorical;
    public bool? LastInputHistorical { get { lock (gate) return lastInputHistorical; } }
    public string DirectoryPath { get; }
    public JsonlEventSink(string directory)
    {
        DirectoryPath = Path.GetFullPath(directory);
        Directory.CreateDirectory(DirectoryPath);
        events = Open("events.jsonl"); raw = Open("raw.jsonl"); replay = Open("replay.jsonl");
        unusedLogs = Open("unused-logs.jsonl");
        File.WriteAllText(Path.Combine(DirectoryPath, "replay-format.json"), CollectorJson.Serialize(new
        {
            schemaVersion = 1, ordering = "sequence", timing = "logTime may be identical across an entire combat",
            scope = "client_visible_observations", cardNameBuild = CardNameCatalog.Build,
            completeness = "coverage gaps and unrevealed entities remain unknown"
        }), new UTF8Encoding(false));
    }
    private StreamWriter Open(string name) => new(new FileStream(Path.Combine(DirectoryPath, name),
        FileMode.Append, FileAccess.Write, FileShare.Read), new UTF8Encoding(false)) { AutoFlush = true };
    public void Write(CollectorEvent value)
    {
        lock (gate)
        {
            var text = CollectorJson.Serialize(value);
            if (!value.Kind.StartsWith("replay_", StringComparison.Ordinal)) events.WriteLine(text);
            replay.WriteLine(text);
            if (value.Kind == "log_packet")
            {
                packetHistorySequence = value.Sequence; packetTotal++;
                packetHistory.Enqueue(value);
                while (packetHistory.Count > 5000) packetHistory.Dequeue();
            }
            if (value.Kind == "unused_log_entry")
            {
                unusedLogs.WriteLine(text);
                unusedLogHistorySequence = value.Sequence; unusedLogTotal++;
                unusedLogHistory.Enqueue(value);
                while (unusedLogHistory.Count > 5000) unusedLogHistory.Dequeue();
            }
            if (value.Kind is "player_snapshot" or "player_changed" or "combat_result" or "board_snapshot" or "round_changed"
                or "recruitment_trace" or "recruitment_snapshot" or "combat_trace" or "player_activity" or "log_observation" or "selection_snapshot" or "selection_picked" or "dark_gift_opportunity" or "game_started" or "game_ended")
            {
                viewHistorySequence = value.Sequence;
                viewHistory.Enqueue(value);
                while (viewHistory.Count > 12000) viewHistory.Dequeue();
            }
            if (value.Kind is "player_snapshot" or "player_changed")
            {
                playerHistorySequence = value.Sequence;
                playerHistory.Enqueue(value);
                while (playerHistory.Count > 3000) playerHistory.Dequeue();
            }
            if (value.Kind is "round_changed" or "combat_started" or "board_snapshot" or "combat_result" or "game_started" or "game_ended" or "shop_action" or "tavern_upgraded" or "perspective_changed" or "shop_snapshot")
            {
                recent.Enqueue(value);
                while (recent.Count > 1000) recent.Dequeue();
            }
        }
    }
    public IReadOnlyList<CollectorEvent> RecentEvents() { lock (gate) return recent.ToArray(); }
    public IReadOnlyList<CollectorEvent> PlayerHistory() { lock (gate) return playerHistory.ToArray(); }
    public IReadOnlyList<CollectorEvent> ViewHistory() { lock (gate) return viewHistory.ToArray(); }
    public IReadOnlyList<CollectorEvent> UnusedLogHistory() { lock (gate) return unusedLogHistory.ToArray(); }
    public IReadOnlyList<CollectorEvent> PacketHistory() { lock (gate) return packetHistory.ToArray(); }
    public void WriteRaw(LogInput value)
    {
        lock (gate)
        {
            raw.WriteLine(CollectorJson.Serialize(value));
            lastInputHistorical = value.Historical;
        }
    }
    public void SaveStatus(CollectorStatus value)
    {
        lock (gate)
        {
            var path = Path.Combine(DirectoryPath, "status.json");
            File.WriteAllText(path + ".tmp", CollectorJson.Serialize(value), new UTF8Encoding(false));
            File.Move(path + ".tmp", path, true);
        }
    }
    public void Dispose() { lock (gate) { events.Dispose(); raw.Dispose(); replay.Dispose(); unusedLogs.Dispose(); } }
}
