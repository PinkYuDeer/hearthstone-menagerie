using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Input.Platform;
using Avalonia.Markup.Xaml;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Threading;

namespace Zoo.Desktop;

public sealed partial class MainWindow : Window
{
    private readonly AgentSession _session;
    private readonly TaskSurface _tasks;
    private readonly TaskSurface _skillTasks;
    private readonly DispatcherTimer _timer;
    private bool _refreshing;
    private bool _paired;
    private string _accountId = "";
    private string _roomId = "";
    private string _observedSessionId = "";
    private bool _editingSettings;
    private bool _openSettingsOnLogin;
    private bool _rememberChoiceLoaded;
    private bool _loggingIn;
    private bool _loggingOut;
    private bool _workspaceAllowed;
    private bool _directoryNeedsConfiguration;
    private string _connectionState = "connecting";
    private string _statusRoomText = "自动发现你加入的网页房间";
    private string _server = "http://127.0.0.1:4180";
    private string? _roomWebPath;
    private JsonElement[] _lastTasks = [];
    private int _taskPoll;
    private bool _pendingRestored;
    private string? _statusFingerprint;
    private JsonElement _latestStatus;
    private JsonElement _lastMatchSummary;
    private string? _emptyTaskMessage;
    private string _statusText = "正在检查本地采集后台…";
    private bool _hasOperationStatus;
    private bool _copyingStatus;
    private bool _exitDialogOpen;
    public Func<Task>? ExitApplicationAsync { get; set; }
    public Func<Action, Task>? ExitForUpdateAsync { get; set; }
    public MainWindow() : this(new AgentSession(Program.Arguments)) { }
    public MainWindow(AgentSession session)
    {
        _session = session;
        _server = session.ServerUrl;
        AvaloniaXamlLoader.Load(this);
        DisplayStatus(_statusText);
        _tasks = new TaskSurface(session, () => _server, SetStatus);
        _skillTasks = new TaskSurface(session, () => _server, SetStatus);
        if (double.TryParse(AgentSession.ArgumentValue(session.Arguments, "--width"), out var width)) Width = Math.Max(MinWidth, width);
        if (double.TryParse(AgentSession.ArgumentValue(session.Arguments, "--height"), out var height)) Height = Math.Max(MinHeight, height);
        _openSettingsOnLogin = session.Arguments.Contains("--settings");
        C<TextBlock>("DataPathText").Text = session.DataDirectory;
        C<Button>("PrivacyLink").Click += async (_, e) => { e.Handled = true; await ShowPrivacyPolicy(); };
        C<Button>("SettingsPrivacyLink").Click += async (_, _) => await ShowPrivacyPolicy();
        C<Button>("LoadingRetryButton").Click += async (_, _) => await InitializeApplicationAsync();
        C<Button>("LoadingErrorCopyButton").Click += async (_, _) => await CopyStatus();
        C<Button>("HomeReconnectButton").Click += async (_, _) => await Reconnect();
        C<Button>("HomeRecoveryButton").Click += (_, _) => ShowSettings(true);
        C<Button>("HomeInformationButton").Click += (_, _) => OpenInformationPage();
        C<Button>("SkillWebButton").Click += (_, _) => TryOpenWeb();
        C<Button>("OverviewNav").Click += (_, _) => ShowSettings(false);
        C<Button>("ConnectionNav").Click += (_, _) => ShowSettings(true);
        C<Button>("WebButton").Click += (_, _) => TryOpenWeb();
        C<Button>("OverlayButton").Click += (_, _) => { if (!_workspaceAllowed) return; try { session.OpenOverlay(); SetStatus("悬浮任务已独立打开，关闭它不会停止采集。"); } catch (Exception e) { SetStatus(AgentSession.FriendlyError(e)); } };
        C<TextBox>("AccountNameInput").PropertyChanged += (_, change) => { if (change.Property == TextBox.TextProperty) UpdateLoginForm(); };
        C<TextBox>("AccountPasswordInput").PropertyChanged += (_, change) => { if (change.Property == TextBox.TextProperty) UpdateLoginForm(); };
        C<CheckBox>("PrivacyCheck").IsCheckedChanged += (_, _) => UpdateLoginForm();
        C<TextBox>("AccountPasswordInput").KeyDown += async (_, e) =>
        {
            if (e.Key == Avalonia.Input.Key.Enter && C<Button>("LoginButton").IsEnabled) { e.Handled = true; await Login(); }
        };
        C<Button>("LoginButton").Click += async (_, _) => await Login();
        C<Button>("WebLoginButton").Click += async (_, _) => await Login(webOnly: true);
        C<Button>("PasswordLoginToggleButton").Click += (_, _) => TogglePasswordLogin();
        C<Button>("WebLoginOpenButton").Click += (_, _) => ReopenWebLogin();
        C<Button>("WebLoginCancelButton").Click += (_, _) => CancelCurrentWebLogin();
        C<Button>("LogoutButton").Click += async (_, _) => await Logout();
        C<Button>("StatusCopyButton").Click += async (_, _) => await CopyStatus();
        C<Button>("LoginFeedbackCopyButton").Click += async (_, _) => await CopyStatus();
        C<Button>("DismissStatusButton").Click += (_, _) => { _hasOperationStatus = false; DisplayStatus(""); };
        C<Button>("OpenDataButton").Click += (_, _) => { try { session.OpenFolder(); } catch (Exception e) { SetStatus(AgentSession.FriendlyError(e)); } };
        C<Button>("ResetLocalButton").Click += async (_, _) => await ResetLocalSession();
        InitializeSettings();
        InitializeDataDirectoryEditing();
        InitializeSimulation();
        InitializeUpdates();
        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _timer.Tick += async (_, _) => { if (IsVisible && !IsMinimized()) await RefreshAsync(false); };
        Opened += async (_, _) =>
        {
            if (!ApplyPreviewScene()) { ObserveInitializationFrame(); await InitializeApplicationAsync(); }
            if (await TrySmokeUpdateHandoffAsync()) return;
            if (!_workspaceAllowed && _statusLoaded) C<TextBox>("AccountNameInput").Focus();
            C<ScrollViewer>("ContentScroll").Offset = default;
            if (!_isPreview) _timer.Start();
            if (session.Arguments.Contains("--smoke-ui") || AgentSession.ArgumentValue(session.Arguments, "--screenshot") is not null)
            {
                var delay = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(900) };
                delay.Tick += (_, _) =>
                {
                    delay.Stop();
                    var file = AgentSession.ArgumentValue(session.Arguments, "--screenshot");
                    WritePreviewReport();
                    WriteInitializationReport();
                    if (file is not null) SaveScreenshot(file);
                    if (session.Arguments.Contains("--smoke-ui")) Close();
                };
                delay.Start();
            }
        };
        Closed += (_, _) => { _timer.Stop(); CancelCurrentWebLogin(); };
        Activated += async (_, _) => { if (!_isPreview && _statusLoaded && !_initializing) await RefreshAsync(false); };
    }

    private T C<T>(string name) where T : Control => this.FindControl<T>(name) ?? throw new InvalidOperationException(name);
    private bool IsMinimized() => WindowState == WindowState.Minimized;
    private void SetStatus(string text)
    {
        _taskFeedStatus.Forget();
        _hasOperationStatus = true;
        DisplayStatus(text);
    }
    private void SetBackgroundStatus(string text)
    {
        if (!_hasOperationStatus) DisplayStatus(text);
    }
    private void DisplayStatus(string text)
    {
        if (_statusText != text) C<TextBlock>("StatusCopyHint").Text = "点击复制全文";
        _statusText = text;
        C<TextBlock>("LoadingError").Text = text;
        C<Button>("LoadingErrorCopyButton").IsVisible = _hasOperationStatus && !_statusLoaded;
        C<TextBlock>("LoginFeedback").Text = text;
        C<TextBlock>("LoginFeedback").IsVisible = _hasOperationStatus && !_workspaceAllowed && _statusLoaded;
        C<Button>("LoginFeedbackCopyButton").IsVisible = _hasOperationStatus && !_workspaceAllowed && _statusLoaded;
        C<Border>("StatusFooter").IsVisible = _hasOperationStatus && _workspaceAllowed && !_initializing && !_startupUpdateOffered;
        C<TextBlock>("StatusMessage").Text = text.Replace("\r\n", " ").Replace('\r', ' ').Replace('\n', ' ');
        ToolTip.SetTip(C<Button>("StatusCopyButton"), new TextBlock { Text = text, TextWrapping = TextWrapping.Wrap, MaxWidth = 640 });
    }
    private async Task CopyStatus()
    {
        if (_copyingStatus) return;
        _copyingStatus = true;
        var text = _statusText;
        try
        {
            if (Clipboard is null) throw new InvalidOperationException("剪贴板暂不可用。");
            await Clipboard.SetTextAsync(text);
            if (_statusText == text) C<TextBlock>("StatusCopyHint").Text = "已复制全文 · 可再次复制";
        }
        catch
        {
            if (_statusText == text) C<TextBlock>("StatusCopyHint").Text = "复制失败 · 点击重试";
        }
        finally { _copyingStatus = false; }
    }
    private void ShowSettings(bool show)
    {
        _showSimulation = false;
        _editingSettings = _workspaceAllowed && show;
        UpdatePageVisibility();
        C<ScrollViewer>("ContentScroll").Offset = default;
    }
    private void UpdatePageVisibility()
    {
        var page = UpdatePresentation.ShowStartupGate(_initializing, _startupUpdateOffered, _startupVersionCheckFailed, _latestStatus)
            ? "loading" : HomePresentation.Page(_statusLoaded, _latestStatus);
        var workspaceVisible = _workspaceAllowed && page == "home";
        C<StackPanel>("LoadingPage").IsVisible = page == "loading";
        C<Grid>("LoginPage").IsVisible = page == "login";
        C<Grid>("WorkspaceHeader").IsVisible = workspaceVisible;
        C<Border>("WorkspaceNavigation").IsVisible = workspaceVisible;
        C<StackPanel>("OverviewPanel").IsVisible = workspaceVisible && !_editingSettings && !_showSimulation;
        C<StackPanel>("ConnectionPanel").IsVisible = workspaceVisible && _editingSettings && !_showSimulation;
        C<StackPanel>("SimulationPanel").IsVisible = workspaceVisible && _showSimulation;
        C<Button>("OverviewNav").Classes.Set("active", _workspaceAllowed && !_editingSettings && !_showSimulation);
        C<Button>("ConnectionNav").Classes.Set("active", _workspaceAllowed && _editingSettings && !_showSimulation);
        C<Button>("SimulationNav").Classes.Set("active", _workspaceAllowed && _showSimulation);
        C<Button>("SimulationNav").IsVisible = _workspaceAllowed;
        C<Border>("StatusFooter").IsVisible = _hasOperationStatus && workspaceVisible;
    }
    private async Task RefreshAsync(bool startIfNeeded)
    {
        if (_refreshing || _updateInstalling || _dataDirectoryMigrating) return;
        _refreshing = true;
        try
        {
            var status = await _session.SendAsync("getStatus", startIfNeeded: startIfNeeded);
            _backendUnavailable = false;
            var fingerprint = status.GetRawText();
            if (_statusFingerprint != fingerprint)
            {
                ApplyStatus(status);
                _statusFingerprint = fingerprint;
            }
            RenderHomeSummary();
            if (_paired && (_taskPoll++ % 3 == 0 || startIfNeeded))
            {
                try
                {
                    var snapshot = await _session.SendAsync("getTasks");
                    if (snapshot.Flag("roomBindingRequired"))
                    {
                        ClearTaskState();
                        ApplyMatchSummary(snapshot);
                        ApplyStatus(await _session.SendAsync("getStatus"));
                        _statusFingerprint = null;
                        _tasksUnavailable = true;
                        SetTaskFeedStatus(snapshot.Text("message", "当前房间任务正在重新确认。"));
                        RenderHomeSummary();
                        return;
                    }
                    ApplyMatchSummary(snapshot);
                    _lastTasks = snapshot.Items("tasks");
                    if (!_pendingRestored)
                    {
                        RestoreTaskDrafts(await _session.SendAsync("getPendingCommands"));
                        _pendingRestored = true;
                    }
                    await _tasks.QueryPendingAsync();
                    await _skillTasks.QueryPendingAsync();
                    _tasksUnavailable = false;
                    RecoverTaskFeedStatus();
                    RenderHomeTasks();
                    RenderHomeSummary();
                }
                catch (Exception e)
                {
                    _tasksUnavailable = true;
                    RenderHomeSummary();
                    SetTaskFeedStatus("任务暂时无法更新，操作已暂停。" + AgentSession.FriendlyError(e));
                }
            }
        }
        catch (Exception e)
        {
            _statusFingerprint = null;
            _backendUnavailable = true;
            C<TextBlock>("QueueSummary").Text = "后台未连接 · 无法确认上传状态";
            C<TextBlock>("DiskSummary").Text = "后台未连接 · 用量待确认";
            C<TextBlock>("CaptureProgressSummary").Text = "后台未连接 · 进度待确认";
            UpdateSettingsAvailability();
            UpdateDataDirectoryAvailability();
            C<Button>("ResetLocalButton").IsEnabled = false;
            SetSimulationUnavailable();
            C<TextBlock>("LoadingMessage").Text = "暂时无法连接采集后台";
            C<ProgressBar>("LoadingProgress").IsVisible = false;
            C<Button>("LoadingRetryButton").IsVisible = true;
            RenderHomeSummary();
            SetStatus(AgentSession.FriendlyError(e));
        }
        finally { _refreshing = false; }
    }

    private void ApplyStatus(JsonElement status)
    {
        _statusLoaded = true;
        _backendUnavailable = false;
        C<ProgressBar>("LoadingProgress").IsVisible = true;
        C<Button>("LoadingRetryButton").IsVisible = false;
        _latestStatus = status.Clone();
        var accountId = status.Text("accountId");
        var roomId = status.Text("roomId");
        _connectionState = ConnectionPresentation.State(status);
        var canEnterWorkspace = ConnectionPresentation.CanEnterWorkspace(status) && !_initializing && !_startupUpdateOffered;
        var canQueryTasks = canEnterWorkspace && ConnectionPresentation.CanQueryTasks(status);
        bool entered = !_workspaceAllowed && canEnterWorkspace;
        bool left = _workspaceAllowed && !canEnterWorkspace;
        _workspaceAllowed = canEnterWorkspace;
        UpdateControls();
        if (entered || left) _editingSettings = false;
        if (entered && _openSettingsOnLogin) { _editingSettings = true; _openSettingsOnLogin = false; }
        if (left) _showSimulation = false;
        if (left)
        {
            C<TextBox>("AccountPasswordInput").Text = "";
            C<CheckBox>("PrivacyCheck").IsChecked = false;
        }
        UpdatePageVisibility();
        if (_accountId != accountId || _roomId != roomId || _observedSessionId != status.Text("gameSessionId") || (_paired && !ConnectionPresentation.HasTaskBinding(status)))
        {
            ClearTaskState();
            _lastMatchSummary = default; _companionContext = default;
            ShowTaskEmpty(_connectionState == "authorization_required" ? "登录已失效。请重新登录，连接会自动恢复。" : canQueryTasks ? "房间连接后，游戏中需要你的操作时会显示在这里。" : "登录后，伴侣会自动连接你的网页房间。\n这里仅显示游戏任务。");
        }
        _accountId = accountId;
        _roomId = roomId;
        _observedSessionId = status.Text("gameSessionId");
        _paired = canQueryTasks;
        C<TextBlock>("CaptureProgressSummary").Text = CapturePresentation.Progress(status);
        _statusRoomText = ConnectionPresentation.Room(status);
        C<TextBlock>("SignedInName").Text = status.Text("accountName", "我的网页账号");
        C<TextBlock>("AccountSessionNote").Text = ConnectionPresentation.AccountSessionNote(status);
        if (!_rememberChoiceLoaded)
        {
            C<CheckBox>("RememberMeCheck").IsChecked = ConnectionPresentation.RemembersAccount(status);
            _rememberChoiceLoaded = true;
        }
        ApplySettingsStatus(status);
        UpdateDataDirectoryAvailability();
        var pending = status.Number("pendingFrames");
        C<TextBlock>("QueueSummary").Text = pending == 0 ? "本地待传队列为空" : $"{pending} 条记录待同步 · {TaskPresentation.FormatBytes(status.Number("pendingBytes"))}";
        C<TextBlock>("DiskSummary").Text = $"{TaskPresentation.FormatBytes(status.Number("diskBytes"))} / {TaskPresentation.FormatBytes(status.Number("hardLimitBytes"))}";
        C<TextBlock>("DiskSummary").IsVisible = true;
        C<Button>("ResetLocalButton").IsEnabled = !_backendUnavailable && MaintenancePresentation.BlockedReason(status) is null;
        UpdateLoginForm();
        var error = status.Text("lastError");
        if (error.Length > 0 && status.TryGetProperty("taskBindingReady", out var ready) && ready.ValueKind == JsonValueKind.False) SetTaskFeedStatus(error);
        else if (error.Length > 0) SetStatus(error);
        else SetBackgroundStatus(ConnectionPresentation.Badge(status));
        ApplySimulationStatus(status);
        RenderMatchSummary();
    }

    partial void ApplySimulationStatus(JsonElement status);

    private void ApplyMatchSummary(JsonElement snapshot)
    {
        var context = snapshot.TryGetProperty("companionContext", out var nextContext) ? nextContext.Clone() : default;
        if (HomePresentation.MatchesContext(_latestStatus, context) && HomePresentation.MatchesContext(_latestStatus, _companionContext) &&
            (context.Text("roundNumber") != _companionContext.Text("roundNumber") || context.Text("playerId") != _companionContext.Text("playerId"))) ClearTaskState();
        _lastMatchSummary = snapshot.TryGetProperty("matchSummary", out var summary) ? summary.Clone() : default;
        _companionContext = context;
        RenderMatchSummary();
    }

    private void RenderMatchSummary()
    {
        RenderHomeSummary();
        var summary = _lastMatchSummary;
        if (!MatchPresentation.IsObservedGame(_latestStatus, summary))
        {
            _roomWebPath = ContextWebPath();
            return;
        }
        var path = summary.Text("webPath");
        _roomWebPath = path.Length > 0 && TaskPresentation.ResolveWebUri(_server, path) is not null ? path : null;
    }
    private void ShowTaskEmpty(string message)
    {
        if (_emptyTaskMessage == message) return;
        _emptyTaskMessage = message;
        var host = C<StackPanel>("TaskHost");
        _tasks.Render(host, [], true);
        host.Children.Clear();
        var empty = new StackPanel { Spacing = 10, Margin = new Thickness(0, 8) };
        var title = new TextBlock { Text = "暂时没有待确认事项", FontSize = 18, FontWeight = FontWeight.Medium };
        empty.Children.Add(title);
        empty.Children.Add(new TextBlock { Text = message, FontSize = 12, Foreground = new SolidColorBrush(Color.Parse("#A99F92")), TextWrapping = TextWrapping.Wrap, LineHeight = 21 });
        host.Children.Add(empty);
    }

    private void UpdateLoginForm()
    {
        C<StackPanel>("PrivacyPanel").IsVisible = true;
        C<TextBlock>("LoginTitle").Text = _connectionState == "authorization_required" ? "重新登录" : "欢迎回来";
        C<TextBlock>("LoginDescription").Text = _connectionState == "authorization_required" ? "登录已失效，请验证你的动物园网站账号。" : "登录动物园账号，按网页提示完成安全验证。";
        var waitingForWeb = _webLoginCancellation is not null;
        var consent = C<CheckBox>("PrivacyCheck").IsChecked == true;
        C<StackPanel>("LoginForm").IsVisible = _passwordLoginMode && !waitingForWeb;
        C<Button>("LoginButton").IsVisible = _passwordLoginMode;
        C<Button>("WebLoginButton").IsVisible = !_passwordLoginMode;
        C<Button>("WebLoginButton").Content = waitingForWeb ? "等待网页确认…" : _loggingIn ? "正在打开网页…" : "在网页验证并登录 ↗";
        C<Button>("PasswordLoginToggleButton").Content = _passwordLoginMode ? "返回网页登录" : "使用账号密码登录";
        C<Button>("PasswordLoginToggleButton").IsEnabled = !_loggingIn;
        C<Button>("LoginButton").Content = waitingForWeb ? "等待网页确认…" : _loggingIn ? "正在登录…" : "登录并继续 →";
        C<Button>("LoginButton").IsEnabled = _passwordLoginMode && !_loggingIn && consent
            && !string.IsNullOrWhiteSpace(C<TextBox>("AccountNameInput").Text) && !string.IsNullOrEmpty(C<TextBox>("AccountPasswordInput").Text);
        C<Button>("WebLoginButton").IsEnabled = !_loggingIn && consent;
        C<StackPanel>("WebLoginPendingPanel").IsVisible = waitingForWeb;
        C<Button>("WebLoginCancelButton").IsEnabled = waitingForWeb && !_webLoginCancellation!.IsCancellationRequested;
        C<Button>("WebLoginOpenButton").IsEnabled = waitingForWeb && !_webLoginCancellation!.IsCancellationRequested;
        C<TextBox>("AccountNameInput").IsEnabled = !_loggingIn;
        C<TextBox>("AccountPasswordInput").IsEnabled = !_loggingIn;
        C<CheckBox>("PrivacyCheck").IsEnabled = !_loggingIn;
        C<CheckBox>("RememberMeCheck").IsEnabled = !_loggingIn;
        C<Button>("LogoutButton").IsEnabled = !_loggingIn && !_loggingOut;
    }

    private async Task Login(bool webOnly = false)
    {
        if (_loggingIn) return;
        var password = C<TextBox>("AccountPasswordInput").Text ?? "";
        C<TextBox>("AccountPasswordInput").Text = "";
        try
        {
            if (C<CheckBox>("PrivacyCheck").IsChecked != true)
                throw new InvalidOperationException("请先阅读并同意当前网站的数据使用说明。");
            var name = webOnly ? "" : C<TextBox>("AccountNameInput").Text?.Trim() ?? "";
            if (!webOnly && (name.Length == 0 || password.Length == 0)) throw new InvalidOperationException("请输入与网页相同的战网昵称和密码。");
            _loggingIn = true;
            UpdateLoginForm();
            var rememberMe = C<CheckBox>("RememberMeCheck").IsChecked == true;
            var signedIn = webOnly
                ? await _session.SendAsync("beginWebLogin", WebLoginFlow.CreateRequest(rememberMe), true)
                : await _session.SendAsync("login", new { name, password, rememberMe, privacyAccepted = true,
                    privacyVersion = ConnectionPresentation.PrivacyVersion, deviceName = Environment.MachineName }, true);
            if (signedIn.Text("status") == "web_authorization_required") signedIn = await AwaitWebLoginAsync(signedIn);
            if (!ConnectionPresentation.CanEnterWorkspace(signedIn))
                throw new InvalidOperationException("尚未确认网站账号身份，请重新发起登录。");
            // Keep the workspace behind initialization until the authenticated
            // version check settles, including after a browser authorization.
            _initializing = true;
            ApplyStatus(signedIn);
            _statusFingerprint = null;
            _hasOperationStatus = false;
            await InitializeApplicationAsync();
            ShowSettings(false);
            _hasOperationStatus = false;
            DisplayStatus("");
        }
        catch (OperationCanceledException) when (_webLoginCancelled)
        {
            SetStatus("已取消网页登录，可重新发起。");
        }
        catch (Exception e)
        {
            await RefreshAsync(false);
            UpdatePageVisibility();
            SetStatus(AgentSession.FriendlyError(e));
        }
        finally
        {
            _loggingIn = false;
            _webLoginCancelled = false;
            C<TextBox>("AccountPasswordInput").Text = "";
            C<CheckBox>("PrivacyCheck").IsChecked = false;
            UpdateLoginForm();
        }
    }

    private async Task Logout()
    {
        if (_loggingOut) return;
        _loggingOut = true;
        UpdateLoginForm();
        try
        {
            var status = await _session.SendAsync("getStatus", startIfNeeded: true);
            var pendingFrames = status.Number("pendingFrames");
            var discardPending = pendingFrames > 0;
            if (discardPending && !await ConfirmDiscardPendingOnLogout(pendingFrames)) return;
            var signedOut = await _session.SendAsync("logout", discardPending ? new { discardPending = true } : null, startIfNeeded: true);
            ApplyStatus(signedOut);
            _statusFingerprint = null;
            C<TextBox>("AccountPasswordInput").Text = "";
            ClearTaskState();
            ShowTaskEmpty("已退出登录。重新登录后会自动连接网页房间。");
            await RefreshAsync(false);
            ShowSettings(false);
            _hasOperationStatus = false;
            DisplayStatus("");
        }
        catch (Exception e) { await RefreshAsync(false); SetStatus(AgentSession.FriendlyError(e)); }
        finally { _loggingOut = false; UpdateLoginForm(); }
    }

    private async Task<bool> ConfirmDiscardPendingOnLogout(long pendingFrames)
    {
        var dialog = new Window { Title = "退出登录", Icon = WebsiteBrand.CreateIcon(), Width = 470, Height = 245, CanResize = false, WindowStartupLocation = WindowStartupLocation.CenterOwner };
        var stack = new StackPanel { Margin = new Thickness(24), Spacing = 17 };
        stack.Children.Add(new TextBlock { Text = "清除待传事件并退出登录？", FontSize = 19, FontWeight = FontWeight.Medium });
        stack.Children.Add(new TextBlock { Text = $"退出登录将清除 {pendingFrames:N0} 条尚未发送事件，服务器已有记录保留。\n这些本机待传事件以后将无法补传。", FontSize = 12, LineHeight = 22, Foreground = new SolidColorBrush(Color.Parse("#B6ACA0")), TextWrapping = TextWrapping.Wrap });
        var buttons = new StackPanel { Orientation = Avalonia.Layout.Orientation.Horizontal, Spacing = 10 };
        var confirm = new Button { Content = "清除并退出登录" }; confirm.Classes.Add("primary");
        var cancel = new Button { Content = "保留并继续使用" };
        confirm.Click += (_, _) => dialog.Close(true); cancel.Click += (_, _) => dialog.Close(false);
        buttons.Children.Add(confirm); buttons.Children.Add(cancel); stack.Children.Add(buttons); dialog.Content = stack;
        return await dialog.ShowDialog<bool>(this);
    }

    private async Task Reconnect()
    {
        try
        {
            await _session.SendAsync("handshake", startIfNeeded: true);
            _hasOperationStatus = false;
            await RefreshAsync(true);
            SetStatus("已重新检查连接。伴侣会自动发现房间并继续等待开局。");
        }
        catch (Exception e) { SetStatus(AgentSession.FriendlyError(e)); }
    }

    private async Task ResetLocalSession()
    {
        var dialog = new Window { Title = "清除本地连接数据", Icon = WebsiteBrand.CreateIcon(), Width = 470, Height = 260, CanResize = false, WindowStartupLocation = WindowStartupLocation.CenterOwner };
        var stack = new StackPanel { Margin = new Thickness(24), Spacing = 16 };
        stack.Children.Add(new TextBlock { Text = "清除本地连接数据？", FontSize = 19, FontWeight = FontWeight.Medium });
        stack.Children.Add(new TextBlock { Text = "这会删除本机待上传记录、语义事件和旧任务回执，并清除本机登录与连接信息。服务器中的历史房间不会被删除。完成后请重新登录。", FontSize = 12, LineHeight = 22, Foreground = new SolidColorBrush(Color.Parse("#B6ACA0")), TextWrapping = TextWrapping.Wrap });
        var buttons = new StackPanel { Orientation = Avalonia.Layout.Orientation.Horizontal, Spacing = 10 };
        var confirm = new Button { Content = "清除本地连接数据" }; confirm.Classes.Add("primary");
        var cancel = new Button { Content = "取消" };
        confirm.Click += (_, _) => dialog.Close(true); cancel.Click += (_, _) => dialog.Close(false);
        buttons.Children.Add(confirm); buttons.Children.Add(cancel); stack.Children.Add(buttons); dialog.Content = stack;
        if (!await dialog.ShowDialog<bool>(this)) return;
        try
        {
            var status = await _session.SendAsync("getStatus", startIfNeeded: true);
            if (MaintenancePresentation.BlockedReason(status) is { } blocked) throw new InvalidOperationException(blocked);
            await _session.SendAsync("stop");
            var reset = await _session.SendAsync("resetLocal", new { confirmed = true }, true);
            ApplyStatus(reset);
            _statusFingerprint = null;
            ClearTaskState();
            ShowTaskEmpty("本地连接数据已清除。重新登录后会自动连接房间。");
            await RefreshAsync(false);
            SetStatus("本地连接数据已清除。请重新登录，连接与采集会自动准备。");
        }
        catch (Exception e) { SetStatus(AgentSession.FriendlyError(e)); }
    }
    private void TryOpenWeb()
    {
        if (!_workspaceAllowed) { Show(); Activate(); SetStatus("请先登录动物园账号。"); return; }
        try { _session.OpenBrowser(_server, _roomWebPath); }
        catch (Exception e) { Show(); Activate(); SetStatus(AgentSession.FriendlyError(e)); }
    }
    public void OpenWebFromTray() => TryOpenWeb();
    public void ReportExitFailure(Exception e) => SetStatus("未能确认后台已退出。" + AgentSession.FriendlyError(e));
    public async Task ConfirmExitAsync()
    {
        if (_exitDialogOpen) return;
        _exitDialogOpen = true;
        try
        {
            var dialog = new Window { Title = "停止采集并退出", Icon = WebsiteBrand.CreateIcon(), Width = 410, Height = 215, CanResize = false, WindowStartupLocation = WindowStartupLocation.CenterOwner };
            var stack = new StackPanel { Margin = new Thickness(24), Spacing = 17 };
            stack.Children.Add(new TextBlock { Text = "停止采集并退出应用？", FontSize = 19, FontWeight = FontWeight.Medium });
            stack.Children.Add(new TextBlock { Text = "将停止读取新日志并关闭采集后台。\n已保存的本地缓存会保留，供下次继续传输。", FontSize = 12, LineHeight = 21, Foreground = new SolidColorBrush(Color.Parse("#B6ACA0")) });
            var buttons = new StackPanel { Orientation = Avalonia.Layout.Orientation.Horizontal, Spacing = 10 };
            var confirm = new Button { Content = "停止并退出" }; confirm.Classes.Add("primary");
            var cancel = new Button { Content = "继续运行" };
            confirm.Click += (_, _) => dialog.Close(true); cancel.Click += (_, _) => dialog.Close(false);
            buttons.Children.Add(confirm); buttons.Children.Add(cancel); stack.Children.Add(buttons); dialog.Content = stack;
            if (await dialog.ShowDialog<bool>(this))
            {
                try
                {
                    if (ExitApplicationAsync is not null) await ExitApplicationAsync();
                    else { await _session.StopAndShutdownAsync(); Close(); }
                }
                catch (Exception e) { ReportExitFailure(e); }
            }
        }
        finally { _exitDialogOpen = false; }
    }
    private void SaveScreenshot(string path)
    {
        try
        {
            // Preview assertions can change the visible page immediately
            // before capture; render the same final layout they verified.
            UpdateLayout();
            var size = new PixelSize((int)(Bounds.Width * RenderScaling), (int)(Bounds.Height * RenderScaling));
            using var image = new RenderTargetBitmap(size, new Vector(96 * RenderScaling, 96 * RenderScaling));
            image.Render(this);
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            image.Save(path, PngBitmapEncoderOptions.Default);
        }
        catch (Exception e) { SetStatus("窗口截图未保存：" + e.Message); }
    }
}
