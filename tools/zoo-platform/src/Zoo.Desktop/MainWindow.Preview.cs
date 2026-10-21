using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Interactivity;
using Avalonia.Layout;
using Avalonia.LogicalTree;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private bool _isPreview;
    private bool _initializationFrameVisible;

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
            UpdatePresentation.RestartBlockedReason(_latestStatus) is not null || ExitForUpdateAsync is null)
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
                C<TextBlock>("LoadingMessage").Bounds.Height > 0 && C<TextBlock>("LoadingMessage").Text == "正在初始化" &&
                C<TextBlock>("LoadingStageText").IsEffectivelyVisible && !C<Grid>("LoginPage").IsVisible && !_workspaceAllowed;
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
        if (scene == "loading") return true;
        _initializing = false;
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
        if (scene is "login" or "login-error" or "logout")
        {
            if (scene == "logout")
            {
                ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "preview-account", privacyAccepted = true, connectionState = "waiting_room", gameActive = false }));
                C<CheckBox>("PrivacyCheck").IsChecked = true;
            }
            ApplyStatus(JsonSerializer.SerializeToElement(new { connectionState = scene == "logout" ? "login_required" : "consent_required", privacyAccepted = scene == "logout", rememberMe = true }));
            if (scene == "login-error") SetStatus("登录失败，请检查战网 ID 与密码。点击此处可复制详情。");
            return true;
        }
        var simulationPreview = scene is "simulation" or "simulation-seating";
        var active = scene is "hero-selection" or "recruit" or "combat" or "tasks" or "received" or "passive" or "owl-used" or "simulation";
        var status = JsonSerializer.SerializeToElement(new
        {
            accountId = "preview-account", accountName = "小鹿#5210", privacyAccepted = true, rememberMe = true,
            connectionState = scene == "offline" ? "offline" : scene == "waiting" ? "waiting_room" : active ? "in_game" : "waiting_game",
            roomId = scene == "waiting" ? "" : "preview-room", roomTitle = "周末动物园",
            gameActive = active, gameSessionId = active ? "preview-game" : "", gameRound = active && scene != "hero-selection" ? 4 : 0,
            gamePhase = scene == "hero-selection" ? "hero_selection" : scene == "combat" ? "combat" : active ? "recruit" : "unknown",
            captureEnabled = active, logDirectory = "C:\\Games\\Hearthstone\\Logs", logDirectoryAvailable = true,
            pendingFrames = 0, pendingBytes = 0, hardLimitBytes = 16777216, diskBytes = 32768,
            isSimulation = simulationPreview, simulation = new { state = scene == "simulation-seating" ? "seating" : scene == "simulation" ? "paused" : "idle", speed = 4,
                path = simulationPreview ? "C:\\Preview\\Power.log" : "", fileName = "Power.log", runId = "preview-run",
                positionBytes = scene == "simulation-seating" ? "0" : "524288", totalBytes = "1048576" }
        });
        // Fixed sample previews use isolated metadata, never query the real IPC catalog.
        if (simulationPreview) _simulationSamplesLoaded = true;
        ApplyStatus(status);
        _companionContext = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player",
            animalId = scene == "passive" ? 5 : scene == "owl-used" ? 23 : 9, animalName = scene == "passive" ? "老鼠" : scene == "owl-used" ? "猫头鹰" : "兔子", phase = "playing", webPath = "/?room=preview-room",
            skillName = scene == "owl-used" ? "谋定后动" : "必升", skillDescription = scene == "passive" ? "本技能由对局规则自动判定，无需手动发动。" : scene == "owl-used" ? "赛前申报，技能发动后按本局规则自动记录与结算。" : "战斗中提前 1 回合申报，下一回合全场玩家必须升级酒馆，包含自己。每局限 2 次。",
            skillState = scene == "owl-used" ? "used" : "available", skillStages = scene == "owl-used" ? new[] { "pre" } : new[] { "during" },
            skillMode = scene == "passive" ? "passive" : "active", skillStateText = scene == "passive" ? "被动技能 · 无需发动" : scene == "owl-used" ? "赛前技能 · 已发动" : "等待发动时机" });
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
        if (scene is "settings" or "settings-edit" or "settings-diagnostics") ShowSettings(true);
        if (scene == "settings-edit") BeginLogDirectoryEdit();
        if (scene == "settings-diagnostics") C<Button>("DiagnosticsToggleButton").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if (simulationPreview) ShowSimulation();
        return true;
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
                C<StackPanel>("OverviewPanel").IsVisible, C<StackPanel>("ConnectionPanel").IsVisible, C<StackPanel>("SimulationPanel").IsVisible }.Count(x => x) == 1;
            if (scene == "loading")
            {
                checks["initialization-label"] = C<TextBlock>("LoadingMessage").Text == "正在初始化";
                // A login result alone must not reveal a workspace before the
                // independent update check settles.
                ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "preview-account", privacyAccepted = true, connectionState = "waiting_room", gameActive = false }));
                checks["authorization-alone-keeps-initialization"] = C<StackPanel>("LoadingPage").IsVisible && !C<StackPanel>("OverviewPanel").IsVisible;
            }
            if (scene is "startup-update" or "startup-failed")
            {
                checks["update-offered-before-login"] = C<StackPanel>("StartupUpdatePanel").IsVisible && !C<Grid>("LoginPage").IsVisible && !_workspaceAllowed;
                checks["no-use-old-version-control"] = this.FindControl<Button>("StartupContinueButton") is null;
                checks["explicit-exit"] = C<Button>("StartupExitButton").IsVisible;
                checks["update-or-retry-only"] = scene == "startup-update"
                    ? C<Button>("StartupUpdateButton").IsEnabled && C<Button>("StartupUpdateButton").IsVisible && Equals(C<Button>("StartupUpdateButton").Content, "下载更新")
                    : C<Button>("LoadingRetryButton").IsVisible && !C<Button>("StartupUpdateButton").IsVisible;
                ApplyStatus(JsonSerializer.SerializeToElement(new { accountId = "preview-account", privacyAccepted = true, connectionState = "waiting_room", gameActive = false }));
                checks["retained-login-cannot-bypass-update"] = C<StackPanel>("LoadingPage").IsVisible && !_workspaceAllowed && !_paired && !C<StackPanel>("OverviewPanel").IsVisible;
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
            if (scene == "simulation-seating")
            {
                checks["seating-presentation-from-production-controls"] = C<TextBlock>("SimulationStateBadge").Text == "等待分配动物"
                    && C<TextBlock>("SimulationControlHint").Text!.Contains("8 只猫头鹰");
                checks["seating-cannot-read-or-restart"] = !C<Button>("StartSimulationButton").IsEnabled
                    && !C<Button>("ReplaySimulationButton").IsEnabled && !C<Button>("ResumeSimulationButton").IsEnabled;
                checks["seating-web-room-and-return-live-enabled"] = C<Button>("SimulationRoomWebButton").IsEnabled && C<Button>("ReturnLiveButton").IsEnabled;
                checks["seating-zero-input"] = C<ProgressBar>("SimulationProgressBar").Value == 0;
            }
            if (scene is "login" or "logout")
            {
                var consent = C<CheckBox>("PrivacyCheck");
                checks["explicit-consent-required"] = consent.IsChecked != true && !C<Button>("LoginButton").IsEnabled;
                checks["privacy-check-visible-after-logout"] = C<StackPanel>("PrivacyPanel").IsVisible;
                checks["login-fields-vertically-centered"] = C<TextBox>("AccountNameInput").VerticalContentAlignment == VerticalAlignment.Center &&
                    C<TextBox>("AccountPasswordInput").VerticalContentAlignment == VerticalAlignment.Center && C<Button>("LoginButton").VerticalContentAlignment == VerticalAlignment.Center;
                checks["no-logout-success-banner"] = !C<TextBlock>("LoginFeedback").IsVisible;
                var brand = C<StackPanel>("LoginBrand");
                var loginPage = C<Grid>("LoginPage");
                checks["brand-centered-within-left-column"] = brand.TranslatePoint(default, loginPage) is { } brandOrigin &&
                    Math.Abs(brandOrigin.X + brand.Bounds.Width / 2 - (loginPage.Bounds.Width - 64 - 420) / 2) < 1;
                C<TextBox>("AccountNameInput").Text = "界面测试#1234";
                C<TextBox>("AccountPasswordInput").Text = "preview-only";
                checks["credentials-without-consent-blocked"] = !C<Button>("LoginButton").IsEnabled;
                C<Button>("PrivacyLink").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                checks["policy-is-local-readable-dialog"] = OwnedWindows.Any(w => w.Title == "隐私政策");
                foreach (var dialog in OwnedWindows.ToArray()) dialog.Close();
                checks["reading-policy-does-not-grant-consent"] = consent.IsChecked != true;
                consent.IsChecked = true;
                checks["login-enabled-after-explicit-consent"] = C<Button>("LoginButton").IsEnabled;
                consent.IsChecked = false;
                C<TextBox>("AccountNameInput").Text = ""; C<TextBox>("AccountPasswordInput").Text = "";
            }
            if (C<StackPanel>("OverviewPanel").IsVisible)
            {
                checks["settings-and-diagnostics-hidden"] = !C<StackPanel>("ConnectionPanel").IsVisible && !C<StackPanel>("SimulationPanel").IsVisible;
                _tasksUnavailable = true; RenderHomeSummary();
                checks["unverified-task-feed-pauses-actions"] = !C<StackPanel>("TaskHost").IsEnabled && !C<StackPanel>("SkillHost").IsEnabled;
                _tasksUnavailable = false; RenderHomeSummary();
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
            }
            if (C<StackPanel>("ConnectionPanel").IsVisible)
            {
                var panel = C<StackPanel>("ConnectionPanel");
                checks["four-consistent-outlined-settings-panels"] = panel.GetLogicalDescendants().OfType<Border>().Count(b => b.Classes.Contains("panel") && b.BorderThickness == new Thickness(1)) == 4;
                checks["no-obsolete-settings-actions"] = new[] { "SettingsButton", "RefreshButton", "CheckLogsButton", "EnableLogsButton", "StartButton", "StopButton", "ExitButton", "SettingsSimulationButton", "OverviewSimulationButton" }
                    .All(name => this.FindControl<Control>(name) is null);
                checks["single-visible-simulation-navigation"] = C<Button>("SimulationNav").IsVisible;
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
            ["both-checks-settled"] = !_initializing && !_initializationRunning && _statusLoaded,
            ["initialization-prompt-rendered-before-result"] = _initializationFrameVisible,
            ["no-saved-account-used"] = !ConnectionPresentation.HasAccount(_latestStatus),
            ["no-old-version-bypass"] = this.FindControl<Button>("StartupContinueButton") is null
        };
        if (expected == "login") checks["verified-current-enters-login"] = !_startupVersionCheckFailed && !_startupUpdateOffered && C<Grid>("LoginPage").IsVisible;
        else if (expected == "update") checks["new-version-blocks-workspace"] = !_startupVersionCheckFailed && _startupUpdateOffered &&
            _updateRelease is not null && C<StackPanel>("LoadingPage").IsVisible && C<Button>("StartupUpdateButton").IsVisible &&
            C<Button>("StartupUpdateButton").IsEnabled && C<Button>("StartupExitButton").IsVisible && !_workspaceAllowed && !_paired;
        else if (expected == "failed") checks["failed-check-only-retry-or-exit"] = _startupVersionCheckFailed && C<StackPanel>("LoadingPage").IsVisible &&
            C<Button>("LoadingRetryButton").IsVisible && C<Button>("LoadingRetryButton").IsEnabled && C<Button>("StartupExitButton").IsVisible &&
            !C<Button>("StartupUpdateButton").IsVisible && !_workspaceAllowed && !_paired;
        else checks["known-expectation"] = false;
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        File.WriteAllText(path, JsonSerializer.Serialize(new { passed = checks.Values.All(value => value), expected,
            version = _updates?.CurrentVersion, availableVersion = _updateRelease?.Version, checks }, new JsonSerializerOptions { WriteIndented = true }));
    }
}
