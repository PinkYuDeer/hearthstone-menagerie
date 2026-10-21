using Avalonia;
using Avalonia.Controls;
using Avalonia.Input.Platform;
using Avalonia.Media;
using Avalonia.Threading;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private CompanionUpdateClient? _updates;
    private CompanionUpdateRelease? _updateRelease;
    private CancellationTokenSource? _updateCancellation;
    private DispatcherTimer? _updateTimer;
    private bool _updateChecking, _updateDownloading, _updateInstalling;
    private bool _updatesClosed;
    private bool _initializing = true, _startupUpdateOffered;
    private bool _initializationRunning, _startupVersionCheckFailed;

    private void InitializeUpdates()
    {
        C<Button>("CheckUpdateButton").Click += async (_, _) => await CheckUpdatesAsync(true);
        C<Button>("DownloadUpdateButton").Click += async (_, _) => await DownloadUpdateAsync();
        C<Button>("InstallUpdateButton").Click += async (_, _) => await InstallUpdateAsync();
        C<Button>("CancelUpdateButton").Click += (_, _) => _updateCancellation?.Cancel();
        C<Button>("StartupUpdateButton").Click += async (_, _) =>
        {
            if (_updates?.ReadyVersion is not null) await InstallUpdateAsync();
            else await DownloadUpdateAsync();
        };
        C<Button>("StartupExitButton").Click += async (_, _) =>
        {
            _timer.Stop();
            _updateCancellation?.Cancel();
            try
            {
                if (ExitApplicationAsync is not null) await ExitApplicationAsync();
                else { await _session.StopAndShutdownAsync(); Close(); }
            }
            catch (Exception error) { UpdateError("未能退出，请重试", error); _timer.Start(); UpdateControls(); }
        };
        C<Button>("UpdateDetailCopyButton").Click += async (_, _) =>
        {
            try { if (Clipboard is not null) await Clipboard.SetTextAsync(C<TextBlock>("UpdateDetailText").Text ?? ""); }
            catch { SetStatus("更新信息复制失败，请重试。"); }
        };
        if (AgentSession.ArgumentValue(_session.Arguments, "--preview-scene") is not null)
        {
            C<TextBlock>("UpdateStatusText").Text = "界面预览不连接更新服务。";
            UpdateControls();
            return;
        }
        try
        {
            _updates = new CompanionUpdateClient(AppContext.BaseDirectory, _session.DataDirectory);
            C<TextBlock>("UpdateVersionText").Text = "v" + _updates.CurrentVersion;
            C<TextBlock>("UpdateStatusText").Text = _updates.IsAvailable ? "可以检查新版本。" : "此构建尚未配置应用更新。";
            if (!_updates.IsAvailable) C<TextBlock>("UpdateDetailText").Text = _updates.AvailabilityError;
            if (_updates.ReadyVersion is { } version) C<TextBlock>("UpdateStatusText").Text = $"更新 {version} 已准备好。";
            if (_updates.ReadLastResult() is { Length: > 0 } result) C<TextBlock>("UpdateDetailText").Text = result;
        }
        catch (Exception e) { UpdateError("更新配置暂不可用", e); }
        _updateTimer = new DispatcherTimer { Interval = TimeSpan.FromHours(6) };
        _updateTimer.Tick += async (_, _) => { if (!_initializing) await CheckUpdatesAsync(false); };
        _updateTimer.Start();
        Closed += (_, _) => { _updatesClosed = true; _updateTimer.Stop(); _updateCancellation?.Cancel(); };
        UpdateControls();
    }

    private async Task InitializeApplicationAsync()
    {
        if (_initializationRunning || _updatesClosed) return;
        _initializationRunning = true;
        _initializing = true;
        C<TextBlock>("LoadingMessage").Text = "正在初始化";
        C<ProgressBar>("LoadingProgress").IsVisible = true;
        UpdatePageVisibility(); UpdateControls();
        // Public, signed update metadata is independent of account consent.
        // Let the bootstrap finish its startup observation before taking its lock.
        async Task<bool> CheckStartupUpdate()
        {
            if (_updates?.IsAvailable != true) return false;
            await Task.Delay(TimeSpan.FromSeconds(4));
            return !_updatesClosed && await CheckUpdatesAsync(false, startup: true);
        }
        try
        {
            var updateCheck = CheckStartupUpdate();
            await Task.WhenAll(RefreshAsync(true), updateCheck);
            if (_updatesClosed) return;
            _initializing = false;
            _startupVersionCheckFailed = !await updateCheck;
            _startupUpdateOffered = _startupVersionCheckFailed || _updateRelease is not null || _updates?.ReadyVersion is not null;
            if (_statusLoaded) ApplyStatus(_latestStatus.Clone());
            UpdatePageVisibility(); UpdateControls();
        }
        finally { _initializationRunning = false; if (!_updatesClosed) UpdateControls(); }
    }

    private void UpdateControls()
    {
        var busy = _updateChecking || _updateDownloading || _updateInstalling || _dataDirectoryMigrating;
        var ready = _updates?.ReadyVersion is not null;
        C<Button>("CheckUpdateButton").IsEnabled = _workspaceAllowed && _updates?.IsAvailable == true && !busy;
        C<Button>("DownloadUpdateButton").IsVisible = _updateRelease is not null && !ready;
        C<Button>("DownloadUpdateButton").IsEnabled = _workspaceAllowed && !busy;
        C<Button>("InstallUpdateButton").IsVisible = ready;
        C<Button>("InstallUpdateButton").IsEnabled = _workspaceAllowed && !busy && UpdatePresentation.RestartBlockedReason(_latestStatus) is null;
        C<Button>("CancelUpdateButton").IsVisible = _updateDownloading;
        C<ProgressBar>("UpdateProgressBar").IsVisible = _updateDownloading;
        C<TextBlock>("LoadingStageText").IsVisible = _initializing;
        C<TextBlock>("UpdateSafetyText").Text = UpdatePresentation.RestartBlockedReason(_latestStatus) ?? "仅在你点击重启后安装，登录偏好与配置会保留。";
        C<StackPanel>("StartupUpdatePanel").IsVisible = !_initializing && _startupUpdateOffered;
        C<Button>("StartupExitButton").IsVisible = !_initializing && (_startupUpdateOffered || !_statusLoaded);
        C<Button>("LoadingRetryButton").IsEnabled = !busy && !_initializationRunning;
        if (_initializing) C<Button>("LoadingRetryButton").IsVisible = false;
        if (!_initializing && _startupUpdateOffered)
        {
            C<TextBlock>("LoadingMessage").Text = _startupVersionCheckFailed ? "暂时无法确认应用版本" : "需要更新后继续";
            C<ProgressBar>("LoadingProgress").IsVisible = false;
            C<TextBlock>("StartupUpdateMessage").Text = C<TextBlock>("UpdateStatusText").Text;
            C<TextBlock>("StartupUpdateDetail").Text = C<TextBlock>("UpdateDetailText").Text +
                (ready && UpdatePresentation.RestartBlockedReason(_latestStatus) is { } blocked ? "\n" + blocked : "");
            C<ProgressBar>("StartupUpdateProgress").IsVisible = _updateDownloading;
            C<ProgressBar>("StartupUpdateProgress").Value = C<ProgressBar>("UpdateProgressBar").Value;
            C<Button>("StartupUpdateButton").Content = ready ? "重启并更新" : "下载更新";
            C<Button>("StartupUpdateButton").IsVisible = !_startupVersionCheckFailed && (ready || _updateRelease is not null);
            C<Button>("StartupUpdateButton").IsEnabled = !_startupVersionCheckFailed && !busy && (!ready || UpdatePresentation.RestartBlockedReason(_latestStatus) is null);
            C<Button>("LoadingRetryButton").IsVisible = _startupVersionCheckFailed || !_statusLoaded;
        }
    }

    private async Task<bool> CheckUpdatesAsync(bool userInitiated, bool startup = false)
    {
        if (_updatesClosed || _dataDirectoryMigrating || _updates?.IsAvailable != true || _updateChecking || _updateDownloading || _updateInstalling) return false;
        _updateChecking = true; UpdateControls();
        _updateCancellation = new CancellationTokenSource(TimeSpan.FromSeconds(startup ? 8 : 45));
        C<TextBlock>("UpdateStatusText").Text = "正在检查更新…";
        try
        {
            _updateRelease = await _updates.CheckAsync(_updateCancellation.Token) ?? _updateRelease;
            if (_updatesClosed) return false;
            if (!startup && (_updateRelease is not null || _updates.ReadyVersion is not null))
            {
                _startupUpdateOffered = true;
                if (_statusLoaded) ApplyStatus(_latestStatus.Clone());
                UpdatePageVisibility();
            }
            C<TextBlock>("UpdateStatusText").Text = _updates.ReadyVersion is { } prepared ? $"更新 {prepared} 已准备好。"
                : _updateRelease is { } release ? $"发现更新 {release.Version}。" : "已是当前最新版本。";
            C<TextBlock>("UpdateDetailText").Text = _updateRelease is { } available
                ? $"本次预计下载 {TaskPresentation.FormatBytes(available.DownloadBytes)}，未变化的文件直接复用。"
                : "初始化时自动检查，此后每 6 小时检查一次。";
            return true;
        }
        catch (Exception e) { if (!_updatesClosed) UpdateError("检查更新失败，请重试", e, userInitiated); return false; }
        finally { _updateCancellation?.Dispose(); _updateCancellation = null; _updateChecking = false; if (!_updatesClosed) UpdateControls(); }
    }

    private async Task DownloadUpdateAsync()
    {
        if (_dataDirectoryMigrating || _updates is null || _updateRelease is null || _updateChecking || _updateDownloading || _updateInstalling) return;
        var release = _updateRelease;
        _updateDownloading = true; _updateCancellation = new CancellationTokenSource(); UpdateControls();
        C<TextBlock>("UpdateStatusText").Text = $"正在准备更新 {release.Version}…";
        var progress = new Progress<CompanionUpdateProgress>(p => Dispatcher.UIThread.Post(() =>
        {
            if (_updatesClosed || !_updateDownloading) return;
            C<ProgressBar>("UpdateProgressBar").Value = p.TotalBytes > 0 ? Math.Clamp(p.CompletedBytes * 100d / p.TotalBytes, 0, 100) : 0;
            C<TextBlock>("UpdateDetailText").Text = $"已准备 {TaskPresentation.FormatBytes(p.CompletedBytes)} / {TaskPresentation.FormatBytes(p.TotalBytes)}";
            UpdateControls();
        }));
        try
        {
            await _updates.PrepareAsync(release, progress, _updateCancellation.Token);
            if (_updatesClosed) return;
            C<TextBlock>("UpdateStatusText").Text = $"更新 {release.Version} 已准备好。";
            C<TextBlock>("UpdateDetailText").Text = "文件已校验。你可以在方便时重启安装。";
        }
        catch (OperationCanceledException) { if (!_updatesClosed) C<TextBlock>("UpdateStatusText").Text = "下载已取消，可以重新下载。"; }
        catch (Exception e) { if (!_updatesClosed) UpdateError("更新未准备完成，请重试或退出", e); }
        finally { _updateCancellation?.Dispose(); _updateCancellation = null; _updateDownloading = false; if (!_updatesClosed) UpdateControls(); }
    }

    private async Task InstallUpdateAsync()
    {
        if (_dataDirectoryMigrating || _updates?.ReadyVersion is null || _updateChecking || _updateDownloading || _updateInstalling) return;
        _updateInstalling = true; UpdateControls(); _timer.Stop();
        try
        {
            // A failed installer handoff may have already stopped the Agent.
            // Retry can restart only that backend, without requiring a login
            // or reopening the blocked old-version workspace.
            var status = await _session.SendAsync("getStatus", startIfNeeded: true);
            if (UpdatePresentation.RestartBlockedReason(status) is { } blocked) { SetStatus(blocked); return; }
            var dialog = new Window { Title = "重启更新", Icon = WebsiteBrand.CreateIcon(), Width = 450, Height = 235, CanResize = false, WindowStartupLocation = WindowStartupLocation.CenterOwner };
            var content = new StackPanel { Margin = new Thickness(24), Spacing = 17 };
            content.Children.Add(new TextBlock { Text = $"安装更新 {_updates.ReadyVersion}？", FontSize = 19 });
            content.Children.Add(new TextBlock { Text = "伴侣将同步已采集事件并重启。配置与登录偏好保留；\n未勾选“记住我”时，重启后需要重新登录。", FontSize = 12, LineHeight = 21, Foreground = new SolidColorBrush(Color.Parse("#B6ACA0")), TextWrapping = TextWrapping.Wrap });
            var buttons = new StackPanel { Orientation = Avalonia.Layout.Orientation.Horizontal, Spacing = 10 };
            var confirm = new Button { Content = "重启并更新" }; confirm.Classes.Add("primary");
            var cancel = new Button { Content = "返回" };
            confirm.Click += (_, _) => dialog.Close(true); cancel.Click += (_, _) => dialog.Close(false);
            buttons.Children.Add(confirm); buttons.Children.Add(cancel); content.Children.Add(buttons); dialog.Content = content;
            if (!await dialog.ShowDialog<bool>(this)) return;
            status = await _session.SendAsync("getStatus");
            if (UpdatePresentation.RestartBlockedReason(status) is { } changed) { SetStatus(changed); return; }
            C<ScrollViewer>("ContentScroll").IsEnabled = false;
            C<TextBlock>("UpdateStatusText").Text = "正在同步事件并退出，随后安装更新…";
            if (ExitForUpdateAsync is null) throw new InvalidOperationException("当前启动方式不支持重启更新，请从 Zoo.exe 打开伴侣。");
            await ExitForUpdateAsync(_updates.StartInstaller);
        }
        catch (Exception e) { UpdateError("尚未安装更新", e); }
        finally
        {
            if (!_updatesClosed)
            {
                _updateInstalling = false; C<ScrollViewer>("ContentScroll").IsEnabled = true;
                _timer.Start(); UpdateControls();
            }
        }
    }

    private void UpdateError(string title, Exception error, bool announce = true)
    {
        var detail = title + "：" + error.Message;
        C<TextBlock>("UpdateStatusText").Text = title;
        C<TextBlock>("UpdateDetailText").Text = detail + "（点击复制）";
        if (announce) SetStatus(detail);
    }
}
