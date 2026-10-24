using System.Text;
using Zoo.Collector.Core;

// Opt-in local replay. Report coverage and outcomes without printing BattleTags,
// account identifiers, or retaining raw logs in another journal.
internal static class RealPlayerAudit
{
    public static void Run(string path)
    {
        var sink = new Sink(); var engine = new CollectorEngine(sink);
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var length = stream.Length;
        using var reader = new StreamReader(stream, Encoding.UTF8);
        long line = 0;
        while (reader.ReadLine() is { } text)
            engine.Feed(new(text, "player-real-log-audit", ++line, DateTimeOffset.UtcNow, true));
        engine.FinishInput();
        Console.WriteLine(CollectorJson.Serialize(new { sourceBytes = length, rawLogsWritten = false,
            games = sink.Games.Select(pair => new { sessionId = pair.Key, complete = pair.Value.Complete,
                players = pair.Value.Players.Values.OrderBy(p => p.PlayerId).Select(p => new {
                    p.PlayerId, hasName = !string.IsNullOrWhiteSpace(p.Name), fullBattleTag = p.Name?.Contains('#') == true,
                    p.Health, p.Placement, outcome = pair.Value.Outcomes.GetValueOrDefault(p.PlayerId),
                    firstDeath = pair.Value.FirstDeaths.GetValueOrDefault(p.PlayerId),
                    firstEliminated = pair.Value.FirstEliminated.GetValueOrDefault(p.PlayerId),
                    firstFinal = pair.Value.FirstFinals.GetValueOrDefault(p.PlayerId) }) }) }));
    }
    private sealed class Game
    {
        public bool Complete;
        public Dictionary<int, PlayerSnapshot> Players { get; } = [];
        public Dictionary<int, PlayerOutcome> Outcomes { get; } = [];
        public Dictionary<int, object> FirstDeaths { get; } = [];
        public Dictionary<int, object> FirstEliminated { get; } = [];
        public Dictionary<int, object> FirstFinals { get; } = [];
    }
    private sealed class Sink : IEventSink
    {
        public Dictionary<string, Game> Games { get; } = [];
        public void Write(CollectorEvent value)
        {
            if (value.SessionId is not { } session) return;
            if (!Games.TryGetValue(session, out var game)) Games[session] = game = new();
            if (value.Data is PlayerStateFrame frame)
                foreach (var player in frame.Players)
                {
                    game.Players[player.PlayerId] = player;
                    if (player.Health <= 0) game.FirstDeaths.TryAdd(player.PlayerId, new { value.GameRound, value.Phase, value.Offset, value.LogTime });
                }
            if (value.Data is PlayerOutcome outcome)
            {
                game.Outcomes[outcome.PlayerId] = outcome;
                if (outcome.Eliminated == true) game.FirstEliminated.TryAdd(outcome.PlayerId, new {
                    outcome.FinalPlacement, value.GameRound, value.Phase, value.Offset, value.LogTime });
                if (outcome.FinalPlacement != null) game.FirstFinals.TryAdd(outcome.PlayerId, new {
                    outcome.FinalPlacement, value.GameRound, value.Phase, value.Offset, value.LogTime });
            }
            if (value.Kind == "game_ended") game.Complete = true;
        }
    }
}
