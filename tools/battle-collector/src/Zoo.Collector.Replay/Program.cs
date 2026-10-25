using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;

if (args.Length == 0 || args.Contains("--help"))
{
    Console.WriteLine("Usage: Zoo.Collector.Replay <Power.log> [--out <directory>] [--identity <identity.json>] [--date YYYY-MM-DD]\n       Zoo.Collector.Replay --events <replay.jsonl> [--at-sequence <number>] [--out <directory>]\n       Zoo.Collector.Replay <Power.log> --benchmark [--iterations 3] [--compare <events.jsonl>] [--out <directory>]");
    return args.Length == 0 ? 1 : 0;
}
try
{
    string? GetOption(string name)
    {
        var index = Array.IndexOf(args, name);
        if (index < 0) return null;
        if (index + 1 >= args.Length) throw new ArgumentException($"Missing value for {name}");
        return args[index + 1];
    }
    var output = Path.GetFullPath(GetOption("--out") ?? Path.Combine("outputs", "replay-" + DateTime.Now.ToString("yyyyMMdd-HHmmss")));
    if (args.Contains("--benchmark"))
    {
        if (GetOption("--identity") != null || GetOption("--events") != null)
            throw new ArgumentException("--benchmark accepts a Power log without --identity or --events");
        var text = GetOption("--iterations") ?? "3";
        if (!int.TryParse(text, out var iterations)) throw new ArgumentException("Invalid --iterations");
        return ParserBenchmark.Run(Path.GetFullPath(args[0]), output, iterations, GetOption("--compare"), GetOption("--date"));
    }
    if (GetOption("--events") is { } eventFile)
    {
        var limitText = GetOption("--at-sequence");
        if (limitText != null && (!long.TryParse(limitText, out var parsedLimit) || parsedLimit < 0))
            throw new ArgumentException("--at-sequence requires a non-negative integer");
        var limit = limitText is null ? long.MaxValue : long.Parse(limitText);
        var replayState = new ReplayState();
        int? gameRound = null; string? gamePhase = null;
        ObservationPerspective? perspective = null;
        foreach (var line in File.ReadLines(Path.GetFullPath(eventFile)))
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            var observation = JsonSerializer.Deserialize<CollectorEvent>(line, CollectorJson.Options)
                ?? throw new ArgumentException("Invalid replay event JSON");
            if (observation.Sequence > limit) break;
            replayState.Apply(observation);
            gameRound = observation.GameRound ?? gameRound; gamePhase = observation.Phase;
            if (observation.Kind == "game_started") { gameRound = null; perspective = null; }
            if (observation.Kind == "perspective_changed" && observation.Data is JsonElement element)
                perspective = element.Deserialize<ObservationPerspective>(CollectorJson.Options);
        }
        Directory.CreateDirectory(output);
        var state = new { replayState.SessionId, sequence = replayState.LastSequence, gameRound, phase = gamePhase,
            replayState.CoverageGap, perspective, recruitment = replayState.Recruitment,
            players = replayState.GetPlayers(), entities = replayState.GetEntities(), darkGiftOpportunities = replayState.DarkGiftOpportunities };
        File.WriteAllText(Path.Combine(output, "replay-state.json"), CollectorJson.Serialize(state), new UTF8Encoding(false));
        Console.WriteLine($"Reconstructed sequence {replayState.LastSequence}, {state.entities.Count} entities. Saved: {output}");
        return 0;
    }
    var path = Path.GetFullPath(args[0]);
    var identityPath = GetOption("--identity");
    IdentityObservation? identity = identityPath is null ? null : JsonSerializer.Deserialize<IdentityObservation>(
        File.ReadAllText(identityPath), CollectorJson.Options) ?? throw new ArgumentException("Invalid identity JSON");
    using var sink = new JsonlEventSink(output);
    var engine = new CollectorEngine(sink);
    // Read bytes so offsets remain exact for CRLF, UTF-8 names and a final unterminated line.
    await using var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
    var buffer = new byte[64 * 1024];
    var lineBytes = new List<byte>();
    long lineOffset = 0, position = 0;
    bool appliedIdentity = false;
    void Submit()
    {
        if (lineBytes.Count > 0 && lineBytes[^1] == 13) lineBytes.RemoveAt(lineBytes.Count - 1);
        var text = Encoding.UTF8.GetString(lineBytes.ToArray());
        if (lineOffset == 0) text = text.TrimStart('\uFEFF');
        var line = new LogInput(text, path, lineOffset, DateTimeOffset.UtcNow, true, GetOption("--date"));
        sink.WriteRaw(line);
        engine.Feed(line);
        if (!appliedIdentity && identity is not null)
        {
            engine.ObserveIdentity(identity);
            appliedIdentity = true;
        }
        lineBytes.Clear();
    }
    int length;
    while ((length = await input.ReadAsync(buffer)) > 0)
    {
        for (var index = 0; index < length; index++)
        {
            if (buffer[index] == 10) { Submit(); lineOffset = position + 1; }
            else lineBytes.Add(buffer[index]);
            position++;
        }
    }
    if (lineBytes.Count > 0) Submit();
    engine.FinishInput();
    var status = engine.GetStatus();
    sink.SaveStatus(status);
    Console.WriteLine(CollectorJson.Serialize(status));
    Console.WriteLine($"Saved local output: {output}");
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine(ex.Message);
    return 1;
}
