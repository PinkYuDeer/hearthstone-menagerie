using System.Text;
using Zoo.Collector.Core;

// Opt-in local audit: reads only the requested log, prints public card IDs and
// counts, and never writes source logs, participant names or account identifiers.
internal static class SelectionReplayChecks
{
    private sealed class Sink : IEventSink
    {
        public readonly List<CollectorEvent> Choices = [];
        public void Write(CollectorEvent value)
        {
            if (value.Data is SelectionFrame) Choices.Add(value);
        }
    }

    public static void Audit(string path)
    {
        var sink = new Sink(); var engine = new CollectorEngine(sink);
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        long line = 0;
        while (reader.ReadLine() is { } text)
            engine.Feed(new(text, "selection-audit", ++line, DateTimeOffset.UtcNow, true));
        engine.FinishInput();
        Console.WriteLine(CollectorJson.Serialize(new { rawLogsWritten = false, lines = line,
            choices = sink.Choices.Select(value => new { value.Kind, value.GameRound, value.Phase,
                frame = value.Data is SelectionFrame frame ? new { frame.Category, frame.ChoiceType, frame.Quality,
                    sourceCardId = frame.Source?.CardId, candidates = frame.Candidates.Select(card => card.CardId),
                    selected = frame.Selected.Select(card => card.CardId) } : null }) }));
    }
}
