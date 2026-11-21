using System.Security.Cryptography;
using Zoo.Platform.Mac;

namespace Zoo.Companion.Tests;

public sealed class MacPlatformTests
{
    private readonly MacCompanionPlatform platform = new();

    [Fact]
    public async Task PipeAuthenticatesBothPeers()
    {
        if (!OperatingSystem.IsMacOS()) return;
        string name = Guid.NewGuid().ToString("N");
        using var server = platform.Channels.CreateServer(name, 1);
        using var client = platform.Channels.CreateClient(name);
        using var timer = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        await Task.WhenAll(server.WaitForConnectionAsync(timer.Token), client.ConnectAsync(timer.Token));
        Assert.True(platform.Channels.IsOwnedByCurrentUser(client));
        Assert.True(platform.Channels.IsOwnedByCurrentUser(server));
    }

    [Fact]
    public void InstanceLockAndRestartSignalCrossIndependentHandles()
    {
        if (!OperatingSystem.IsMacOS()) return;
        string name = Guid.NewGuid().ToString("N");
        using (var first = platform.Activation.TryAcquireInstance(name))
        {
            Assert.NotNull(first);
            Assert.Null(platform.Activation.TryAcquireInstance(name));
        }
        using var next = platform.Activation.TryAcquireInstance(name);
        Assert.NotNull(next);
        using var receiver = platform.Activation.CreateReadySignal(name);
        using var sender = platform.Activation.OpenReadySignal(name);
        sender.Set();
        Assert.True(receiver.Wait(TimeSpan.FromSeconds(3)));
    }

    [Fact]
    public void KeychainRoundTripBindsPurpose()
    {
        if (!OperatingSystem.IsMacOS()) return;
        var secret = RandomNumberGenerator.GetBytes(32);
        var service = "Zoo.Companion.Test." + Guid.NewGuid().ToString("N");
        var credentials = new MacCredentials(service);
        try
        {
            var protectedValue = credentials.Protect(secret, [1]);
            Assert.Equal(secret, new MacCredentials(service).Unprotect(protectedValue, [1]));
            Assert.ThrowsAny<CryptographicException>(() => credentials.Unprotect(protectedValue, [2]));
        }
        finally
        {
            using var cleanup = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("/usr/bin/security")
                { UseShellExecute = false, ArgumentList = { "delete-generic-password", "-s", service, "-a", "credential-key-v1" } })!;
            cleanup.WaitForExit();
        }
    }

    [Fact]
    public async Task ProgramsUpdatesAndMemoryExposeMacCapabilities()
    {
        Assert.Equal("Zoo.Agent", platform.Programs.ExecutableName("Zoo.Agent"));
        var updates = platform.CreateUpdater(".", null, null);
        Assert.False(updates.HasUpdateChannel);
        Assert.False(updates.IsAvailable);
        Assert.Contains("Mac 暂不支持", updates.AvailabilityError);
        var memory = platform.CreateMemoryReader("", "");
        var identity = await new Zoo.Collector.Core.IdentityBridgeClient(memory).ReadAsync(TestContext.Current.CancellationToken);
        Assert.Equal("mac_hearthmirror_bridge", identity.Source);
        foreach (var query in Enum.GetValues<GameMemoryQuery>())
        {
            var result = await memory.ReadAsync(query, TestContext.Current.CancellationToken);
            Assert.Null(result.Json);
            Assert.Contains("Mac 暂不支持", result.Failure);
        }
        string? failure = null;
        await memory.WatchPartyAsync(100, _ => Assert.Fail("缺少读取库"), reason => failure = reason, TestContext.Current.CancellationToken);
        Assert.Contains("Mac 暂不支持", failure);
    }
}
