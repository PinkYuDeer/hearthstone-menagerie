using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Threading;

namespace Zoo.Desktop;

/// <summary>Optional process. No Agent ownership, credential storage, HTTP or game parsing.</summary>
public sealed class OverlayWindow : Window
{
    private readonly AgentSession _session;
    private readonly string _server;
    private readonly TaskSurface _skillTasks;
    private readonly TaskSurface _notifications;
    private readonly StackPanel _skillHost = new() { Spacing = 14 };
    private readonly StackPanel _notificationHost = new() { Spacing = 16 };
    private readonly TextBlock _animal = new() { Text = "等待你的动物", FontSize = 28, FontWeight = FontWeight.SemiBold, TextWrapping = TextWrapping.Wrap, LineHeight = 37 };
    private readonly TextBlock _stage = Label("正在连接", 10);
    private readonly TextBlock _skillState = Label("身份确认后显示技能", 11);
    private readonly TextBlock _skillDescription = Label("加入网页房间后，你的动物与技能会自动显示在这里。", 12);
    private readonly TextBlock _notificationCount = Label("自动同步", 10);
    private readonly TextBlock _notificationEmpty = Label("其他动物发动技能后，需要你确认的通知会出现在这里。", 12);
    private readonly TextBlock _status = Label("正在检查连接…", 10);
    private readonly Button _skillWeb = new() { Content = "在网页查看技能 ↗", HorizontalAlignment = HorizontalAlignment.Stretch, IsVisible = false };
    private readonly DispatcherTimer _timer;
    private readonly ScrollViewer _scroll;
    private bool _refreshing;
    private bool _collapsed;
    private bool _pendingRestored;
    private bool _taskRequestFailed;
    private bool _isPreview;
    private double _expandedHeight = 640;
    private string _identity = "";
    private string _playerId = "";
    private string _roundNumber = "";
    private string? _webPath;

    public OverlayWindow(AgentSession session)
    {
        _session = session;
        _server = session.ServerUrl;
        _skillTasks = new TaskSurface(session, () => _server, ReportTaskFailure);
        _notifications = new TaskSurface(session, () => _server, ReportTaskFailure);
        Title = "动物园 · 悬浮窗";
        Icon = WebsiteBrand.CreateIcon();
        Width = 350; Height = _expandedHeight; MinWidth = 300; MinHeight = 104;
        Topmost = true; ShowActivated = false;
        WindowStartupLocation = WindowStartupLocation.Manual;
        WindowDecorations = WindowDecorations.None;
        ExtendClientAreaToDecorationsHint = true;
        CanResize = true;
        FontFamily = new FontFamily("Inter, Microsoft YaHei UI, Microsoft YaHei, sans-serif");
        Foreground = Brush("#F0EDE7");
        var root = new Grid { RowDefinitions = new RowDefinitions("49,*,Auto"), Background = Brush("#1D1A16") };
        var header = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto,Auto"), Background = Brush("#2B2A26") };
        var title = new TextBlock { Text = "动物园  /  悬浮窗", FontSize = 11, FontWeight = FontWeight.Medium, Margin = new Thickness(20, 0), VerticalAlignment = VerticalAlignment.Center, Foreground = Brush("#CEC9BF") };
        header.Children.Add(title);
        var collapse = ChromeButton("−", "折叠悬浮窗");
        Grid.SetColumn(collapse, 1); header.Children.Add(collapse);
        var close = ChromeButton("×", "关闭悬浮窗");
        Grid.SetColumn(close, 2); header.Children.Add(close);
        header.PointerPressed += (_, e) =>
        {
            if ((ReferenceEquals(e.Source, header) || ReferenceEquals(e.Source, title)) && e.GetCurrentPoint(this).Properties.IsLeftButtonPressed) BeginMoveDrag(e);
        };

        var body = new StackPanel { Spacing = 21, Margin = new Thickness(0, 0, 12, 0) };
        var own = new StackPanel { Spacing = 12 };
        var ownHeading = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto") };
        ownHeading.Children.Add(Label("我的动物", 10));
        _stage.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetColumn(_stage, 1); ownHeading.Children.Add(_stage);
        own.Children.Add(ownHeading);
        own.Children.Add(_animal);
        _skillState.Foreground = Brush("#C6BAA4");
        own.Children.Add(_skillState);
        own.Children.Add(_skillDescription);
        own.Children.Add(_skillHost);
        own.Children.Add(_skillWeb);
        body.Children.Add(own);

        var notificationSection = new StackPanel { Spacing = 16 };
        var notificationHeading = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto") };
        notificationHeading.Children.Add(new TextBlock { Text = "其他动物的通知", FontSize = 13, FontWeight = FontWeight.Medium });
        _notificationCount.HorizontalAlignment = HorizontalAlignment.Right;
        _notificationCount.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(_notificationCount, 1); notificationHeading.Children.Add(_notificationCount);
        notificationSection.Children.Add(notificationHeading);
        notificationSection.Children.Add(_notificationHost);
        notificationSection.Children.Add(_notificationEmpty);
        body.Children.Add(new Border { Child = notificationSection, BorderBrush = Brush("#48453E"), BorderThickness = new Thickness(0, 1, 0, 0), Padding = new Thickness(0, 21, 0, 0) });

        _scroll = new ScrollViewer { Content = body, Margin = new Thickness(20, 22, 20, 20), HorizontalScrollBarVisibility = Avalonia.Controls.Primitives.ScrollBarVisibility.Disabled };
        Grid.SetRow(_scroll, 1);
        var footer = new Border { Child = _status, BorderBrush = Brush("#48453E"), BorderThickness = new Thickness(0, 1, 0, 0), Padding = new Thickness(20, 11) };
        Grid.SetRow(footer, 2);
        root.Children.Add(header); root.Children.Add(_scroll); root.Children.Add(footer);
        Content = new Border { Child = root, BorderBrush = Brush("#625D53"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), ClipToBounds = true };
        close.Click += (_, _) => Close();
        collapse.Click += async (_, _) =>
        {
            if (!_collapsed) _expandedHeight = Height;
            _collapsed = !_collapsed;
            _scroll.IsVisible = !_collapsed;
            Height = _collapsed ? 110 : _expandedHeight;
            collapse.Content = _collapsed ? "+" : "−";
            ToolTip.SetTip(collapse, _collapsed ? "展开悬浮窗" : "折叠悬浮窗");
            if (!_collapsed && !_isPreview) await Refresh();
        };
        _skillWeb.Click += (_, _) =>
        {
            if (_webPath is null || !_skillWeb.IsEnabled) return;
            try { _session.OpenBrowser(_server, _webPath); }
            catch (Exception e) { _status.Text = AgentSession.FriendlyError(e); }
        };
        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        _timer.Tick += async (_, _) =>
        {
            if (!OverlayOwner.IsAlive(session.Arguments)) { Close(); return; }
            if (IsVisible) await Refresh();
        };
        Opened += async (_, _) =>
        {
            if (!OverlayOwner.IsAlive(session.Arguments)) { Close(); return; }
            if (Screens.Primary is { } screen) Position = new PixelPoint(screen.WorkingArea.Right - (int)(Width * screen.Scaling) - 24, screen.WorkingArea.Y + 80);
            if (!ApplyPreviewScene()) { await Refresh(startIfNeeded: true); _timer.Start(); }
            if (session.Arguments.Contains("--smoke-ui") || AgentSession.ArgumentValue(session.Arguments, "--screenshot") is not null)
            {
                var closeTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
                closeTimer.Tick += (_, _) =>
                {
                    closeTimer.Stop();
                    if (AgentSession.ArgumentValue(session.Arguments, "--screenshot") is { } path) SaveScreenshot(path);
                    if (session.Arguments.Contains("--smoke-ui")) Close();
                };
                closeTimer.Start();
            }
        };
        Closed += (_, _) => _timer.Stop();
    }

    private async Task Refresh(bool startIfNeeded = false)
    {
        if (_refreshing || _isPreview) return;
        _refreshing = true;
        _taskRequestFailed = false;
        try
        {
            var status = await _session.SendAsync("getStatus", startIfNeeded: startIfNeeded);
            var identity = string.Join("\u001f", status.Text("accountId"), status.Text("roomId"), status.Text("gameSessionId"));
            if (_identity != identity) { _identity = identity; ClearPrivateState(); }
            if (!ConnectionPresentation.CanEnterWorkspace(status))
            {
                ClearPrivateState();
                _animal.Text = "等待登录";
                _stage.Text = "请打开主窗口";
                _skillState.Text = ConnectionPresentation.Badge(status);
                _skillDescription.Text = "在主窗口使用网页账号登录，动物、技能与通知会自动同步。";
                _status.Text = "关闭此小窗不会停止采集。";
                return;
            }
            if (ConnectionPresentation.State(status) is "offline" or "connecting")
            {
                EnableTasks(false);
                _skillState.Text = "技能状态待确认";
                _stage.Text = HomePresentation.Connection(status);
                _status.Text = "连接恢复后自动同步 · 当前操作已暂停";
                return;
            }
            var snapshot = await _session.SendAsync("getTasks");
            var context = snapshot.TryGetProperty("companionContext", out var value) ? value.Clone() : default;
            if (!HomePresentation.MatchesContext(status, context))
            {
                ClearPrivateState();
                _stage.Text = HomePresentation.Stage(status);
                _skillDescription.Text = "进入网页房间并确认动物身份后，这里会自动更新。";
                _status.Text = ConnectionPresentation.Badge(status);
                return;
            }
            if (_playerId != context.Text("playerId") || _roundNumber != context.Text("roundNumber"))
            {
                ClearPrivateState();
                _playerId = context.Text("playerId");
                _roundNumber = context.Text("roundNumber");
            }
            var tasks = snapshot.Items("tasks");
            if (!_pendingRestored)
            {
                RestorePending(await _session.SendAsync("getPendingCommands"), tasks);
                _pendingRestored = true;
            }
            await _skillTasks.QueryPendingAsync();
            await _notifications.QueryPendingAsync();
            RenderSnapshot(status, context, tasks);
            EnableTasks(!_taskRequestFailed);
            if (!_taskRequestFailed) _status.Text = ConnectionPresentation.Badge(status) + " · 拖动标题栏移动";
        }
        catch (Exception e)
        {
            // Keep receipts in the current scope, but never let an old form act
            // while the account, room or server state cannot be confirmed.
            EnableTasks(false);
            _stage.Text = "等待重新连接";
            _skillState.Text = "技能状态待确认";
            _status.Text = AgentSession.FriendlyError(e);
        }
        finally { _refreshing = false; }
    }

    private void RenderSnapshot(JsonElement status, JsonElement context, JsonElement[] tasks)
    {
        var animal = HomePresentation.ContextAnimal(status, context);
        _animal.Text = animal.Length > 0 ? animal : "等待你的动物";
        _stage.Text = HomePresentation.Stage(status);
        _skillDescription.Text = HomePresentation.SkillDescription(status, context);
        _skillState.Text = HomePresentation.SkillStatus(status, context);
        var activations = HomePresentation.ActivationTasks(tasks);
        var notifications = HomePresentation.Notifications(status, context, tasks);
        _skillTasks.Render(_skillHost, activations);
        _notifications.RenderNotifications(_notificationHost, notifications);
        var openNotifications = notifications.Count(task => task.Text("status", "open") == "open");
        _notificationCount.Text = openNotifications > 0 ? $"{openNotifications} 条待确认" : "暂无待确认";
        _notificationEmpty.IsVisible = _notificationHost.Children.Count == 0;
        var path = context.Text("webPath");
        _webPath = path.Length > 0 && TaskPresentation.ResolveWebUri(_server, path) is not null ? path : null;
        _skillWeb.IsVisible = activations.Length == 0 && _webPath is not null;
        _skillWeb.Content = "在网页查看技能 ↗";
    }

    private void RestorePending(JsonElement commands, JsonElement[] tasks)
    {
        if (commands.ValueKind != JsonValueKind.Array) return;
        var activationIds = HomePresentation.ActivationTasks(tasks).Select(task => task.Text("taskId")).ToHashSet();
        _skillTasks.RestorePending(JsonSerializer.SerializeToElement(commands.EnumerateArray().Where(command => activationIds.Contains(command.Text("taskId"))).ToArray()));
        _notifications.RestorePending(JsonSerializer.SerializeToElement(commands.EnumerateArray().Where(command => !activationIds.Contains(command.Text("taskId"))).ToArray()));
    }

    private void EnableTasks(bool enabled)
    {
        _skillHost.IsEnabled = enabled;
        _notificationHost.IsEnabled = enabled;
        _skillWeb.IsEnabled = enabled;
    }

    private void ReportTaskFailure(string message)
    {
        _taskRequestFailed = true;
        EnableTasks(false);
        _status.Text = message;
    }

    private void ClearPrivateState()
    {
        _skillTasks.ClearPrivateState(); _notifications.ClearPrivateState();
        _skillHost.Children.Clear(); _notificationHost.Children.Clear();
        _pendingRestored = false; _playerId = ""; _roundNumber = ""; _webPath = null;
        _animal.Text = "等待你的动物";
        _skillState.Text = "身份确认后显示技能";
        _skillDescription.Text = "加入网页房间后，你的动物与技能会自动显示在这里。";
        _skillWeb.IsVisible = false;
        _notificationCount.Text = "自动同步";
        _notificationEmpty.IsVisible = true;
        EnableTasks(false);
    }

    // These fixtures are opt-in and isolated from all real Agent/account state.
    // The screenshot exercises exactly the same layout, renderer and task forms.
    private bool ApplyPreviewScene()
    {
        var scene = AgentSession.ArgumentValue(_session.Arguments, "--preview-scene");
        if (scene is null) return false;
        if (scene != "overlay" || !_session.Arguments.Contains("--smoke-ui") || AgentSession.ArgumentValue(_session.Arguments, "--data-dir") is null)
            throw new InvalidOperationException("悬浮窗预览必须指定 --preview-scene overlay、--smoke-ui 和独立的 --data-dir。");
        _isPreview = true;
        Title += " · 界面预览";
        var status = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", gameSessionId = "preview-game", privacyAccepted = true,
            connectionState = "in_game", gameActive = true, gameRound = 4, gamePhase = "recruit" });
        var context = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player", animalId = 9,
            animalName = "兔子", skillDescription = "战斗中提前 1 回合申报，下一回合全场玩家必须升级酒馆，包含自己。每局限 2 次。", skillMode = "active", skillState = "available", skillStateText = "可发动 · 本局剩余 2 次", phase = "playing", webPath = "/?room=preview-room" });
        JsonElement[] tasks = [
            JsonSerializer.SerializeToElement(new { taskId = "preview-activation", roomId = "preview-room", actionKey = "legacy.request-skill", taskSchemaVersion = 1,
                actionRevision = 1, status = "open", title = "兔子 · 必升", submitLabel = "发动技能", fields = new object[] {
                    new { key = "effectiveRound", widget = "integer", label = "下回合生效：游戏第几回合？", min = 2, max = 10, required = true },
                    new { key = "confirmed", widget = "confirmation", label = "确认按技能规则申报", confirmationLabel = "我已核对本次申报", required = true }
                }, webPath = "/?room=preview-room" }),
            JsonSerializer.SerializeToElement(new { taskId = "preview-notification", roomId = "preview-room", actionKey = "legacy.acknowledge-skill", taskSchemaVersion = 1,
                actionRevision = 1, status = "open", title = "确认已知晓技能通知", description = "请阅读本次技能的对局要求。", submitLabel = "收到", submitPayload = new { confirmed = true }, fields = Array.Empty<object>(), webPath = "/?room=preview-room" })
        ];
        RenderSnapshot(status, context, tasks);
        EnableTasks(true);
        _status.Text = "界面预览 · 使用独立模拟数据";
        return true;
    }

    private void SaveScreenshot(string path)
    {
        try
        {
            using var bitmap = new RenderTargetBitmap(new PixelSize((int)(Bounds.Width * RenderScaling), (int)(Bounds.Height * RenderScaling)), new Vector(96 * RenderScaling, 96 * RenderScaling));
            bitmap.Render(this);
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            bitmap.Save(path, PngBitmapEncoderOptions.Default);
        }
        catch (Exception e) { _status.Text = "窗口截图未保存：" + e.Message; }
    }

    private static Button ChromeButton(string content, string tooltip)
    {
        var button = new Button { Content = content, Width = 37, MinHeight = 0, Padding = new Thickness(0), BorderThickness = new Thickness(0), Background = Brushes.Transparent, FontSize = 18, CornerRadius = new CornerRadius(0) };
        ToolTip.SetTip(button, tooltip);
        return button;
    }
    private static SolidColorBrush Brush(string color) => new(Color.Parse(color));
    private static TextBlock Label(string text, double size) => new() { Text = text, FontSize = size, Foreground = Brush("#B9B4A9"), TextWrapping = TextWrapping.Wrap, LineHeight = size + 9 };
}
