using Zoo.Companion.Tests.Fakes;
using Zoo.Desktop;

namespace Zoo.Companion.Tests;

/// <summary>界面程序只经平台接口登记入口、保持单实例、开子程序、更新与选窗口后端。</summary>
public sealed class DesktopPlatformTests
{
    private static CancellationToken Token => TestContext.Current.CancellationToken;

    private const string Server = "https://example.test";

    [Fact]
    public async Task ASecondLaunchForwardsToThePrimaryInstance()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        var received = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var first = new CompanionActivation(temp.Path, Server, platform, action => action());
        using var second = new CompanionActivation(temp.Path, Server, platform, action => action());
        Assert.True(first.IsPrimary);
        Assert.False(second.IsPrimary);
        first.Listen(state => received.TrySetResult(state));
        Assert.True(second.Forward(null));
        Assert.Equal("open", await received.Task.WaitAsync(TimeSpan.FromSeconds(10), Token));
    }

    [Fact]
    public void OverlayHoldsItsOwnSingleInstanceLock()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        using var first = new OverlayInstance(temp.Path, Server, platform);
        using (var second = new OverlayInstance(temp.Path, Server, platform)) Assert.False(second.IsPrimary);
        Assert.True(first.IsPrimary);
        first.Dispose();
        using var third = new OverlayInstance(temp.Path, Server, platform);
        Assert.True(third.IsPrimary);
    }

    [Fact]
    public void PackagedInstallRegistersTheBrowserCallbackOnTheTopLevelEntry()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        string app = temp.Create("app");
        File.WriteAllText(Path.Combine(app, "deployment.json"), "{}");
        string launcher = Path.Combine(temp.Path, "Zoo.fake");
        File.WriteAllText(launcher, "");
        Assert.True(CompanionActivation.RegisterPackagedProtocol(app, platform));
        Assert.Equal([("zoo-companion", launcher)], platform.FakeActivation.Registrations);
    }

    [Fact]
    public void DataDirectoryRestartIsConfirmedThroughTheReadySignal()
    {
        using var temp = new TestDirectory();
        var activation = new FakeAppActivation();
        string target = temp.Create("target");
        string token = Guid.NewGuid().ToString("N");
        using var ready = DataDirectoryMigration.CreateRestartReadyEvent(activation, token, target);
        Assert.False(DataDirectoryMigration.IsRestartReady(activation, token, target));
        string[] arguments = [DataDirectoryMigration.RestartTokenArgument, token, DataDirectoryMigration.RestartTargetArgument, target];
        DataDirectoryMigration.SignalRestartReady(activation, arguments, target);
        Assert.True(ready.Wait(TimeSpan.Zero));
    }

    [Fact]
    public void SessionOpensFoldersAndPagesThroughThePlatform()
    {
        using var temp = new TestDirectory();
        var platform = new FakeCompanionPlatform();
        using var session = new AgentSession(["--data-dir", temp.Path, "--fixed-server", Server], platform);
        session.OpenFolder();
        session.OpenBrowser(Server, "/rooms");
        Assert.Equal([temp.Path], platform.FakePrograms.Folders);
        Assert.Equal([new Uri(Server + "/rooms")], platform.FakePrograms.Urls);
    }

    [Fact]
    public async Task UpdateProgressFromTheUpdaterReachesThePresentation()
    {
        var platform = new FakeCompanionPlatform();
        platform.FakeUpdater.Steps.Add(new(32, 64, "a.dll", 0, 64, 0, "downloading"));
        platform.FakeUpdater.Steps.Add(new(64, 64, "", 64, 64, 0, "ready"));
        var updater = platform.CreateUpdater("app", null, null);
        var release = await updater.CheckAsync(Token);
        var buffer = new UpdateProgressBuffer();
        var completed = await updater.PrepareAsync(release!, buffer, Token);
        Assert.Equal("ready", buffer.Take()!.Phase);
        Assert.Equal(100, completed.DownloadPercent);
        Assert.Equal("9.9.9", updater.ReadyVersion);
        Assert.StartsWith("已下载 ", UpdatePresentation.Summary(completed), StringComparison.Ordinal);
    }

    [Fact]
    public void TheWindowBackendComesFromTheUiPlatform()
    {
        var ui = new FakeDesktopUi();
        var builder = Zoo.Desktop.Program.BuildAvaloniaApp(ui, ["--overlay"]);
        Assert.NotNull(builder);
        Assert.Equal(["--overlay"], Assert.Single(ui.Configured));
    }
}
