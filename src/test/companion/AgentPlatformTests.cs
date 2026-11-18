using System.Text.Json;
using Zoo.Agent;
using Zoo.Companion.Tests.Fakes;

namespace Zoo.Companion.Tests;

/// <summary>采集后台只经平台接口找日志、认文件、保管凭据、开本机通道。</summary>
public sealed class AgentPlatformTests
{
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    [Fact]
    public async Task AgentHostFindsLogsAndLogConfigurationThroughTheGameEnvironment()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        platform.FakeGame.LogDirectory = temp.Create("Logs");
        platform.FakeGame.LogConfigurationPath = Path.Combine(temp.Path, "log.config");
        var options = new AgentOptions { DataDirectory = temp.Create("data") };
        await using (var host = new AgentHost(options, platform))
        {
            var check = await host.ExecuteAsync("checkLogs", TestDirectory.EmptyArgs, Token);
            Assert.Equal(platform.FakeGame.LogConfigurationPath, check.GetProperty("path").GetString());
            Assert.False(check.GetProperty("exists").GetBoolean());
            var status = await host.ExecuteAsync("getStatus", TestDirectory.EmptyArgs, Token);
            Assert.True(status.GetProperty("logDirectoryAvailable").GetBoolean());
        }
    }

    [Fact]
    public async Task ChoosingAnInstallationUsesThePlatformToRecognizeIt()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        string install = temp.Create("Game");
        temp.Create(Path.Combine("Game", "Logs"));
        platform.FakeGame.Installations.Add(install);
        var options = new AgentOptions { DataDirectory = temp.Create("data") };
        var args = JsonSerializer.SerializeToElement(new { logDirectory = install, authorized = true });
        await using (var host = new AgentHost(options, platform))
        {
            await host.ExecuteAsync("changeLogDirectory", args, Token);
        }
        // Without the platform recognizing "Game" as an installation the choice is rejected.
        platform.FakeGame.Installations.Clear();
        await using (var host = new AgentHost(options with { DataDirectory = temp.Create("other") }, platform))
        {
            await Assert.ThrowsAsync<ArgumentException>(() => host.ExecuteAsync("changeLogDirectory", args, Token));
        }
    }

    [Fact]
    public void SourceCollectorRecordsTheFileIdentityFromThePlatform()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        string logs = temp.Create("Logs");
        string power = Path.Combine(logs, "Power.log");
        File.WriteAllText(power, "D 00:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\n");
        platform.FakeFiles.Identities[power] = "fake:power-1";
        var options = new AgentOptions { DataDirectory = temp.Create("data") };
        using var store = new SpoolStore(options);
        using var collector = new SourceCollector(store, options, platform.Files.Read);
        collector.Tick(logs);
        var source = Assert.Single(store.GetSources());
        Assert.Equal("fake:power-1", source.FileIdentity);
    }

    [Fact]
    public void CredentialsAreStoredOnlyInTheProtectedForm()
    {
        using var temp = new TestDirectory();
        var protector = new FakeCredentialProtector();
        var credential = new DeviceCredential("token-1", "capture-1", "epoch-1", "digest-1");
        new ProtectedCredentialStore(temp.Path, protector).Save(credential);
        byte[] stored = File.ReadAllBytes(Path.Combine(temp.Path, "device.dpapi"));
        Assert.DoesNotContain("token-1", System.Text.Encoding.UTF8.GetString(stored), StringComparison.Ordinal);
        Assert.Equal(credential, new ProtectedCredentialStore(temp.Path, protector).Load());
        protector.ForeignAccount = true;
        Assert.Throws<InvalidDataException>(() => new ProtectedCredentialStore(temp.Path, protector).Load());
    }

    [Fact]
    public void AccountSessionsRoundTripThroughTheProtector()
    {
        using var temp = new TestDirectory();
        var protector = new FakeCredentialProtector();
        var session = new AccountSessionCredential("session-1", "account-1", "name", "https://example.test", "2026-10-16");
        var store = new ProtectedAccountSessionStore(temp.Path, protector);
        store.Save(session);
        Assert.Equal(session, store.Load());
        store.Clear();
        Assert.Null(store.Load());
    }

    [Fact]
    public async Task IpcRunsOverLocalChannelsAndRefusesAForeignServer()
    {
        using var temp = new TestDirectory();
        var channels = new FakeLocalChannels();
        using var stop = new CancellationTokenSource();
        var server = new AgentIpcServer(temp.Path, channels,
            (operation, _, _) => Task.FromResult(AgentJson.Element(new { echoed = operation })));
        var running = server.RunAsync(stop.Token);
        var client = new AgentIpcClient(temp.Path, channels);
        var reply = await client.SendAsync("ping", ct: Token);
        Assert.Equal("ping", reply.GetProperty("echoed").GetString());
        channels.Owned = false;
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => client.SendAsync("ping", ct: Token));
        await stop.CancelAsync();
        await running;
    }
}
