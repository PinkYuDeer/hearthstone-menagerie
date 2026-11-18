using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.LogicalTree;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Threading;

namespace Zoo.Desktop;

/// <summary>Optional process. No Agent ownership, credential storage, HTTP or game parsing.</summary>
public sealed partial class OverlayWindow : Window
{
    private Zoo.Platform.Ui.IOverlayBackdrop? _glassBackdrop;
    private readonly AgentSession _session;
    private readonly string _server;
    private readonly TaskSurface _skillTasks;
    private readonly TaskSurface _notifications;
    private readonly StackPanel _skillHost = new() { Spacing = 14 };
    private readonly StackPanel _notificationHost = new() { Spacing = 16 };
    private readonly TextBlock _animal = new() { Text = "等待你的动物", FontSize = 28, FontWeight = FontWeight.SemiBold, TextWrapping = TextWrapping.Wrap, LineHeight = 37 };
    private readonly TextBlock _stage = Label("正在连接", 10);
    private readonly TextBlock _lifecycleHint = Label("", 12);
    private readonly RoomStandingsPanel _standings = new();
    private readonly Button _informationWeb = new() { Content = "前往网页补充资料 ↗", HorizontalAlignment = HorizontalAlignment.Stretch, IsVisible = false };
    private readonly TextBlock _skillState = Label("身份确认后显示技能", 11);
    private readonly TextBlock _skillDescription = Label("加入网页房间后，你的动物与技能会自动显示在这里。", 12);
    private readonly TextBlock _notificationCount = Label("自动同步", 10);
    private readonly TextBlock _notificationEmpty = Label("其他动物发动技能后，需要你确认的通知会出现在这里。", 12);
    private readonly TextBlock _status = Label("正在检查连接…", 10);
    private readonly Button _skillWeb = new() { Content = "在网页查看技能 ↗", HorizontalAlignment = HorizontalAlignment.Stretch, IsVisible = false };
    private readonly DispatcherTimer _timer;
    private readonly ScrollViewer _scroll;
    private bool _refreshing;
    private bool _pendingRestored;
    private bool _taskRequestFailed;
    private bool _isPreview;
    private string _identity = "";
    private string _playerId = "";
    private string _roundNumber = "";
    private string? _webPath;
    private JsonElement _previewStatus;
    private JsonElement _previewContext;
    private string _previewScene = "";
    private bool _previewHoverSurfaceStable = true;
    private int _previewHoverCycles;

    public OverlayWindow(AgentSession session)
    {
        _session = session;
        _server = session.ServerUrl;
        _skillTasks = new TaskSurface(session, () => _server, ReportTaskFailure);
        _notifications = new TaskSurface(session, () => _server, ReportTaskFailure);
        _skillTasks.StateChanged += UpdateOrb;
        _notifications.StateChanged += UpdateOrb;
        Title = "动物园 · 悬浮球";
        Icon = WebsiteBrand.CreateIcon();
        Width = Height = 88; MinWidth = MinHeight = 0;
        Topmost = true; ShowActivated = false; ShowInTaskbar = false;
        WindowStartupLocation = WindowStartupLocation.Manual;
        WindowDecorations = WindowDecorations.None;
        ExtendClientAreaToDecorationsHint = false;
        CanResize = false;
        Background = Brushes.Transparent;
        TransparencyBackgroundFallback = Brushes.Transparent;
        TransparencyLevelHint = [WindowTransparencyLevel.Transparent];
        FontFamily = new FontFamily("Inter, Microsoft YaHei UI, Microsoft YaHei, sans-serif");
        Foreground = Brush("#F0EDE7");
        var body = new StackPanel { Spacing = 18, Margin = new Thickness(0, 0, 12, 0) };
        body.Children.Add(_orbHeading);
        body.Children.Add(_orbDetail);
        body.Children.Add(_notificationHost);
        var own = new StackPanel { Spacing = 12 };
        var ownHeading = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto") };
        ownHeading.Children.Add(Label("我的动物", 10));
        _stage.HorizontalAlignment = HorizontalAlignment.Right; _stage.MaxWidth = 160;
        Grid.SetColumn(_stage, 1); ownHeading.Children.Add(_stage);
        own.Children.Add(ownHeading);
        own.Children.Add(_animal);
        own.Children.Add(_lifecycleHint);
        own.Children.Add(_informationWeb);
        own.Children.Add(_standings);
        _skillState.Foreground = Brush("#C6BAA4");
        own.Children.Add(_skillState);
        own.Children.Add(_skillDescription);
        own.Children.Add(_skillHost);
        own.Children.Add(_skillWeb);
        body.Children.Add(own);

        body.Children.Add(_status);
        body.Children.Add(Label("拖动球体移动 · 点击保持展开 · Esc 收起 · 右键关闭", 10));
        _scroll = new ScrollViewer { Content = body, Focusable = true, HorizontalScrollBarVisibility = Avalonia.Controls.Primitives.ScrollBarVisibility.Disabled };
        ConfigureOrbInteraction();
        _orb.FrameChanged += SynchronizeGlass;
        PositionChanged += (_, _) => SynchronizeGlass();
        ScalingChanged += (_, _) => SynchronizeGlass();
        _skillWeb.Click += (_, _) =>
        {
            if (_webPath is null || !_skillWeb.IsEnabled) return;
            try { _session.OpenBrowser(_server, _webPath); }
            catch (Exception e) { _status.Text = AgentSession.FriendlyError(e); }
        };
        _informationWeb.Click += (_, _) =>
        {
            if (_webPath is null || !_informationWeb.IsEnabled || !_informationWeb.IsVisible) return;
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
            // A distinct circular compositor surface leaves the surrounding
            // transparent area and task card free of a rectangular blur halo.
            _glassBackdrop = DesktopPlatforms.Ui.CreateOverlayBackdrop(this);
            if (_glassBackdrop is not null) SynchronizeGlass();
            if (session.Arguments.Contains("--smoke-ui") || AgentSession.ArgumentValue(session.Arguments, "--screenshot") is not null)
            {
                double duration = 2;
                if (_isPreview && double.TryParse(AgentSession.ArgumentValue(session.Arguments, "--preview-duration"), out var seconds)) duration = Math.Clamp(seconds, 2, 45);
                if (_isPreview && session.Arguments.Contains("--preview-animate") && AgentSession.ArgumentValue(session.Arguments, "--screenshot") is { } framePath)
                {
                    var firstFrame = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
                    firstFrame.Tick += (_, _) => { firstFrame.Stop(); SaveScreenshot(Path.ChangeExtension(framePath, ".first.png")); };
                    firstFrame.Start();
                }
                var closeTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(duration) };
                closeTimer.Tick += (_, _) =>
                {
                    closeTimer.Stop();
                    if (AgentSession.ArgumentValue(session.Arguments, "--screenshot") is { } path) SaveScreenshot(path);
                    WritePreviewReport();
                    if (session.Arguments.Contains("--smoke-ui")) Close();
                };
                closeTimer.Start();
            }
        };
        Closed += (_, _) => { _glassBackdrop?.Close(); _glassBackdrop = null; _timer.Stop(); _hoverTimer.Stop(); _leaveTimer.Stop(); _orb.Animated = false; };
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
            if (!ConnectionPresentation.HasTaskBinding(status))
            {
                ClearPrivateState();
                _stage.Text = ConnectionPresentation.Badge(status);
                _skillDescription.Text = "进入网页房间后，技能与通知会自动更新。";
                _status.Text = status.Text("lastError", "当前房间任务正在重新确认。");
                return;
            }
            if (!ConnectionPresentation.CanQueryTasks(status))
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
            if (!_taskRequestFailed) _status.Text = ConnectionPresentation.Badge(status);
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
        finally { _refreshing = false; UpdateOrb(); }
    }

    private void RenderSnapshot(JsonElement status, JsonElement context, JsonElement[] tasks)
    {
        _orbStatus = status.Clone(); _orbContext = context.ValueKind == JsonValueKind.Undefined ? default : context.Clone();
        _orbTasks = tasks;
        var lifecycle = RoomLifecyclePresentation.Read(status, context);
        var animal = HomePresentation.ContextAnimal(status, context);
        _animal.Text = HomePresentation.MatchesContext(status, context) && RoomLifecyclePresentation.ClearsAnimal(context)
            ? "等待下一局分配" : animal.Length > 0 ? animal : "等待你的动物";
        _stage.Text = lifecycle?.Stage ?? HomePresentation.Stage(status);
        _lifecycleHint.Text = lifecycle?.Hint ?? "";
        _lifecycleHint.IsVisible = lifecycle is not null;
        _standings.Render(status, context);
        _informationWeb.IsVisible = lifecycle?.NeedsInformation == true;
        _skillDescription.Text = HomePresentation.SkillDescription(status, context);
        _skillState.Text = HomePresentation.SkillStatus(status, context);
        _skillDescription.IsVisible = _skillState.IsVisible = _skillHost.IsVisible = lifecycle is null;
        var current = OverlayOrbPresentation.Filter(status, context, tasks);
        var activations = lifecycle is null ? HomePresentation.ActivationTasks(current) : [];
        var notifications = HomePresentation.ConfirmationTasks(current);
        _skillTasks.Render(_skillHost, activations);
        _notifications.Render(_notificationHost, notifications);
        var openNotifications = notifications.Count(task => task.Text("status", "open") == "open");
        _notificationCount.Text = openNotifications > 0 ? $"{openNotifications} 条待确认" : "暂无待确认";
        _notificationEmpty.IsVisible = _notificationHost.Children.Count == 0;
        var path = context.Text("webPath");
        _webPath = path.Length > 0 && TaskPresentation.ResolveWebUri(_server, path) is not null ? path : null;
        _informationWeb.IsEnabled = _webPath is not null;
        _skillWeb.IsVisible = lifecycle is null && activations.Length == 0 && _webPath is not null;
        _skillWeb.Content = "在网页查看技能 ↗";
        UpdateOrb();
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
        _tasksEnabled = enabled;
        _skillHost.IsEnabled = enabled;
        _notificationHost.IsEnabled = enabled;
        _skillWeb.IsEnabled = enabled;
        _informationWeb.IsEnabled = enabled && _webPath is not null;
        UpdateOrb();
    }

    private void ReportTaskFailure(string message)
    {
        _taskRequestFailed = true;
        EnableTasks(false);
        _status.Text = message;
    }

    private void ClearPrivateState()
    {
        _orbTasks = []; _orbStatus = default; _orbContext = default;
        _skillTasks.ClearPrivateState(); _notifications.ClearPrivateState();
        _skillHost.Children.Clear(); _notificationHost.Children.Clear();
        _pendingRestored = false; _playerId = ""; _roundNumber = ""; _webPath = null;
        _animal.Text = "等待你的动物";
        _skillState.Text = "身份确认后显示技能";
        _skillDescription.Text = "加入网页房间后，你的动物与技能会自动显示在这里。";
        _skillWeb.IsVisible = false;
        _informationWeb.IsVisible = false;
        _standings.Clear();
        _lifecycleHint.Text = ""; _lifecycleHint.IsVisible = false;
        _skillDescription.IsVisible = _skillState.IsVisible = _skillHost.IsVisible = true;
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
        var lifecycleScene = scene.StartsWith("overlay-", StringComparison.Ordinal) ? scene[8..] : "";
        if ((scene is not ("overlay" or "overlay-idle" or "overlay-ready" or "overlay-attention" or "overlay-hover" or "overlay-hover-cycle" or "overlay-offline" or "overlay-wave"
            or "overlay-wave-left" or "overlay-wave-right" or "overlay-wave-up" or "overlay-wave-down") && !RoomLifecyclePreview.IsScene(lifecycleScene)) || !_session.Arguments.Contains("--smoke-ui") || AgentSession.ArgumentValue(_session.Arguments, "--data-dir") is null)
            throw new InvalidOperationException("悬浮窗预览必须指定有效的 overlay 场景、--smoke-ui 和独立的 --data-dir。");
        _isPreview = true;
        _previewScene = scene;
        _orb.IsPreview = !_session.Arguments.Contains("--preview-animate");
        Title += " · 界面预览";
        var status = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", gameSessionId = "preview-game", privacyAccepted = true,
            connectionState = "in_game", gameActive = true, gameRound = 4, gamePhase = "recruit" });
        var context = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player", animalKey = "preview-active",
            animalName = "兔子", skillDescription = "战斗中提前 1 回合申报，下一回合全场玩家必须升级酒馆，包含自己。每局限 2 次。", skillMode = "active", skillState = "available", skillStateText = "可发动 · 本局剩余 2 次", phase = "playing", webPath = "/?room=preview-room" });
        JsonElement[] tasks = [
            JsonSerializer.SerializeToElement(new { taskId = "preview-activation", roomId = "preview-room", actionKey = "legacy.request-skill", taskSchemaVersion = 1,
                actionRevision = 1, status = "open", title = "兔子 · 必升", submitLabel = "发动技能", fields = new object[] {
                    new { key = "effectiveRound", widget = "integer", label = "下回合生效：游戏第几回合？", min = 2, max = 10, required = true },
                    new { key = "confirmed", widget = "confirmation", label = "确认按技能规则申报", confirmationLabel = "我已核对本次申报", required = true }
                }, webPath = "/?room=preview-room" }),
            JsonSerializer.SerializeToElement(new { taskId = "preview-notification", roomId = "preview-room", actionKey = "legacy.acknowledge-skill", taskSchemaVersion = 1,
                actionRevision = 1, status = "open", title = "兔子 · 禁升", description = "第 5 回合禁止升级酒馆。请在本回合或第 5 回合确认收到；确认后仍需遵守限制。", submitLabel = "收到，我会配合", submitPayload = new { confirmed = true }, fields = Array.Empty<object>(), webPath = "/?room=preview-room" })
        ];
        if (scene is "overlay-idle" or "overlay-offline" || scene.StartsWith("overlay-wave", StringComparison.Ordinal)) tasks = [];
        else if (scene == "overlay-ready") tasks = tasks.Take(1).ToArray();
        if (RoomLifecyclePreview.IsScene(lifecycleScene)) { context = RoomLifecyclePreview.Context(lifecycleScene); tasks = []; }
        RenderSnapshot(status, context, tasks);
        _previewStatus = status; _previewContext = context;
        EnableTasks(scene != "overlay-offline");
        if (scene == "overlay-offline") { _stage.Text = "等待重新连接"; UpdateOrb(); }
        _status.Text = "界面预览 · 使用独立模拟数据";
        if (scene.StartsWith("overlay-wave", StringComparison.Ordinal) && _orb.IsPreview)
        {
            var velocity = scene switch
            {
                "overlay-wave-left" => new Vector(1400, 0), "overlay-wave-right" => new Vector(-1400, 0),
                "overlay-wave-up" => new Vector(0, 1400), "overlay-wave-down" => new Vector(0, -1400),
                _ => new Vector(1000, -250)
            };
            _orb.BeginDrag(); _orb.SetDragVelocity(velocity);
            double waveTime = .48;
            if (double.TryParse(AgentSession.ArgumentValue(_session.Arguments, "--preview-wave-time"),
                System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var requestedWaveTime))
                waveTime = Math.Clamp(requestedWaveTime, 0, 10);
            _orb.AdvancePreviewWave(waveTime); // The same renderer at a known point in the pressure/recovery trace.
        }
        if (scene is "overlay" or "overlay-hover" || RoomLifecyclePreview.IsScene(lifecycleScene)) { _pinned = true; ExpandDetails(); }
        if (scene == "overlay-hover-cycle")
        {
            var anchor = Position; var size = ClientSize;
            var cycle = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(65) };
            cycle.Tick += (_, _) =>
            {
                if (!IsVisible) { cycle.Stop(); return; }
                if (_expanded) CollapseDetails(); else ExpandDetails();
                _previewHoverSurfaceStable &= Position == anchor && ClientSize == size;
                if (++_previewHoverCycles >= 20) { cycle.Stop(); CollapseDetails(); }
            };
            cycle.Start();
        }
        return true;
    }

    private void WritePreviewReport()
    {
        if (!_isPreview || AgentSession.ArgumentValue(_session.Arguments, "--preview-report") is not { } path) return;
        var checks = new Dictionary<string, bool>();
        try
        {
            checks["no-window-chrome-or-taskbar"] = WindowDecorations == WindowDecorations.None && !CanResize && !ShowInTaskbar;
            checks["transparent-shell"] = Background == Brushes.Transparent && TransparencyLevelHint.Contains(WindowTransparencyLevel.Transparent);
            checks["small-idle-footprint"] = Width == 88 && Height == 88;
            checks["orb-is-shared-production-control"] = _canvas.Children.Contains(_orb) && _orb is OceanOrb;
            checks["three-state-priority"] = _orb.Mode == (_previewScene == "overlay-ready" ? OverlayOrbMode.Ready
                : _previewScene is "overlay" or "overlay-attention" or "overlay-hover" or "overlay-hover-cycle" ? OverlayOrbMode.Attention : OverlayOrbMode.Idle);
            checks["state-size"] = _orb.Diameter == (_orb.Mode == OverlayOrbMode.Attention ? 66 : _orb.Mode == OverlayOrbMode.Ready ? 56 : 46);
            checks["actionable-details-in-hover"] = !_expanded || _details.IsVisible && _orbHeading.Text?.Length > 0 && _orbDetail.Text?.Length > 0;
            checks["details-use-independent-surface"] = !_expanded || _detailsWindow?.IsVisible == true && TopLevel.GetTopLevel(_details) == _detailsWindow;
            var anchor = OrbScreenPosition();
            int parentSurfaceChanges = 0;
            void SurfaceChanged(object? sender, AvaloniaPropertyChangedEventArgs args)
            {
                if (args.Property == WidthProperty || args.Property == HeightProperty || args.Property == ClientSizeProperty)
                    parentSurfaceChanges++;
            }
            PropertyChanged += SurfaceChanged;
            for (int cycle = 0; cycle < 20; cycle++) { CollapseDetails(); ExpandDetails(); CollapseDetails(); }
            PropertyChanged -= SurfaceChanged;
            checks["hover-never-resizes-or-relocates-orb"] = parentSurfaceChanges == 0 && Position == anchor;
            checks["timed-hover-cycle-stays-stable"] = _previewScene != "overlay-hover-cycle" || _previewHoverCycles == 20 && _previewHoverSurfaceStable;
            checks["expand-collapse-keeps-orb-anchor"] = Math.Abs(OrbScreenPosition().X - anchor.X) <= 1 && Math.Abs(OrbScreenPosition().Y - anchor.Y) <= 1 && Width == 88 && Height == 88 && !_details.IsVisible;
            _orb.RaiseEvent(new Avalonia.Input.KeyEventArgs { RoutedEvent = Avalonia.Input.InputElement.KeyDownEvent, Key = Avalonia.Input.Key.Enter });
            checks["keyboard-open"] = _expanded && _pinned;
            checks["keyboard-can-enter-independent-details"] = _detailsWindow?.IsActive == true || _details.IsKeyboardFocusWithin;
            _orb.RaiseEvent(new Avalonia.Input.KeyEventArgs { RoutedEvent = Avalonia.Input.InputElement.KeyDownEvent, Key = Avalonia.Input.Key.Right });
            checks["keyboard-move-collapses-before-screen-clamp"] = !_expanded && !_pinned;
            _orb.RaiseEvent(new Avalonia.Input.KeyEventArgs { RoutedEvent = Avalonia.Input.InputElement.KeyDownEvent, Key = Avalonia.Input.Key.Enter });
            RaiseEvent(new Avalonia.Input.KeyEventArgs { RoutedEvent = Avalonia.Input.InputElement.KeyDownEvent, Key = Avalonia.Input.Key.Escape });
            checks["escape-collapse"] = !_expanded && !_pinned;
            ExpandDetails(); _detailsWindow!.Close();
            checks["details-system-close-collapses-without-destroying-surface"] = !_expanded && !_detailsWindow.IsVisible;
            ExpandDetails();
            checks["details-reopen-after-system-close"] = _expanded && _detailsWindow.IsVisible;
            CollapseDetails();
            var oldPreview = _orb.IsPreview; _orb.IsPreview = true;
            bool wasAnimated = _orb.Animated; _orb.Animated = false; _orb.Animated = true;
            var parked = Position;
            _orb.BeginDrag(); _orb.SetDragVelocity(new Vector(800, 0)); _orb.AdvancePreviewWave(.1);
            checks["drag-accelerates-only-inner-wave"] = _orb.WaveOffset.X < 0 && Position == parked;
            _orb.EndDrag(); _orb.AdvancePreviewWave(.16);
            checks["release-keeps-window-parked-with-liquid-moving"] = Position == parked && _orb.WaveMoving;
            _orb.AdvancePreviewWave(10);
            checks["inner-wave-settles-without-window-glide"] = !_orb.WaveMoving && Position == parked;
            _orb.IsPreview = oldPreview;
            _orb.Animated = wasAnimated;
            checks["antialiased-liquid-edge"] = RenderOptions.GetEdgeMode(_orb) == EdgeMode.Antialias;
            checks["glass-stays-inside-sphere"] = _orb.GlassBounds.Width < _orb.Diameter;
            checks["native-glass-or-transparent-fallback"] = _glassBackdrop is null || _glassBackdrop.NativeBlurActive || !_glassBackdrop.IsVisible;
            CollapseDetails();
            var lifecycle = RoomLifecyclePresentation.Read(_previewStatus, _previewContext);
            checks["shared-lifecycle-stage"] = _stage.Text == (_previewScene == "overlay-offline" ? "等待重新连接" : lifecycle?.Stage ?? HomePresentation.Stage(_previewStatus));
            checks["shared-lifecycle-hint"] = _lifecycleHint.Text == (lifecycle?.Hint ?? "");
            checks["shared-standings-control"] = _standings.IsVisible == (lifecycle is not null);
            checks["supplement-action-only-when-needed"] = _informationWeb.IsVisible == (lifecycle?.NeedsInformation == true);
            checks["supplement-link-is-current-and-enabled"] = !_informationWeb.IsVisible || _informationWeb.IsEnabled && _webPath == _previewContext.Text("webPath");
            checks["old-animal-cleared-at-room-end"] = !RoomLifecyclePresentation.ClearsAnimal(_previewContext) || _animal.Text == "等待下一局分配";
            checks["no-old-skill-action-after-own-game"] = lifecycle is null || !_skillHost.IsVisible && !_skillWeb.IsVisible;
            if (lifecycle is not null)
                checks["eight-player-standings"] = _standings.GetLogicalDescendants().OfType<TextBlock>().Count(label => label.Text?.Contains('#') == true) == 8;
            ClearPrivateState();
            checks["private-state-clears-standings-and-action"] = !_standings.IsVisible && _standings.Child is null && !_informationWeb.IsVisible && !_lifecycleHint.IsVisible;
            RenderSnapshot(_previewStatus, default, []);
            checks["missing-context-removes-standings"] = !_standings.IsVisible && _standings.Child is null;
            RenderSnapshot(_previewStatus, JsonSerializer.SerializeToElement(new { accountId = "other-account", roomId = "preview-room", playerId = "preview-player", lifecycleState = "finished" }), []);
            checks["foreign-context-removes-standings"] = !_standings.IsVisible && _standings.Child is null;
            RenderSnapshot(_previewStatus, JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player", roundNumber = 3, phase = "playing", lifecycleState = "playing" }), []);
            checks["next-round-removes-standings"] = !_standings.IsVisible && _standings.Child is null;
            checks["preview-cannot-start-agent"] = !File.Exists(Path.Combine(_session.DataDirectory, "agent.lock"));
        }
        catch (Exception error) { checks["exception:" + error.GetType().Name + ":" + error.Message] = false; }
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        File.WriteAllText(path, JsonSerializer.Serialize(new { passed = checks.Values.All(value => value), nativeGlass = _glassBackdrop?.NativeBlurActive == true, checks }, new JsonSerializerOptions { WriteIndented = true }));
    }

    private void SaveScreenshot(string path)
    {
        try
        {
            double captureScale = RenderScaling;
            if (_isPreview && double.TryParse(AgentSession.ArgumentValue(_session.Arguments, "--preview-render-scale"),
                System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var requestedScale))
                captureScale = Math.Clamp(requestedScale, 1, 3);
            using var bitmap = new RenderTargetBitmap(new PixelSize((int)(Bounds.Width * captureScale), (int)(Bounds.Height * captureScale)), new Vector(96 * captureScale, 96 * captureScale));
            bitmap.Render(this);
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            if (_expanded && _detailsWindow is { IsVisible: true } details)
            {
                // Two actual production surfaces, rendered into one review
                // image. No simulated detail card and no desktop capture.
                using var card = new RenderTargetBitmap(new PixelSize((int)(details.Bounds.Width * captureScale), (int)(details.Bounds.Height * captureScale)), new Vector(96 * captureScale, 96 * captureScale));
                card.Render(details);
                int left = Math.Min(Position.X, details.Position.X), top = Math.Min(Position.Y, details.Position.Y);
                double orbX = (Position.X - left) / RenderScaling, orbY = (Position.Y - top) / RenderScaling;
                double cardX = (details.Position.X - left) / RenderScaling, cardY = (details.Position.Y - top) / RenderScaling;
                double width = Math.Max(orbX + Bounds.Width, cardX + details.Bounds.Width);
                double height = Math.Max(orbY + Bounds.Height, cardY + details.Bounds.Height);
                using var combined = new RenderTargetBitmap(new PixelSize((int)Math.Ceiling(width * captureScale), (int)Math.Ceiling(height * captureScale)), new Vector(96 * captureScale, 96 * captureScale));
                using (var drawing = combined.CreateDrawingContext())
                {
                    drawing.DrawImage(bitmap, new Rect(orbX, orbY, Bounds.Width, Bounds.Height));
                    drawing.DrawImage(card, new Rect(cardX, cardY, details.Bounds.Width, details.Bounds.Height));
                }
                combined.Save(path, PngBitmapEncoderOptions.Default);
            }
            else bitmap.Save(path, PngBitmapEncoderOptions.Default);
        }
        catch (Exception e) { _status.Text = "窗口截图未保存：" + e.Message; }
    }

    private void SynchronizeGlass()
    {
        if (IsVisible) _glassBackdrop?.Synchronize(OrbScreenPosition(), _orb.GlassBounds, RenderScaling);
    }

    private static SolidColorBrush Brush(string color) => new(Color.Parse(color));
    private static TextBlock Label(string text, double size) => new() { Text = text, FontSize = size, Foreground = Brush("#B9B4A9"), TextWrapping = TextWrapping.Wrap, LineHeight = size + 9 };
}
