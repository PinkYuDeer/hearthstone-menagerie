using System.Text;
using Zoo.Agent;

internal static class SimulationChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    public static Task PlaybackTimeline()
    {
        string directory = Path.Combine(AppContext.BaseDirectory, "fixtures", "zoo-simulation-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        string path = Path.Combine(directory, "Power.log");
        string source = "D 00:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\r\n"
            + "D 00:00:01.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=1\r\n";
        File.WriteAllText(path, source, new UTF8Encoding(false));
        try
        {
            double now = 0;
            using var playback = new SimulationPlayback(path, 1, () => now);
            playback.Advance();
            long first = playback.ReadLimit;
            Require(first > 0 && first < new FileInfo(path).Length, "Playback must expose only lines due at the current simulated time.");
            playback.Advance(); Require(playback.ReadLimit == first, "Playback advanced a future timestamp while paused at time zero.");
            now = 1.1; playback.Advance(); playback.Advance();
            Require(playback.InputEnded && playback.ReadLimit == new FileInfo(path).Length, "Playback did not finish complete CRLF input at its log time.");
            Require(!playback.PartialTail && playback.DurationSeconds is > 0.99 and < 1.01, "Complete log duration was not retained.");
            Require(File.ReadAllText(path) == source, "Simulation must never rewrite the selected source file.");
        }
        finally { Directory.Delete(directory, true); }
        return Task.CompletedTask;
    }

    public static Task PlaybackPauseSpeedAndPartialTail()
    {
        string directory = Path.Combine(AppContext.BaseDirectory, "fixtures", "zoo-simulation-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        string path = Path.Combine(directory, "Power_old.log");
        File.WriteAllText(path, "D 12:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\n"
            + "D 12:00:02.0000000 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=1\n"
            + "D 12:00:03.0000000 GameState.DebugPrintPower() - partial tail", new UTF8Encoding(false));
        try
        {
            double now = 0;
            using var playback = new SimulationPlayback(path, 2, () => now);
            playback.Advance(); var first = playback.ReadLimit;
            playback.Pause(); now = 10; playback.Advance(); Require(playback.ReadLimit == first, "Paused simulation consumed input.");
            playback.SetSpeed(4); playback.Resume(); now = 10.4; playback.Advance(); playback.Advance();
            Require(!playback.InputEnded, "A future line was consumed before its accelerated timestamp.");
            now = 10.6; playback.Advance(); playback.Advance();
            Require(playback.InputEnded && playback.PartialTail, "An unterminated final line was not reported as a partial tail.");
            Require(playback.DurationSeconds is > 1.9 and < 2.1, "Partial-tail duration did not use the last complete timestamp.");
            bool rejected = false; try { SimulationPlayback.Validate(Path.Combine(directory, "notes.txt")); } catch (ArgumentException) { rejected = true; }
            Require(rejected, "Non-log files must be rejected before simulation starts.");
        }
        finally { Directory.Delete(directory, true); }
        return Task.CompletedTask;
    }
}
