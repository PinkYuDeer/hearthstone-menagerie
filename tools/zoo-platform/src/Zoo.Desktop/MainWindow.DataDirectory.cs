using System.Diagnostics;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Platform.Storage;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private bool _dataDirectoryEditing;
    private bool _dataDirectoryMigrating;
    private Exception? _dataDirectoryRestartError;
    public bool IsChangingDataDirectory => _dataDirectoryMigrating;
    public Func<Func<Task>, Task>? ExitForDataDirectoryChangeAsync { get; set; }

    private void InitializeDataDirectoryEditing()
    {
        C<Button>("EditDataDirectoryButton").Click += async (_, _) => await EditDataDirectoryAsync();
        Opened += (_, _) => DataDirectoryMigration.SignalRestartReady(_session.Arguments, _session.DataDirectory,
            error => _dataDirectoryRestartError = error);
        UpdateDataDirectoryAvailability();
    }

    private void UpdateDataDirectoryAvailability()
    {
        var blocked = DataDirectoryBlockedReason(_latestStatus);
        C<Button>("EditDataDirectoryButton").IsEnabled = _workspaceAllowed && !_backendUnavailable && !_isPreview &&
            AgentSession.ArgumentValue(_session.Arguments, "--preview-scene") is null &&
            !_dataDirectoryEditing && !_dataDirectoryMigrating && !_updateInstalling && blocked is null;
        ToolTip.SetTip(C<Button>("EditDataDirectoryButton"), blocked ?? "更改数据目录，保留配置、登录与待传数据后重启");
    }

    private async Task EditDataDirectoryAsync()
    {
        if (_dataDirectoryEditing || _dataDirectoryMigrating || _updateInstalling) return;
        _dataDirectoryEditing = true;
        var timerWasEnabled = false;
        var updateTimerWasEnabled = false;
        var windowDisabled = false;
        var restartStarted = false;
        try
        {
            if (_isPreview || AgentSession.ArgumentValue(_session.Arguments, "--preview-scene") is not null)
                throw new InvalidOperationException("界面预览不修改本机数据目录。");
            if (ExitForDataDirectoryChangeAsync is null) throw new InvalidOperationException("请从应用主目录的 Zoo.exe 打开伴侣后更改数据目录。");
            if (_updateChecking || _updateDownloading || _simulationBusy)
                throw new InvalidOperationException("请等待当前更新或模拟操作完成后，再更改数据目录。");
            var status = await _session.SendAsync("getStatus");
            if (DataDirectoryBlockedReason(status) is { } blocked) throw new InvalidOperationException(blocked);
            if (!StorageProvider.CanPickFolder) throw new InvalidOperationException("当前系统暂时无法打开文件夹选择器。");
            var start = await StorageProvider.TryGetFolderFromPathAsync(_session.DataDirectory);
            var selected = await StorageProvider.OpenFolderPickerAsync(new FolderPickerOpenOptions
            {
                Title = "选择空文件夹作为新的本机数据目录", AllowMultiple = false, SuggestedStartLocation = start
            });
            if (selected.Count == 0) return;
            var path = selected[0].TryGetLocalPath();
            if (string.IsNullOrWhiteSpace(path)) throw new InvalidOperationException("请选择本机可以访问的普通文件夹。");
            var plan = DataDirectoryMigration.Prepare(AppContext.BaseDirectory, _session.DataDirectory, path);
            if (!await ConfirmDataDirectoryChangeAsync(plan)) return;

            _dataDirectoryMigrating = true;
            timerWasEnabled = _timer.IsEnabled;
            updateTimerWasEnabled = _updateTimer?.IsEnabled == true;
            _timer.Stop();
            _updateTimer?.Stop();
            IsEnabled = false;
            windowDisabled = true;
            SetStatus("正在安全停止采集并同步待传事件，随后保留全部本机数据并重启…");
            // Let requests that began before the modal confirmation settle.
            // New requests are fenced by the MainWindow migration guard.
            while (_refreshing) await Task.Delay(50);
            status = await _session.SendAsync("getStatus");
            if (DataDirectoryBlockedReason(status) is { } finalBlocked) throw new InvalidOperationException(finalBlocked);
            await ExitForDataDirectoryChangeAsync(async () =>
            {
                SetStatus("采集后台已安全退出，正在复制并校验本机数据…");
                try
                {
                    await Task.Run(() => DataDirectoryMigration.Execute(plan, () => StartDataDirectoryReplacement(plan)));
                    restartStarted = true;
                }
                catch (DataDirectoryRestartUnconfirmedException error)
                {
                    // The new path is committed and a replacement may be alive.
                    // Explain the uncertain handoff before closing this old UI.
                    restartStarted = true;
                    await ShowDataDirectoryRestartNoticeAsync(plan, error.Message);
                }
            });
        }
        catch (Exception error)
        {
            SetStatus(error.Message);
        }
        finally
        {
            if (!restartStarted)
            {
                _dataDirectoryMigrating = false;
                if (windowDisabled) IsEnabled = true;
                if (timerWasEnabled && !_isPreview) _timer.Start();
                if (updateTimerWasEnabled) _updateTimer?.Start();
            }
            _dataDirectoryEditing = false;
            if (!restartStarted) UpdateDataDirectoryAvailability();
        }
    }

    private static void StartDataDirectoryReplacement(DataDirectoryMigrationPlan plan)
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("当前数据目录重启功能仅支持 Windows。");
        var token = Guid.NewGuid().ToString("N");
        using var ready = DataDirectoryMigration.CreateRestartReadyEvent(token, plan.TargetDirectory);
        var info = new ProcessStartInfo(plan.RestartExecutable)
        {
            WorkingDirectory = plan.ApplicationRoot, UseShellExecute = true
        };
        info.ArgumentList.Add(DataDirectoryMigration.RestartTokenArgument);
        info.ArgumentList.Add(token);
        info.ArgumentList.Add(DataDirectoryMigration.RestartTargetArgument);
        info.ArgumentList.Add(plan.TargetDirectory);
        using var process = Process.Start(info);
        if (process is null) throw new InvalidOperationException("无法重新打开应用，请检查主目录中的 Zoo.exe。");
        DataDirectoryMigration.ConfirmRestart(timeout => process.WaitForExit((int)timeout.TotalMilliseconds),
            () => process.ExitCode, timeout => ready.WaitOne(timeout));
    }

    private async Task ShowDataDirectoryRestartNoticeAsync(DataDirectoryMigrationPlan plan, string reason)
    {
        var dialog = new Window
        {
            Title = "数据已迁移，启动结果待确认", Icon = WebsiteBrand.CreateIcon(),
            Width = 540, SizeToContent = SizeToContent.Height, CanResize = false,
            WindowStartupLocation = WindowStartupLocation.CenterOwner
        };
        var body = new StackPanel { Margin = new Thickness(26), Spacing = 16 };
        body.Children.Add(new TextBlock { Text = reason, TextWrapping = TextWrapping.Wrap, LineHeight = 23 });
        body.Children.Add(new TextBlock
        {
            Text = $"数据已完整保存到 {plan.TargetDirectory}。为避免新旧后台同时运行，已保留新目录配置，原目录仍可用于恢复。\n\n请先检查新窗口是否已打开；若没有，请从应用主目录的 Zoo.exe 重新打开。此旧窗口将关闭。",
            TextWrapping = TextWrapping.Wrap, LineHeight = 23, FontSize = 12
        });
        var close = new Button { Content = "关闭旧窗口", HorizontalAlignment = HorizontalAlignment.Right };
        close.Click += (_, _) => dialog.Close();
        body.Children.Add(close); dialog.Content = body;
        await dialog.ShowDialog(this);
    }

    private static string? DataDirectoryBlockedReason(System.Text.Json.JsonElement status)
    {
        if (status.Flag("isSimulation") || SimulationPresentation.State(status) is "playing" or "paused" or "syncing")
            return "请先结束日志模拟并返回实战，再更改数据目录。";
        var blocked = UpdatePresentation.RestartBlockedReason(status);
        if (blocked is null) return null;
        if (status.Flag("gameActive") || ConnectionPresentation.State(status) is "in_game" or "reading_current_game")
            return "正在对局中，请在对局结束后更改数据目录。";
        return "请先连接采集后台，确认当前对局与模拟状态后再更改数据目录。";
    }

    private async Task<bool> ConfirmDataDirectoryChangeAsync(DataDirectoryMigrationPlan plan)
    {
        var dialog = new Window
        {
            Title = "迁移本机数据并重启", Icon = WebsiteBrand.CreateIcon(),
            Width = 540, SizeToContent = SizeToContent.Height, CanResize = false,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Background = new SolidColorBrush(Color.Parse("#1D1A16")), Foreground = new SolidColorBrush(Color.Parse("#F0EDE7"))
        };
        var body = new StackPanel { Margin = new Thickness(26), Spacing = 14 };
        body.Children.Add(new TextBlock
        {
            Text = "将保留并迁移配置、登录凭据、采集缓存和待传事件。应用会先停止采集并等待同步完成，再校验迁移文件并重启。",
            TextWrapping = TextWrapping.Wrap, LineHeight = 23
        });
        body.Children.Add(new TextBlock { Text = "新目录：" + plan.TargetDirectory, TextWrapping = TextWrapping.Wrap, FontSize = 12 });
        body.Children.Add(new TextBlock
        {
            Text = "原目录保留用于恢复，不会覆盖新目录中的现有文件。若同步或迁移失败，原配置与原数据会保留。",
            TextWrapping = TextWrapping.Wrap, LineHeight = 21, FontSize = 12
        });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, HorizontalAlignment = HorizontalAlignment.Right };
        var cancel = new Button { Content = "取消" };
        var confirm = new Button { Content = "保留数据并迁移重启" };
        cancel.Click += (_, _) => dialog.Close(false);
        confirm.Click += (_, _) => dialog.Close(true);
        buttons.Children.Add(cancel); buttons.Children.Add(confirm); body.Children.Add(buttons);
        dialog.Content = body;
        return await dialog.ShowDialog<bool>(this);
    }
}
