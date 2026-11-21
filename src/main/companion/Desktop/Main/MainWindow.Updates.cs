using Avalonia;
using Avalonia.Controls;
using Avalonia.Input.Platform;
using Avalonia.Media;
using Avalonia.Threading;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private ICompanionUpdater? _updates;
    private CompanionRelease? _updateRelease;
    private CompanionUpdateProgress? _updateProgress;
    private CancellationTokenSource? _updateCancellation;
    private DispatcherTimer? _updateTimer;
    private bool _updateChecking, _updateDownloading, _updateInstalling;
    private bool _updatesClosed;
    private bool _initializing = true, _startupUpdateOffered;
    private bool _initializationRunning, _startupVersionCheckFailed;
    private bool _startupStatusCheckFailed;
    private bool _startupLauncherRefreshFailed;
    private readonly CancellationTokenSource _launcherRefreshCancellation = new();

    private void InitializeUpdates()
    {
        C<Button>("CheckUpdateButton").Click += async (_, _) => await CheckUpdatesAsync(true);
        C<Button>("DownloadUpdateButton").Click += async (_, _) => await DownloadUpdateAsync();
        C<Button>("InstallUpdateButton").Click += async (_, _) => await InstallUpdateAsync();
        C<Button>("CancelUpdateButton").Click += (_, _) => _updateCancellation?.Cancel();
        C<Button>("StartupCancelUpdateButton").Click += (_, _) => _updateCancellation?.Cancel();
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
            _updates = _session.Platform.CreateUpdater(AppContext.BaseDirectory, _session.DataDirectory, async cancellationToken =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                var access = await _session.SendAsync("getUpdateAccess").ConfigureAwait(false);
                cancellationToken.ThrowIfCancellationRequested();
                return access.Text("token");
            });
            C<TextBlock>("UpdateVersionText").Text = "v" + _updates.CurrentVersion;
            C<TextBlock>("UpdateStatusText").Text = _updates.IsAvailable ? "可以检查新版本。" : "此构建尚未配置应用更新。";
            if (!_updates.IsAvailable) C<TextBlock>("UpdateDetailText").Text = _updates.AvailabilityError;
            if (_updates.ReadyVersion is { } version) C<TextBlock>("UpdateStatusText").Text = $"更新 {version} 已准备好。";
            if (_updates.ReadLastResult() is { Length: > 0 } result) C<TextBlock>("UpdateDetailText").Text = result;
        }
        catch (Exception e) { UpdateError("更新配置暂不可用", e); }
        _updateTimer = new DispatcherTimer { Interval = TimeSpan.FromHours(6) };
        _updateTimer.Tick += async (_, _) => { if (!_initializing && UpdatePresentation.CanDownload(_latestStatus)) await CheckUpdatesAsync(false); };
        _updateTimer.Start();
        Closed += (_, _) => { _updatesClosed = true; _updateTimer.Stop(); _updateCancellation?.Cancel(); _launcherRefreshCancellation.Cancel(); };
        UpdateControls();
    }

    private async Task InitializeApplicationAsync()
    {
        if (_initializationRunning || _updatesClosed) return;
        _initializationRunning = true;
        _initializing = true;
        _startupStatusCheckFailed = false;
        if (_startupLauncherRefreshFailed)
        {
            _hasOperationStatus = false;
            DisplayStatus("");
        }
        _startupLauncherRefreshFailed = false;
        _backendUnavailable = false;
        _loadingAnimationStep = 0;
        _loadingQuipStep = -1;
        RenderLoadingAnimation();
        SetLoadingStage("正在初始化");
        UpdatePageVisibility(); UpdateControls();
        try
        {
            // Older update workers only refresh the root from the old release.
            // Wait for their observation lock asynchronously, then adopt this
            // release's signed launcher before exposing website login.
            try
            {
                SetLoadingStage("正在检查启动入口…");
                if (_updates is not null) await _updates.RefreshLauncherAsync(_launcherRefreshCancellation.Token);
                if (_updatesClosed) return;
            }
            catch (OperationCanceledException) when (_updatesClosed) { return; }
            catch (Exception error)
            {
                _startupLauncherRefreshFailed = true;
                _workspaceAllowed = false; _paired = false;
                SetStatus("启动入口更新失败：" + error.Message + "\n请关闭其他伴侣后重试；若仍失败，请使用最新版完整安装包。");
                C<Button>("LoadingErrorCopyButton").IsVisible = true;
                UpdateError("启动入口更新失败", error, announce: false);
                UpdatePageVisibility(); UpdateControls();
                return;
            }
            // Resolve the remembered account before contacting the update
            // service. A logged-out client first completes website login.
            SetLoadingStage("正在检测登录状态…");
            await RefreshAsync(true);
            if (_updatesClosed) return;
            if (_backendUnavailable)
            {
                // A failed status request cannot turn a remembered identity
                // into an anonymous startup or bypass its version check.
                _startupVersionCheckFailed = true;
                _startupStatusCheckFailed = true;
                _startupUpdateOffered = false;
                C<TextBlock>("UpdateStatusText").Text = "登录状态暂时无法确认，请重试连接。";
            }
            else if (_updates?.HasUpdateChannel == false)
            {
                _startupVersionCheckFailed = false;
                _startupUpdateOffered = false;
                C<TextBlock>("UpdateStatusText").Text = _updates.AvailabilityError;
            }
            else if (!UpdatePresentation.CanDownload(_latestStatus))
            {
                _startupVersionCheckFailed = false;
                _startupUpdateOffered = false;
                C<TextBlock>("UpdateStatusText").Text = "登录后自动检查更新。";
            }
            else
            {
                // The installer observes the new process for two seconds while
                // holding its lock; leave that observation before checking.
                SetLoadingStage("正在等待启动就绪…");
                await Task.Delay(TimeSpan.FromSeconds(4));
                if (_updatesClosed) return;
                SetLoadingStage("正在检查应用更新…");
                var checkedVersion = await CheckUpdatesAsync(false, startup: true);
                if (!checkedVersion) await RefreshAsync(false);
                _startupVersionCheckFailed = !checkedVersion && UpdatePresentation.CanDownload(_latestStatus);
                _startupUpdateOffered = _startupVersionCheckFailed || _updateRelease is not null || _updates?.ReadyVersion is not null;
            }
            CompleteInitializationView();
        }
        finally { _initializationRunning = false; if (!_updatesClosed) UpdateControls(); }
    }

    private void CompleteInitializationView()
    {
        _startupStatusCheckFailed |= _backendUnavailable || _latestStatus.Flag("loginRestorePending");
        _initializing = _backendUnavailable || _startupStatusCheckFailed || _startupLauncherRefreshFailed;
        // Applying stale status would clear _backendUnavailable and allow the
        // workspace before the authenticated version check ever ran.
        if (_initializing) { _workspaceAllowed = false; _paired = false; }
        else if (_statusLoaded) ApplyStatus(_latestStatus.Clone());
        UpdatePageVisibility(); UpdateControls();
    }

    private void UpdateControls()
    {
        var busy = _updateChecking || _updateDownloading || _updateInstalling || _dataDirectoryMigrating;
        var ready = _updates?.ReadyVersion is not null;
        C<Button>("CheckUpdateButton").Content = "检查更新";
        C<Button>("CheckUpdateButton").IsEnabled = _workspaceAllowed && _updates?.IsAvailable == true && !busy;
        C<Button>("DownloadUpdateButton").IsVisible = _updateRelease is not null && !ready;
        C<Button>("DownloadUpdateButton").IsEnabled = _workspaceAllowed && !busy;
        C<Button>("InstallUpdateButton").IsVisible = ready;
        C<Button>("InstallUpdateButton").IsEnabled = _workspaceAllowed && !busy;
        C<Button>("CancelUpdateButton").IsVisible = _updateDownloading;
        C<Button>("StartupCancelUpdateButton").IsVisible = _updateDownloading;
        RenderUpdateProgress();
        var startupInitializationFailed = _startupStatusCheckFailed || _startupLauncherRefreshFailed;
        C<TextBlock>("UpdateSafetyText").Text = "点击重启即安装，无需等待对局结束；待同步事件、登录偏好与配置会保留。";
        C<StackPanel>("StartupUpdatePanel").IsVisible = !_initializing && _startupUpdateOffered;
        C<Button>("StartupExitButton").IsVisible = startupInitializationFailed || !_initializing && (_startupUpdateOffered || !_statusLoaded);
        C<Button>("LoadingRetryButton").IsEnabled = !busy && !_initializationRunning;
        if (_initializing) C<Button>("LoadingRetryButton").IsVisible = startupInitializationFailed;
        if (_initializing && startupInitializationFailed)
        {
            C<TextBlock>("LoadingMessage").Text = _startupLauncherRefreshFailed ? "暂时无法更新启动入口" : "暂时无法确认登录状态";
        }
        if (!_initializing && _startupUpdateOffered)
        {
            C<TextBlock>("LoadingMessage").Text = _startupVersionCheckFailed ? "暂时无法确认应用版本" : "需要更新后继续";
            C<TextBlock>("StartupUpdateMessage").Text = C<TextBlock>("UpdateStatusText").Text;
            C<TextBlock>("StartupUpdateDetail").Text = C<TextBlock>("UpdateDetailText").Text;
            C<Button>("StartupUpdateButton").Content = ready ? "重启并更新" : "下载更新";
            C<Button>("StartupUpdateButton").IsVisible = !_startupVersionCheckFailed && (ready || _updateRelease is not null);
            C<Button>("StartupUpdateButton").IsEnabled = !_startupVersionCheckFailed && !busy &&
            UpdatePresentation.CanDownload(_latestStatus);
            C<Button>("LoadingRetryButton").IsVisible = _startupVersionCheckFailed || !_statusLoaded;
        }
        SyncLoadingAnimation();
    }

    private void RenderUpdateProgress()
    {
        // Both views read the same snapshot. A local preparation report must
        // never replace the independently measured network download progress.
        foreach (var prefix in new[] { "Update", "StartupUpdate" })
        {
            C<StackPanel>(prefix + "ProgressPanel").IsVisible = _updateProgress is not null;
            if (_updateProgress is not { } progress) continue;
            var download = C<ProgressBar>(prefix == "Update" ? "UpdateProgressBar" : "StartupUpdateProgress");
            var preparation = C<ProgressBar>(prefix == "Update" ? "UpdatePreparationProgressBar" : "StartupUpdatePreparationProgress");
            download.Value = progress.DownloadPercent;
            preparation.Value = progress.PreparationPercent;
            download.IsIndeterminate = preparation.IsIndeterminate = progress.Phase == "initializing";
            SetUpdateText(prefix + "DownloadProgressText", UpdatePresentation.DownloadProgressText(progress));
            SetUpdateText(prefix + "PreparationProgressText", UpdatePresentation.PreparationProgressText(progress));
        }
    }

    private void SetUpdateText(string name, string text)
    {
        var block = C<TextBlock>(name);
        if (!string.Equals(block.Text, text, StringComparison.Ordinal)) block.Text = text;
    }

    private void ApplyDownloadProgress(CompanionUpdateProgress progress)
    {
        _updateProgress = progress;
        var description = UpdatePresentation.ProgressDescription(progress);
        SetUpdateText("UpdateDetailText", description);
        SetUpdateText("StartupUpdateDetail", description);
        RenderUpdateProgress();
    }

    private async Task<bool> CheckUpdatesAsync(bool userInitiated, bool startup = false)
    {
        if (_updatesClosed || _dataDirectoryMigrating || !UpdatePresentation.CanDownload(_latestStatus) ||
            _updates?.IsAvailable != true || _updateChecking || _updateDownloading || _updateInstalling) return false;
        _updateChecking = true; UpdateControls();
        _updateCancellation = new CancellationTokenSource(TimeSpan.FromSeconds(startup ? 8 : 45));
        C<TextBlock>("UpdateStatusText").Text = "正在检查更新…";
        try
        {
            var checkedRelease = await _updates.CheckAsync(_updateCancellation.Token);
            if (checkedRelease is not null && checkedRelease.ReleaseId != _updateRelease?.ReleaseId) _updateProgress = null;
            _updateRelease = checkedRelease ?? _updateRelease;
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
        if (!UpdatePresentation.CanDownload(_latestStatus)) { SetStatus("请先登录网站账户，再下载伴侣更新。"); UpdatePageVisibility(); return; }
        var release = _updateRelease;
        _updateProgress = new CompanionUpdateProgress(0, release.DownloadBytes, "", 0, release.ApplicationBytes, 0, "initializing");
        _updateDownloading = true;
        using var cancellation = new CancellationTokenSource();
        _updateCancellation = cancellation;
        UpdateControls();
        C<TextBlock>("UpdateStatusText").Text = $"正在准备更新 {release.Version}…";
        var progress = new UpdateProgressBuffer();
        var renderTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(150) };
        renderTimer.Tick += (_, _) =>
        {
            if (_updatesClosed) { renderTimer.Stop(); return; }
            if (progress.Take() is { } latest) ApplyDownloadProgress(latest);
        };
        renderTimer.Start();
        try
        {
            var completed = await _updates.PrepareAsync(release, progress, cancellation.Token);
            if (_updatesClosed) return;
            C<TextBlock>("UpdateStatusText").Text = $"更新 {release.Version} 已准备好。";
            _updateProgress = completed;
            C<TextBlock>("UpdateDetailText").Text = UpdatePresentation.Summary(completed) + "。文件已校验，可以重启安装。";
        }
        catch (OperationCanceledException)
        {
            if (!_updatesClosed && progress.Take() is { } latest) ApplyDownloadProgress(latest);
            _updateDownloading = false;
            if (!_updatesClosed)
            {
                _updateProgress = _updateProgress! with { Phase = "cancelled" };
                C<TextBlock>("UpdateStatusText").Text = "更新准备已取消，可以重试。";
                C<TextBlock>("UpdateDetailText").Text = "已完成并校验的文件会在重试时复用。";
            }
        }
        catch (Exception e)
        {
            if (!_updatesClosed && progress.Take() is { } latest) ApplyDownloadProgress(latest);
            _updateDownloading = false;
            if (!_updatesClosed)
            {
                _updateProgress = _updateProgress! with { Phase = "failed" };
                UpdateError("更新未准备完成，请重试或退出", e);
                await RefreshAsync(false);
                UpdatePageVisibility();
            }
        }
        finally { renderTimer.Stop(); _updateCancellation = null; _updateDownloading = false; if (!_updatesClosed) UpdateControls(); }
    }

    private async Task InstallUpdateAsync()
    {
        if (_dataDirectoryMigrating || _updates?.ReadyVersion is null || _updateChecking || _updateDownloading || _updateInstalling) return;
        _updateInstalling = true; UpdateControls(); _timer.Stop();
        try
        {
            var dialog = new Window { Title = "重启更新", Icon = WebsiteBrand.CreateIcon(), Width = 470, Height = 255, CanResize = false, WindowStartupLocation = WindowStartupLocation.CenterOwner };
            var content = new StackPanel { Margin = new Thickness(24), Spacing = 17 };
            content.Children.Add(new TextBlock { Text = $"安装更新 {_updates.ReadyVersion}？", FontSize = 19 });
            content.Children.Add(new TextBlock { Text = "伴侣将保存待同步事件并立即重启，重启后继续同步。\n配置与登录偏好保留；\n未勾选“记住我”时，重启后需要重新登录。", FontSize = 12, LineHeight = 21, Foreground = new SolidColorBrush(Color.Parse("#B6ACA0")), TextWrapping = TextWrapping.Wrap });
            var buttons = new StackPanel { Orientation = Avalonia.Layout.Orientation.Horizontal, Spacing = 10 };
            var confirm = new Button { Content = "重启并更新" }; confirm.Classes.Add("primary");
            var cancel = new Button { Content = "返回" };
            confirm.Click += (_, _) => dialog.Close(true); cancel.Click += (_, _) => dialog.Close(false);
            buttons.Children.Add(confirm); buttons.Children.Add(cancel); content.Children.Add(buttons); dialog.Content = content;
            if (!await dialog.ShowDialog<bool>(this)) return;
            C<ScrollViewer>("ContentScroll").IsEnabled = false;
            C<TextBlock>("UpdateStatusText").Text = "正在保存事件并重启安装…";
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
