using System.Text.Json;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Platform.Storage;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private bool _logDirectoryEditing;
    private bool _logDirectoryBusy;
    private string _settingsLogDirectory = "";
    private string _settingsAccountId = "";

    private void InitializeSettings()
    {
        C<Button>("EditLogDirectoryButton").Click += (_, _) => BeginLogDirectoryEdit();
        C<Button>("BrowseButton").Click += async (_, _) => await BrowseSettingsLogsAsync();
        C<Button>("SaveButton").Click += async (_, _) => await SaveSettingsLogsAsync();
        C<Button>("CancelDirectoryEditButton").Click += (_, _) => CancelLogDirectoryEdit();
        C<TextBox>("LogInput").PropertyChanged += (_, change) =>
        {
            if (change.Property == TextBox.TextProperty) UpdateSettingsAvailability();
        };
        C<TextBox>("LogInput").KeyDown += async (_, e) =>
        {
            if (e.Key == Key.Escape && !_logDirectoryBusy)
            {
                e.Handled = true;
                CancelLogDirectoryEdit();
            }
            else if (e.Key == Key.Enter && C<Button>("SaveButton").IsEnabled)
            {
                e.Handled = true;
                await SaveSettingsLogsAsync();
            }
        };
        C<Button>("DiagnosticsToggleButton").Click += (_, _) =>
        {
            var details = C<StackPanel>("DiagnosticsDetails");
            details.IsVisible = !details.IsVisible;
            C<TextBlock>("DiagnosticsToggleText").Text = details.IsVisible ? "收起 −" : "展开 ＋";
            AutomationProperties.SetName(C<Button>("DiagnosticsToggleButton"), details.IsVisible ? "收起采集诊断" : "展开采集诊断");
        };
        UpdateSettingsAvailability();
    }

    private void ApplySettingsStatus(JsonElement status)
    {
        var accountId = status.Text("accountId");
        if (_settingsAccountId != accountId || !_workspaceAllowed) _logDirectoryEditing = false;
        _settingsAccountId = accountId;
        _settingsLogDirectory = status.Text("logDirectory");
        _directoryNeedsConfiguration = ConnectionPresentation.NeedsDirectoryConfiguration(status);
        C<TextBlock>("DirectoryBadge").Text = _directoryNeedsConfiguration ? "需要选择" : "已就绪";
        C<TextBlock>("DetectedLogPath").Text = string.IsNullOrWhiteSpace(_settingsLogDirectory) ? "尚未设置游戏日志目录" : _settingsLogDirectory;
        C<TextBlock>("DetectedLogPath").IsVisible = true;
        C<TextBlock>("DirectorySummary").Text = "目录暂不可用，请选择炉石传说的 Logs 文件夹。";
        C<TextBlock>("DirectorySummary").IsVisible = _directoryNeedsConfiguration;
        if (!_logDirectoryEditing) C<TextBox>("LogInput").Text = _settingsLogDirectory;
        UpdateSettingsAvailability();
    }

    private bool CanChangeLogDirectory => _workspaceAllowed && !_backendUnavailable && !_logDirectoryBusy &&
        !_latestStatus.Flag("isSimulation") &&
        UpdatePresentation.RestartBlockedReason(_latestStatus) is null &&
        AgentSession.ArgumentValue(_session.Arguments, "--preview-scene") is null;

    private void UpdateSettingsAvailability()
    {
        var stateReady = !_latestStatus.Flag("isSimulation") && UpdatePresentation.RestartBlockedReason(_latestStatus) is null;
        C<Button>("EditLogDirectoryButton").IsEnabled = _workspaceAllowed && !_backendUnavailable && !_logDirectoryBusy && stateReady;
        ToolTip.SetTip(C<Button>("EditLogDirectoryButton"), stateReady ? "编辑游戏日志目录" : "请在对局和日志模拟结束后编辑目录。");
        C<StackPanel>("ManualDirectoryPanel").IsVisible = _logDirectoryEditing;
        C<TextBox>("LogInput").IsEnabled = _workspaceAllowed && !_backendUnavailable && !_logDirectoryBusy && stateReady;
        C<Button>("BrowseButton").IsEnabled = _logDirectoryEditing && CanChangeLogDirectory;
        C<Button>("SaveButton").IsEnabled = _logDirectoryEditing && CanChangeLogDirectory && !string.IsNullOrWhiteSpace(C<TextBox>("LogInput").Text);
        C<Button>("CancelDirectoryEditButton").IsEnabled = !_logDirectoryBusy;
    }

    private void BeginLogDirectoryEdit()
    {
        if (!_workspaceAllowed || _backendUnavailable || _logDirectoryBusy || _latestStatus.Flag("isSimulation") || UpdatePresentation.RestartBlockedReason(_latestStatus) is not null) return;
        if (!_logDirectoryEditing) C<TextBox>("LogInput").Text = _settingsLogDirectory;
        _logDirectoryEditing = true;
        UpdateSettingsAvailability();
        C<TextBox>("LogInput").Focus();
        C<TextBox>("LogInput").SelectAll();
    }

    private void CancelLogDirectoryEdit()
    {
        if (_logDirectoryBusy) return;
        _logDirectoryEditing = false;
        C<TextBox>("LogInput").Text = _settingsLogDirectory;
        UpdateSettingsAvailability();
        C<Button>("EditLogDirectoryButton").Focus();
    }

    private async Task BrowseSettingsLogsAsync()
    {
        if (!_logDirectoryEditing || !CanChangeLogDirectory) return;
        try
        {
            var folders = await StorageProvider.OpenFolderPickerAsync(new FolderPickerOpenOptions { Title = "选择炉石传说 Logs 目录", AllowMultiple = false });
            if (!_logDirectoryEditing || !CanChangeLogDirectory) return;
            if (folders.Count > 0 && folders[0].TryGetLocalPath() is { Length: > 0 } path)
                C<TextBox>("LogInput").Text = path;
        }
        catch (Exception e) { SetStatus(AgentSession.FriendlyError(e)); }
    }

    private async Task SaveSettingsLogsAsync()
    {
        if (!_logDirectoryEditing || !CanChangeLogDirectory) return;
        var logs = C<TextBox>("LogInput").Text?.Trim();
        if (string.IsNullOrWhiteSpace(logs)) { SetStatus("请选择炉石传说的游戏日志目录。"); return; }
        _logDirectoryBusy = true;
        UpdateSettingsAvailability();
        try
        {
            var configured = await _session.SendAsync("changeLogDirectory", new { logDirectory = logs, authorized = true }, true);
            _logDirectoryEditing = false;
            ApplyStatus(configured);
            _statusFingerprint = null;
            await RefreshAsync(false);
            SetStatus("游戏日志目录已保存。");
        }
        catch (Exception e) { SetStatus(AgentSession.FriendlyError(e)); }
        finally
        {
            _logDirectoryBusy = false;
            UpdateSettingsAvailability();
        }
    }
}
