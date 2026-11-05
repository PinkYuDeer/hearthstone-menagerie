using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Threading;

namespace Zoo.Desktop;

/// <summary>The main UI owns one tray; the independent overlay never owns one.</summary>
internal sealed partial class DesktopTray : IDisposable
{
    private readonly Application _application;
    private readonly IClassicDesktopStyleApplicationLifetime _desktop;
    private readonly MainWindow _window;
    private readonly AgentSession _session;
    private readonly TrayIcon _icon;
    private readonly NativeMenuItem _exitItem;
    private readonly CloseBehaviorStore _closeBehavior;
    private CloseChoiceDialog? _closeChoiceDialog;
    private bool _closeChoiceInProgress;
    private bool _exiting;
    private bool _exitInProgress;
    private bool _smokeCloseRequested;

    public DesktopTray(Application application, IClassicDesktopStyleApplicationLifetime desktop,
        MainWindow window, AgentSession session)
    {
        _application = application; _desktop = desktop; _window = window; _session = session;
        _closeBehavior = new CloseBehaviorStore(session.DataDirectory);
        desktop.ShutdownMode = ShutdownMode.OnExplicitShutdown;
        var open = new NativeMenuItem("打开主界面");
        var web = new NativeMenuItem("打开网页");
        var exit = _exitItem = new NativeMenuItem("停止采集并退出");
        open.Click += (_, _) => Restore();
        web.Click += (_, _) => window.OpenWebFromTray();
        exit.Click += async (_, _) =>
        {
            try { await StopAndExitAsync(); }
            catch (Exception e) { Restore(); window.ReportExitFailure(e); }
        };
        var menu = new NativeMenu();
        menu.Items.Add(open); menu.Items.Add(web); menu.Items.Add(new NativeMenuItemSeparator()); menu.Items.Add(exit);
        _icon = new TrayIcon { Icon = WebsiteBrand.CreateIcon(), ToolTipText = "动物园 · 点击打开主界面", Menu = menu, IsVisible = true };
        _icon.Clicked += (_, _) => Restore();
        TrayIcon.SetIcons(application, new TrayIcons { _icon });
        window.ExitApplicationAsync = () => StopAndExitAsync();
        window.ExitForUpdateAsync = action => StopAndExitCoreAsync(_previewStopAgent ?? _session.ShutdownForUpdateAsync,
            _previewShutdown ?? (() => _desktop.Shutdown()), () => { action(); return Task.CompletedTask; });
        window.ExitForDataDirectoryChangeAsync = action => StopAndExitAsync(action);
        window.Closing += OnWindowClosing;
        window.Closed += (_, _) => { if (session.Arguments.Contains("--smoke-ui")) desktop.Shutdown(); };
        desktop.Exit += (_, _) => Dispose();
        if (AgentSession.ArgumentValue(session.Arguments, "--smoke-tray-report") is { } reportPath)
            window.Opened += async (_, _) => await VerifyLifecycleAsync(reportPath);
        InitializeCloseChoicePreview();
    }

    public void Restore()
    {
        if (_exiting) return;
        _window.Show();
        if (_window.WindowState == WindowState.Minimized) _window.WindowState = WindowState.Normal;
        _window.Activate();
    }

    private void OnWindowClosing(object? sender, WindowClosingEventArgs e)
    {
        if (BypassCloseChoice(_exiting, e.CloseReason))
        {
            _closeChoiceDialog?.Close();
            return;
        }
        e.Cancel = true;
        if (AgentSession.ArgumentValue(_session.Arguments, "--smoke-tray-report") is not null)
        {
            _smokeCloseRequested = true;
            return;
        }
        if (_session.Arguments.Contains("--smoke-ui") && _previewStopAgent is null) { e.Cancel = false; return; }
        if (_exitInProgress || _closeChoiceInProgress || _window.IsChangingDataDirectory) return;
        _closeChoiceInProgress = true;
        _ = ExitFromCloseAsync();
    }

    private static bool BypassCloseChoice(bool exiting, WindowCloseReason reason) => exiting ||
        reason is WindowCloseReason.OSShutdown or WindowCloseReason.ApplicationShutdown;

    private async Task ExitFromCloseAsync()
    {
        try
        {
            var behavior = _closeBehavior.Load();
            if (behavior is null)
            {
                var dialog = _closeChoiceDialog = new CloseChoiceDialog(_closeBehavior);
                var choice = await dialog.ShowDialog<CloseChoice?>(_window);
                _closeChoiceDialog = null;
                if (choice is null || _exiting || _exitInProgress) return;
                behavior = choice.Behavior;
            }
            if (behavior == CloseBehavior.MinimizeToTray) _window.Hide();
            else await StopAndExitAsync();
        }
        catch (Exception e) { Restore(); _window.ReportExitFailure(e); }
        finally { _closeChoiceDialog = null; _closeChoiceInProgress = false; }
    }

    private Task StopAndExitAsync(Func<Task>? beforeShutdown = null)
        => StopAndExitCoreAsync(_previewStopAgent ?? _session.StopAndShutdownAsync,
            _previewShutdown ?? (() => _desktop.Shutdown()), beforeShutdown);

    private async Task StopAndExitCoreAsync(Func<Task> stopAgent, Action shutdown, Func<Task>? beforeShutdown = null)
    {
        if (_exiting) return;
        if (_window.IsChangingDataDirectory && beforeShutdown is null) throw new InvalidOperationException("数据目录正在迁移，请等待完成后关闭应用。");
        if (_exitInProgress) throw new InvalidOperationException("应用正在退出，请稍候。");
        // Tray exit, updater handoff and migration are already explicit actions.
        _closeChoiceDialog?.Close();
        var windowWasEnabled = _window.IsEnabled;
        var exitWasEnabled = _exitItem.IsEnabled;
        var tooltip = _icon.ToolTipText;
        _exitInProgress = true;
        // A stopped Agent reports "paused" before its process exits. Fence the
        // reconnect and other live controls until exit succeeds or is rejected.
        _window.IsEnabled = false;
        _exitItem.IsEnabled = false;
        _icon.ToolTipText = "动物园 · 正在停止采集并退出…";
        try
        {
            await stopAgent();
            if (beforeShutdown is not null) await beforeShutdown();
            _exiting = true;
            try { shutdown(); }
            catch { _exiting = false; throw; }
        }
        finally
        {
            if (!_exiting)
            {
                _session.ResumeAfterFailedExit();
                _exitInProgress = false;
                // Migration owns its existing disabled window and restores it
                // only after its own rollback/finally has completed.
                _window.IsEnabled = windowWasEnabled && !_window.IsChangingDataDirectory;
                _exitItem.IsEnabled = exitWasEnabled;
                _icon.ToolTipText = tooltip;
            }
        }
    }

    private async Task VerifyLifecycleAsync(string reportPath)
    {
        // Explicit local acceptance mode: exercise the close request and tray methods
        // while leaving Agent authorization and its process lifetime untouched.
        try
        {
            await Dispatcher.UIThread.InvokeAsync(() => { }, DispatcherPriority.Background);
            _window.Close();
            var traySurvived = _icon.IsVisible && TrayIcon.GetIcons(_application)?.Count == 1;
            Restore();
            var restoreShowsMainWindow = _window.IsVisible;
            var exitSafety = await VerifyExitSafetyAsync();
            var report = new { closeRequestsSafeExit = _smokeCloseRequested, trayAvailableUntilShutdown = traySurvived,
                restoreShowsMainWindow, explicitShutdown = _desktop.ShutdownMode == ShutdownMode.OnExplicitShutdown,
                menu = _icon.Menu!.Items.OfType<NativeMenuItem>().Select(item => item.Header).ToArray(),
                windowHasWebsiteIcon = _window.Icon is not null, exitSafety };
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(reportPath))!);
            await File.WriteAllTextAsync(reportPath, JsonSerializer.Serialize(report));
        }
        finally { _exiting = true; _desktop.Shutdown(); }
    }

    private async Task<Dictionary<string, bool>> VerifyExitSafetyAsync()
    {
        var checks = new Dictionary<string, bool>();
        var stopped = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var shutdownCalled = false;
        var exiting = StopAndExitCoreAsync(() => stopped.Task, () => shutdownCalled = true);
        checks["windowAndTrayExitDisabledWhileStopping"] = !_window.IsEnabled && !_exitItem.IsEnabled && _exitInProgress;
        Restore();
        checks["restoreCannotEnableControlsWhileStopping"] = _window.IsVisible && !_window.IsEnabled;
        var secondStopCalled = false;
        try { await StopAndExitCoreAsync(() => { secondStopCalled = true; return Task.CompletedTask; }, () => { }); }
        catch (InvalidOperationException) { }
        checks["concurrentExitCannotStartAnotherStop"] = !secondStopCalled;
        stopped.SetException(new InvalidOperationException("Synthetic stop failure"));
        try { await exiting; }
        catch (InvalidOperationException) { }
        checks["failedStopRestoresControlsWithoutShutdown"] = _window.IsEnabled && _exitItem.IsEnabled && !_exitInProgress && !shutdownCalled;

        _window.IsEnabled = false;
        try
        {
            await StopAndExitCoreAsync(() => Task.CompletedTask, () => shutdownCalled = true,
                () => throw new InvalidOperationException("Synthetic migration failure"));
        }
        catch (InvalidOperationException) { }
        checks["failedMigrationKeepsPreviouslyDisabledWindow"] = !_window.IsEnabled && _exitItem.IsEnabled && !_exitInProgress && !shutdownCalled;
        _window.IsEnabled = true;

        try { await StopAndExitCoreAsync(() => Task.CompletedTask, () => throw new InvalidOperationException("Synthetic shutdown failure")); }
        catch (InvalidOperationException) { }
        checks["failedShutdownRestoresControls"] = _window.IsEnabled && _exitItem.IsEnabled && !_exitInProgress && !_exiting;

        await StopAndExitCoreAsync(() => Task.CompletedTask, () => shutdownCalled = true);
        checks["successfulExitKeepsControlsDisabled"] = shutdownCalled && _exiting && !_window.IsEnabled && !_exitItem.IsEnabled;
        _window.Hide();
        Restore();
        checks["completedExitCannotRestoreWindow"] = !_window.IsVisible;
        secondStopCalled = false;
        await StopAndExitCoreAsync(() => { secondStopCalled = true; return Task.CompletedTask; }, () => { });
        checks["completedExitCannotStartAnotherStop"] = !secondStopCalled;
        return checks;
    }

    public void Dispose()
    {
        _icon.IsVisible = false;
        TrayIcon.SetIcons(_application, null);
        _icon.Dispose();
    }
}
