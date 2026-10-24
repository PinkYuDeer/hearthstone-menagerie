using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private bool _statusLoaded;
    private bool _backendUnavailable;
    private bool _tasksUnavailable;
    private JsonElement _companionContext;
    private readonly TaskFeedStatus _taskFeedStatus = new();

    private void SetTaskFeedStatus(string message)
    {
        SetStatus(message); _taskFeedStatus.Record(message);
    }

    private void RecoverTaskFeedStatus()
    {
        if (!_taskFeedStatus.Recover(_statusText)) return;
        _hasOperationStatus = false;
        SetBackgroundStatus(ConnectionPresentation.Badge(_latestStatus));
    }

    private void ClearTaskState()
    {
        _tasks.ClearPrivateState(); _skillTasks.ClearPrivateState();
        _pendingRestored = false; _lastTasks = []; _roomWebPath = null;
        _tasksUnavailable = false;
        _taskPoll = 0;
        _emptyTaskMessage = null;
        _tasks.RenderNotifications(C<StackPanel>("TaskHost"), [], true);
        _skillTasks.Render(C<StackPanel>("SkillHost"), [], true);
        C<TextBlock>("TaskCount").Text = "0";
        C<RoomStandingsPanel>("HomeStandings").Clear();
        C<Button>("HomeInformationButton").IsVisible = false;
    }

    private string? ContextWebPath()
    {
        if (!HomePresentation.MatchesContext(_latestStatus, _companionContext)) return null;
        var path = _companionContext.Text("webPath");
        return path.Length > 0 && TaskPresentation.ResolveWebUri(_server, path) is not null ? path : null;
    }

    private void RenderHomeSummary()
    {
        if (!_statusLoaded) return;
        var status = _latestStatus;
        var state = ConnectionPresentation.State(status);
        var connected = !_backendUnavailable && state is "waiting_room" or "ambiguous_room" or "waiting_game" or "reading_current_game" or "in_game";
        C<TextBlock>("HomeAccount").Text = status.Text("accountName");
        C<TextBlock>("HomeConnection").Text = _backendUnavailable ? "采集后台未连接" : HomePresentation.Connection(status);
        C<Avalonia.Controls.Shapes.Ellipse>("HomeConnectionDot").Fill = new SolidColorBrush(Color.Parse(connected ? "#B9C59D" : "#D2AA82"));
        C<Button>("HomeReconnectButton").IsVisible = _backendUnavailable || state is "offline" or "connecting" or "paused";
        C<TextBlock>("HomeStage").Text = _backendUnavailable ? "对局状态待确认" : state switch
        {
            "waiting_room" => "等待进入房间",
            "ambiguous_room" => "请选择一个房间",
            "connecting" => "正在连接房间",
            _ => HomePresentation.Stage(status)
        };
        C<TextBlock>("HomePhase").Text = _backendUnavailable ? "重新连接后，会自动恢复同步。" : state switch
        {
            "waiting_room" => "在网页加入房间，这里会自动连接。",
            "ambiguous_room" => "你加入了多个房间，请先在网页确认。",
            "offline" => "连接恢复后，会继续同步已采集的对局。",
            "paused" => "采集已暂停，可点击重连恢复。",
            "reading_current_game" => "正在读取当前对局，较早的回合可能不完整。",
            _ when _directoryNeedsConfiguration => "未找到游戏日志，请在设置中选择目录。",
            _ when status.Flag("gameActive") => status.Text("roomTitle", "正在自动同步对局。"),
            _ => status.Text("gamePhase") is "complete" or "ended" ? "等待下一局开始，会自动继续采集。" : "准备就绪，开局后自动同步。"
        };
        C<Button>("HomeRecoveryButton").IsVisible = _directoryNeedsConfiguration;
        var bridgeNotice = HomePresentation.BridgeNotice(status);
        C<TextBlock>("BridgeUpdateNotice").Text = bridgeNotice;
        C<TextBlock>("BridgeUpdateNotice").IsVisible = !_backendUnavailable && bridgeNotice.Length > 0;
        var lifecycle = RoomLifecyclePresentation.Read(status, _companionContext);
        if (!_backendUnavailable && state is not ("offline" or "connecting") && lifecycle is not null)
        {
            C<TextBlock>("HomeStage").Text = lifecycle.Stage;
            C<TextBlock>("HomePhase").Text = lifecycle.Hint;
        }
        C<RoomStandingsPanel>("HomeStandings").Render(status, _companionContext);
        C<StackPanel>("HomeSkillSection").IsVisible = lifecycle is null;
        C<Avalonia.Controls.Shapes.Rectangle>("HomeSkillSeparator").IsVisible = lifecycle is null;
        var animal = HomePresentation.Animal(status, _lastMatchSummary, _companionContext);
        C<TextBlock>("HomeAnimal").Text = HomePresentation.MatchesContext(status, _companionContext) && RoomLifecyclePresentation.ClearsAnimal(_companionContext)
            ? "等待下一局分配" : animal == "等待确认" && string.IsNullOrEmpty(_roomId) ? "等待分配" : animal;
        C<Button>("HomeInformationButton").IsVisible = lifecycle?.NeedsInformation == true;
        C<Button>("HomeInformationButton").IsEnabled = !_backendUnavailable && !_tasksUnavailable && ContextWebPath() is not null && ConnectionPresentation.CanQueryTasks(status);
        C<Button>("WebButton").IsEnabled = _workspaceAllowed && _roomId.Length > 0;
        RenderSkillEmpty(animal);
        // Old forms remain visible during an outage so their receipts are not lost,
        // but cannot submit against unconfirmed room/account state.
        var canOperate = !_backendUnavailable && !_tasksUnavailable && _workspaceAllowed && ConnectionPresentation.CanQueryTasks(status);
        C<StackPanel>("TaskHost").IsEnabled = canOperate;
        C<StackPanel>("SkillHost").IsEnabled = canOperate;
    }

    private void RestoreTaskDrafts(JsonElement commands)
    {
        if (commands.ValueKind != JsonValueKind.Array) return;
        var activationIds = HomePresentation.ActivationTasks(_lastTasks).Select(t => t.Text("taskId")).ToHashSet();
        _tasks.RestorePending(JsonSerializer.SerializeToElement(commands.EnumerateArray().Where(c => !activationIds.Contains(c.Text("taskId"))).ToArray()));
        _skillTasks.RestorePending(JsonSerializer.SerializeToElement(commands.EnumerateArray().Where(c => activationIds.Contains(c.Text("taskId"))).ToArray()));
    }

    private void RenderHomeTasks()
    {
        var confirmations = HomePresentation.Notifications(_latestStatus, _companionContext, _lastTasks);
        var activations = HomePresentation.ActivationTasks(_lastTasks);
        C<TextBlock>("TaskCount").Text = confirmations.Count(task => task.Text("status", "open") == "open").ToString();
        _tasks.RenderNotifications(C<StackPanel>("TaskHost"), confirmations);
        if (C<StackPanel>("TaskHost").Children.Count == 0) ShowTaskEmpty("有新的技能通知时，会出现在这里。");
        else _emptyTaskMessage = null;
        _skillTasks.Render(C<StackPanel>("SkillHost"), activations);
        C<StackPanel>("SkillEmpty").IsVisible = activations.Length == 0;
    }

    private void RenderSkillEmpty(string animal)
    {
        var hasRoom = _workspaceAllowed && _roomId.Length > 0;
        C<TextBlock>("MySkillDescription").Text = HomePresentation.SkillDescription(_latestStatus, _companionContext);
        C<TextBlock>("MySkillDescription").IsVisible = RoomLifecyclePresentation.Read(_latestStatus, _companionContext) is null && !string.IsNullOrWhiteSpace(C<TextBlock>("MySkillDescription").Text);
        C<StackPanel>("SkillEmpty").IsVisible = HomePresentation.ActivationTasks(_lastTasks).Length == 0;
        C<TextBlock>("SkillEmptyTitle").Text = hasRoom ? HomePresentation.SkillStatus(_latestStatus, _companionContext) : "等待动物身份";
        C<TextBlock>("SkillEmptyDescription").Text = !hasRoom ? "进入房间并分配动物后，即可查看技能。" : HomePresentation.SkillHint(_latestStatus, _companionContext);
        C<TextBlock>("SkillEmptyDescription").IsVisible = !string.IsNullOrWhiteSpace(C<TextBlock>("SkillEmptyDescription").Text);
        C<Button>("SkillWebButton").IsVisible = hasRoom && !HomePresentation.MatchesContext(_latestStatus, _companionContext);
        C<Button>("SkillWebButton").Content = animal is "等待确认" or "等待分配" ? "查看我的技能 ↗" : "前往网页发动技能 ↗";
    }

    private void OpenInformationPage()
    {
        var path = ContextWebPath();
        if (!_workspaceAllowed || path is null || RoomLifecyclePresentation.Read(_latestStatus, _companionContext)?.NeedsInformation != true) return;
        try { _session.OpenBrowser(_server, path); }
        catch (Exception e) { SetStatus(AgentSession.FriendlyError(e)); }
    }

    private async Task ShowPrivacyPolicy()
    {
        var dialog = new Window { Title = "隐私政策", Icon = WebsiteBrand.CreateIcon(), Width = 490, Height = 365, MinWidth = 390, MinHeight = 330, WindowStartupLocation = WindowStartupLocation.CenterOwner };
        var body = new StackPanel { Spacing = 20, Margin = new Thickness(30) };
        body.Children.Add(new TextBlock { Text = "隐私政策", FontSize = 25, FontWeight = FontWeight.SemiBold });
        body.Children.Add(new TextBlock { Text = ConnectionPresentation.PrivacySummary, FontSize = 13, LineHeight = 25, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(Color.Parse("#C8BBAA")) });
        body.Children.Add(new TextBlock { Text = "版本 " + ConnectionPresentation.PrivacyVersion, FontSize = 10, Foreground = new SolidColorBrush(Color.Parse("#A99F92")) });
        var close = new Button { Content = "返回", HorizontalAlignment = HorizontalAlignment.Left };
        close.Click += (_, _) => dialog.Close();
        body.Children.Add(close);
        dialog.Content = new ScrollViewer { Content = body };
        await dialog.ShowDialog(this);
    }
}
