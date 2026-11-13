using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Interactivity;
using Avalonia.Layout;
using Avalonia.LogicalTree;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private bool _isPreview;
    private bool _initializationFrameVisible;
    private string? _previewInitialLoadingQuip;

    private async Task<bool> TrySmokeUpdateHandoffAsync()
    {
        if (AgentSession.ArgumentValue(_session.Arguments, "--smoke-update-report") is not { } report) return false;
        // This crosses the real tray, IPC shutdown and signed installer path.
        // Never exercise a player's install or an authenticated data directory.
        var root = Directory.GetParent(AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar))!.FullName;
        var fixture = Path.GetDirectoryName(Path.GetFullPath(report))!;
        if (!_session.Arguments.Contains("--smoke-ui") ||
            AgentSession.ArgumentValue(_session.Arguments, "--data-dir") != _session.DataDirectory ||
            !root.StartsWith(fixture + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
            !_session.DataDirectory.StartsWith(fixture + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
            !File.Exists(Path.Combine(fixture, "isolated-update-fixture")) ||
            ConnectionPresentation.HasAccount(_latestStatus) || !_statusLoaded || _updates?.ReadyVersion is null ||
            ExitForUpdateAsync is null)
            throw new InvalidOperationException("更新交接验收必须使用无账号的独立安装和数据目录。");
        File.WriteAllText(report, JsonSerializer.Serialize(new { phase = "handoff-requested", version = _updates.CurrentVersion,
            nextVersion = _updates.ReadyVersion, source = "production DesktopTray -> AgentExit -> CompanionUpdateClient -> signed worker" }));
        await ExitForUpdateAsync(_updates.StartInstaller);
        return true;
    }

    private void ObserveInitializationFrame()
    {
        if (!_session.Arguments.Contains("--smoke-ui") ||
            AgentSession.ArgumentValue(_session.Arguments, "--initialization-report") is not { } report ||
            AgentSession.ArgumentValue(_session.Arguments, "--data-dir") is null) return;
        var frame = new Avalonia.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(150) };
        frame.Tick += (_, _) =>
        {
            frame.Stop();
            _initializationFrameVisible = _initializing && C<StackPanel>("LoadingPage").IsEffectivelyVisible &&
                C<TextBlock>("LoadingMessage").Bounds.Height > 0 && !string.IsNullOrWhiteSpace(C<TextBlock>("LoadingMessage").Text) &&
                C<TextBlock>("LoadingQuipText").IsEffectivelyVisible && C<UniformGrid>("LoadingProgress").IsEffectivelyVisible &&
                !C<Grid>("LoginPage").IsVisible && !_workspaceAllowed;
            SaveScreenshot(Path.ChangeExtension(report, ".initializing.png"));
        };
        frame.Start();
    }

    // Explicit smoke-only scenes render the production window and task controls.
    // They never start an Agent, call the website, or read a player's saved state.
    private bool ApplyPreviewScene()
    {
        var scene = AgentSession.ArgumentValue(_session.Arguments, "--preview-scene");
        if (scene is null) return false;
        if (!_session.Arguments.Contains("--smoke-ui") || AgentSession.ArgumentValue(_session.Arguments, "--data-dir") is null)
            throw new InvalidOperationException("界面预览必须同时指定 --smoke-ui 和独立的 --data-dir。");
        _isPreview = true;
        Title += " · 界面预览";
        if (scene == "loading")
        {
            SetLoadingStage("正在检测登录状态…");
            _previewInitialLoadingQuip = C<TextBlock>("LoadingQuipText").Text;
            return true;
        }
        if (scene == "startup-launcher-failed")
        {
            ApplyStatus(JsonSerializer.SerializeToElement(new { connectionState = "login_required", privacyAccepted = false, gameActive = false }));
            _startupLauncherRefreshFailed = true;
            SetStatus("启动入口更新失败：应用文件正在使用。\n请关闭其他伴侣后重试；若仍失败，请使用最新版完整安装包。");
            C<Button>("LoadingErrorCopyButton").IsVisible = true;
            CompleteInitializationView();
            return true;
        }
        if (scene == "login-backend-failure")
        {
            ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "remembered-account", privacyAccepted = true, connectionState = "connecting" }));
            _backendUnavailable = true;
            C<TextBlock>("LoadingMessage").Text = "暂时无法连接采集后台";
            CompleteInitializationView();
            return true;
        }
        _initializing = false;
        if (IsUpdateProgressPreview(scene))
        {
            ApplyUpdateProgressPreview(scene);
            return true;
        }
        if (scene is "startup-update" or "startup-failed")
        {
            ApplyStatus(JsonSerializer.SerializeToElement(new { connectionState = "login_required", privacyAccepted = false, gameActive = false }));
            _startupUpdateOffered = true;
            _startupVersionCheckFailed = scene == "startup-failed";
            if (scene == "startup-update") _updateRelease = new CompanionUpdateRelease(new Zoo.Update.VerifiedRelease(
                new Zoo.Update.UpdateManifest { Version = "0.1.3", Build = 100, ReleaseId = "preview-only" }, []));
            C<TextBlock>("UpdateStatusText").Text = "发现更新 0.1.3。";
            if (scene == "startup-failed") C<TextBlock>("UpdateStatusText").Text = "检查更新失败，请重试";
            C<TextBlock>("UpdateDetailText").Text = "仅在你点击重启后安装，登录偏好与配置会保留。";
            UpdateControls();
            UpdatePageVisibility();
            return true;
        }
        if (scene is "login" or "login-error" or "logout" or "login-password" or "login-web-pending" or "login-web-retry" or "login-web-expired")
        {
            if (scene == "logout")
            {
                ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "preview-account", privacyAccepted = true, connectionState = "waiting_room", gameActive = false }));
                C<CheckBox>("PrivacyCheck").IsChecked = true;
            }
            ApplyStatus(JsonSerializer.SerializeToElement(new { connectionState = scene == "logout" ? "login_required" : "consent_required", privacyAccepted = scene == "logout", rememberMe = true }));
            if (scene == "login-error") SetStatus("登录失败，请检查战网 ID 与密码。点击此处可复制详情。");
            if (scene == "login-password") { _passwordLoginMode = true; UpdateLoginForm(); }
            if (scene is "login-web-pending" or "login-web-retry")
            {
                C<CheckBox>("PrivacyCheck").IsChecked = true;
                _loggingIn = true;
                _webLoginCancellation = new CancellationTokenSource();
                _webLoginPath = "/companion-authorize.html?code=preview";
                _webLoginAuthorizationId = "00000000-0000-0000-0000-000000000001";
                UpdateLoginForm();
                if (scene == "login-web-retry") C<TextBlock>("WebLoginPendingMessage").Text = "登录凭据暂时无法保存，正在重试；本地记录已保留。";
            }
            if (scene == "login-web-expired") SetStatus("网页登录已过期，请重新发起。");
            return true;
        }
        var active = scene is "hero-selection" or "recruit" or "combat" or "tasks" or "received" or "passive" or "owl-used";
        var status = JsonSerializer.SerializeToElement(new
        {
            accountId = "preview-account", accountName = "小鹿#5210", privacyAccepted = true, rememberMe = true,
            connectionState = scene == "offline" ? "offline" : scene is "waiting" or "membership-recovery" ? "waiting_room" : active ? "in_game" : "waiting_game",
            roomId = scene is "waiting" or "membership-recovery" ? "" : "preview-room", roomTitle = "周末动物园",
            taskBindingReady = scene is not ("waiting" or "membership-recovery"),
            gameActive = active, gameSessionId = active ? "preview-game" : "", gameRound = active && scene != "hero-selection" ? 4 : 0,
            gamePhase = scene == "hero-selection" ? "hero_selection" : scene == "combat" ? "combat" : active ? "recruit" : "unknown",
            captureEnabled = active, logDirectory = "C:\\Games\\Hearthstone\\Logs", logDirectoryAvailable = true,
            pendingFrames = 0, pendingBytes = 0, hardLimitBytes = 16777216, diskBytes = 32768
        });
        ApplyStatus(status);
        _companionContext = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player",
            animalKey = scene == "passive" ? "preview-passive" : scene == "owl-used" ? "preview-used" : "preview-active", animalName = scene == "passive" ? "老鼠" : scene == "owl-used" ? "猫头鹰" : "兔子", phase = "playing", webPath = "/?room=preview-room",
            skillName = scene == "owl-used" ? "谋定后动" : "必升", skillDescription = scene == "passive" ? "本技能由对局规则自动判定，无需手动发动。" : scene == "owl-used" ? "赛前申报，技能发动后按本局规则自动记录与结算。" : "战斗中提前 1 回合申报，下一回合全场玩家必须升级酒馆，包含自己。每局限 2 次。",
            skillState = scene == "owl-used" ? "used" : "available", skillStages = scene == "owl-used" ? new[] { "pre" } : new[] { "during" },
            skillMode = scene == "passive" ? "passive" : "active", skillStateText = scene == "passive" ? "被动技能 · 无需发动" : scene == "owl-used" ? "赛前技能 · 已发动" : "等待发动时机" });
        if (RoomLifecyclePreview.IsScene(scene)) _companionContext = RoomLifecyclePreview.Context(scene);
        var notification = JsonSerializer.SerializeToElement(new { taskId = "preview-notification", roomId = "preview-room", actionKey = "legacy.acknowledge-skill",
            taskSchemaVersion = 1, actionRevision = 1, status = scene == "received" ? "effective" : "open", title = "确认已知晓技能通知", description = "请阅读本次技能的对局要求。",
            submitLabel = "收到", submitPayload = new { confirmed = true }, fields = Array.Empty<object>(), webPath = "/?room=preview-room" });
        if (scene is "tasks" or "received") _lastTasks = [notification];
        if (scene == "tasks") _lastTasks = [JsonSerializer.SerializeToElement(new { taskId = "preview-activation", roomId = "preview-room", actionKey = "legacy.request-skill",
            taskSchemaVersion = 1, actionRevision = 1, status = "open", title = "兔子 · 必升", submitLabel = "发动技能",
            fields = new object[] { new { key = "effectiveRound", widget = "integer", label = "下回合生效：游戏第几回合？", min = 2, max = 10, required = true },
                new { key = "confirmed", widget = "confirmation", label = "确认按技能规则申报", confirmationLabel = "我已核对本次申报", required = true } }, webPath = "/?room=preview-room" }), notification];
        RenderHomeSummary();
        RenderHomeTasks();
        if (scene == "membership-recovery") SetTaskFeedStatus("原房间成员身份已失效，正在自动寻找当前房间。（active_player_membership_required）");
        if (scene is "settings" or "settings-edit" or "settings-diagnostics") ShowSettings(true);
        if (scene == "settings-edit") BeginLogDirectoryEdit();
        if (scene == "settings-diagnostics") C<Button>("DiagnosticsToggleButton").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        return true;
    }

    private static bool IsUpdateProgressPreview(string? scene) => scene is not null &&
        (scene.StartsWith("startup-progress-", StringComparison.Ordinal) || scene.StartsWith("settings-progress-", StringComparison.Ordinal));

    private void ApplyUpdateProgressPreview(string scene)
    {
        ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "preview-account", accountName = "小鹿#5210",
            privacyAccepted = true, connectionState = "waiting_room", gameActive = false }));
        const long mb = 1024 * 1024;
        var phase = scene[(scene.LastIndexOf('-') + 1)..];
        _updateProgress = phase switch
        {
            "downloading" => new(6 * mb, 12 * mb, "changed.dll", 18 * mb, 64 * mb, 12 * mb, "downloading"),
            "preparing" => new(12 * mb, 12 * mb, "cached.dll", 48 * mb, 64 * mb, 36 * mb, "preparing"),
            "verifying" => new(12 * mb, 12 * mb, "", 64 * mb, 64 * mb, 52 * mb, "verifying"),
            "reused" => new(0, 0, "cached.dll", 48 * mb, 64 * mb, 48 * mb, "preparing"),
            "cancelled" => new(6 * mb, 12 * mb, "changed.dll", 18 * mb, 64 * mb, 12 * mb, "cancelled"),
            "failed" => new(6 * mb, 12 * mb, "changed.dll", 18 * mb, 64 * mb, 12 * mb, "failed"),
            "retry" => new(0, 6 * mb, "cached.dll", 16 * mb, 64 * mb, 16 * mb, "preparing"),
            _ => throw new InvalidOperationException("未知更新进度预览阶段。")
        };
        _updateRelease = new CompanionUpdateRelease(new Zoo.Update.VerifiedRelease(
            new Zoo.Update.UpdateManifest { Version = "0.1.3", Build = 100, ReleaseId = "preview-only" }, []));
        _updateDownloading = phase is not ("cancelled" or "failed");
        _startupUpdateOffered = scene.StartsWith("startup-", StringComparison.Ordinal);
        C<TextBlock>("UpdateVersionText").Text = "v0.1.2";
        C<TextBlock>("UpdateStatusText").Text = phase switch
        {
            "cancelled" => "更新准备已取消，可以重试。",
            "failed" => "更新未准备完成，请重试或退出",
            _ => "正在准备更新 0.1.3…"
        };
        C<TextBlock>("UpdateDetailText").Text = _updateDownloading
            ? UpdatePresentation.ProgressDescription(_updateProgress) : _updateProgress.Description;
        UpdatePageVisibility();
        UpdateControls();
        if (!_startupUpdateOffered)
        {
            ShowSettings(true);
            // Center the real update section after the window's initial
            // scrolling/layout pass, so small-window captures inspect both bars.
            var scroll = new Avalonia.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(200) };
            scroll.Tick += (_, _) => { scroll.Stop(); C<TextBlock>("UpdateStatusText").BringIntoView(); };
            scroll.Start();
        }
    }

    private void WritePreviewReport()
    {
        if (!_isPreview || AgentSession.ArgumentValue(_session.Arguments, "--preview-report") is not { } path) return;
        var checks = new Dictionary<string, bool>();
        try
        {
            var scene = AgentSession.ArgumentValue(_session.Arguments, "--preview-scene");
            if (AgentSession.ArgumentValue(_session.Arguments, DataDirectoryMigration.RestartTokenArgument) is { } token)
            {
                checks["restart-target-matches-actual-directory"] = AgentSession.ArgumentValue(_session.Arguments, DataDirectoryMigration.RestartTargetArgument) == _session.DataDirectory;
                if (_dataDirectoryRestartError is { } restartError) checks["restart-signal:" + restartError] = false;
                try
                {
                    checks["restart-event-signalled-by-window-open"] = OperatingSystem.IsWindows() &&
                        DataDirectoryMigration.IsRestartReady(token, _session.DataDirectory);
                }
                catch (Exception error) { checks["restart-event:" + error.GetType().Name + ":" + error.Message] = false; }
            }
            checks["single-primary-page"] = new[] { C<StackPanel>("LoadingPage").IsVisible, C<Grid>("LoginPage").IsVisible,
                C<StackPanel>("OverviewPanel").IsVisible, C<StackPanel>("ConnectionPanel").IsVisible }.Count(x => x) == 1;
            if (IsUpdateProgressPreview(scene))
            {
                var progress = _updateProgress!;
                checks["separate-download-and-preparation-values"] = C<ProgressBar>("UpdateProgressBar").Value == progress.DownloadPercent &&
                    C<ProgressBar>("UpdatePreparationProgressBar").Value == progress.PreparationPercent;
                checks["startup-and-settings-progress-match"] = C<ProgressBar>("StartupUpdateProgress").Value == C<ProgressBar>("UpdateProgressBar").Value &&
                    C<ProgressBar>("StartupUpdatePreparationProgress").Value == C<ProgressBar>("UpdatePreparationProgressBar").Value &&
                    C<TextBlock>("StartupUpdateDownloadProgressText").Text == C<TextBlock>("UpdateDownloadProgressText").Text &&
                    C<TextBlock>("StartupUpdatePreparationProgressText").Text == C<TextBlock>("UpdatePreparationProgressText").Text;
                var startup = scene!.StartsWith("startup-", StringComparison.Ordinal);
                var prefix = startup ? "StartupUpdate" : "Update";
                var download = C<ProgressBar>(startup ? "StartupUpdateProgress" : "UpdateProgressBar");
                var preparation = C<ProgressBar>(startup ? "StartupUpdatePreparationProgress" : "UpdatePreparationProgressBar");
                checks["two-visible-distinct-progress-bars"] = download.IsEffectivelyVisible && preparation.IsEffectivelyVisible &&
                    download.TranslatePoint(default, this) is { } first && preparation.TranslatePoint(default, this) is { } second && second.Y > first.Y + download.Bounds.Height;
                foreach (var control in new Control[] { download, preparation, C<TextBlock>(prefix + "DownloadProgressText"), C<TextBlock>(prefix + "PreparationProgressText") })
                    checks[control.Name + "-fits-window"] = control.TranslatePoint(default, this) is { } point && point.X >= 0 &&
                        point.X + control.Bounds.Width <= Bounds.Width + 1 && point.Y >= 0 && point.Y + control.Bounds.Height <= Bounds.Height + 1;
                if (scene.EndsWith("preparing", StringComparison.Ordinal)) checks["download-complete-while-preparation-continues"] = download.Value == 100 && preparation.Value == 75;
                if (scene.EndsWith("reused", StringComparison.Ordinal)) checks["cached-update-shows-no-download"] = download.Value == 100 && preparation.Value == 75 && C<TextBlock>(prefix + "DownloadProgressText").Text!.Contains("无需下载");
                if (progress.Phase is "cancelled" or "failed") checks["interrupted-progress-retained-and-retry-enabled"] = !_updateDownloading && download.Value == 50 &&
                    (startup ? C<Button>("StartupUpdateButton").IsEnabled : C<Button>("DownloadUpdateButton").IsEnabled);
                if (scene.EndsWith("retry", StringComparison.Ordinal)) checks["retry-clears-prior-network-count-and-reuses-files"] = download.Value == 0 && preparation.Value == 25;
            }
            if (scene == "startup-launcher-failed")
            {
                checks["launcher-refresh-failure-retains-initialization"] = _initializing && _startupLauncherRefreshFailed &&
                    C<StackPanel>("LoadingPage").IsVisible && !C<Grid>("LoginPage").IsVisible && !_workspaceAllowed && !_paired;
                checks["launcher-refresh-failure-offers-retry-exit-and-copy"] = C<Button>("LoadingRetryButton").IsVisible &&
                    C<Button>("LoadingRetryButton").IsEnabled && C<Button>("StartupExitButton").IsVisible && C<Button>("LoadingErrorCopyButton").IsVisible;
                checks["launcher-refresh-failure-explains-repair"] = C<TextBlock>("LoadingMessage").Text == "暂时无法更新启动入口" &&
                    C<TextBlock>("LoadingError").Text!.Contains("最新版完整安装包") && !C<UniformGrid>("LoadingProgress").IsVisible;
                ApplyStatus(_latestStatus.Clone());
                checks["background-status-cannot-bypass-launcher-refresh"] = _initializing && !_workspaceAllowed &&
                    C<StackPanel>("LoadingPage").IsVisible && !C<Grid>("LoginPage").IsVisible;
            }
            if (scene == "login-backend-failure")
            {
                checks["remembered-login-with-unavailable-backend-keeps-initialization-gate"] = _initializing && _backendUnavailable &&
                    C<StackPanel>("LoadingPage").IsVisible && !C<Grid>("LoginPage").IsVisible && !_workspaceAllowed && !_paired &&
                    ConnectionPresentation.HasAccount(_latestStatus);
                checks["backend-failure-offers-retry-and-exit"] = C<Button>("LoadingRetryButton").IsVisible &&
                    C<Button>("LoadingRetryButton").IsEnabled && C<Button>("StartupExitButton").IsVisible;
                ApplyStatus(_latestStatus.Clone());
                checks["background-status-recovery-cannot-skip-authenticated-version-check"] = _initializing && !_workspaceAllowed &&
                    C<StackPanel>("LoadingPage").IsVisible && C<Button>("LoadingRetryButton").IsVisible;
            }
            if (scene == "loading")
            {
                var quip = C<TextBlock>("LoadingQuipText");
                var stage = C<TextBlock>("LoadingMessage");
                var animals = C<UniformGrid>("LoadingProgress");
                checks["quip-changes-each-second-independently-of-stage"] = _loadingAnimationStep >= 10 &&
                    LoadingQuipPool.Phrases.Contains(quip.Text) && quip.Text != _previewInitialLoadingQuip &&
                    _loadingQuipStep == _loadingAnimationStep / 5 &&
                    stage.Text == "正在检测登录状态…";
                checks["quip-above-real-stage"] = quip.IsEffectivelyVisible && stage.IsEffectivelyVisible &&
                    quip.TranslatePoint(default, this) is { } top && stage.TranslatePoint(default, this) is { } bottom &&
                    bottom.Y >= top.Y + quip.Bounds.Height;
                checks["full-animal-queue-in-requested-order"] = string.Concat(animals.Children.OfType<TextBlock>().Select(x => x.Text)) ==
                    "🦁🐻🐷🐮🐯🐭🐱🐼🦊🐴🐺🐗🐢🐡🐔🐟🦅🐍🕷️🦔🦚🦉";
                checks["animal-queue-advances-without-fake-percent"] = animals.Children.Count == 22 &&
                    animals.Children.Count(x => x.Opacity == 1) == 1 && animals.Children[_loadingAnimationStep % 22].Opacity == 1;
                checks["animal-queue-fits-window"] = animals.TranslatePoint(default, this) is { } point &&
                    point.X >= 0 && point.X + animals.Bounds.Width <= Bounds.Width &&
                    animals.Children.All(x => x.Bounds.Width > 0 && x.Bounds.Height > 0);
                // A login result alone must not reveal a workspace before the
                // independent update check settles.
                ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "preview-account", privacyAccepted = true, connectionState = "waiting_room", gameActive = false }));
                checks["authorization-alone-keeps-initialization"] = C<StackPanel>("LoadingPage").IsVisible && !C<StackPanel>("OverviewPanel").IsVisible;
                _initializing = false;
                UpdatePageVisibility();
                checks["completed-initialization-stops-animation"] = _loadingAnimationTimer?.IsEnabled == false && !quip.IsVisible && !animals.IsVisible;
                _initializing = true;
                UpdatePageVisibility();
                checks["retry-restarts-animation"] = _loadingAnimationTimer?.IsEnabled == true && quip.IsVisible && animals.IsVisible;
            }
            if (scene is "login" or "waiting" or "startup-failed" or "startup-launcher-failed" or "login-backend-failure")
                checks["settled-or-failed-startup-stops-animation"] = _loadingAnimationTimer?.IsEnabled == false &&
                    !C<TextBlock>("LoadingQuipText").IsVisible && !C<UniformGrid>("LoadingProgress").IsVisible;
            if (scene is "startup-update" or "startup-failed")
            {
                checks["login-before-protected-download"] = scene == "startup-update"
                    ? C<Grid>("LoginPage").IsVisible && !C<StackPanel>("LoadingPage").IsVisible && !_workspaceAllowed
                    : C<StackPanel>("LoadingPage").IsVisible && !C<Grid>("LoginPage").IsVisible && !_workspaceAllowed;
                checks["no-use-old-version-control"] = this.FindControl<Button>("StartupContinueButton") is null;
                checks["explicit-exit"] = C<Button>("StartupExitButton").IsVisible;
                checks["update-or-retry-only"] = scene == "startup-update"
                    ? !C<Button>("StartupUpdateButton").IsEnabled && C<Button>("StartupUpdateButton").IsVisible && Equals(C<Button>("StartupUpdateButton").Content, "下载更新")
                    : C<Button>("LoadingRetryButton").IsVisible && !C<Button>("StartupUpdateButton").IsVisible;
                ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "preview-account", privacyAccepted = true, connectionState = "waiting_room", gameActive = false }));
                checks["retained-login-cannot-bypass-update"] = C<StackPanel>("LoadingPage").IsVisible && !_workspaceAllowed && !_paired && !C<StackPanel>("OverviewPanel").IsVisible;
                if (scene == "startup-update") checks["login-enables-protected-download"] = C<Button>("StartupUpdateButton").IsEnabled;
                if (scene == "startup-failed")
                {
                    // A known, previously downloaded candidate cannot bypass
                    // this launch's failed version check either.
                    _updateRelease = new CompanionUpdateRelease(new Zoo.Update.VerifiedRelease(
                        new Zoo.Update.UpdateManifest { Version = "0.1.3", Build = 100, ReleaseId = "preview-only" }, []));
                    UpdateControls();
                    checks["cached-update-cannot-bypass-failed-version-check"] = !C<Button>("StartupUpdateButton").IsVisible && !C<Button>("StartupUpdateButton").IsEnabled;
                }
            }
            if (scene is "login" or "logout")
            {
                var consent = C<CheckBox>("PrivacyCheck");
                checks["explicit-consent-required"] = consent.IsChecked != true && !C<Button>("LoginButton").IsEnabled && !C<Button>("WebLoginButton").IsEnabled;
                checks["web-login-is-default-primary"] = C<Button>("WebLoginButton").IsVisible && C<Button>("WebLoginButton").Classes.Contains("primary") &&
                    !C<StackPanel>("LoginForm").IsVisible && !C<Button>("LoginButton").IsVisible;
                checks["privacy-check-visible-after-logout"] = C<StackPanel>("PrivacyPanel").IsVisible;
                checks["login-fields-vertically-centered"] = C<TextBox>("AccountNameInput").VerticalContentAlignment == VerticalAlignment.Center &&
                    C<TextBox>("AccountPasswordInput").VerticalContentAlignment == VerticalAlignment.Center && C<Button>("LoginButton").VerticalContentAlignment == VerticalAlignment.Center;
                checks["no-logout-success-banner"] = !C<TextBlock>("LoginFeedback").IsVisible;
                var brand = C<StackPanel>("LoginBrand");
                var loginPage = C<Grid>("LoginPage");
                checks["brand-centered-within-left-column"] = brand.TranslatePoint(default, loginPage) is { } brandOrigin &&
                    Math.Abs(brandOrigin.X + brand.Bounds.Width / 2 - (loginPage.Bounds.Width - 64 - 420) / 2) < 1;
                consent.IsChecked = true;
                checks["web-login-needs-no-password"] = C<Button>("WebLoginButton").IsEnabled && string.IsNullOrEmpty(C<TextBox>("AccountPasswordInput").Text);
                C<CheckBox>("RememberMeCheck").IsChecked = false;
                C<Button>("PasswordLoginToggleButton").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                checks["password-login-is-explicit-switch"] = C<StackPanel>("LoginForm").IsVisible && C<Button>("LoginButton").IsVisible && !C<Button>("WebLoginButton").IsVisible;
                consent.IsChecked = false;
                C<TextBox>("AccountNameInput").Text = "界面测试#1234";
                C<TextBox>("AccountPasswordInput").Text = "preview-only";
                checks["credentials-without-consent-blocked"] = !C<Button>("LoginButton").IsEnabled;
                C<Button>("PrivacyLink").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                checks["policy-is-local-readable-dialog"] = OwnedWindows.Any(w => w.Title == "隐私政策");
                foreach (var dialog in OwnedWindows.ToArray()) dialog.Close();
                checks["reading-policy-does-not-grant-consent"] = consent.IsChecked != true;
                consent.IsChecked = true;
                checks["login-enabled-after-explicit-consent"] = C<Button>("LoginButton").IsEnabled;
                C<Button>("PasswordLoginToggleButton").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                checks["return-to-web-clears-password-keeps-remember-choice"] = C<Button>("WebLoginButton").IsVisible &&
                    string.IsNullOrEmpty(C<TextBox>("AccountPasswordInput").Text) && C<CheckBox>("RememberMeCheck").IsChecked == false;
                C<TextBox>("AccountNameInput").Text = "上一账号A#1234";
                var webRequest = JsonSerializer.SerializeToElement(WebLoginFlow.CreateRequest(false));
                checks["web-switch-does-not-pin-hidden-password-account"] = !webRequest.TryGetProperty("name", out _) && !webRequest.TryGetProperty("password", out _);
                consent.IsChecked = false;
                C<CheckBox>("RememberMeCheck").IsChecked = true;
                C<TextBox>("AccountNameInput").Text = ""; C<TextBox>("AccountPasswordInput").Text = "";
            }
            if (scene == "login-password")
                checks["password-switch-retains-production-fields"] = C<StackPanel>("LoginForm").IsVisible && C<Button>("LoginButton").IsVisible &&
                    !C<Button>("WebLoginButton").IsVisible && !C<Button>("LoginButton").IsEnabled;
            if (scene is "login-web-pending" or "login-web-retry")
            {
                checks["web-pending-locks-login-and-retains-recovery"] = C<StackPanel>("WebLoginPendingPanel").IsVisible &&
                    !C<Button>("WebLoginButton").IsEnabled && !C<Button>("LoginButton").IsEnabled && !C<CheckBox>("PrivacyCheck").IsEnabled &&
                    !C<CheckBox>("RememberMeCheck").IsEnabled && !C<Button>("PasswordLoginToggleButton").IsEnabled &&
                    C<Button>("WebLoginOpenButton").IsEnabled && C<Button>("WebLoginCancelButton").IsEnabled;
                checks["unrelated-activation-cannot-claim-authorization"] = !TryActivateWebLogin("00000000-0000-0000-0000-000000000002") && !TryActivateWebLogin("");
                if (scene == "login-web-retry") checks["retry-keeps-current-authority-and-clear-feedback"] =
                    !_webLoginCancellation!.IsCancellationRequested && !C<TextBlock>("LoginFeedback").IsVisible && C<TextBlock>("WebLoginPendingMessage").Text!.Contains("重试");
                checks["matching-activation-restores-current-window"] = TryActivateWebLogin("00000000-0000-0000-0000-000000000001") && WindowState == WindowState.Normal;
                _webLoginCancellation!.Cancel();
                checks["cancelled-authorization-cannot-activate"] = !TryActivateWebLogin("00000000-0000-0000-0000-000000000001");
            }
            if (scene == "login-web-expired")
            {
                checks["expired-web-login-is-visible-and-retryable"] = C<TextBlock>("LoginFeedback").IsVisible &&
                    !C<StackPanel>("WebLoginPendingPanel").IsVisible && !_loggingIn;
                C<CheckBox>("PrivacyCheck").IsChecked = true;
                checks["expired-web-login-requires-consent-again"] = C<Button>("WebLoginButton").IsEnabled;
                C<CheckBox>("PrivacyCheck").IsChecked = false;
            }
            if (C<StackPanel>("OverviewPanel").IsVisible)
            {
                checks["settings-and-diagnostics-hidden"] = !C<StackPanel>("ConnectionPanel").IsVisible;
                _tasksUnavailable = true; RenderHomeSummary();
                checks["unverified-task-feed-pauses-actions"] = !C<StackPanel>("TaskHost").IsEnabled && !C<StackPanel>("SkillHost").IsEnabled;
                _tasksUnavailable = false; RenderHomeSummary();
                var originalStatusText = _statusText;
                var originalOperationStatus = _hasOperationStatus;
                SetTaskFeedStatus("active_player_membership_required");
                RecoverTaskFeedStatus();
                checks["recovered-task-feed-clears-only-its-footer"] = !_hasOperationStatus && !C<Border>("StatusFooter").IsVisible;
                SetTaskFeedStatus("active_player_membership_required");
                SetStatus("日志目录已保存。");
                RecoverTaskFeedStatus();
                checks["task-recovery-preserves-user-feedback"] = _hasOperationStatus && _statusText == "日志目录已保存。";
                _hasOperationStatus = originalOperationStatus; DisplayStatus(originalStatusText);
                checks["own-skill-before-notifications"] = C<StackPanel>("SkillHost").TranslatePoint(default, this)?.Y < C<StackPanel>("TaskHost").TranslatePoint(default, this)?.Y;
                foreach (var name in new[] { "HomeStage", "HomeAnimal", "TaskHost", "SkillHost" })
                {
                    var control = C<Control>(name); var origin = control.TranslatePoint(default, this);
                    checks[name + "-within-horizontal-viewport"] = origin is { } p && p.X >= 0 && p.X + control.Bounds.Width <= Bounds.Width + 1;
                }
                checks["skill-description-below-animal-on-left"] = !C<TextBlock>("MySkillDescription").IsVisible || C<TextBlock>("MySkillDescription").TranslatePoint(default, this) is { } skill &&
                    C<TextBlock>("HomeAnimal").TranslatePoint(default, this) is { } animal && skill.Y > animal.Y && Math.Abs(skill.X - animal.X) < 1;
                checks["no-duplicate-home-logo"] = !C<StackPanel>("OverviewPanel").GetLogicalDescendants().OfType<Image>().Any();
                if (scene == "owl-used") checks["pre-game-skill-used-without-timing-prompt"] = C<TextBlock>("SkillEmptyTitle").Text == "赛前技能 · 已发动" && !C<TextBlock>("SkillEmptyDescription").IsVisible;
                if (scene is not null && RoomLifecyclePreview.IsScene(scene))
                {
                    var lifecycle = RoomLifecyclePresentation.Read(_latestStatus, _companionContext)!;
                    var standings = C<RoomStandingsPanel>("HomeStandings");
                    checks["lifecycle-stage-and-hint-from-room"] = C<TextBlock>("HomeStage").Text == lifecycle.Stage && C<TextBlock>("HomePhase").Text == lifecycle.Hint;
                    checks["shared-standings-shows-eight-players"] = standings.IsVisible && standings.GetLogicalDescendants().OfType<TextBlock>().Count(label => label.Text?.Contains('#') == true) == 8;
                    checks["information-action-follows-own-pending-state"] = C<Button>("HomeInformationButton").IsVisible == lifecycle.NeedsInformation && (!lifecycle.NeedsInformation || C<Button>("HomeInformationButton").IsEnabled);
                    checks["old-skill-actions-hidden-after-own-game"] = !C<StackPanel>("HomeSkillSection").IsVisible;
                    checks["animal-cleared-in-final-room-phases"] = !RoomLifecyclePresentation.ClearsAnimal(_companionContext) || C<TextBlock>("HomeAnimal").Text == "等待下一局分配";
                    var savedContext = _companionContext;
                    ApplyMatchSummary(JsonSerializer.SerializeToElement(new { }));
                    checks["missing-context-clears-standing-controls"] = !standings.IsVisible && standings.Child is null;
                    ApplyMatchSummary(JsonSerializer.SerializeToElement(new { companionContext = new { accountId = "another-account", roomId = "preview-room", playerId = "preview-player", lifecycleState = "finished" } }));
                    checks["unmatched-context-clears-standing-controls"] = !standings.IsVisible && standings.Child is null;
                    ApplyMatchSummary(JsonSerializer.SerializeToElement(new { companionContext = savedContext }));
                    ApplyMatchSummary(JsonSerializer.SerializeToElement(new { companionContext = new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player", roundNumber = 3, phase = "playing", lifecycleState = "playing" } }));
                    checks["next-round-clears-standing-controls"] = !standings.IsVisible && standings.Child is null;
                    ApplyMatchSummary(JsonSerializer.SerializeToElement(new { companionContext = savedContext }));
                }
            }
            if (C<StackPanel>("ConnectionPanel").IsVisible)
            {
                var panel = C<StackPanel>("ConnectionPanel");
                checks["four-consistent-outlined-settings-panels"] = panel.GetLogicalDescendants().OfType<Border>().Count(b => b.Classes.Contains("panel") && b.BorderThickness == new Thickness(1)) == 4;
                checks["no-obsolete-settings-actions"] = new[] { "SettingsButton", "RefreshButton", "CheckLogsButton", "EnableLogsButton", "StartButton", "StopButton", "ExitButton", "SettingsSimulationButton", "OverviewSimulationButton", "SimulationNav", "SimulationPanel" }
                    .All(name => this.FindControl<Control>(name) is null);
                checks["directory-editors-visible-and-named"] = C<Button>("EditLogDirectoryButton").IsVisible && C<Button>("EditDataDirectoryButton").IsVisible;
                checks["data-buttons-share-row-and-style"] = C<Button>("OpenDataButton").TranslatePoint(default, this) is { } first && C<Button>("ResetLocalButton").TranslatePoint(default, this) is { } second && Math.Abs(first.Y - second.Y) < 1 &&
                    C<Button>("OpenDataButton").BorderBrush?.ToString() == C<Button>("ResetLocalButton").BorderBrush?.ToString();
                checks["log-editor-opens-only-on-request"] = C<StackPanel>("ManualDirectoryPanel").IsVisible == (scene == "settings-edit");
                checks["diagnostics-fold-within-panel"] = C<StackPanel>("DiagnosticsDetails").IsVisible == (scene == "settings-diagnostics");
                checks["version-between-log-and-data"] = C<TextBlock>("DetectedLogPath").TranslatePoint(default, this) is { } logs &&
                    C<TextBlock>("UpdateVersionText").TranslatePoint(default, this) is { } version && C<TextBlock>("DataPathText").TranslatePoint(default, this) is { } data && logs.Y < version.Y && version.Y < data.Y;
            }
            var surface = new TaskSurface(_session, () => _server, _ => { });
            var host = new StackPanel();
            var effective = JsonSerializer.SerializeToElement(new { taskId = "history-check", taskSchemaVersion = 1, actionRevision = 1, status = "effective", title = "已收到的通知", fields = Array.Empty<object>() });
            surface.RenderNotifications(host, [effective]);
            checks["confirmed-notification-defaults-collapsed"] = host.Children.Single() is Expander { IsExpanded: false };
            var expander = (Expander)host.Children.Single(); expander.IsExpanded = true;
            surface.RenderNotifications(host, []);
            checks["confirmed-history-retained-and-expandable"] = host.Children.Single() is Expander { IsExpanded: true };
            surface.ClearPrivateState(); surface.RenderNotifications(host, [], true);
            checks["history-clears-with-private-scope"] = host.Children.Count == 0;
            checks["preview-cannot-start-agent"] = !File.Exists(Path.Combine(_session.DataDirectory, "agent.lock"));
        }
        catch (Exception error) { checks["exception:" + error.GetType().Name + ":" + error.Message] = false; }
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        File.WriteAllText(path, JsonSerializer.Serialize(new { passed = checks.Values.All(x => x), checks }, new JsonSerializerOptions { WriteIndented = true }));
    }

    private void WriteInitializationReport()
    {
        if (_isPreview || !_session.Arguments.Contains("--smoke-ui") ||
            AgentSession.ArgumentValue(_session.Arguments, "--data-dir") is null ||
            AgentSession.ArgumentValue(_session.Arguments, "--initialization-report") is not { } path) return;
        var expected = AgentSession.ArgumentValue(_session.Arguments, "--expect-initialization");
        var checks = new Dictionary<string, bool>
        {
            ["login-check-settled"] = !_initializing && !_initializationRunning && _statusLoaded,
            ["initialization-prompt-rendered-before-result"] = _initializationFrameVisible,
            ["no-saved-account-used"] = !ConnectionPresentation.HasAccount(_latestStatus),
            ["no-old-version-bypass"] = this.FindControl<Button>("StartupContinueButton") is null
        };
        checks["known-expectation"] = expected is "login" or "update" or "failed";
        checks["version-check-deferred-until-account-login"] = !_startupVersionCheckFailed && !_startupUpdateOffered && _updateRelease is null &&
            C<Grid>("LoginPage").IsVisible && C<Button>("WebLoginButton").IsVisible && !C<StackPanel>("LoadingPage").IsVisible && !_workspaceAllowed && !_paired;
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        File.WriteAllText(path, JsonSerializer.Serialize(new { passed = checks.Values.All(value => value), expected,
            version = _updates?.CurrentVersion, availableVersion = _updateRelease?.Version, initializationFrameVisible = _initializationFrameVisible, checks }, new JsonSerializerOptions { WriteIndented = true }));
    }
}
