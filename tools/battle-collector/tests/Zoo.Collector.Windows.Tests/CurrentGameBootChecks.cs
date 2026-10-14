using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Collector.Windows;

internal static class CurrentGameBootChecks
{
    private const string Start = "D 12:00:00.1234567 GameState.DebugPrintPower() - CREATE_GAME";

    public static void Run(string root, Action<bool, string> assert)
    {
        LatestGameAndLiveAppend();
        SkipLargeOldHistoryInOnePoll();
        MarkerAcrossBlockBoundary();
        NoMarkerAndReplayMode();
        PartialMarkerAndCancellation();
        ReplacementAndOversizedLines();
        CompletedGameWaitsForLiveGame();
        CompletionOnlyAppliesToLatestGame();
        NumericCompletionAndFalsePositives();

        (string Logs, string Output, string File) Paths(string name)
        {
            var logs = Path.Combine(root, name);
            var output = Path.Combine(root, name + "-out");
            Directory.CreateDirectory(logs);
            Directory.CreateDirectory(output);
            return (logs, output, Path.Combine(logs, "Power.log"));
        }

        void LatestGameAndLiveAppend()
        {
            var paths = Paths("current-game");
            var old = "旧局😀\r\n" + Start + "\r\nolder-state\r\n";
            var current = Start + "\r\n当前英雄中文😀\r\n";
            // The repeated PowerTaskList history must not hide the real current game.
            var duplicate = "D 12:00:01 PowerTaskList.DebugPrintPower() - CREATE_GAME\r\n";
            File.WriteAllText(paths.File, old + current + duplicate, new UTF8Encoding(false));
            var lines = new List<LogInput>();
            var diagnostics = new List<string>();
            using var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, diagnostics.Add, latestOnly: true);
            monitor.Poll(CancellationToken.None);
            var startOffset = Encoding.UTF8.GetByteCount(old);
            assert(lines.Count == 3 && lines[0].Text == Start && lines[1].Text == "当前英雄中文😀", "Startup must retain the complete last game and exclude all previous game lines.");
            assert(lines[0].Offset == startOffset && lines[1].Offset == startOffset + Encoding.UTF8.GetByteCount(Start + "\r\n"), "Skipping history preserves absolute UTF8 byte offsets.");
            assert(lines.All(line => line.Historical) && monitor.RemainingHistoricalBytes == 0, "Skipped history is not counted as remaining startup work; current game history keeps provenance.");
            assert(diagnostics.Any(text => text.Contains("已跳过")), "Startup reports that previous game bytes were skipped.");
            using (var checkpoint = JsonDocument.Parse(File.ReadAllText(Path.Combine(paths.Output, "file-checkpoints.json"))))
                assert(checkpoint.RootElement[0].GetProperty("historicalStartOffset").GetInt64() == startOffset, "Checkpoint records the current game bootstrap offset.");
            File.AppendAllText(paths.File, Start + "\nnext-live-game\n", new UTF8Encoding(false));
            monitor.Poll(CancellationToken.None);
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 5 && lines[^2].Text == Start && lines[^1].Text == "next-live-game" && !lines[^1].Historical, "A subsequent live game is read once without rescanning or skipping its beginning.");
        }

        void MarkerAcrossBlockBoundary()
        {
            var paths = Paths("current-game-boundary");
            // Backward blocks are aligned to the observed end, so a 65,510-byte tail
            // places the game marker across two scan blocks.
            var prefix = Start + "\n" + new string('a', 300) + "\n";
            var tail = new string('b', 65509) + "\n";
            File.WriteAllText(paths.File, prefix + Start + "\n" + tail, new UTF8Encoding(false));
            var lines = new List<LogInput>();
            using var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true);
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 2 && lines[0].Text == Start && lines[0].Offset == Encoding.UTF8.GetByteCount(prefix), "Current game marker spanning backward scan blocks must be found exactly.");
            assert(lines[1].Text.Length == 65509, "Bounded startup scanning must preserve large ordinary lines in the current game.");
        }

        void SkipLargeOldHistoryInOnePoll()
        {
            var paths = Paths("current-game-large-history");
            using (var writer = new StreamWriter(paths.File, false, new UTF8Encoding(false)))
            {
                writer.Write(Start + "\n");
                for (var i = 0; i < 6000; i++) writer.Write(new string('x', 1023) + "\n");
                writer.Write(Start + "\ncurrent-small-game\n");
            }
            var lines = new List<LogInput>();
            using var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true);
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 2 && lines[1].Text == "current-small-game" && monitor.RemainingHistoricalBytes == 0,
                "More than the per-poll budget of old games must not delay loading a small current game.");
        }

        void NoMarkerAndReplayMode()
        {
            var paths = Paths("current-game-no-marker");
            File.WriteAllText(paths.File, "no marker\nD GameState.DebugPrintPower() - metadata CREATE_GAME\n", new UTF8Encoding(false));
            var lines = new List<LogInput>();
            using (var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true))
                monitor.Poll(CancellationToken.None);
            assert(lines.Count == 2 && lines[0].Offset == 0, "Missing authoritative game start falls back to byte zero; metadata lookalikes are ignored.");
            File.WriteAllText(paths.File, Start + "\nfirst\n" + Start + "\nsecond\n", new UTF8Encoding(false));
            lines.Clear();
            using (var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: false))
                monitor.Poll(CancellationToken.None);
            assert(lines.Count == 4 && lines[0].Offset == 0 && lines[1].Text == "first", "Explicit replay mode still consumes every game from byte zero.");
        }

        void PartialMarkerAndCancellation()
        {
            var paths = Paths("current-game-partial");
            var old = "ignored-old\n";
            var current = Start + "\ncurrent\n";
            File.WriteAllText(paths.File, old + current + Start, new UTF8Encoding(false));
            var lines = new List<LogInput>();
            using var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true);
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 2 && lines[0].Offset == Encoding.UTF8.GetByteCount(old) && lines[1].Text == "current", "A trailing incomplete CREATE_GAME does not suppress the last complete game.");
            File.AppendAllText(paths.File, "\nnext-state\n", new UTF8Encoding(false));
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 4 && lines[2].Text == Start && lines[2].Historical && !lines[3].Historical, "Partial marker completes through incremental reading with its original historical boundary.");
            using var stream = new FileStream(paths.File, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var cancelled = new CancellationTokenSource();
            cancelled.Cancel();
            var threw = false;
            try { PowerLogMonitor.FindLatestGameStart(stream, stream.Length, cancelled.Token); }
            catch (OperationCanceledException) { threw = true; }
            assert(threw, "Startup backward scanning respects cancellation.");
        }

        void ReplacementAndOversizedLines()
        {
            var paths = Paths("current-game-replaced");
            File.WriteAllText(paths.File, "old\n" + Start + "\n" + new string('x', 200000) + "\nend\n", new UTF8Encoding(false));
            var lines = new List<LogInput>();
            var gaps = new List<string>();
            using var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, reason) => gaps.Add(reason), _ => { }, latestOnly: true);
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 3 && lines[0].Offset == 4 && lines[1].Text.Length == 200000, "An oversized ordinary line is scanned with bounded memory and does not obscure the current game marker.");
            File.WriteAllText(paths.File, "short-old\n" + Start + "\nreplacement\n", new UTF8Encoding(false));
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 5 && lines[^1].Text == "replacement" && gaps.SequenceEqual(["log_file_truncated"]), "Truncation bootstraps the replacement's newest game and emits one source change.");
        }

        void CompletedGameWaitsForLiveGame()
        {
            var paths = Paths("current-game-finished");
            var text = Start + "\nold-player\nD 12:00:01 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE  \r\n";
            File.WriteAllText(paths.File, text, new UTF8Encoding(false));
            var lines = new List<LogInput>();
            using var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true);
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 0 && monitor.RemainingHistoricalBytes == 0, "A clearly completed latest game must be skipped entirely and wait for a new game.");
            using (var checkpoint = JsonDocument.Parse(File.ReadAllText(Path.Combine(paths.Output, "file-checkpoints.json"))))
                assert(checkpoint.RootElement[0].GetProperty("historicalStartOffset").GetInt64() == Encoding.UTF8.GetByteCount(text), "A completed game starts live collection at the snapshot EOF.");
            File.AppendAllText(paths.File, Start + "\nnew-live\n", new UTF8Encoding(false));
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 2 && lines[0].Text == Start && lines[1].Text == "new-live" && lines.All(line => !line.Historical), "Waiting after a completed game must retain the following complete live game.");

            var partialPaths = Paths("current-game-finished-partial");
            File.WriteAllText(partialPaths.File, text + Start, new UTF8Encoding(false));
            var partialLines = new List<LogInput>();
            using var partialMonitor = new PowerLogMonitor(partialPaths.Logs, partialPaths.Output, partialLines.Add, (_, _, _) => { }, _ => { }, latestOnly: true);
            partialMonitor.Poll(CancellationToken.None);
            assert(partialLines.Count == 0, "Skipping a finished game does not deliver the incomplete next marker early.");
            File.AppendAllText(partialPaths.File, "\nnext\n", new UTF8Encoding(false));
            partialMonitor.Poll(CancellationToken.None);
            assert(partialLines.Count == 2 && partialLines[0].Text == Start && partialLines[0].Offset == Encoding.UTF8.GetByteCount(text), "The pending tail after a completed game must survive from its original byte offset.");
        }

        void CompletionOnlyAppliesToLatestGame()
        {
            var paths = Paths("current-game-complete-old");
            var old = Start + "\nD GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=STATE value=3\n";
            File.WriteAllText(paths.File, old + Start + "\ncurrent-active\n", new UTF8Encoding(false));
            var lines = new List<LogInput>();
            using var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true);
            monitor.Poll(CancellationToken.None);
            assert(lines.Count == 2 && lines[0].Offset == Encoding.UTF8.GetByteCount(old) && lines[1].Text == "current-active", "Completion of an older game must never suppress a newer active game.");
        }

        void NumericCompletionAndFalsePositives()
        {
            var paths = Paths("current-game-complete-numeric");
            var text = Start + "\nD GameState.DebugPrintPower() - GameEntity EntityID=17\nD GameState.DebugPrintPower() - TAG_CHANGE Entity=17 tag=STATE value=3\n";
            File.WriteAllText(paths.File, text, new UTF8Encoding(false));
            var lines = new List<LogInput>();
            using (var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true))
                monitor.Poll(CancellationToken.None);
            assert(lines.Count == 0, "A numeric COMPLETE reference is accepted only after matching the latest game's explicit GameEntity ID.");
            File.WriteAllText(paths.File, Start + "\nD GameState.DebugPrintPower() - TAG_CHANGE Entity=[entityName=GameEntity id=17 zone=PLAY] tag=STATE value=COMPLETE\n", new UTF8Encoding(false));
            using (var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true))
                monitor.Poll(CancellationToken.None);
            assert(lines.Count == 0, "A full entity reference explicitly naming GameEntity is a valid completed game signal.");
            var fake = Start + "\nD GameState.DebugPrintPower() - GameEntity EntityID=17\n"
                + "D GameState.DebugPrintPower() - TAG_CHANGE Entity=18 tag=STATE value=COMPLETE\n"
                + "D GameState.DebugPrintPower() - TAG_CHANGE Entity=[entityName=Player id=17] tag=STATE value=3\n"
                + "D PowerTaskList.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE\n"
                + "D GameState.DebugPrintPower() - META_DATA TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE\n"
                + "D Other.DebugPrintPower() - TAG_CHANGE Entity=[entityName=GameEntity id=17 comment=GameState.] tag=STATE value=COMPLETE\n";
            File.WriteAllText(paths.File, fake, new UTF8Encoding(false));
            using (var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: true))
                monitor.Poll(CancellationToken.None);
            assert(lines.Count == 7 && lines[0].Text == Start, "Player states, mismatched numeric entities, PowerTaskList history, metadata, and body-only GameState names must not end startup's current game.");
            File.WriteAllText(paths.File, text, new UTF8Encoding(false));
            lines.Clear();
            using (var monitor = new PowerLogMonitor(paths.Logs, paths.Output, lines.Add, (_, _, _) => { }, _ => { }, latestOnly: false))
                monitor.Poll(CancellationToken.None);
            assert(lines.Count == 3, "Replay mode must continue to read completed games.");
        }
    }
}
