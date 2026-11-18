using Zoo.Agent;
using Zoo.Collector.Core;
using Zoo.Companion.Tests.Fakes;

namespace Zoo.Companion.Tests;

/// <summary>内存读取的输出由平台给出，解析和校验在平台无关的代码里。</summary>
public sealed class MemoryReaderTests
{
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    private const string Roster = """{"schema":1,"observedAt":"2026-11-18T00:00:00Z","source":"hearthmirror_party","members":[]}""";

    [Theory]
    [InlineData("bridge_timeout", "bridge_timeout")]
    [InlineData(null, "bridge_protocol_invalid")]
    public async Task IdentityReadsReportReaderFailuresAndInvalidOutput(string? failure, string diagnostic)
    {
        var reader = new FakeGameMemoryReader();
        reader.Results[GameMemoryQuery.Metadata] = new(failure is null ? """{"players":null}""" : null, failure);
        var observation = await new IdentityBridgeClient(reader).ReadAsync(Token, metadataOnly: true);
        Assert.Equal(diagnostic, observation.Diagnostic);
        Assert.Equal([GameMemoryQuery.Metadata], reader.Queries);
    }

    [Fact]
    public async Task PartyWatchParsesLinesAndTurnsFailuresIntoObservations()
    {
        var reader = new FakeGameMemoryReader { WatchFailure = "bridge_missing" };
        reader.PartyLines.Add(Roster);
        reader.PartyLines.Add("{not json");
        var seen = new List<PartyRosterObservation>();
        await new IdentityBridgeClient(reader).WatchPartyAsync(seen.Add, Token);
        Assert.Null(seen[0].Diagnostic);
        Assert.StartsWith("party_protocol_invalid", seen[1].Diagnostic);
        Assert.Equal("bridge_missing", seen[2].Diagnostic);
    }

    [Fact]
    public async Task PartyMonitorStartsTheReaderWhenThePlatformSeesTheGame()
    {
        var reader = new FakeGameMemoryReader();
        reader.PartyLines.Add(Roster);
        var game = new FakeGameEnvironment();
        game.ProcessIds.Add(42);
        using var monitor = PartyRosterMonitor.ForBridge(new IdentityBridgeClient(reader), game);
        using var shutdown = new CancellationTokenSource();
        monitor.Tick(enabled: true, shutdown.Token);
        await reader.WatchStarted.Task.WaitAsync(TimeSpan.FromSeconds(10), Token);
        Assert.True(monitor.Watching);
    }

    [Fact]
    public async Task AgentHostCreatesTheMemoryReaderFromThePlatform()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        var options = new AgentOptions
        {
            DataDirectory = temp.Create("data"),
            IdentityBridgePath = Path.Combine(temp.Path, "reader"),
            IdentityLibraryDirectory = temp.Path
        };
        await using (var host = new AgentHost(options, platform))
        {
            Assert.NotNull(host.PartyRoster);
        }
        Assert.Equal([(options.IdentityBridgePath, temp.Path)], platform.MemoryReaders);
    }
}
