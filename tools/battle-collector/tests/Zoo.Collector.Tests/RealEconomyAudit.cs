using System.Security.Cryptography;
using System.Text;
using Zoo.Collector.Core;

// Opt-in integration audit: streams real logs without creating raw journals or
// retaining entity replay. Reports each game's observed cap path independently.
internal static class RealEconomyAudit
{
    public static void Run(string path)
    {
        path = Path.GetFullPath(path);
        var sink = new Sink(); var engine = new CollectorEngine(sink);
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var size = file.Length;
        var buffer = new byte[64 * 1024]; var line = new List<byte>();
        long offset = 0, position = 0;
        void Submit()
        {
            if (line.Count > 0 && line[^1] == 13) line.RemoveAt(line.Count - 1);
            var text = Encoding.UTF8.GetString(line.ToArray());
            if (offset == 0) text = text.TrimStart('\uFEFF');
            engine.Feed(new(text, "economy-real-log-audit", offset, DateTimeOffset.UtcNow, true));
            line.Clear();
        }
        int count;
        while ((count = file.Read(buffer)) > 0)
            for (var i = 0; i < count; i++)
            {
                if (buffer[i] == 10) { Submit(); offset = position + 1; }
                else line.Add(buffer[i]);
                position++;
            }
        if (line.Count > 0) Submit();
        engine.FinishInput();
        file.Position = 0;
        var sha = Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant();
        if (file.Length != size) throw new IOException("Audit source changed while reading.");
        Console.WriteLine(CollectorJson.Serialize(new { sourceBytes = size, sourceSha256 = sha,
            rawLogsWritten = false, games = sink.Games.Values.OrderBy(row => row.Order) }));
    }
    private sealed class Summary
    {
        public int Order { get; init; }
        public string SessionId { get; init; } = "";
        public int PlayerId { get; init; }
        public int Observations { get; set; }
        public List<int> CapTransitions { get; } = [];
        public int? MaxAvailableCoins { get; set; }
        public EconomySnapshot? Last { get; set; }
        public EconomySnapshot? Final { get; set; }
    }
    private sealed class Sink : IEventSink
    {
        public Dictionary<string, Summary> Games { get; } = [];
        public void Write(CollectorEvent value)
        {
            var economy = value.Data switch { EconomySnapshot e => e, EconomyChange c => c.After, _ => null };
            if (economy == null) return;
            var key = value.SessionId + ":" + economy.PlayerId;
            if (!Games.TryGetValue(key, out var summary))
                Games[key] = summary = new() { SessionId = value.SessionId ?? "", PlayerId = economy.PlayerId, Order = Games.Count + 1 };
            summary.Observations++; summary.Last = economy;
            if (economy.CoinCap is > 0 && summary.CapTransitions.LastOrDefault() != economy.CoinCap)
                summary.CapTransitions.Add(economy.CoinCap.Value);
            if (economy.AvailableCoins is int available)
                summary.MaxAvailableCoins = Math.Max(summary.MaxAvailableCoins ?? 0, available);
            if (economy.Trigger == "game_end") summary.Final = economy;
        }
    }
}
