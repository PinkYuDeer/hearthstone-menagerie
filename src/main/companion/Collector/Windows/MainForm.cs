using System.Diagnostics;
using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Platform.Windows;

namespace Zoo.Collector.Windows;

internal sealed partial class MainForm : Form
{
    private readonly TextBox _logPath = new() { Dock = DockStyle.Fill, PlaceholderText = "炉石安装目录、Logs 目录或含 Power.log 的会话目录" };
    private readonly ComboBox _battleTag = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDown, AutoCompleteMode = AutoCompleteMode.SuggestAppend, AutoCompleteSource = AutoCompleteSource.ListItems };
    private readonly TextBox _outputPath = new() { Dock = DockStyle.Fill };
    private readonly Button _start = new() { Text = "开始采集", AutoSize = true };
    private readonly Button _stop = new() { Text = "停止", AutoSize = true, Enabled = false };
    private readonly Button _readIdentity = new() { Text = "读取身份", AutoSize = true };
    private readonly Label _summary = new() { Dock = DockStyle.Fill, AutoSize = false, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(8), Font = new Font("Microsoft YaHei UI", 10F) };
    private readonly Button _toggleSettings = new() { Dock = DockStyle.Fill, Text = "展开设置 / 诊断 ▾" };
    private readonly TableLayoutPanel _layout = new() { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, Padding = new Padding(12) };
    private readonly TableLayoutPanel _settings = new() { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, Visible = false };
    private readonly Label _process = new() { Dock = DockStyle.Fill, AutoSize = true };
    private readonly Label _source = new() { Dock = DockStyle.Fill, AutoSize = true };
    private readonly DataGridView _players = NewGrid();
    private readonly ComboBox _playerSelection = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly Label _playerInfo = new() { Dock = DockStyle.Fill, AutoSize = true };
    private readonly DataGridView _boards = NewGrid();
    private readonly ComboBox _boardSelection = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly Label _boardInfo = new() { Dock = DockStyle.Fill, AutoSize = true };
    private readonly TabControl _tabs = new() { Dock = DockStyle.Fill };
    private readonly DataGridView _rounds = NewGrid();
    private readonly TextBox _json = new() { Dock = DockStyle.Fill, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Font = new Font("Consolas", 10F) };
    private readonly TextBox _diagnostics = new() { Dock = DockStyle.Fill, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical };
    private readonly System.Windows.Forms.Timer _refresh = new() { Interval = 750 };
    private readonly System.Windows.Forms.Timer _identityTimer = new() { Interval = 1000 };
    private readonly object _gate = new();
    private readonly Queue<string> _messages = new();
    private readonly string[] _args;
    private CollectorEngine? _engine;
    private JsonlEventSink? _sink;
    private PowerLogMonitor? _monitor;
    private CancellationTokenSource? _cancellation;
    private Task? _worker;
    private string? _activeLogPath;
    private string? _sessionDirectory;
    private string? _outputRoot;
    private string? _renderedStatus;
    private long _renderedPlayerSequence;
    private long _renderedViewSequence;
    private bool _closing;
    private bool _identityBusy;
    private readonly CancellationTokenSource _lifetime = new();
    private Task? _identityReadTask;
    private IdentityObservation? _lastIdentity;
    private string? _lastIdentityDiagnostic;
    private string? _lastIdentityTag;
    private string? _identityProcessKey;
    private readonly MetadataReadSchedule _metadataSchedule = new();
    private DateTimeOffset _nextIdentityRetry;
    private bool _settingTag;
    private bool _explicitTag;
    private bool _settingBoards;
    private BattleSnapshot? _latestBattle;
    private bool _settingPlayers;
    private IReadOnlyList<PlayerSnapshot> _latestPlayers = [];
    private LogInput? _gameStart;
    private string? _restoredNamesSession;

    public MainForm(string[] args)
    {
        _args = args;
        Text = "动物园 · 战棋本地采集器";
        Width = 1240; Height = 860; MinimumSize = new Size(900, 680);
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Microsoft YaHei UI", 9F);
        BuildLayout();
        _toggleSettings.Click += (_, _) => SetSettingsExpanded(!_settings.Visible);
        LoadSettings();
        ApplyArgs();
        _start.Click += async (_, _) => await StartCollection();
        _stop.Click += async (_, _) => await StopCollection();
        _readIdentity.Click += async (_, _) => await ReadIdentityOnce();
        _refresh.Tick += (_, _) => RenderStatus();
        _refresh.Start();
        _identityTimer.Tick += async (_, _) =>
        {
            await CheckIdentityProcess();
            await CheckGameMetadata();
        };
        _battleTag.TextUpdate += (_, _) => _explicitTag = true;
        _battleTag.SelectedIndexChanged += (_, _) => ApplySelectedIdentity();
        _battleTag.Validated += (_, _) => ApplySelectedIdentity();
        _boardSelection.SelectedIndexChanged += (_, _) => { if (!_settingBoards) RenderSelectedBoard(); };
        _playerSelection.SelectedIndexChanged += (_, _) => { if (!_settingPlayers) RenderSelectedPlayers(); };
        WireTimelineViews();
        FormClosing += OnFormClosing;
        Shown += async (_, _) =>
        {
            TryAction(() => AddDiagnostic(WindowsLogPlatform.CheckLogConfig()));
            if (args.Contains("--smoke-ui"))
            {
                if (args.Contains("--auto-start")) await StartCollection();
                await Task.Delay(int.TryParse(Argument("--smoke-wait-ms"), out var wait) ? wait : 1200);
                RenderStatus();
                var traceRowsBeforeAppend = _traceTimeline.Rows.Count;
                ApplyUnusedSmokeArgs();
                var unusedRowsBeforeAppend = _unusedGrid.Rows.Count;
                var unusedSelectionBeforeAppend = SelectedUnusedEvent()?.EventId;
                if (Argument("--smoke-append-log") is { } appendLog && _monitor?.CurrentPath is { } smokeLog)
                {
                    File.AppendAllText(smokeLog, File.ReadAllText(appendLog), new System.Text.UTF8Encoding(false));
                    await Task.Delay(1600); RenderStatus();
                }
                if (args.Contains("--smoke-expand-settings")) SetSettingsExpanded(true);
                if (Argument("--smoke-tab") is { } selectedTab)
                    _tabs.SelectedTab = _tabs.TabPages.Cast<TabPage>().FirstOrDefault(p => p.Text == selectedTab) ?? _tabs.SelectedTab;
                if (Argument("--smoke-board-index") is { } boardIndex && int.TryParse(boardIndex, out var index) && index < _boardSelection.Items.Count)
                    _boardSelection.SelectedIndex = index;
                if (Argument("--smoke-player-index") is { } playerIndex && int.TryParse(playerIndex, out var pi) && pi < _playerSelection.Items.Count)
                    _playerSelection.SelectedIndex = pi;
                if (Argument("--smoke-player-boundary") is { } playerBoundary)
                    _playerSelection.SelectedItem = _playerSelection.Items.Cast<PlayerChoice>().FirstOrDefault(choice => choice.Frame?.Boundary == playerBoundary) ?? _playerSelection.SelectedItem;
                if (Argument("--smoke-view-round") is { } viewRound && int.TryParse(viewRound, out var vr))
                    foreach (var combo in new[] { _battleRound, _traceRound })
                        combo.SelectedItem = combo.Items.Cast<RoundChoice>().FirstOrDefault(choice => choice.Round == vr) ?? combo.SelectedItem;
                if (args.Contains("--smoke-expand-combat") && SelectedRound(_traceRound) is int expandedRound)
                    ToggleCombatRound(expandedRound);
                if (Argument("--smoke-trace-category") is { } traceCategory)
                    SetTraceCategoryForSmoke(traceCategory);
                if (Argument("--smoke-trace-operation") is { } traceOperation)
                    SetTraceOperationForSmoke(traceOperation);
                if (Argument("--smoke-trace-action") is { } traceAction)
                {
                    var targetTrace = _viewEvents.FirstOrDefault(e => e.GameRound == SelectedRound(_traceRound)
                        && (e.Data is RecruitmentTrace trace && trace.Action == traceAction
                            && (Argument("--smoke-refresh-kind") is not { } refreshKind || trace.Refresh?.Kinds.Contains(refreshKind) == true)
                            || e.Data is CombatTrace combatTrace && combatTrace.Action == traceAction));
                    var traceRow = _traceTimeline.Rows.Cast<DataGridViewRow>().FirstOrDefault(row => row.DataBoundItem is TraceRow { 战斗汇总: false } item && item.序号 == targetTrace?.Sequence);
                    if (traceRow is not null) _traceTimeline.CurrentCell = traceRow.Cells[0];
                }
                if (Argument("--smoke-selection-category") is { } selectionCategory)
                {
                    var targetChoice = _viewEvents.LastOrDefault(e => e.GameRound == SelectedRound(_traceRound)
                        && e.Kind == "selection_picked" && e.Data is SelectionFrame choice && choice.Category == selectionCategory
                        && (Argument("--smoke-selection-origin") is not { } selectionOrigin || choice.Origin?.Kind == selectionOrigin));
                    var choiceRow = _traceTimeline.Rows.Cast<DataGridViewRow>().FirstOrDefault(row => row.DataBoundItem is TraceRow item && item.序号 == targetChoice?.Sequence);
                    if (choiceRow is not null) _traceTimeline.CurrentCell = choiceRow.Cells[0];
                }
                if (Argument("--smoke-activity") is { } activityAction)
                {
                    var activityEvent = _viewEvents.LastOrDefault(e => e.GameRound == SelectedRound(_traceRound)
                        && e.Data is PlayerActivity activity && activity.Action == activityAction);
                    var activityRow = _traceTimeline.Rows.Cast<DataGridViewRow>().FirstOrDefault(row => row.DataBoundItem is TraceRow item && item.序号 == activityEvent?.Sequence);
                    if (activityRow is not null) _traceTimeline.CurrentCell = activityRow.Cells[0];
                }
                if (Argument("--smoke-trace-zone") is { } traceZone)
                    _traceZone.SelectedItem = _traceZone.Items.Cast<string>().FirstOrDefault(zone => zone == traceZone) ?? _traceZone.SelectedItem;
                if (Argument("--smoke-state") is { } smokeState)
                    File.WriteAllText(Path.GetFullPath(smokeState), CollectorJson.Serialize(new
                    {
                        boardRows = _boards.Rows.Count, boardColumns = _boards.Columns.Count,
                        boardChoices = _boardSelection.Items.Count, selectedBoard = _boardSelection.Text,
                        boardLabels = _boardSelection.Items.Cast<BoardChoice>().Select(choice => choice.Label).ToArray(),
                        selectedTab = _tabs.SelectedTab?.Text, battleTagChoices = _battleTag.Items.Count,
                        traceCategories = _traceCategory.CheckedItems.Cast<TraceCategoryChoice>().Select(choice => choice.Label).ToArray(),
                        traceOperations = _traceOperation.CheckedItems.Cast<TraceOperationChoice>().Select(choice => choice.Label).ToArray(),
                        traceOperationOptions = _traceOperation.Items.Cast<TraceOperationChoice>().Select(choice => choice.Label).ToArray(),
                        tabs = _tabs.TabPages.Cast<TabPage>().Select(page => page.Text).ToArray(),
                        battleRows = _battleTimeline.Rows.Count, battleOverview = _battleOverview.Text,
                        battleFinalInfo = _battleFinalInfo.Text,
                        battleFinalEntries = _battleFinalStates.Rows.Cast<DataGridViewRow>().Select(row => row.DataBoundItem).ToArray(),
                        battleEntries = _battleTimeline.Rows.Cast<DataGridViewRow>().Select(row => row.DataBoundItem).ToArray(),
                        traceRows = _traceTimeline.Rows.Count, traceContents = _traceContents.Rows.Count, traceDetail = _traceDetail.Text,
                        traceContentEntries = _traceContents.Rows.Cast<DataGridViewRow>().Select(row => row.DataBoundItem).ToArray(),
                        traceEntries = _traceTimeline.Rows.Cast<DataGridViewRow>().Select(row => row.DataBoundItem).ToArray(),
                        traceRowsBeforeAppend,
                        unusedRowsBeforeAppend, unusedSelectionBeforeAppend,
                        summary = _summary.Text,
                        settingsExpanded = _settings.Visible, dataAreaHeight = _tabs.Height,
                        selectedTrace = SelectedEvent(_traceTimeline),
                        battleTagControlType = _battleTag.GetType().Name,
                        playerNames = _engine?.GetStatus().Players.Select(p => new { p.PlayerId, p.Name }).ToArray(),
                        opponentCardNames = ((_boardSelection.SelectedItem as BoardChoice)?.Battle ?? _latestBattle)?.OpponentBoard.Select(e => e.Name).ToArray(),
                        rating = _engine?.GetStatus().Rating,
                        perspective = _engine?.GetStatus().Perspective,
                        playerStates = _playerSelection.Items.Count,
                        playerLabels = _playerSelection.Items.Cast<PlayerChoice>().Select(choice => choice.Label).ToArray(),
                        selectedPlayerState = _playerSelection.Text,
                        selectedPlayers = ((_playerSelection.SelectedItem as PlayerChoice)?.Frame?.Players ?? _latestPlayers),
                        displayedPlayerRows = _players.Rows.Cast<DataGridViewRow>().Select(row => row.DataBoundItem).ToArray(),
                        unused = UnusedSmokeState()
                    }));
                var screenshot = Argument("--smoke-screenshot");
                if (!string.IsNullOrEmpty(screenshot))
                {
                    using var bitmap = new Bitmap(Width, Height);
                    DrawToBitmap(bitmap, new Rectangle(0, 0, Width, Height));
                    bitmap.Save(Path.GetFullPath(screenshot));
                }
                Close();
            }
            else
            {
                _identityTimer.Start();
                _ = CheckIdentityProcess();
                if (args.Contains("--auto-start")) await StartCollection();
            }
        };
    }

    private static DataGridView NewGrid() => new()
    {
        Dock = DockStyle.Fill, ReadOnly = true, AllowUserToAddRows = false, AllowUserToDeleteRows = false,
        AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill, RowHeadersVisible = false,
        BackgroundColor = Color.White, BorderStyle = BorderStyle.None, SelectionMode = DataGridViewSelectionMode.FullRowSelect
    };

    private void BuildLayout()
    {
        var root = _layout;
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        var header = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2 };
        header.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 150));
        header.Controls.Add(_summary, 0, 0); header.Controls.Add(_toggleSettings, 1, 0);
        root.Controls.Add(header, 0, 0);
        _settings.RowStyles.Add(new RowStyle(SizeType.Absolute, 142));
        _settings.RowStyles.Add(new RowStyle(SizeType.Absolute, 48));
        _settings.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        var configuration = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 3, RowCount = 4 };
        configuration.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 112));
        configuration.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        configuration.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 150));
        AddField(configuration, 0, "日志 / 安装目录", _logPath, FolderButton(_logPath));
        AddField(configuration, 1, "完整战网 ID", _battleTag, _readIdentity);
        AddField(configuration, 2, "本地输出目录", _outputPath, FolderButton(_outputPath));
        var toolbar = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.LeftToRight, WrapContents = false };
        var detect = new Button { Text = "自动找炉石", AutoSize = true };
        detect.Click += (_, _) => DetectInstall();
        var check = new Button { Text = "检查日志配置", AutoSize = true };
        check.Click += (_, _) => TryAction(() => AddDiagnostic(WindowsLogPlatform.CheckLogConfig()));
        var enable = new Button { Text = "启用 Power 日志", AutoSize = true };
        enable.Click += (_, _) => TryAction(() => AddDiagnostic(WindowsLogPlatform.EnablePowerLog()));
        var open = new Button { Text = "打开输出文件夹", AutoSize = true };
        open.Click += (_, _) => TryAction(() =>
        {
            var path = _sessionDirectory ?? _outputPath.Text;
            Directory.CreateDirectory(path);
            Process.Start(new ProcessStartInfo("explorer.exe") { ArgumentList = { path }, UseShellExecute = false, CreateNoWindow = true });
        });
        var elevate = new Button { Text = "管理员重试", AutoSize = true };
        elevate.Click += async (_, _) => await RestartElevated();
        toolbar.Controls.AddRange([_start, _stop, detect, check, enable, open, elevate]);
        configuration.Controls.Add(toolbar, 0, 3); configuration.SetColumnSpan(toolbar, 3);
        _settings.Controls.Add(configuration, 0, 0);
        var state = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 2 };
        state.Controls.Add(_process, 0, 0); state.Controls.Add(_source, 0, 1); _settings.Controls.Add(state, 0, 1);
        root.Controls.Add(_settings, 0, 1);
        var playerPanel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 };
        playerPanel.RowStyles.Add(new RowStyle(SizeType.Absolute, 32));
        playerPanel.RowStyles.Add(new RowStyle(SizeType.Absolute, 40));
        playerPanel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        playerPanel.Controls.Add(_playerSelection, 0, 0); playerPanel.Controls.Add(_playerInfo, 0, 1); playerPanel.Controls.Add(_players, 0, 2);
        _players.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.AllCells;
        AddTab(_tabs, "玩家 / 英雄", playerPanel);
        var boardPanel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 };
        boardPanel.RowStyles.Add(new RowStyle(SizeType.Absolute, 32));
        boardPanel.RowStyles.Add(new RowStyle(SizeType.Absolute, 40));
        boardPanel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        boardPanel.Controls.Add(_boardSelection, 0, 0);
        boardPanel.Controls.Add(_boardInfo, 0, 1);
        boardPanel.Controls.Add(_boards, 0, 2);
        AddTab(_tabs, "开战阵容", boardPanel);
        AddTab(_tabs, "战斗记录", BuildBattleView());
        AddTab(_tabs, "回放轨迹", BuildRecruitmentView());
        AddTab(_tabs, "未利用日志", BuildUnusedLogView());
        root.Controls.Add(_tabs, 0, 2);
        var messages = new GroupBox { Text = "采集诊断", Dock = DockStyle.Fill };
        messages.Controls.Add(_diagnostics); _settings.Controls.Add(messages, 0, 2);
        Controls.Add(root);
    }

    private void SetSettingsExpanded(bool expanded)
    {
        _layout.SuspendLayout();
        _settings.Visible = expanded;
        _layout.RowStyles[1].Height = expanded ? 286 : 0;
        _toggleSettings.Text = expanded ? "收起设置 / 诊断 ▴" : "展开设置 / 诊断 ▾";
        _layout.ResumeLayout(true);
    }

    private static void AddField(TableLayoutPanel panel, int row, string text, Control field, Control action)
    {
        panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 32));
        panel.Controls.Add(new Label { Text = text, AutoSize = true, Anchor = AnchorStyles.Left }, 0, row);
        panel.Controls.Add(field, 1, row); panel.Controls.Add(action, 2, row);
    }

    private static void AddTab(TabControl tabs, string title, Control content)
    {
        var page = new TabPage(title) { Padding = new Padding(8) }; page.Controls.Add(content); tabs.TabPages.Add(page);
    }

    private Button FolderButton(TextBox box)
    {
        var button = new Button { Text = "选择文件夹…", AutoSize = true };
        button.Click += (_, _) =>
        {
            if (_worker is not null) { AddDiagnostic("停止采集后可修改目录。"); return; }
            if (box == _outputPath && _sink is not null) { AddDiagnostic("本次采集输出目录已确定，重新启动程序可更换。"); return; }
            using var dialog = new FolderBrowserDialog { InitialDirectory = Directory.Exists(box.Text) ? box.Text : "", Description = "选择目录", UseDescriptionForTitle = true };
            if (dialog.ShowDialog(this) == DialogResult.OK) box.Text = dialog.SelectedPath;
        };
        return button;
    }

    private void DetectInstall()
    {
        if (_worker is not null) { AddDiagnostic("停止采集后可重新查找炉石目录。"); return; }
        TryAction(() =>
        {
            var installs = WindowsLogPlatform.FindInstallDirectories();
            if (installs.Count == 0) { AddDiagnostic("尚未找到炉石目录。可先启动炉石，再自动查找，或手动选择 Logs 文件夹。"); return; }
            _logPath.Text = WindowsLogPlatform.NormalizeLogDirectory(installs[0]);
            AddDiagnostic("炉石日志目录：" + _logPath.Text);
        });
    }

    private async Task StartCollection()
    {
        if (_worker is not null) return;
        try
        {
            if (string.IsNullOrWhiteSpace(_logPath.Text)) DetectInstall();
            if (string.IsNullOrWhiteSpace(_logPath.Text)) { AddDiagnostic("请选择炉石安装目录或 Logs 目录后开始采集。"); return; }
            var tag = _battleTag.Text.Trim();
            if (tag.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(tag, @"^.+#\d+$"))
            {
                AddDiagnostic("战网 ID 需包含完整 #数字 后缀；请更正后开始。"); return;
            }
            var directory = WindowsLogPlatform.NormalizeLogDirectory(_logPath.Text.Trim());
            _logPath.Text = directory;
            AddDiagnostic(WindowsLogPlatform.DescribeLogDirectory(directory));
            if (_sink is null)
            {
                var root = Path.GetFullPath(_outputPath.Text.Trim());
                _outputRoot = root;
                _sessionDirectory = Path.Combine(root, DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + Guid.NewGuid().ToString("N")[..6]);
                Directory.CreateDirectory(_sessionDirectory);
                _sink = new JsonlEventSink(_sessionDirectory);
                _engine = new CollectorEngine(_sink);
                if (_lastIdentity is not null) _engine.ObserveIdentity(_lastIdentity);
                AddDiagnostic("本次采集输出：" + _sessionDirectory);
            }
            if (_monitor is null || !string.Equals(directory, _activeLogPath, StringComparison.OrdinalIgnoreCase))
            {
                _monitor?.Dispose();
                if (_activeLogPath is not null) _engine!.NotifySourceGap("log_directory_changed", directory, DateTimeOffset.UtcNow);
                _activeLogPath = directory;
                _monitor = new PowerLogMonitor(directory, _sessionDirectory!, line =>
                    {
                        if (line.Text.Contains("GameState.", StringComparison.Ordinal) && line.Text.Contains("CREATE_GAME", StringComparison.Ordinal))
                        { _gameStart = line; _restoredNamesSession = null; }
                        _sink!.WriteRaw(line); _engine!.Feed(line);
                    },
                    (oldSource, newSource, reason) => _engine!.NotifySourceGap(reason + ":" + oldSource, newSource, DateTimeOffset.UtcNow), AddDiagnostic, latestOnly: true);
            }
            if (tag.Length > 0 && (_lastIdentity?.BattleTag != tag || _explicitTag))
                lock (_gate) _engine!.ObserveIdentity(new IdentityObservation(tag, null, null, [], "manual_battletag", DateTimeOffset.UtcNow));
            if (!_args.Contains("--smoke-ui")) SaveSettings();
            _cancellation = new CancellationTokenSource();
            SetRunning(true);
            _worker = RunCollection(_cancellation.Token);
            AddDiagnostic("已开始本地采集：从最新一局开头读取，再持续跟踪新增完整行；没有炉石运行时继续等待。");
            await Task.CompletedTask;
        }
        catch (Exception ex) { AddDiagnostic("无法开始采集：" + ex.Message); SetRunning(false); }
    }

    private async Task RunCollection(CancellationToken cancellationToken)
    {
        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                await Task.Run(() =>
                {
                    lock (_gate)
                    {
                        _monitor!.Poll(cancellationToken); _engine!.FlushRecruitmentObservation();
                        var status = _engine.GetStatus();
                        if (_gameStart is not null && _monitor.RemainingHistoricalBytes == 0)
                        {
                            if (_restoredNamesSession != status.SessionId)
                            {
                                _restoredNamesSession = status.SessionId;
                                var recorded = RecordedPlayerNames.Load(_outputRoot!, _sessionDirectory!, status.SessionId, _gameStart);
                                if (recorded.Count > 0 && _engine.RestoreRecordedPlayerNames(status.SessionId!, recorded))
                                { status = _engine.GetStatus(); AddDiagnostic($"已恢复同一对局以前确认的 {recorded.Count} 位玩家姓名。"); }
                            }
                            RecordedPlayerNames.Save(_sessionDirectory!, _gameStart, status);
                        }
                        _sink!.SaveStatus(status);
                    }
                }, cancellationToken).ConfigureAwait(false);
                await Task.Delay(500, cancellationToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            AddDiagnostic("采集暂停：" + ex.Message);
            if (!IsDisposed) BeginInvoke(() => _ = StopCollection());
        }
    }

    private async Task StopCollection()
    {
        var worker = _worker;
        if (worker is null) return;
        _stop.Enabled = false;
        _cancellation!.Cancel();
        await worker;
        lock (_gate) { _sink!.SaveStatus(_engine!.GetStatus()); }
        _worker = null; _cancellation.Dispose(); _cancellation = null;
        SetRunning(false); RenderStatus(); AddDiagnostic("采集已停止，文件和读取偏移已保留；本次窗口内再次开始会继续读取。");
    }

    private void SetRunning(bool running)
    {
        _start.Enabled = !running; _stop.Enabled = running;
        _logPath.ReadOnly = running; _outputPath.ReadOnly = running || _sink is not null;
        _battleTag.Enabled = true;
    }

    private async Task CheckIdentityProcess()
    {
        if (_identityBusy || _closing) return;
        string? key = null;
        var processes = Process.GetProcessesByName("Hearthstone");
        try
        {
            var process = processes.FirstOrDefault();
            if (process is not null)
            {
                key = process.Id.ToString();
                try { key += ":" + process.StartTime.ToUniversalTime().Ticks; }
                catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException) { }
            }
        }
        finally { foreach (var process in processes) process.Dispose(); }
        if (key is null) { _identityProcessKey = null; return; }
        if (key == _identityProcessKey)
        {
            if (!string.IsNullOrWhiteSpace(_lastIdentity?.BattleTag) && _lastIdentity.Account != null
                || DateTimeOffset.UtcNow < _nextIdentityRetry) return;
        }
        else { _identityProcessKey = key; _lastIdentity = null; }
        _nextIdentityRetry = DateTimeOffset.UtcNow.AddSeconds(15);
        await ReadIdentityOnce();
    }

    private async Task ReadIdentityOnce()
    {
        if (_identityBusy || _closing) return;
        _readIdentity.Enabled = false;
        try
        {
            _identityReadTask = ReadIdentity(_lifetime.Token);
            await _identityReadTask;
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { AddDiagnostic("身份读取失败：" + ex.Message); }
        finally { _identityReadTask = null; if (!_closing) _readIdentity.Enabled = true; }
    }

    private async Task CheckGameMetadata()
    {
        if (_closing || _identityBusy || _identityProcessKey is null) return;
        CollectorStatus? status;
        lock (_gate)
        {
            if (_monitor?.RemainingHistoricalBytes > 0) return;
            status = _engine?.GetStatus();
        }
        var key = _identityProcessKey + ":" + (status?.SessionId ?? "lobby") + (status?.Active == true ? ":playing" : ":ended");
        if (!_metadataSchedule.TryBegin(key, DateTimeOffset.UtcNow)) return;
        try
        {
            _identityReadTask = ReadIdentity(_lifetime.Token, metadataOnly: true);
            await _identityReadTask;
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { AddDiagnostic("大厅 / 战棋分数读取失败：" + ex.Message); }
        finally { _identityReadTask = null; }
    }

    private async Task ReadIdentity(CancellationToken cancellationToken, bool metadataOnly = false)
    {
        lock (_gate) { if (_identityBusy) return; _identityBusy = true; }
        try
        {
            string? requestedSession;
            lock (_gate) requestedSession = _engine?.GetStatus().SessionId;
            var paths = EmbeddedIdentityRuntime.GetPaths();
            var memory = new HearthMirrorBridgeReader(paths.BridgeExecutable, paths.LibraryDirectory, new WindowsGameEnvironment());
            var observation = await new IdentityBridgeClient(memory).ReadAsync(cancellationToken, metadataOnly).ConfigureAwait(false);
            lock (_gate)
            {
                if (metadataOnly && requestedSession != _engine?.GetStatus().SessionId) return;
                var caughtUp = _worker is not null && _monitor?.CurrentPath != null && _monitor.RemainingHistoricalBytes == 0;
                _engine?.ObserveIdentity(observation, currentLogCaughtUp: caughtUp);
                _lastIdentity = IdentityMetadata.Merge(_lastIdentity, observation);
                if (_engine is not null) _sink?.SaveStatus(_engine.GetStatus());
            }
            if (metadataOnly)
            {
                var complete = _lastIdentity?.Rating is { Solo: not null, Duos: not null }
                    && (_engine?.GetStatus().Active != true || observation.Players.Count >= 8
                        && observation.Players.All(p => !string.IsNullOrWhiteSpace(p.Name)));
                _metadataSchedule.Complete(complete, DateTimeOffset.UtcNow);
            }
            if (!string.IsNullOrWhiteSpace(observation.Diagnostic) && observation.Diagnostic != "ok")
                IdentityDiagnostic(observation.Diagnostic == "not_running" ? "身份读取等待炉石启动。" :
                    observation.Diagnostic.StartsWith("process_read_access_unavailable:win32=5", StringComparison.Ordinal) ?
                    "炉石进程拒绝身份读取（Win32=5）。日志目录仍可读取；若炉石以管理员运行，请点击“管理员重试”让两个程序权限一致。" :
                    "身份读取：" + observation.Diagnostic);
            if (!IsDisposed && !_closing)
                BeginInvoke(() =>
                {
                    if (!string.IsNullOrEmpty(observation.BattleTag))
                    {
                        RememberBattleTag(observation.BattleTag, !_explicitTag || string.IsNullOrWhiteSpace(_battleTag.Text));
                        if (_lastIdentityTag != observation.BattleTag)
                        {
                            _lastIdentityTag = observation.BattleTag;
                            AddDiagnostic("已读取本机完整战网 ID；后续独立补读大厅与单排 / 双打分数。");
                        }
                    }
                    if (_explicitTag) ApplySelectedIdentity();
                    if (metadataOnly && (observation.Players.Count > 0 || observation.Rating is not null))
                        AddDiagnostic($"已补读大厅 {observation.Players.Count} 位玩家；战棋分数：单排 {observation.Rating?.Solo?.ToString() ?? "未读取"} / 双打 {observation.Rating?.Duos?.ToString() ?? "未读取"}。");
                    if (!_args.Contains("--smoke-ui")) SaveSettings();
                });
        }
        finally { lock (_gate) _identityBusy = false; }
    }

    private void RememberBattleTag(string tag, bool select)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(tag, @"^.+#\d+$")) return;
        _settingTag = true;
        try
        {
            if (!_battleTag.Items.Contains(tag)) _battleTag.Items.Add(tag);
            if (select) _battleTag.Text = tag;
        }
        finally { _settingTag = false; }
    }

    private void ApplySelectedIdentity()
    {
        if (_settingTag) return;
        var tag = _battleTag.Text.Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(tag, @"^.+#\d+$")) return;
        _explicitTag = true;
        RememberBattleTag(tag, true);
        lock (_gate)
        {
            _engine?.ObserveIdentity(new IdentityObservation(tag, null, null, [], "manual_battletag", DateTimeOffset.UtcNow));
        }
        if (!_args.Contains("--smoke-ui")) SaveSettings();
    }

    private void IdentityDiagnostic(string message)
    {
        lock (_gate)
        {
            if (_lastIdentityDiagnostic == message) return;
            _lastIdentityDiagnostic = message;
            AddDiagnostic(message);
        }
    }

    private async Task RestartElevated()
    {
        try
        {
            if (WindowsLogPlatform.IsElevated()) { AddDiagnostic("当前已经以管理员运行。请查看身份桥诊断；库缺失或版本不兼容不能靠权限解决。"); return; }
            var executable = Environment.ProcessPath ?? throw new IOException("未找到当前程序路径。");
            var start = new ProcessStartInfo(executable) { UseShellExecute = true, Verb = "runas", WorkingDirectory = AppContext.BaseDirectory };
            foreach (var pair in new[] { ("--log-dir", _logPath.Text), ("--output", _outputPath.Text), ("--battle-tag", _battleTag.Text) })
            {
                if (string.IsNullOrWhiteSpace(pair.Item2)) continue;
                start.ArgumentList.Add(pair.Item1); start.ArgumentList.Add(pair.Item2);
            }
            if (_worker is not null) start.ArgumentList.Add("--auto-start");
            using var process = Process.Start(start);
            if (process is not null) { await StopCollection(); Close(); }
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        { AddDiagnostic("已取消管理员重试，继续以当前权限运行。"); }
        catch (Exception ex) { AddDiagnostic("管理员重试未启动：" + ex.Message); }
    }

    private void RenderStatus()
    {
        _process.Text = WindowsLogPlatform.DescribeProcess();
        _source.Text = _monitor?.CurrentPath is { } path ? "当前日志：" + path : "等待 Power.log；界面只展示客户端已观察到的数据。";
        CollectorStatus? status;
        string[] messages;
        lock (_gate) { status = _engine?.GetStatus(); messages = _messages.ToArray(); }
        _diagnostics.Text = string.Join(Environment.NewLine, messages.Concat(status?.Diagnostics ?? []));
        _diagnostics.SelectionStart = _diagnostics.TextLength; _diagnostics.ScrollToCaret();
        RenderUnusedLogs(status);
        if (status is null)
        {
            _summary.Text = $"尚未采集  ·  {_lastIdentity?.BattleTag ?? "身份自动读取中"}  ·  战棋分数：{RatingText(_lastIdentity?.Rating)}";
            return;
        }
        if (_worker is not null && _monitor?.RemainingHistoricalBytes is > 0 and var remainingHistory)
        {
            _summary.Text = $"正在加载当前对局 · 剩余 {remainingHistory / 1048576.0:F1} MiB；完成后显示对局状态。";
            return;
        }
        var viewText = status.Perspective?.IsSpectating == true ? $"观战：{status.Perspective.WatchedPlayerName ?? "名称待确认"}" : "游戏视角";
        _summary.Text = $"{( _worker is null ? "已停止" : "正在采集")}  |  回合 {status.Round} · {PhaseText(status.Phase)}  |  账号 {status.BattleTag ?? "身份未确认"}  |  {viewText}  |  本人分数：{RatingText(status.Rating)}  |  名称 {status.Players.Count(p => !string.IsNullOrWhiteSpace(p.Name))}/{status.Players.Count}";
        if (status.SessionId is null)
            _summary.Text = $"{(_worker is null ? "已停止" : "正在采集 · 等待新对局")}  |  账号 {status.BattleTag ?? "身份自动读取中"}  |  本人分数：{RatingText(status.Rating)}";
        var giftButtons = (status.DarkGiftOpportunities ?? []).Where(gift => gift.PlayerId == status.LocalPlayerId).ToArray();
        if (giftButtons.Length == 1) _summary.Text += $"  |  主动黑暗之赐剩余 {giftButtons[0].Remaining?.ToString() ?? "?"}/3";
        var serialized = CollectorJson.Serialize(status);
        var playerSequence = _sink?.PlayerHistorySequence ?? 0;
        var viewSequence = _sink?.ViewHistorySequence ?? 0;
        if (serialized == _renderedStatus && playerSequence == _renderedPlayerSequence && viewSequence == _renderedViewSequence) return;
        _renderedStatus = serialized;
        _renderedPlayerSequence = playerSequence;
        _renderedViewSequence = viewSequence;
        _rounds.DataSource = _sink?.RecentEvents().Where(e => e.Kind is "round_changed" or "combat_started" or "board_snapshot" or "combat_result" or "game_started" or "game_ended" or "shop_action" or "tavern_upgraded" or "perspective_changed")
            .Select(e => new
            {
                时间 = e.LogTime ?? e.ObservedAt.ToLocalTime().ToString("HH:mm:ss"), 回合 = e.GameRound,
                阶段 = PhaseText(e.Phase), 事件 = EventText(e.Kind), 回放 = e.Historical ? "是" : "否", 内容 = EventSummary(e.Data)
            }).ToArray();
        RefreshPlayerChoices(status);
        if (!string.IsNullOrWhiteSpace(status.BattleTag))
            RememberBattleTag(status.BattleTag, !_explicitTag || string.IsNullOrWhiteSpace(_battleTag.Text));
        RefreshBoardChoices(status);
        RefreshTimelineViews(status);
        using var document = JsonDocument.Parse(serialized);
        _json.Text = JsonSerializer.Serialize(document.RootElement, new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
    }

    private void RefreshBoardChoices(CollectorStatus status)
    {
        var sessionId = status.SessionId;
        var events = (_sink?.ViewHistory() ?? []).Where(e => e.SessionId == sessionId).ToArray();
        var entrances = events
            .Where(e => e.Kind == "board_snapshot" && e.Data is BattleSnapshot { Trigger: "combat_setup_complete" })
            .GroupBy(e => e.GameRound).Select(group => group.First()).ToArray();
        var recruitLatest = events.Where(e => e.Kind == "recruitment_snapshot" && e.Phase == "recruit" && e.GameRound is int && e.Data is RecruitmentStateFrame)
            .GroupBy(e => e.GameRound!.Value).ToDictionary(group => group.Key, group => group.OrderByDescending(e => e.Sequence).First());
        BattleSnapshot? RecruitSnapshot(CollectorEvent value) => value.Data is RecruitmentStateFrame frame
            ? new(frame.Round, "recruit", frame.ViewPlayerId, null, frame.Board, [], status.Players, frame.Quality, frame.Perspective, "recruit_latest") : null;
        var currentRecruit = recruitLatest.GetValueOrDefault(status.Round);
        var fixedCurrentRound = entrances.Any(e => e.GameRound == status.Round);
        _latestBattle = !fixedCurrentRound && currentRecruit is not null ? RecruitSnapshot(currentRecruit)
            : entrances.LastOrDefault()?.Data as BattleSnapshot ?? status.LastBattle;
        var selected = (_boardSelection.SelectedItem as BoardChoice)?.Key ?? "latest";
        var choices = new List<BoardChoice> { new("latest", "跟随招募阶段最新 / 开战后固定", null) };
        var rounds = recruitLatest.Keys.AsEnumerable().Concat(entrances.Where(e => e.GameRound is int).Select(e => e.GameRound!.Value)).Distinct().OrderByDescending(value => value);
        foreach (var round in rounds)
        {
            var fixedEntry = entrances.FirstOrDefault(e => e.GameRound == round);
            var battle = fixedEntry?.Data as BattleSnapshot ?? (recruitLatest.GetValueOrDefault(round) is { } recruit ? RecruitSnapshot(recruit) : null);
            if (battle is null) continue;
            var label = fixedEntry is null ? "招募阶段最新阵容（开战后固定）" : "开战固定阵容";
            var time = fixedEntry?.LogTime ?? fixedEntry?.ObservedAt.ToLocalTime().ToString("HH:mm:ss")
                ?? recruitLatest[round].LogTime ?? recruitLatest[round].ObservedAt.ToLocalTime().ToString("HH:mm:ss");
            choices.Add(new BoardChoice(fixedEntry?.EventId ?? $"recruit:{round}",
                $"第 {battle.Round} 回合 · {label} · {time} · 视角 {battle.LocalPlayerId?.ToString() ?? "未知"}", battle));
        }
        _settingBoards = true;
        try
        {
            _boardSelection.DataSource = choices;
            _boardSelection.DisplayMember = nameof(BoardChoice.Label);
            _boardSelection.SelectedItem = choices.FirstOrDefault(c => c.Key == selected) ?? choices[0];
        }
        finally { _settingBoards = false; }
        RenderSelectedBoard();
    }

    private void RenderSelectedBoard()
    {
        var battle = (_boardSelection.SelectedItem as BoardChoice)?.Battle ?? _latestBattle;
        var friendlyLabel = battle?.Perspective?.IsSpectating == true ? "被观战者" : "本机";
        _boards.DataSource = battle is null ? new List<BoardGridRow>() : battle.FriendlyBoard.Select(e => BoardRow(friendlyLabel, e))
            .Concat(battle.OpponentBoard.Select(e => BoardRow("对手", e))).ToList();
        _boardInfo.Text = battle is null ? "尚未观察到招募阶段阵容；等待日志。" :
            $"第 {battle.Round} 回合 · {(battle.Trigger == "recruit_latest" ? "招募阶段最新阵容（进入战斗后固定）" : "开战固定阵容")} · {friendlyLabel} {battle.Perspective?.WatchedPlayerName ?? battle.LocalPlayerId?.ToString() ?? "未知"} / 对手玩家 {battle.OpponentPlayerId?.ToString() ?? "未知"} · 阵容 {battle.FriendlyBoard.Count} / {battle.OpponentBoard.Count} 张 · 数据质量 {battle.Quality}";
    }

    private sealed record BoardChoice(string Key, string Label, BattleSnapshot? Battle);
    private sealed record PlayerChoice(string Key, string Label, PlayerStateFrame? Frame);
    private sealed record BoardGridRow(string 阵营, int? 位置, string? 名称, string? 卡牌,
        int? 攻击, int? 生命, int? 最大生命, string 词条, string 黑暗之赐, string 赐福效果, string 来源, string 附魔效果, bool? 金色, int 实体, int? 控制者);
    private static BoardGridRow BoardRow(string side, EntitySnapshot entity) => new(side, entity.Position,
        entity.Name ?? CardNameCatalog.Resolve(entity.CardId) ?? "未识别", entity.CardId, entity.Attack, entity.Health, entity.MaxHealth,
        KeywordText(entity), string.Join("、", (entity.Effects ?? []).Select(effect => effect.Name ?? effect.CardId ?? "未揭示")),
        string.Join("；", (entity.Effects ?? []).Select(effect => effect.Text ?? "效果说明未读取")),
        OriginText(entity.Origins), EnchantmentText(entity.Enchantments), entity.Golden, entity.EntityId, entity.Controller);
    private static string EnchantmentText(IEnumerable<AttachedEnchantmentSnapshot>? enchantments) => string.Join("；", (enchantments ?? []).Select(e =>
        (e.Name ?? e.CardId ?? $"实体 {e.EntityId}") + " · " + e.Category
        + (e.Growth?.Attack is int attack ? $" 攻击 +{attack}" : "") + (e.Growth?.Health is int health ? $" 生命 +{health}" : "")
        + ((e.SourceName ?? e.SourceCardId ?? e.SourceEntityId?.ToString()) is { } source ? " · 来源 " + source : "")));
    private static string OriginLabel(string kind) => kind switch
    {
        "active_dark_gift" => "主动黑暗之赐", "hero_power" => "英雄技能", "trinket" => "饰品",
        "purchase" => "购买", "discover" => "发现选取", "copy" => "复制", "reborn" => "复生",
        "summon" => "召唤", "generated" => "效果生成", "shop_refresh" => "酒馆刷新", "shop" => "酒馆",
        "creator" => "创建来源", _ => "来源未知"
    };
    private static string OriginText(IEnumerable<EntityOrigin>? origins) => origins?.Any() == true
        ? string.Join("；", origins.Select(origin => OriginLabel(origin.Kind)
            + ((origin.SourceName ?? CardNameCatalog.Resolve(origin.SourceCardId)) is { } name ? "：" + name
                : origin.SourceEntityId is int id ? $"：实体 {id}" : "")).Distinct()) : "来源未知";
    private static readonly IReadOnlyDictionary<string, string> KeywordNames = new Dictionary<string, string>
    {
        ["TAUNT"] = "嘲讽", ["DIVINE_SHIELD"] = "圣盾", ["REBORN"] = "复生", ["WINDFURY"] = "风怒",
        ["MEGA_WINDFURY"] = "超级风怒", ["STEALTH"] = "潜行", ["VENOMOUS"] = "烈毒", ["POISONOUS"] = "剧毒",
        ["LIFESTEAL"] = "吸血", ["DEATHRATTLE"] = "亡语", ["BATTLECRY"] = "战吼", ["MODULAR"] = "磁力",
        ["CANT_ATTACK"] = "无法攻击", ["BACON_RALLY"] = "奋战", ["AVENGE"] = "复仇",
        ["START_OF_COMBAT"] = "战斗开始", ["END_OF_TURN_TRIGGER"] = "回合结束"
    };
    private static string KeywordText(EntitySnapshot entity) => string.Join("、", KeywordNames
        .Where(keyword => entity.Tags.TryGetValue(keyword.Key, out var value) && int.TryParse(value, out var number) && number > 0)
        .Select(keyword => keyword.Value));

    private static string RatingText(BattlegroundsRating? rating) =>
        $"单排 {rating?.Solo?.ToString() ?? "未读取"} / 双打 {rating?.Duos?.ToString() ?? "未读取"}";
    private static string ActionText(string action) => action switch
    { "sell_minion" => "出售随从", "buy_minion" => "购买随从", "buy_spell" => "购买法术",
      "toggle_shop_freeze" => "冻结按钮操作", "refresh_shop" => "刷新", "upgrade_tavern" => "升本", _ => action };

    private static string PhaseText(string phase) => phase.ToLowerInvariant() switch
    { "recruit" or "recruiting" => "招募", "combat" => "战斗", "ended" or "game_over" or "complete" => "结束", "unknown" => "阶段待确认", _ => phase };

    private static string EventSummary(object data) => data switch
    {
        BattleSnapshot battle => $"视角 {battle.LocalPlayerId} 对 玩家 {battle.OpponentPlayerId}，阵容 {battle.FriendlyBoard.Count} / {battle.OpponentBoard.Count} 张；{battle.Quality}",
        CombatSummary combat => $"{combat.Outcome}；掉血 {combat.HealthLost} / 掉甲 {combat.ArmorLost}；{combat.Quality}",
        RecruitmentAction action => $"玩家 {action.PlayerId} {ActionText(action.Action)} {action.TargetName} {action.FromTier} → {action.ToTier}；{action.Observation}",
        _ => CollectorJson.Serialize(data)
    };

    private void RefreshPlayerChoices(CollectorStatus status)
    {
        _latestPlayers = status.Players;
        var selected = (_playerSelection.SelectedItem as PlayerChoice)?.Key ?? "latest";
        var choices = new List<PlayerChoice> { new("latest", "跟随当前玩家状态", null) };
        var history = (_sink?.PlayerHistory() ?? []).Where(e => e.SessionId == status.SessionId).ToArray();
        var boundaries = history.Where(e => e.Kind == "player_snapshot" && e.Data is PlayerStateFrame { Boundary: "round_start" })
            .GroupBy(e => e.GameRound).Select(group => group.FirstOrDefault(e => e.Phase == "recruit") ?? group.First());
        var initialAndEnd = history.Where(e => e.Kind == "player_snapshot" && e.Data is PlayerStateFrame { Boundary: "initial" or "game_end" })
            .GroupBy(e => ((PlayerStateFrame)e.Data).Boundary).Select(group => group.First());
        foreach (var value in boundaries.Concat(initialAndEnd).OrderByDescending(e => e.Sequence))
            if (value.Data is PlayerStateFrame frame)
            {
                var label = frame.Boundary == "round_start" ? $"第 {value.GameRound} 回合开始" : PlayerBoundaryText(frame.Boundary);
                choices.Add(new(value.EventId, $"{label} · {value.LogTime} · {PhaseText(value.Phase)}", frame));
            }
        _settingPlayers = true;
        try
        {
            _playerSelection.DataSource = choices; _playerSelection.DisplayMember = nameof(PlayerChoice.Label);
            _playerSelection.SelectedItem = choices.FirstOrDefault(c => c.Key == selected) ?? choices[0];
        }
        finally { _settingPlayers = false; }
        RenderSelectedPlayers();
    }

    private void RenderSelectedPlayers()
    {
        var frame = (_playerSelection.SelectedItem as PlayerChoice)?.Frame;
        _players.DataSource = (frame?.Players ?? _latestPlayers).Select(p => new
        {
            玩家 = p.PlayerId, 名称 = p.Name ?? _latestPlayers.FirstOrDefault(current => current.PlayerId == p.PlayerId)?.Name ?? "未读取",
            名称来源 = p.Name is not null ? "当时已读取" : _latestPlayers.FirstOrDefault(current => current.PlayerId == p.PlayerId)?.Name is not null ? "本局后续识别" : "等待身份信息",
            英雄 = CardNameCatalog.Resolve(p.HeroCardId) ?? p.HeroCardId ?? "未读取",
            英雄ID = p.HeroCardId, 生命 = p.Health, 最大生命 = p.MaxHealth, 已受伤害 = p.Damage, 护甲 = p.Armor,
            星级 = p.TavernTier, 名次 = p.Placement, 账号Hi = p.Account?.Hi, 账号Lo = p.Account?.Lo
        }).ToArray();
        _playerInfo.Text = frame is null ? "当前对局实时状态；每回合入口只显示一次，回合内过程见“战斗记录”。" :
            $"{PlayerBoundaryText(frame.Boundary)} · {frame.Quality}；状态保留当时值，后续识别的名字会明确标注，原始历史不修改。";
    }

    private static string PlayerBoundaryText(string boundary) => boundary switch
    { "initial" => "初始状态", "round_start" => "回合开始", "phase_start" => "阶段开始",
      "intra_round_change" => "回合内变化", "game_end" => "结束状态", _ => boundary };
    private static string SessionText(string? session) => session is null ? "待确认" : session[..Math.Min(8, session.Length)];
    private static string PlayerChangeText(string reason) => reason switch
    { "log_state_change" => "日志状态更新", "identity_metadata" => "身份信息补全",
      "stable_boundary" => "边界状态确认", "game_end" => "对局结束", "input_end_partial" => "当前日志末尾", _ => reason };

    private static string EventText(string kind) => kind switch
    {
        "round_changed" => "回合变化", "combat_started" => "开战", "board_snapshot" => "开战阵容",
        "combat_result" => "战斗结算", "game_started" => "对局开始", "game_ended" => "对局结束",
        "shop_action" => "招募操作", "tavern_upgraded" => "升本确认", "perspective_changed" => "观战视角", _ => kind
    };

    private void AddDiagnostic(string message)
    {
        lock (_gate)
        {
            var formatted = $"[{DateTime.Now:HH:mm:ss}] {message}";
            if (_messages.LastOrDefault()?.EndsWith(message, StringComparison.Ordinal) == true) return;
            _messages.Enqueue(formatted);
            while (_messages.Count > 80) _messages.Dequeue();
        }
    }

    private void TryAction(Action action)
    {
        try { action(); }
        catch (Exception ex) { AddDiagnostic(ex.Message); }
    }

    private static string SettingsPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ZooBattleCollector", "settings.json");
    private void LoadSettings()
    {
        _outputPath.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "ZooBattleCollector");
        try
        {
            if (!File.Exists(SettingsPath)) { DetectInstall(); return; }
            var settings = JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(SettingsPath));
            if (settings is null) return;
            _logPath.Text = settings.GetValueOrDefault("logDirectory", "");
            if (settings.TryGetValue("battleTags", out var knownTags))
                foreach (var tag in JsonSerializer.Deserialize<string[]>(knownTags) ?? []) RememberBattleTag(tag, false);
            if (settings.GetValueOrDefault("battleTag", "") is { Length: > 0 } selected) RememberBattleTag(selected, true);
            _outputPath.Text = settings.GetValueOrDefault("outputDirectory", _outputPath.Text);
        }
        catch (Exception ex) { AddDiagnostic("设置读取失败，使用默认值：" + ex.Message); }
    }

    private void SaveSettings()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(SettingsPath)!);
        File.WriteAllText(SettingsPath, JsonSerializer.Serialize(new Dictionary<string, string>
        {
            ["logDirectory"] = _logPath.Text, ["battleTag"] = _battleTag.Text,
            ["battleTags"] = JsonSerializer.Serialize(_battleTag.Items.Cast<string>().ToArray()), ["outputDirectory"] = _outputPath.Text
        }, CollectorJson.Options));
    }

    private string? Argument(string key)
    {
        var index = Array.IndexOf(_args, key);
        return index >= 0 && index + 1 < _args.Length ? _args[index + 1] : null;
    }

    private void ApplyArgs()
    {
        if (Argument("--log-dir") is { } logs) _logPath.Text = logs;
        if (Argument("--battle-tag") is { } tag) { RememberBattleTag(tag, true); _explicitTag = true; }
        if (Argument("--output") is { } output) _outputPath.Text = output;
    }

    private async void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (_closing) return;
        e.Cancel = true; _closing = true;
        _refresh.Stop();
        _identityTimer.Stop();
        _lifetime.Cancel();
        await StopCollection();
        if (_identityReadTask is { } pendingIdentity)
            try { await pendingIdentity; } catch (OperationCanceledException) { }
        lock (_gate)
        {
            _engine?.FinishInput();
            if (_engine is not null) _sink?.SaveStatus(_engine.GetStatus());
            _monitor?.Dispose(); _sink?.Dispose();
        }
        if (!_args.Contains("--smoke-ui")) TryAction(SaveSettings);
        _lifetime.Dispose();
        Close();
    }
}

