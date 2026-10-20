using System.Text;
using Zoo.Collector.Core;

// Opt-in audit; fixed sources are read only and only compact conclusions retained.
internal static class RecruitmentCounterAudit
{
    public static void Run(string path)
    {
        var sink = new Sink(); var engine = new CollectorEngine(sink);
        long line = 0;
        foreach (var text in File.ReadLines(path, Encoding.UTF8))
            engine.Feed(new(text, "audit-line", line++, DateTimeOffset.UtcNow, true));
        engine.FinishInput();
        Console.WriteLine(CollectorJson.Serialize(new { lines = line, heroCandidates = sink.HeroCandidates,
            heroConfirmed = sink.HeroConfirmed, lockedHandSnapshots = sink.LockedHandSnapshots,
            players = sink.Counters.GroupBy(row => row.Key.Player).Select(group => new {
                playerId = group.Key, rounds = group.OrderBy(row => row.Key.Round).Select(row => new {
                    round = row.Key.Round, row.Value.CoinsSpentThisRound, row.Value.CoinsSpentThisGame,
                    row.Value.RoundComplete, row.Value.GameComplete }) }) }));
    }
    private sealed class Sink : IEventSink
    {
        public readonly Dictionary<(int Player, int Round), RecruitmentCounters> Counters = [];
        public int HeroCandidates, HeroConfirmed, LockedHandSnapshots;
        public void Write(CollectorEvent e)
        {
            if (e.Data is RecruitmentCounters c) Counters[(c.PlayerId, c.Round)] = c;
            if (e.Data is SelectionFrame s && s.Category == "hero_selection")
            {
                HeroCandidates = Math.Max(HeroCandidates, s.Candidates.Count);
                if (e.Kind == "selection_picked" && s.Selected.Count > 0) HeroConfirmed++;
            }
            if (e.Data is RecruitmentStateFrame frame && frame.Hand?.Any(card =>
                card.KeywordFlags is { } flags && (Convert.ToInt32(flags, 16) & EntityKeywordResolver.HandLocked) != 0) == true)
                LockedHandSnapshots++;
        }
    }
}
