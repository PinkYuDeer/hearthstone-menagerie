using System.Text;
using Zoo.Agent;
using Zoo.Platform.Mac;

namespace Zoo.Companion.Tests;

[System.Runtime.Versioning.SupportedOSPlatform("macos")]
public sealed class MacLogTests
{
    public static bool RunsOnMac => OperatingSystem.IsMacOS();

    [Fact(Skip = "需要 macOS", SkipUnless = nameof(RunsOnMac))]
    public void RecognizesTheInstallationAndSession()
    {
        using var temp = new TestDirectory();
        var game = new MacGameEnvironment();
        Assert.False(game.IsGameInstallation(temp.Path));
        var binaries = temp.Create("Hearthstone.app/Contents/MacOS");
        File.WriteAllText(Path.Combine(binaries, "Hearthstone"), "");
        Assert.True(game.IsGameInstallation(temp.Path));
        Assert.EndsWith("/Library/Preferences/Blizzard/Hearthstone/log.config", game.LogConfigurationPath.Replace('\\', '/'));
        var session = temp.Create("Logs/Hearthstone_2026_11_20");
        Assert.Equal(session, GameLogSessions.CurrentSession(Path.Combine(temp.Path, "Logs")));
    }

    [Fact(Skip = "需要 macOS", SkipUnless = nameof(RunsOnMac))]
    public void OpenHandleKeepsIdentityAcrossRenameAndReplacement()
    {
        using var temp = new TestDirectory();
        var files = new MacFileIdentity();
        string path = Path.Combine(temp.Path, "Power.log");
        using var old = File.Create(path);
        string id = files.Read(old);
        old.WriteByte(10);
        File.Move(path, path + ".old");
        using var replacement = File.Create(path);
        Assert.Equal(id, files.Read(old));
        Assert.NotEqual(id, files.Read(replacement));
        Assert.Equal(1, files.LinkCount(replacement));
    }

    [Fact(Skip = "需要 macOS", SkipUnless = nameof(RunsOnMac))]
    public void AgentProducesSameOpeningObservationForLfAndCrlf()
    {
        using var temp = new TestDirectory();
        string path = Path.Combine(temp.Path, "Power.log");
        string Observe(string newline, string directory)
        {
            File.WriteAllText(path, "D 10:11:12.1234567 GameState.DebugPrintPower() - CREATE_GAME" + newline,
                new UTF8Encoding(false));
            var options = new AgentOptions { DataDirectory = temp.Create(directory), FixtureInput = path };
            using var store = new SpoolStore(options);
            using var collector = new LocalSemanticCollector(store, options, _ => "fixture");
            collector.Tick(null);
            var events = store.NextObservations(semanticOnly: true)
                .Select(row => row.Metadata.Payload.GetProperty("event")).ToArray();
            Assert.Contains(events, e => e.GetProperty("kind").GetString() == "game_started");
            // Source epochs, IDs and wall-clock read times belong to each capture.
            return System.Text.Json.JsonSerializer.Serialize(events.Select(e => new {
                kind = e.GetProperty("kind"), phase = e.GetProperty("phase"),
                data = e.GetProperty("data"), sequence = e.GetProperty("sequence")
            }));
        }
        Assert.Equal(Observe("\n", "mac"), Observe("\r\n", "windows"));
    }
}
