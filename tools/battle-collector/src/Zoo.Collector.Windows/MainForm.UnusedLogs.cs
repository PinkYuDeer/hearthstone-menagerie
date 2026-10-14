using System.Text;
using Zoo.Collector.Core;

namespace Zoo.Collector.Windows;

internal sealed partial class MainForm
{
    private readonly ComboBox _unusedScope = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly ComboBox _unusedRound = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly ComboBox _unusedCategory = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly ComboBox _unusedDomain = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly ComboBox _unusedMode = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly TextBox _unusedSearch = new() { Dock = DockStyle.Fill, PlaceholderText = "搜索字段、卡名、实体或原文" };
    private readonly CheckBox _unusedFollow = new() { Dock = DockStyle.Fill, Text = "跟随最新", Checked = true, AutoSize = true };
    private readonly DataGridView _unusedGrid = NewGrid();
    private readonly TextBox _unusedDetail = new() { Dock = DockStyle.Fill, ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Both, WordWrap = false, Font = new Font("Consolas", 10F) };
    private readonly Label _unusedInfo = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft };
    private readonly Button _unusedCopy = new() { Dock = DockStyle.Fill, Text = "复制原文" };
    private bool _settingUnused;
    private bool _unusedWidthsSet;
    private long _unusedRenderedSequence = -1;
    private string? _unusedRenderedSession;
    private CollectorStatus? _unusedStatus;
    private CollectorEvent[] _unusedEvents = [];
    private sealed record UnusedRoundChoice(int? Round, string Label);
    private sealed record UnusedCategoryChoice(string? Key, string Label);
    private sealed record UnusedRow(long 序号, string 时间, int? 回合, string 功能分类, string 字段说明, string 摘要, string 类别, int? 实体, string 名称,
        string 字段, string 当前值, string 原值, string 操作, int? 玩家, string 卡牌, string 阶段, string 对局,
        string 未利用原因, [property: System.ComponentModel.Browsable(false)] string Key);

    private Control BuildUnusedLogView()
    {
        _unusedScope.Items.AddRange(["当前对局", "全部已载入"]); _unusedScope.SelectedIndex = 0;
        _unusedMode.Items.AddRange(["原始分类记录", "结构化记录", "全部记录"]); _unusedMode.SelectedIndex = 0;
        _unusedDomain.DisplayMember = nameof(UnusedCategoryChoice.Label);
        _unusedDomain.Items.Add(new UnusedCategoryChoice(null, "全部功能"));
        _unusedDomain.Items.Add(new UnusedCategoryChoice("unparsed", "未解析日志"));
        foreach (var domain in LogFieldCatalog.Categories) _unusedDomain.Items.Add(new UnusedCategoryChoice(domain.Key, domain.Value));
        _unusedDomain.SelectedIndex = 0;
        _unusedCategory.DisplayMember = nameof(UnusedCategoryChoice.Label);
        _unusedCategory.Items.AddRange(new[] { new UnusedCategoryChoice(null, "全部类别"), new("unused_tag", "尚未利用的字段"),
            new("unresolved_tag", "未关联实体的字段"), new("metadata", "元数据原文"), new("unparsed_line", "未解析日志"), new("classified_tag", "初始 / 重复状态"), new("structured_packet", "已结构化的日志") }); _unusedCategory.SelectedIndex = 0;
        _unusedRound.DisplayMember = nameof(UnusedRoundChoice.Label);
        _unusedRound.Items.Add(new UnusedRoundChoice(null, "全部回合")); _unusedRound.SelectedIndex = 0;
        var filters = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 7 };
        foreach (var width in new[] { 110, 95, 130, 155, 145 }) filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, width));
        filters.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 110));
        filters.Controls.Add(_unusedScope, 0, 0); filters.Controls.Add(_unusedRound, 1, 0);
        filters.Controls.Add(_unusedMode, 2, 0); filters.Controls.Add(_unusedDomain, 3, 0); filters.Controls.Add(_unusedCategory, 4, 0);
        filters.Controls.Add(_unusedSearch, 5, 0); filters.Controls.Add(_unusedFollow, 6, 0);
        var information = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2 };
        information.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); information.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 100));
        information.Controls.Add(_unusedInfo, 0, 0); information.Controls.Add(_unusedCopy, 1, 0);
        var split = new SplitContainer { Dock = DockStyle.Fill, Orientation = Orientation.Horizontal, SplitterDistance = 290 };
        split.SizeChanged += (_, _) => { if (split.Height > 300) split.SplitterDistance = (int)(split.Height * .62); };
        split.Panel1.Controls.Add(_unusedGrid); split.Panel2.Controls.Add(_unusedDetail);
        var panel = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 3 };
        panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 32)); panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 32)); panel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        panel.Controls.Add(filters, 0, 0); panel.Controls.Add(information, 0, 1); panel.Controls.Add(split, 0, 2);
        _unusedGrid.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.None;
        _unusedGrid.MultiSelect = false;
        foreach (var combo in new[] { _unusedScope, _unusedRound, _unusedCategory, _unusedDomain, _unusedMode })
            combo.SelectedIndexChanged += (_, _) => { if (!_settingUnused) RenderUnusedLogs(_unusedStatus, true); };
        _unusedDomain.SelectedIndexChanged += (_, _) =>
        {
            if (!_settingUnused && (_unusedDomain.SelectedItem as UnusedCategoryChoice)?.Key == "unparsed" && _unusedMode.SelectedIndex == 1)
                _unusedMode.SelectedIndex = 0;
        };
        _unusedCategory.SelectedIndexChanged += (_, _) =>
        {
            if (!_settingUnused && (_unusedCategory.SelectedItem as UnusedCategoryChoice)?.Key == "unparsed_line" && _unusedMode.SelectedIndex == 1)
                _unusedMode.SelectedIndex = 0;
        };
        _unusedSearch.TextChanged += (_, _) => { if (!_settingUnused) RenderUnusedLogs(_unusedStatus, true); };
        _unusedFollow.CheckedChanged += (_, _) => { if (!_settingUnused) RenderUnusedRows(); };
        _unusedGrid.CurrentCellChanged += (_, _) =>
        {
            if (_settingUnused) return;
            if (_unusedGrid.CurrentRow?.Index > 0)
            {
                _settingUnused = true;
                try { _unusedFollow.Checked = false; } finally { _settingUnused = false; }
            }
            RenderUnusedDetail();
        };
        _unusedCopy.Click += (_, _) =>
        {
            if (SelectedUnusedEvent() is { } selected)
                TryAction(() => Clipboard.SetText(LogEntry(selected).RawText));
        };
        _tabs.SelectedIndexChanged += (_, _) =>
        {
            if (_tabs.SelectedTab?.Text == "未利用日志") RenderUnusedLogs(_unusedStatus, true);
        };
        return panel;
    }

    private void RenderUnusedLogs(CollectorStatus? status, bool force = false)
    {
        _unusedStatus = status;
        if (!force && _tabs.SelectedTab?.Text != "未利用日志") return;
        var sequence = Math.Max(_sink?.UnusedLogHistorySequence ?? 0, _sink?.PacketHistorySequence ?? 0);
        if (!force && sequence == _unusedRenderedSequence && status?.SessionId == _unusedRenderedSession) return;
        _unusedRenderedSequence = sequence; _unusedRenderedSession = status?.SessionId;
        _unusedEvents = (_sink?.UnusedLogHistory() ?? []).Concat(_sink?.PacketHistory() ?? []).ToArray();
        var scope = _unusedEvents.Where(e => _unusedScope.SelectedIndex == 1 || e.SessionId == status?.SessionId).ToArray();
        var selectedRound = (_unusedRound.SelectedItem as UnusedRoundChoice)?.Round;
        var choices = new[] { new UnusedRoundChoice(null, "全部回合") }.Concat(scope.Where(e => e.GameRound is > 0)
            .Select(e => e.GameRound!.Value).Distinct().OrderDescending().Select(round => new UnusedRoundChoice(round, $"第 {round} 回合"))).ToArray();
        _settingUnused = true;
        try
        {
            _unusedRound.DataSource = choices;
            _unusedRound.SelectedItem = choices.FirstOrDefault(c => c.Round == selectedRound) ?? choices[0];
        }
        finally { _settingUnused = false; }
        RenderUnusedRows();
    }

    private static bool UnusedMatches(UnusedLogEntry entry, string search) => search.Length == 0
        || string.Join(" ", LogFieldCatalog.CategoryLabel(LogFieldCatalog.Describe(entry).Category), LogFieldCatalog.Describe(entry).Label,
            entry.Category, UnusedCategoryText(entry.Category), UnusedReasonText(entry.Reason), entry.Operation, entry.EntityId, entry.PlayerId, entry.Name,
            entry.CardId, entry.Tag, entry.Value, entry.PreviousValue, entry.RawText, entry.Reason)
            .Contains(search, StringComparison.OrdinalIgnoreCase);

    private static string UnusedCategoryText(string category) => category switch
    {
        "unused_tag" => "尚未利用的字段", "unresolved_tag" => "未关联实体的字段", "metadata" => "未解读的元数据",
        "unparsed_line" => "未解析日志", "structured_packet" => "已结构化", "classified_tag" => "初始 / 重复状态", _ => category
    };
    private static string UnusedReasonText(string reason) => reason switch
    {
        "stored_in_entity_replay_without_feature_interpretation" => "已保存原始字段，尚未用于功能展示",
        "entity_reference_not_resolved" => "暂时无法确认此字段所属的实体",
        "metadata_retained_without_feature_interpretation" => "已保留元数据，尚未解读其功能",
        "entity_definition_context_missing" => "缺少实体定义上下文，暂时无法关联字段",
        "no_parser_for_line" => "保留原始日志行", "structured_packet_observation" => "已提取结构化数据",
        "observed_initial_state" => "初始状态", "repeated_state" => "重复状态", "entity_cleanup_state" => "实体清理状态", _ => reason
    };
    private static UnusedLogEntry LogEntry(CollectorEvent e) => e.Data switch
    {
        UnusedLogEntry raw => raw,
        LogPacketObservation packet => new("structured_packet", packet.Operation, null, null, packet.Summary, null,
            null, null, null, string.Join("\r\n", packet.RawLines), "structured_packet_observation", packet.Context),
        _ => throw new InvalidOperationException("Unexpected log observation")
    };
    private static string LogDomain(CollectorEvent e) => e.Data is LogPacketObservation packet ? packet.Category switch
    {
        "combat_effect" => "effect_metadata", "entity_transition" => "entity_link", "animation_timing" or "history_presentation" => "cosmetic",
        "action_candidates" => "options", "client_queue" => "client_runtime", _ => packet.Category
    } : LogFieldCatalog.Describe(LogEntry(e)).Category;

    private void RenderUnusedRows()
    {
        var selectedKey = (_unusedGrid.CurrentRow?.DataBoundItem as UnusedRow)?.Key;
        var oldFirst = _unusedGrid.FirstDisplayedScrollingRowIndex;
        var oldSelectedIndex = _unusedGrid.CurrentRow?.Index ?? 0;
        var round = (_unusedRound.SelectedItem as UnusedRoundChoice)?.Round;
        var category = (_unusedCategory.SelectedItem as UnusedCategoryChoice)?.Key;
        var domain = (_unusedDomain.SelectedItem as UnusedCategoryChoice)?.Key;
        var mode = _unusedMode.SelectedIndex;
        var search = _unusedSearch.Text.Trim();
        var filtered = _unusedEvents.Where(e => (_unusedScope.SelectedIndex == 1 || e.SessionId == _unusedStatus?.SessionId)
            && (round == null || e.GameRound == round) && (mode == 2 || mode == 0 && e.Data is UnusedLogEntry || mode == 1 && e.Data is LogPacketObservation)
            && (domain == null || (domain == "unparsed" ? LogEntry(e).Category == "unparsed_line" : LogDomain(e) == domain))
            && (category == null || LogEntry(e).Category == category) && UnusedMatches(LogEntry(e), search)).OrderByDescending(e => e.Sequence).ToArray();
        var rows = filtered.Select(e =>
        {
            var item = LogEntry(e); var description = LogFieldCatalog.Describe(item);
            return new UnusedRow(e.Sequence, e.LogTime ?? e.ObservedAt.ToLocalTime().ToString("HH:mm:ss"), e.GameRound,
                LogFieldCatalog.CategoryLabel(LogDomain(e)), description.Label, e.Data is LogPacketObservation packet ? packet.Summary : LogObservationPresenter.Summary(item),
                UnusedCategoryText(item.Category), item.EntityId, LogObservationPresenter.EntryName(item), item.Tag ?? "", LogFieldCatalog.FormatValue(item.Tag ?? "", item.Value), item.PreviousValue ?? "",
                item.Operation, item.PlayerId, item.CardId ?? "", PhaseText(e.Phase), e.SessionId ?? "未确认", UnusedReasonText(item.Reason), e.EventId);
        }).ToArray();
        _settingUnused = true;
        try
        {
            _unusedGrid.DataSource = rows;
            if (!_unusedWidthsSet && _unusedGrid.Columns.Count > 0)
            {
                foreach (DataGridViewColumn column in _unusedGrid.Columns)
                    column.Width = column.DataPropertyName switch
                    {
                        "序号" => 70, "时间" => 115, "对局" => 150, "回合" or "阶段" or "实体" or "玩家" => 60,
                        "功能分类" => 145, "字段说明" => 170, "摘要" => 350, "类别" => 140, "操作" => 120, "名称" => 130, "卡牌" => 150, "字段" => 190,
                        "原值" or "当前值" => 90, "未利用原因" => 300, _ => 100
                    };
                _unusedWidthsSet = true;
            }
            var selected = !_unusedFollow.Checked && selectedKey != null
                ? _unusedGrid.Rows.Cast<DataGridViewRow>().FirstOrDefault(r => r.DataBoundItem is UnusedRow item && item.Key == selectedKey) : null;
            selected ??= _unusedGrid.Rows.Cast<DataGridViewRow>().FirstOrDefault();
            if (selected != null)
            {
                _unusedGrid.CurrentCell = selected.Cells[0];
                var first = _unusedFollow.Checked ? 0 : Math.Max(0, selected.Index - Math.Max(0, oldSelectedIndex - oldFirst));
                if (first < _unusedGrid.Rows.Count) _unusedGrid.FirstDisplayedScrollingRowIndex = first;
            }
        }
        finally { _settingUnused = false; }
        _unusedInfo.Text = $"显示 {rows.Length} 条 · 原始 / 结构化各缓存最近 5000 条 · 本次累计原始 {_sink?.UnusedLogTotal ?? 0} / 结构化 {_sink?.PacketTotal ?? 0} 条";
        RenderUnusedDetail();
    }

    private CollectorEvent? SelectedUnusedEvent() => _unusedGrid.CurrentRow?.DataBoundItem is UnusedRow row
        ? _unusedEvents.FirstOrDefault(e => e.EventId == row.Key) : null;
    private void RenderUnusedDetail()
    {
        if (SelectedUnusedEvent() is not { } observation)
        { _unusedDetail.Text = "等待未利用日志；此处保留客户端已记录但尚未用于业务视图的条目。"; _unusedCopy.Enabled = false; return; }
        _unusedCopy.Enabled = true;
        var entry = LogEntry(observation);
        var detail = new StringBuilder();
        detail.AppendLine($"功能分类：{LogFieldCatalog.CategoryLabel(LogDomain(observation))} · {LogFieldCatalog.Describe(entry).Label}");
        detail.AppendLine(observation.Data is LogPacketObservation packet ? packet.Summary : LogObservationPresenter.Summary(entry));
        detail.AppendLine($"序号 {observation.Sequence} · 对局 {observation.SessionId ?? "未确认"} · 回合 {observation.GameRound?.ToString() ?? "未知"} · {PhaseText(observation.Phase)}");
        detail.AppendLine($"类别 {UnusedCategoryText(entry.Category)} ({entry.Category}) · 操作 {entry.Operation} · 实体 {entry.EntityId?.ToString() ?? "未知"} · 玩家 {entry.PlayerId?.ToString() ?? "未知"}");
        if (entry.Tag is { } tag) detail.AppendLine($"卡牌 {LogObservationPresenter.EntryName(entry)} ({entry.CardId ?? "未记录"}) · 字段 {tag} · {LogObservationPresenter.Transition(tag, entry.PreviousValue, entry.Value)}");
        detail.AppendLine("处理状态：" + UnusedReasonText(entry.Reason) + $" ({entry.Reason})");
        detail.AppendLine($"日志来源：{observation.SourceId}\r\n文件偏移：{observation.Offset} · {(observation.Historical ? "历史补读" : "实时记录")}");
        detail.AppendLine("上下文：");
        foreach (var context in entry.Context ?? [])
            detail.AppendLine($"  深度 {context.Depth} · {context.BlockType} · {context.ActorName ?? context.ActorCardId ?? context.ActorEntityId?.ToString() ?? "未知来源"} → {context.TargetEntityId?.ToString() ?? "未知目标"} · {context.TriggerKeyword ?? "无触发词条"}");
        if (observation.Data is LogPacketObservation structured)
        {
            detail.AppendLine("结构化数据：");
            detail.AppendLine(System.Text.Json.JsonSerializer.Serialize(structured.Details, new System.Text.Json.JsonSerializerOptions(CollectorJson.Options) { WriteIndented = true }));
        }
        detail.AppendLine("原文："); detail.Append(entry.RawText); _unusedDetail.Text = detail.ToString();
    }

    private void ApplyUnusedSmokeArgs()
    {
        RenderUnusedLogs(_engine?.GetStatus(), true);
        if (Argument("--smoke-unused-scope") is "all") _unusedScope.SelectedIndex = 1;
        if (Argument("--smoke-log-mode") is "structured") _unusedMode.SelectedIndex = 1;
        if (Argument("--smoke-log-domain") is { } domain) _unusedDomain.SelectedItem = _unusedDomain.Items.Cast<UnusedCategoryChoice>().FirstOrDefault(c => c.Key == domain) ?? _unusedDomain.SelectedItem;
        if (Argument("--smoke-unused-category") is { } category)
            _unusedCategory.SelectedItem = _unusedCategory.Items.Cast<UnusedCategoryChoice>().FirstOrDefault(c => c.Key == category) ?? _unusedCategory.SelectedItem;
        if (Argument("--smoke-unused-search") is { } search) _unusedSearch.Text = search;
        if (int.TryParse(Argument("--smoke-unused-round"), out var round))
            _unusedRound.SelectedItem = _unusedRound.Items.Cast<UnusedRoundChoice>().FirstOrDefault(c => c.Round == round) ?? _unusedRound.SelectedItem;
        if (int.TryParse(Argument("--smoke-unused-index"), out var index) && index >= 0 && index < _unusedGrid.Rows.Count)
            _unusedGrid.CurrentCell = _unusedGrid.Rows[index].Cells[0];
    }

    private object UnusedSmokeState() => new
    {
        rows = _unusedGrid.Rows.Count, loaded = _unusedEvents.Length, total = _sink?.UnusedLogTotal ?? 0,
        structuredTotal = _sink?.PacketTotal ?? 0, mode = _unusedMode.Text, domain = (_unusedDomain.SelectedItem as UnusedCategoryChoice)?.Key,
        scope = _unusedScope.Text, round = _unusedRound.Text, category = (_unusedCategory.SelectedItem as UnusedCategoryChoice)?.Key, categoryLabel = _unusedCategory.Text,
        search = _unusedSearch.Text, followLatest = _unusedFollow.Checked, detail = _unusedDetail.Text,
        selected = SelectedUnusedEvent(), entries = _unusedGrid.Rows.Cast<DataGridViewRow>().Select(row => row.DataBoundItem).ToArray()
    };
}
