using System.Globalization;
using System.Text.Json;
using Avalonia.Controls;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private bool _showSimulation;
    private bool _simulationBusy;
    private bool _simulationConnected;
    private bool _applyingSimulationSpeed;
    private JsonElement _simulationStatus;
    private string? _simulationActionError;
    private JsonElement[] _simulationSamples = [];
    private bool _simulationSamplesLoaded;
    private bool _simulationSamplesLoading;
    private bool _simulationCatalogEnabled;

    private void InitializeSimulation()
    {
        C<TextBlock>("SimulationSafetyNotice").Text = SimulationPresentation.SafetyNotice;
        C<Button>("SimulationNav").Click += (_, _) => ShowSimulation();
        C<Button>("SelectSimulationLogButton").Click += async (_, _) => await SelectSimulationSample();
        C<Button>("RefreshSimulationSamplesButton").Click += async (_, _) => await LoadSimulationSamples();
        C<ComboBox>("SimulationSampleInput").SelectionChanged += (_, _) => { UpdateSimulationSampleDetails(); UpdateSimulationControls(); };
        C<Button>("StartSimulationButton").Click += async (_, _) => await StartSimulation();
        C<Button>("ReplaySimulationButton").Click += async (_, _) => await StartSimulation();
        C<Button>("PauseSimulationButton").Click += async (_, _) =>
        {
            if (SimulationPresentation.CanPause(_simulationStatus)) await RunSimulationAction("simulationPause", null, "正在暂停模拟…");
        };
        C<Button>("ResumeSimulationButton").Click += async (_, _) =>
        {
            if (SimulationPresentation.CanResume(_simulationStatus)) await RunSimulationAction("simulationResume", null, "正在继续模拟…");
        };
        C<Button>("ReturnLiveButton").Click += async (_, _) =>
        {
            if (!SimulationPresentation.CanReturnLive(_simulationStatus)) return;
            await RunSimulationAction("simulationLive", null, "正在返回实战…");
        };
        C<Button>("SimulationRoomWebButton").Click += (_, _) => OpenSimulationWeb(SimulationPresentation.RoomWebPath(_simulationStatus));
        C<Button>("SimulationDevWebButton").Click += (_, _) => OpenSimulationWeb("/live-dev.html");
        C<ComboBox>("SimulationSpeedInput").SelectionChanged += async (_, _) =>
        {
            if (_applyingSimulationSpeed || _simulationBusy || !_simulationConnected || !SimulationPresentation.CanChangeSpeed(_simulationStatus)) return;
            if (C<ComboBox>("SimulationSpeedInput").SelectedItem is ComboBoxItem item &&
                int.TryParse(item.Tag?.ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var speed) &&
                SimulationPresentation.Speeds.Contains(speed) && speed != SimulationPresentation.Speed(_simulationStatus))
                await RunSimulationAction("simulationSpeed", new { speed }, "正在调整回放倍速…");
        };
        UpdateSimulationControls();
    }

    private void ShowSimulation()
    {
        if (!_workspaceAllowed) return;
        _showSimulation = true;
        _editingSettings = false;
        UpdatePageVisibility();
        C<ScrollViewer>("ContentScroll").Offset = default;
        if (_simulationConnected && !_simulationSamplesLoaded) _ = LoadSimulationSamples();
    }

    partial void ApplySimulationStatus(JsonElement status)
    {
        if (_simulationStatus.Text("accountId") != status.Text("accountId")) _simulationActionError = null;
        _simulationStatus = status.Clone();
        _simulationConnected = SimulationPresentation.Available(status);
        var simulation = SimulationPresentation.Simulation(status);
        var state = SimulationPresentation.State(status);
        C<TextBlock>("SimulationStateBadge").Text = SimulationPresentation.StateLabel(status);
        var fileName = simulation.Text("fileName");
        C<TextBlock>("SimulationFileName").Text = fileName.Length > 0 ? fileName : "尚未选择日志";
        C<TextBlock>("SimulationFilePath").Text = simulation.Text("path", "从下方固定示例中选择一局，日志仅在本机读取。");
        C<TextBlock>("SimulationDescription").Text = SimulationPresentation.Description(status);
        C<TextBlock>("SimulationInputProgress").Text = SimulationPresentation.Progress(status);
        C<ProgressBar>("SimulationProgressBar").Value = SimulationPresentation.ProgressPercent(status);
        C<TextBlock>("SimulationLogTime").Text = SimulationPresentation.LogTime(status);
        C<TextBlock>("SimulationRound").Text = status.Flag("isSimulation") ? SimulationPresentation.Round(status) : "开始后显示模拟回合";
        C<TextBlock>("SimulationRoom").Text = status.Flag("isSimulation") && status.Text("roomId").Length > 0
            ? "测试房间 · " + status.Text("roomTitle", status.Text("roomId")) : "开始后显示独立测试局";
        C<TextBlock>("SimulationQueue").Text = SimulationPresentation.Queue(status);
        var runId = simulation.Text("runId");
        C<TextBlock>("SimulationRunId").Text = "本次回放 · " + runId;
        C<TextBlock>("SimulationRunId").IsVisible = runId.Length > 0;
        ReflectSimulationSpeed();

        if (status.Flag("isSimulation"))
        {
            C<TextBlock>("CaptureProgressSummary").Text = SimulationPresentation.Progress(status);
            C<Button>("ResetLocalButton").IsEnabled = false;
            SetBackgroundStatus("日志模拟 · " + SimulationPresentation.StateLabel(status) + " · 实战采集已暂停");
        }
        if (!_simulationBusy)
            C<TextBlock>("SimulationFeedback").Text = _simulationConnected
                ? state is "idle" or "ready" ? "选择示例不会停止实战；点击“开始模拟”后才切换。" : SimulationPresentation.StateLabel(status)
                : "当前后台未提供日志模拟，请使用与伴侣配套的采集后台。";
        UpdateSimulationError();
        UpdateSimulationControls();
        if (_showSimulation && _simulationConnected && !_simulationSamplesLoaded && !_simulationSamplesLoading) _ = LoadSimulationSamples();
    }

    private void SetSimulationUnavailable()
    {
        _simulationConnected = false;
        C<TextBlock>("SimulationStateBadge").Text = "后台未连接";
        C<TextBlock>("SimulationFeedback").Text = "后台未连接，无法确认当前模拟状态；下列进度为最后一次收到的状态。可在工作台重新连接。";
        UpdateSimulationControls();
    }

    private void ReflectSimulationSpeed()
    {
        _applyingSimulationSpeed = true;
        try { C<ComboBox>("SimulationSpeedInput").SelectedIndex = Array.IndexOf(SimulationPresentation.Speeds, SimulationPresentation.Speed(_simulationStatus)); }
        finally { _applyingSimulationSpeed = false; }
    }

    private void UpdateSimulationControls()
    {
        var available = _workspaceAllowed && _simulationConnected && !_simulationBusy;
        var state = SimulationPresentation.State(_simulationStatus);
        var hasRun = SimulationPresentation.HasRun(_simulationStatus);
        var pending = _simulationStatus.Number("pendingFrames");
        var canSelectSample = available && SimulationPresentation.CanSelect(_simulationStatus) && !_simulationSamplesLoading;
        C<ComboBox>("SimulationSampleInput").IsEnabled = canSelectSample && _simulationCatalogEnabled;
        C<Button>("SelectSimulationLogButton").IsEnabled = canSelectSample && SelectedSimulationSample().Flag("available");
        C<Button>("RefreshSimulationSamplesButton").IsEnabled = available && !_simulationSamplesLoading;
        C<Button>("StartSimulationButton").IsVisible = !hasRun || state == "ready";
        C<Button>("StartSimulationButton").IsEnabled = available && SimulationPresentation.CanStart(_simulationStatus);
        C<Button>("PauseSimulationButton").IsVisible = state == "playing";
        C<Button>("PauseSimulationButton").IsEnabled = available && SimulationPresentation.CanPause(_simulationStatus);
        C<Button>("ResumeSimulationButton").IsVisible = state == "paused";
        C<Button>("ResumeSimulationButton").IsEnabled = available && SimulationPresentation.CanResume(_simulationStatus);
        C<Button>("ReplaySimulationButton").IsVisible = hasRun && state != "ready";
        C<Button>("ReplaySimulationButton").IsEnabled = available && SimulationPresentation.CanStart(_simulationStatus);
        C<ComboBox>("SimulationSpeedInput").IsEnabled = available && SimulationPresentation.CanChangeSpeed(_simulationStatus);
        C<Button>("ReturnLiveButton").IsEnabled = available && SimulationPresentation.CanReturnLive(_simulationStatus);
        C<Button>("SimulationRoomWebButton").IsEnabled = _workspaceAllowed && _simulationStatus.Text("roomId").Length > 0 && TaskPresentation.ResolveWebUri(_server, SimulationPresentation.RoomWebPath(_simulationStatus)) is not null;
        C<Button>("SimulationDevWebButton").IsEnabled = _workspaceAllowed && TaskPresentation.ResolveWebUri(_server, "/live-dev.html") is not null;
        C<TextBlock>("SimulationControlHint").Text = _simulationBusy ? "正在等待本地后台确认操作…"
            : !_simulationConnected ? "等待本地后台确认状态后，再操作模拟。"
            : pending > 0 ? $"还有 {pending:N0} 条事件待同步。队列排空后可开始、重播或返回实战；暂停时可继续当前回放。"
            : state == "seating" ? "打开当前房间，一键分配 8 只猫头鹰；分配后自动开始回放。"
            : state == "playing" ? "暂停后可继续当前回放，或从头创建独立测试局。"
            : state == "syncing" ? "正在确认同步结果，请等待后台完成。"
            : state == "paused" ? "继续将保留当前位置；从头重播会创建独立测试局。"
            : SimulationPresentation.HasFile(_simulationStatus) ? "每次开始或重播都会从头读取，并创建独立测试局。" : "选择一个可用的固定本机示例后，可以开始模拟。";
    }

    private void UpdateSimulationError()
    {
        var error = SimulationPresentation.Simulation(_simulationStatus).Text("error");
        var deliveryError = _simulationStatus.Number("pendingFrames") > 0 ? _simulationStatus.Text("lastError") : "";
        if (deliveryError.Length > 0) error += (error.Length > 0 ? "\n" : "") + "事件同步：" + deliveryError;
        var text = _simulationActionError is { Length: > 0 }
            ? "操作未完成：" + _simulationActionError + (error.Length > 0 ? "\n日志状态：" + error : "") : error;
        C<Border>("SimulationErrorPanel").IsVisible = text.Length > 0;
        C<TextBlock>("SimulationErrorTitle").Text = _simulationActionError is { Length: > 0 } ? "操作未完成 · 可稍后重试"
            : SimulationPresentation.State(_simulationStatus) == "completed" ? "日志不完整 · 请核对已有记录" : "模拟需要处理";
        C<TextBlock>("SimulationErrorText").Text = text;
    }

    private JsonElement SelectedSimulationSample()
    {
        var id = (C<ComboBox>("SimulationSampleInput").SelectedItem as ComboBoxItem)?.Tag?.ToString();
        return _simulationSamples.FirstOrDefault(sample => sample.Text("id") == id);
    }

    private void UpdateSimulationSampleDetails()
    {
        C<TextBlock>("SimulationSampleDetails").Text = SimulationPresentation.SampleDetails(SelectedSimulationSample());
    }

    private async Task LoadSimulationSamples()
    {
        if (!_workspaceAllowed || !_simulationConnected || _simulationSamplesLoading) return;
        _simulationSamplesLoading = true;
        C<TextBlock>("SimulationCatalogNotice").Text = "正在确认本机固定示例…";
        UpdateSimulationControls();
        try
        {
            var catalog = await _session.SendAsync("simulationSamples");
            var selectedId = SelectedSimulationSample().Text("id");
            _simulationCatalogEnabled = catalog.Flag("enabled");
            _simulationSamples = catalog.Items("samples");
            var items = _simulationSamples.Select(sample => new ComboBoxItem
            { Tag = sample.Text("id"), IsEnabled = sample.Flag("available"),
                Content = new TextBlock { Text = SimulationPresentation.SampleTitle(sample), TextWrapping = Avalonia.Media.TextWrapping.Wrap, FontSize = 11 } }).ToArray();
            C<ComboBox>("SimulationSampleInput").ItemsSource = items;
            var selected = Array.FindIndex(_simulationSamples, sample => sample.Text("id") == selectedId && sample.Flag("available"));
            C<ComboBox>("SimulationSampleInput").SelectedIndex = selected >= 0 ? selected : Array.FindIndex(_simulationSamples, sample => sample.Flag("available"));
            C<TextBlock>("SimulationCatalogNotice").Text = catalog.Text("message", "本机暂无可用固定示例。");
            _simulationSamplesLoaded = true;
            UpdateSimulationSampleDetails();
        }
        catch (Exception e)
        {
            _simulationSamplesLoaded = true;
            _simulationCatalogEnabled = false;
            _simulationSamples = [];
            C<ComboBox>("SimulationSampleInput").ItemsSource = Array.Empty<ComboBoxItem>();
            UpdateSimulationSampleDetails();
            C<TextBlock>("SimulationCatalogNotice").Text = "未能读取本机固定示例。" + AgentSession.FriendlyError(e);
        }
        finally { _simulationSamplesLoading = false; UpdateSimulationControls(); }
    }

    private async Task SelectSimulationSample()
    {
        if (!_workspaceAllowed || !_simulationConnected || _simulationBusy || !SimulationPresentation.CanSelect(_simulationStatus)) return;
        var sample = SelectedSimulationSample();
        if (!sample.Flag("available")) return;
        await RunSimulationAction("simulationSelect", new { sampleId = sample.Text("id") }, "正在校验固定本机示例…");
    }

    private async Task StartSimulation()
    {
        if (!SimulationPresentation.CanStart(_simulationStatus)) return;
        await RunSimulationAction("simulationStart", new { authorized = true, speed = SimulationPresentation.Speed(_simulationStatus) },
            SimulationPresentation.HasRun(_simulationStatus) ? "正在从头创建独立测试局…" : "正在准备日志模拟…");
    }

    private async Task RunSimulationAction(string operation, object? args, string pendingMessage)
    {
        if (!_workspaceAllowed || !_simulationConnected || _simulationBusy) return;
        _simulationBusy = true;
        _simulationActionError = null;
        C<TextBlock>("SimulationFeedback").Text = pendingMessage;
        UpdateSimulationError();
        UpdateSimulationControls();
        try
        {
            var status = await _session.SendAsync(operation, args, true);
            ApplyStatus(status);
            _statusFingerprint = status.GetRawText();
            _taskPoll = 0;
            var returnedLive = operation == "simulationLive" && !status.Flag("isSimulation") && SimulationPresentation.State(status) is "idle" or "ready";
            var message = returnedLive ? "已返回实战，等待下一局开始。已有待同步事件保留。" : SimulationPresentation.StateLabel(status) + " · " + SimulationPresentation.Progress(status);
            C<TextBlock>("SimulationFeedback").Text = message;
            SetStatus(message);
            if (returnedLive) ShowSettings(false);
        }
        catch (Exception e)
        {
            _simulationActionError = AgentSession.FriendlyError(e);
            await RefreshAsync(false);
            C<TextBlock>("SimulationFeedback").Text = "操作未完成，保留后台返回的当前状态。";
            UpdateSimulationError();
            SetStatus("模拟操作未完成。" + _simulationActionError);
        }
        finally { _simulationBusy = false; ReflectSimulationSpeed(); UpdateSimulationControls(); }
    }

    private void OpenSimulationWeb(string path)
    {
        if (!_workspaceAllowed) return;
        try { _session.OpenBrowser(_server, path); }
        catch (Exception e) { _simulationActionError = AgentSession.FriendlyError(e); UpdateSimulationError(); SetStatus(_simulationActionError); }
    }
}
