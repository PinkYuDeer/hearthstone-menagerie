using System.Text;
using Zoo.Collector.Core;

namespace Zoo.Collector.Windows;

internal sealed partial class MainForm
{
    private readonly ComboBox _battleRound = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly ComboBox _battlePhase = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly DataGridView _battleTimeline = NewGrid();
    private readonly Label _battleOverview = new() { Dock = DockStyle.Fill, AutoSize = true };
    private readonly TextBox _battleDetail = new() { Dock = DockStyle.Fill, ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Vertical };
    private readonly DataGridView _battleFinalStates = NewGrid();
    private readonly Label _battleFinalInfo = new() { Dock = DockStyle.Fill, AutoSize = true };
    private readonly ComboBox _traceRound = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly CheckedListBox _traceCategory = new() { Dock = DockStyle.Fill, CheckOnClick = true, IntegralHeight = false, MultiColumn = false, MinimumSize = new Size(220, 64) };
    private readonly CheckedListBox _traceOperation = new() { Dock = DockStyle.Fill, CheckOnClick = true, IntegralHeight = false, MultiColumn = true, ColumnWidth = 132, MinimumSize = new Size(420, 64) };
    private readonly DataGridView _traceTimeline = NewGrid();
    private readonly DataGridView _traceContents = NewGrid();
    private readonly TextBox _traceDetail = new() { Dock = DockStyle.Fill, ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Vertical };
    private readonly Label _traceOverview = new() { Dock = DockStyle.Fill, AutoSize = true };
    private readonly ComboBox _traceZone = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly ComboBox _traceMoment = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly CheckBox _traceFollowLatest = new() { Text = "跟随最新记录", Checked = true, AutoSize = true, Dock = DockStyle.Fill };
    private string? _traceSelectionKey;
    private readonly HashSet<int> _expandedCombatRounds = [];
    private CollectorStatus? _viewStatus;
    private CollectorEvent[] _viewEvents = [];
    private bool _settingTimeline;
    private string _traceDescription = "";
    private sealed record RoundChoice(int? Round, string Label);
    private sealed record TraceCategoryChoice(string? Key, string Label);
    private sealed record TraceOperationChoice(string? Key, string Label);
    private sealed record BattleRow(long 序号, string 时间, int? 回合, string 阶段, string 玩家,
        string 事件, string 来源, string 生命, string 护甲, string 最大生命, string 结果);
    private sealed record ProcessRow(long 记录序号, int 步骤, string 事件, string 阵营, string 随从, string 过程);
    private sealed record ObservationFieldRow(string 字段, string 说明, string 原值, string 当前值);
    private sealed record TraceRow(long 序号, string 时间, int? 回合, string 阶段, string 操作, string 卡牌, string 目标, string 内容,
        [property: System.ComponentModel.Browsable(false)] bool 战斗汇总 = false,
        [property: System.ComponentModel.Browsable(false)] string? StableKey = null)
    {
        [System.ComponentModel.Browsable(false)] public string Key => StableKey ?? (战斗汇总 ? $"combat:{回合}" : $"event:{序号}");
    }

    private Control BuildBattleView()
    {
        var filters = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2 };
        filters.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        filters.Controls.Add(_battleRound, 0, 0); filters.Controls.Add(_battlePhase, 1, 0);
        _battlePhase.Items.AddRange(["全部阶段", "招募阶段", "战斗阶段"]); _battlePhase.SelectedIndex = 0;
        var split = new SplitContainer { Dock = DockStyle.Fill, Orientation = Orientation.Horizontal, SplitterDistance = 190 };
        split.SizeChanged += (_, _) => { if (split.Height > 300) split.SplitterDistance = (int)(split.Height * 0.48); };
        var lastState = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 3 };
        lastState.RowStyles.Add(new RowStyle(SizeType.Absolute, 24));
        lastState.RowStyles.Add(new RowStyle(SizeType.Percent, 65)); lastState.RowStyles.Add(new RowStyle(SizeType.Percent, 35));
        lastState.Controls.Add(_battleFinalInfo, 0, 0); lastState.Controls.Add(_battleFinalStates, 0, 1); lastState.Controls.Add(_battleDetail, 0, 2);
        split.Panel1.Controls.Add(_battleTimeline); split.Panel2.Controls.Add(lastState);
        var panel = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 3 };
        panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 32)); panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 48));
        panel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        panel.Controls.Add(filters, 0, 0); panel.Controls.Add(_battleOverview, 0, 1); panel.Controls.Add(split, 0, 2);
        return panel;
    }

    private Control BuildRecruitmentView()
    {
        var detail = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 };
        detail.RowStyles.Add(new RowStyle(SizeType.Absolute, 28)); detail.RowStyles.Add(new RowStyle(SizeType.Absolute, 140)); detail.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        _traceZone.Items.AddRange(["商店", "己方阵容", "手牌", "全部区域", "对手阵容", "候选项", "碰撞 / 效果过程"]); _traceZone.SelectedIndex = 0;
        _traceMoment.Items.AddRange(["操作之后", "操作之前", "前后对照"]); _traceMoment.SelectedIndex = 0;
        var detailFilters = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2 };
        detailFilters.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50)); detailFilters.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        detailFilters.Controls.Add(_traceZone, 0, 0); detailFilters.Controls.Add(_traceMoment, 1, 0);
        detail.Controls.Add(detailFilters, 0, 0); detail.Controls.Add(_traceDetail, 0, 1); detail.Controls.Add(_traceContents, 0, 2);
        var split = new SplitContainer { Dock = DockStyle.Fill, Orientation = Orientation.Horizontal, SplitterDistance = 155 };
        split.SizeChanged += (_, _) => { if (split.Height > 200) split.SplitterDistance = (int)(split.Height * 0.38); };
        split.Panel1.Controls.Add(_traceTimeline); split.Panel2.Controls.Add(detail);
        var panel = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 3 };
        panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 136)); panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 34));
        panel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        var filters = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 3, RowCount = 2 };
        filters.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 140));
        filters.ColumnStyles.Insert(1, new ColumnStyle(SizeType.Absolute, 220));
        filters.RowStyles.Add(new RowStyle(SizeType.Absolute, 64));
        filters.RowStyles.Add(new RowStyle(SizeType.Absolute, 64));
        _traceCategory.DisplayMember = nameof(TraceCategoryChoice.Label);
        _traceCategory.Items.AddRange(new TraceCategoryChoice[] { new(null, "全部"), new("recruitment_process", "招募"), new("combat_process", "战斗阶段") });
        _traceCategory.SetItemChecked(0, true);
        filters.Controls.Add(_traceRound, 0, 0); filters.Controls.Add(_traceCategory, 1, 0); filters.Controls.Add(_traceFollowLatest, 2, 0);
        _traceOperation.DisplayMember = nameof(TraceOperationChoice.Label);
        _traceOperation.Items.Add(new TraceOperationChoice(null, "全部类型"));
        _traceOperation.SetItemChecked(0, true);
        filters.Controls.Add(_traceOperation, 0, 1);
        filters.SetColumnSpan(_traceOperation, 3);
        panel.Controls.Add(filters, 0, 0); panel.Controls.Add(_traceOverview, 0, 1); panel.Controls.Add(split, 0, 2);
        return panel;
    }

    private void WireTimelineViews()
    {
        _battleRound.SelectedIndexChanged += (_, _) => { if (!_settingTimeline) RenderBattleTimeline(); };
        _battlePhase.SelectedIndexChanged += (_, _) => { if (!_settingTimeline) RenderBattleTimeline(); };
        _traceRound.SelectedIndexChanged += (_, _) => { if (!_settingTimeline) RenderTraceTimeline(); };
        _traceCategory.ItemCheck += (_, check) =>
        {
            if (_settingTimeline) return;
            BeginInvoke(() =>
            {
                if (check.Index >= 0 && check.Index < _traceCategory.Items.Count)
                {
                    var changed = (TraceCategoryChoice)_traceCategory.Items[check.Index];
                    _settingTimeline = true;
                    try
                    {
                        if (changed.Key is null && check.NewValue == CheckState.Checked)
                            for (var i = 1; i < _traceCategory.Items.Count; i++) _traceCategory.SetItemChecked(i, false);
                        else if (changed.Key is not null && check.NewValue == CheckState.Checked && _traceCategory.GetItemChecked(0))
                            _traceCategory.SetItemChecked(0, false);
                    }
                    finally { _settingTimeline = false; }
                }
                RenderTraceTimeline();
            });
        };
        _traceOperation.ItemCheck += (_, check) =>
        {
            if (_settingTimeline) return;
            BeginInvoke(() =>
            {
                if (check.Index >= 0 && check.Index < _traceOperation.Items.Count)
                {
                    var changed = (TraceOperationChoice)_traceOperation.Items[check.Index];
                    _settingTimeline = true;
                    try
                    {
                        if (changed.Key is null && check.NewValue == CheckState.Checked)
                            for (var i = 1; i < _traceOperation.Items.Count; i++) _traceOperation.SetItemChecked(i, false);
                        else if (changed.Key is not null && check.NewValue == CheckState.Checked && _traceOperation.GetItemChecked(0))
                            _traceOperation.SetItemChecked(0, false);
                    }
                    finally { _settingTimeline = false; }
                }
                RenderTraceTimeline();
            });
        };
        _battleTimeline.CurrentCellChanged += (_, _) => { if (!_settingTimeline) RenderBattleDetail(); };
        _traceTimeline.CurrentCellChanged += (_, _) =>
        {
            if (_settingTimeline) return;
            if (_traceTimeline.CurrentRow?.Index > 0)
            {
                // Changing this checkbox must not rebind the grid from inside its
                // CurrentCellChanged callback (WinForms rejects that reentrancy).
                _settingTimeline = true;
                try { _traceFollowLatest.Checked = false; }
                finally { _settingTimeline = false; }
            }
            RenderTraceDetail();
        };
        _traceZone.SelectedIndexChanged += (_, _) => { if (!_settingTimeline) RenderTraceDetail(); };
        _traceMoment.SelectedIndexChanged += (_, _) => { if (!_settingTimeline) RenderTraceDetail(); };
        _traceFollowLatest.CheckedChanged += (_, _) => { if (!_settingTimeline) RenderTraceTimeline(); };
        _traceTimeline.CellClick += (_, click) =>
        {
            if (click.RowIndex < 0 || _traceTimeline.Rows[click.RowIndex].DataBoundItem is not TraceRow { 战斗汇总: true, 回合: int round }) return;
            ToggleCombatRound(round);
        };
        _traceContents.CellClick += (_, _) =>
        {
            if (_traceContents.CurrentRow?.DataBoundItem is BoardGridRow card)
            {
                _traceDetail.Text = _traceDescription + $"\r\n随从 / 候选：{card.名称}；当前词条：{(card.词条.Length == 0 ? "无已知特殊词条" : card.词条)}\r\n来源：{card.来源}\r\n黑暗之赐：{card.黑暗之赐}；效果说明：{card.赐福效果}";
                _traceDetail.SelectionStart = _traceDescription.Length;
                _traceDetail.ScrollToCaret();
            }
            else if (_traceContents.CurrentRow?.DataBoundItem is ProcessRow process)
                SetTraceText($"记录 {process.记录序号} · 步骤 {process.步骤} · {process.事件}\r\n{process.阵营} · {process.随从}\r\n{process.过程}");
        };
        _traceTimeline.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells;
        _traceTimeline.DefaultCellStyle.WrapMode = DataGridViewTriState.True;
        _battleTimeline.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells;
        _battleTimeline.DefaultCellStyle.WrapMode = DataGridViewTriState.True;
    }

    private void ToggleCombatRound(int round)
    {
        if (!_expandedCombatRounds.Add(round)) _expandedCombatRounds.Remove(round);
        RenderTraceTimeline();
    }

    private void RefreshTimelineViews(CollectorStatus status)
    {
        var newSession = _viewStatus?.SessionId != status.SessionId;
        if (newSession)
        {
            _expandedCombatRounds.Clear(); _traceSelectionKey = null;
            _settingTimeline = true;
            try { _traceFollowLatest.Checked = true; _traceOperation.Items.Clear(); _traceOperation.Items.Add(new TraceOperationChoice(null, "全部类型")); _traceOperation.SetItemChecked(0, true); }
            finally { _settingTimeline = false; }
        }
        _viewStatus = status;
        _viewEvents = (_sink?.ViewHistory() ?? []).Where(e => e.SessionId == status.SessionId).ToArray();
        var rounds = _viewEvents.Where(e => e.GameRound is > 0).Select(e => e.GameRound!.Value).Distinct().OrderDescending();
        var choices = new[] { new RoundChoice(null, $"跟随当前回合（第 {status.Round} 回合）") }
            .Concat(rounds.Select(round => new RoundChoice(round, $"第 {round} 回合"))).ToList();
        _settingTimeline = true;
        try
        {
            foreach (var combo in new[] { _battleRound, _traceRound })
            {
                var selected = newSession ? null : (combo.SelectedItem as RoundChoice)?.Round;
                combo.DataSource = choices.ToList(); combo.DisplayMember = nameof(RoundChoice.Label);
                combo.SelectedItem = ((List<RoundChoice>)combo.DataSource).FirstOrDefault(c => c.Round == selected);
            }
        }
        finally { _settingTimeline = false; }
        RenderBattleTimeline(); RenderTraceTimeline();
    }

    private int? SelectedRound(ComboBox combo) => (combo.SelectedItem as RoundChoice)?.Round ?? _viewStatus?.Round;
    private void SetTraceCategoryForSmoke(string key)
    {
        _settingTimeline = true;
        try
        {
            for (var i = 0; i < _traceCategory.Items.Count; i++)
            {
                var item = (TraceCategoryChoice)_traceCategory.Items[i];
                var checkedState = key is "all" or "全部" ? item.Key is null : item.Key == key;
                _traceCategory.SetItemChecked(i, checkedState);
            }
        }
        finally { _settingTimeline = false; }
        RenderTraceTimeline();
    }
    private void SetTraceOperationForSmoke(string key)
    {
        _settingTimeline = true;
        try
        {
            for (var i = 0; i < _traceOperation.Items.Count; i++)
            {
                var item = (TraceOperationChoice)_traceOperation.Items[i];
                var checkedState = key is "all" or "全部" ? item.Key is null : item.Key == key;
                _traceOperation.SetItemChecked(i, checkedState);
            }
        }
        finally { _settingTimeline = false; }
        RenderTraceTimeline();
    }
    private string PlayerLabel(int? id, string? name = null) => id is null ? "未知玩家" :
        $"{id} · {name ?? _viewStatus?.Players.FirstOrDefault(p => p.PlayerId == id)?.Name ?? "名称待读取"}";
    private static string Transition(int? before, int? after) => (before, after) switch
    {
        ({ } a, { } b) => a == b ? b.ToString() : $"{a} → {b}",
        (null, { } b) => b.ToString(),
        ({ } a, null) => $"{a} → 未记录",
        _ => "未记录"
    };
    private static string OutcomeText(string outcome) => outcome switch { "win" => "胜利", "loss" => "失败", "tie" => "平局", _ => "结果待确认" };
    private CollectorEvent? SelectedEvent(DataGridView grid) => grid.CurrentRow?.DataBoundItem switch
    {
        BattleRow row => _viewEvents.FirstOrDefault(e => e.Sequence == row.序号),
        TraceRow row => _viewEvents.FirstOrDefault(e => e.Sequence == row.序号), _ => null
    };

    private void BindRows<T>(DataGridView grid, IReadOnlyList<T> rows, Func<T, string> key, bool followNewest = false)
    {
        var selected = grid.CurrentRow?.DataBoundItem is T previous ? key(previous) : null;
        _settingTimeline = true;
        try
        {
            grid.DataSource = rows.ToList();
            var row = followNewest ? grid.Rows.Cast<DataGridViewRow>().FirstOrDefault()
                : grid.Rows.Cast<DataGridViewRow>().FirstOrDefault(r => r.DataBoundItem is T item && key(item) == selected);
            if (row is not null && row.Cells.Count > 0) grid.CurrentCell = row.Cells[0];
            if (followNewest && grid.Rows.Count > 0) grid.FirstDisplayedScrollingRowIndex = 0;
        }
        finally { _settingTimeline = false; }
    }

    private void RenderBattleTimeline()
    {
        var round = SelectedRound(_battleRound);
        var stage = _battlePhase.SelectedIndex switch { 1 => "recruit", 2 => "combat", _ => null };
        var events = _viewEvents.Where(e => e.GameRound == round && (stage is null || e.Phase == stage)).ToArray();
        var rows = new List<BattleRow>();
        foreach (var e in events)
        {
            var time = e.LogTime ?? e.ObservedAt.ToLocalTime().ToString("HH:mm:ss");
            if (e.Data is PlayerStateChange c)
            {
                // Identity/rank-only updates belong to player records, not damage.
                if (c.Before?.Health == c.After.Health && c.Before?.Armor == c.After.Armor && c.Before?.MaxHealth == c.After.MaxHealth) continue;
                var operation = c.Before is null ? "首次状态" :
                    c.Before.Armor is int armor && c.After.Armor > armor ? "叠甲" :
                    c.Before.MaxHealth is int max && c.After.MaxHealth > max ? "提高生命上限" :
                    c.Before.Health is int hp && c.After.Health > hp ? "生命增加" :
                    c.Before.Health is int prev && c.After.Health < prev ? "生命减少" :
                    c.Before.Armor is int oldArmor && c.After.Armor < oldArmor ? "护甲减少" : "状态补全";
                rows.Add(new(e.Sequence, time, e.GameRound, PhaseText(e.Phase), PlayerLabel(c.PlayerId, c.After.Name),
                    operation, PlayerSourceText(c.Source), Transition(c.Before?.Health, c.After.Health), Transition(c.Before?.Armor, c.After.Armor),
                    Transition(c.Before?.MaxHealth, c.After.MaxHealth), ""));
            }
            else if (e.Data is CombatSummary combat)
                rows.Add(new(e.Sequence, time, e.GameRound, "战斗", $"{PlayerLabel(combat.LocalPlayerId)} 对 {PlayerLabel(combat.OpponentPlayerId)}",
                    "战斗结算", CombatSourceText(combat, e.Sequence), $"掉血 {combat.HealthLost?.ToString() ?? "未记录"}", $"掉甲 {combat.ArmorLost?.ToString() ?? "未记录"}", "", OutcomeText(combat.Outcome)));
        }
        BindRows(_battleTimeline, rows, row => row.序号.ToString());
        if (_battleTimeline.Columns[nameof(BattleRow.玩家)] is { } playerColumn) playerColumn.FillWeight = 240;
        var recruit = _viewEvents.Where(e => e.GameRound == round && e.Phase == "recruit").Select(e => e.Data).OfType<PlayerStateChange>().ToArray();
        var gained = recruit.Where(c => c.Before?.Armor is int old && c.After.Armor > old).ToArray();
        var recruitObserved = _viewEvents.Any(e => e.GameRound == round && e.Phase == "recruit");
        var result = _viewEvents.Where(e => e.GameRound == round).Select(e => e.Data).OfType<CombatSummary>().LastOrDefault();
        _battleOverview.Text = $"第 {round} 回合 · 招募叠甲：{(gained.Length > 0 ? string.Join("；", gained.Select(c => PlayerLabel(c.PlayerId) + " " + Transition(c.Before?.Armor, c.After.Armor))) : recruitObserved ? "未观察到增加" : "招募记录缺失")}\r\n战斗：{(result is null ? "等待结算" : OutcomeText(result.Outcome))} · 逐次招募 / 战斗变化如下。";
        var lastFrame = events.LastOrDefault(e => e.Data is PlayerStateFrame);
        var finalPlayers = (lastFrame?.Data as PlayerStateFrame)?.Players ?? [];
        _battleFinalInfo.Text = $"第 {round} 回合最后观测状态 · {(lastFrame is null ? "等待状态" : PhaseText(lastFrame.Phase) + " · " + lastFrame.LogTime)}";
        _battleFinalStates.DataSource = finalPlayers.Select(p => new
        {
            玩家 = PlayerLabel(p.PlayerId, p.Name), 英雄 = CardNameCatalog.Resolve(p.HeroCardId) ?? p.HeroCardId,
            生命 = p.Health, 护甲 = p.Armor, 最大生命 = p.MaxHealth, 已受伤害 = p.Damage, 星级 = p.TavernTier, 名次 = p.Placement
        }).ToArray();
        RenderBattleDetail();
    }

    private static string PlayerSourceText(PlayerStateSource? source) => source is null ? "" :
        $"{(source.Kind == "hero_attack" ? "战斗伤害 · " : "关联效果 · ")}{source.ActorName ?? CardNameCatalog.Resolve(source.ActorCardId) ?? (source.ActorEntityId is int actor ? $"实体 {actor}" : "来源未确认")}{(source.TargetName is { } target ? " → " + target : "")}";
    private string CombatSourceText(CombatSummary combat, long sequence)
    {
        if (combat.Source is not null) return PlayerSourceText(combat.Source);
        if (combat.AttackerEntityId is not > 0 || combat.DefenderEntityId is not > 0) return "";
        var prior = _viewEvents.Where(e => e.GameRound == combat.Round && e.Sequence <= sequence).ToArray();
        var trace = prior.Select(e => e.Data).OfType<CombatTrace>()
            .LastOrDefault(t => t.ActorEntityId == combat.AttackerEntityId && t.TargetEntityId == combat.DefenderEntityId);
        if (trace is not null) return $"{trace.ActorName ?? CardNameCatalog.Resolve(trace.ActorCardId)} → {trace.TargetName ?? CardNameCatalog.Resolve(trace.TargetCardId)}";
        var source = prior.Select(e => e.Data).OfType<PlayerStateChange>().Select(c => c.Source)
            .LastOrDefault(s => s?.ActorEntityId == combat.AttackerEntityId && s?.TargetEntityId == combat.DefenderEntityId);
        return source is null ? $"英雄 {combat.AttackerEntityId} → 英雄 {combat.DefenderEntityId}" : PlayerSourceText(source);
    }

    private void RenderBattleDetail()
    {
        var e = SelectedEvent(_battleTimeline);
        _battleDetail.Text = e?.Data switch
        {
            PlayerStateChange c => $"第 {e.GameRound} 回合 · {PhaseText(e.Phase)} · {PlayerLabel(c.PlayerId, c.After.Name)}\r\n生命 {Transition(c.Before?.Health, c.After.Health)}；最大生命 {Transition(c.Before?.MaxHealth, c.After.MaxHealth)}；已受伤害 {Transition(c.Before?.Damage, c.After.Damage)}；护甲 {Transition(c.Before?.Armor, c.After.Armor)}{(c.Source is null ? "" : $"\r\n来源：{PlayerSourceText(c.Source)} · {c.Source.Kind} · {c.Source.Evidence}")}",
            CombatSummary c => $"第 {c.Round} 回合 · {PlayerLabel(c.LocalPlayerId)} 对 {PlayerLabel(c.OpponentPlayerId)} · {OutcomeText(c.Outcome)}\r\n伤害来源：{CombatSourceText(c, e.Sequence)}；攻击值 {c.AttackValue}；实际伤害 {c.DamageApplied}\r\n掉血 {c.HealthLost}；掉甲 {c.ArmorLost}；致死 {c.Lethal}；质量 {c.Quality}",
            _ => "选择一条状态变化或战斗结算查看详情。"
        };
    }

    private static string TraceActionText(string action) => action switch
    {
        "cast_spell" => "施放法术", "play_minion" => "使用随从", "spell_effect" => "法术效果",
        "use_hero_power" => "使用英雄技能", "recruitment_effect" => "招募效果",
        "trinket_trigger" => "饰品触发", "trinket_gain_card" => "饰品给予卡牌",
        "refresh_shop_effect" => "效果刷新商店",
        "dark_gift_applied" => "获得黑暗之赐", "dark_gift_revealed" => "赐福说明补全", "open_dark_gift" => "打开黑暗之赐",
        "freeze_shop" or "freeze" => "冻结商店", "unfreeze_shop" or "unfreeze" => "解冻商店",
        "board_position_change" => "己方位置变化", "shop_position_change" => "商店位置变化",
        "observed_position_change" => "位置变化", "state_change" => "招募状态更新",
        _ => ActionText(action)
    };

    private static string CombatActionText(string action) => action switch
    {
        "attack" => "碰撞", "trinket_trigger" => "饰品触发", _ => "战斗效果"
    };

    private static TraceOperationChoice TraceOperation(CollectorEvent value) => value.Data switch
    {
        RecruitmentTrace trace => new($"recruitment:{trace.Action}", TraceActionText(trace.Action)),
        CombatTrace combat => new($"combat:{combat.Action}", $"战斗 · {CombatActionText(combat.Action)}"),
        SelectionFrame selection => SelectionOperation(selection),
        DarkGiftOpportunity => new("dark_gift:opportunity", "主动黑暗之赐次数"),
        PlayerActivity activity => new($"activity:{activity.Action}", ActivityText(activity.Action)),
        LogObservation observation => new($"log:{observation.Category}", ObservationLabel(observation.Category)),
        RecruitmentStateFrame => new("snapshot:recruitment", "招募快照"),
        _ => new("other", "其他记录")
    };

    private static TraceOperationChoice SelectionOperation(SelectionFrame selection)
    {
        var origin = selection.Origin?.Kind;
        var key = selection.Category == "dark_gift_discover"
            ? $"selection:dark_gift:{origin ?? "unknown"}"
            : $"selection:{selection.Category}:{origin ?? "unknown"}";
        return new(key, SelectionTitle(selection));
    }

    private void RefreshTraceOperations(IReadOnlyList<CollectorEvent> events)
    {
        var previous = _traceOperation.CheckedItems.Cast<TraceOperationChoice>()
            .Where(choice => choice.Key is not null).Select(choice => choice.Key!).ToHashSet(StringComparer.Ordinal);
        var selectedCategories = _traceCategory.CheckedItems.Cast<TraceCategoryChoice>().Select(choice => choice.Key).ToHashSet();
        var showAllCategories = selectedCategories.Contains(null) || selectedCategories.Count == 0;
        var choices = events
            .Where(value => showAllCategories || selectedCategories.Contains(TraceStage(value)))
            .Select(TraceOperation)
            .GroupBy(choice => choice.Key, StringComparer.Ordinal)
            .Select(group => group.First())
            .ToArray();
        var shouldSelectAll = previous.Count == 0 || !choices.Any(choice => choice.Key is not null && previous.Contains(choice.Key));
        _settingTimeline = true;
        try
        {
            _traceOperation.Items.Clear();
            _traceOperation.Items.Add(new TraceOperationChoice(null, "全部类型"));
            foreach (var choice in choices.OrderBy(choice => choice.Label, StringComparer.CurrentCulture))
                _traceOperation.Items.Add(choice);
            if (shouldSelectAll)
                _traceOperation.SetItemChecked(0, true);
            else
            {
                for (var i = 1; i < _traceOperation.Items.Count; i++)
                    _traceOperation.SetItemChecked(i, previous.Contains(((TraceOperationChoice)_traceOperation.Items[i]).Key!));
            }
        }
        finally { _settingTimeline = false; }
    }

    private void RenderTraceTimeline()
    {
        var events = _viewEvents.Where(e => e.GameRound == SelectedRound(_traceRound) && e.Kind is "recruitment_trace" or "recruitment_snapshot" or "combat_trace" or "player_activity" or "log_observation" or "selection_snapshot" or "selection_picked" or "dark_gift_opportunity").OrderByDescending(e => e.Sequence).ToArray();
        RefreshTraceOperations(events);
        var linkedFrames = events.Select(e => e.Data).OfType<RecruitmentTrace>().Select(trace => trace.After).ToArray();
        var battleEvents = events.Where(e => e.Data is CombatTrace).ToArray();
        var choices = events.Where(e => e.Data is SelectionFrame).GroupBy(e => ((SelectionFrame)e.Data).ChoiceId)
            .Select(group => group.First()).ToArray();
        var darkOpenings = ReplayTimelineAssociations.DarkGiftOpenings(events, choices);
        var rows = new List<TraceRow>();
        foreach (var e in events)
        {
            var time = e.LogTime ?? e.ObservedAt.ToLocalTime().ToString("HH:mm:ss");
            if (e.Data is RecruitmentTrace trace)
            {
                if (darkOpenings.Contains(e.Sequence)) continue;
                rows.Add(new(e.Sequence, time, e.GameRound, PhaseText(e.Phase), TraceActionText(trace.Action), trace.Name ?? CardNameCatalog.Resolve(trace.CardId) ?? trace.CardId ?? "", TargetText(trace),
                    $"{(trace.Refresh == null ? "" : RefreshText(trace.Refresh) + " · ")}阵容 {trace.After.Board.Count} / 手牌 {trace.After.Hand.Count} / 商店 {trace.After.Shop.Count} · {trace.Changes.Count} 次属性变化"));
            }
            else if (e.Data is CombatTrace combat)
            {
                if (e == battleEvents.FirstOrDefault())
                {
                    var expanded = e.GameRound is int battleRound && _expandedCombatRounds.Contains(battleRound);
                    rows.Add(new(e.Sequence, time, e.GameRound, "战斗", $"{(expanded ? "▾" : "▸")} 战斗过程", PlayerLabel(combat.Before.LocalPlayerId), PlayerLabel(combat.Before.OpponentPlayerId),
                        $"{battleEvents.Count(b => ((CombatTrace)b.Data).Action == "attack")} 次碰撞 / {battleEvents.Count(b => ((CombatTrace)b.Data).Action != "attack")} 次效果 · 点击{(expanded ? "收起" : "展开")}", true));
                }
                if (e.GameRound is int cr && _expandedCombatRounds.Contains(cr))
                    rows.Add(new(e.Sequence, time, e.GameRound, "战斗", combat.Action == "attack" ? "　↳ 碰撞" : combat.Action == "trinket_trigger" ? "　↳ 饰品触发" : "　↳ 战斗效果", combat.ActorName ?? CardNameCatalog.Resolve(combat.ActorCardId) ?? "", combat.TargetName ?? CardNameCatalog.Resolve(combat.TargetCardId) ?? "", CombatTracePresenter.Summary(combat)));
            }
            else if (e.Data is SelectionFrame selection)
            {
                if (!choices.Contains(e)) continue;
                rows.Add(new(e.Sequence, time, e.GameRound, PhaseText(e.Phase), SelectionTitle(selection),
                    selection.Origin?.SourceName ?? selection.Source?.Name ?? CardNameCatalog.Resolve(selection.Source?.CardId) ?? "", string.Join("、", selection.Selected.Select(card => card.Name ?? CardNameCatalog.Resolve(card.CardId) ?? $"实体 {card.EntityId}")),
                    $"{selection.Candidates.Count} 个候选 / {selection.Selected.Count} 个已选{OpportunityText(selection.Opportunity)}", StableKey: $"choice:{selection.ChoiceId}"));
            }
            else if (e.Data is DarkGiftOpportunity opportunity)
                rows.Add(new(e.Sequence, time, e.GameRound, PhaseText(e.Phase), "主动黑暗之赐次数", PlayerLabel(opportunity.PlayerId), "",
                    $"剩余 {opportunity.Remaining?.ToString() ?? "?"}/3 · 已用 {opportunity.Used?.ToString() ?? "?"}"));
            else if (e.Data is PlayerActivity activity)
                rows.Add(new(e.Sequence, time, e.GameRound, PhaseText(e.Phase), ActivityText(activity.Action), PlayerLabel(activity.PlayerId, activity.Name), "",
                    ActivityDetail(activity)));
            else if (e.Data is LogObservation observation)
                rows.Add(new(e.Sequence, time, e.GameRound, PhaseText(e.Phase), $"{ObservationLabel(observation.Category)} · {ObservationSideText(observation)}",
                    ObservationSubjectText(observation),
                    "", LogObservationDetail(observation)));
            else if (e.Data is RecruitmentStateFrame frame)
            {
                if (linkedFrames.Any(linked => ReferenceEquals(linked, frame))) continue;
                rows.Add(new(e.Sequence, time, e.GameRound, "招募", "招募快照", "", "", $"阵容 {frame.Board.Count} / 手牌 {frame.Hand.Count} / 商店 {frame.Shop.Count}"));
            }
        }
        var selectedCategories = _traceCategory.CheckedItems.Cast<TraceCategoryChoice>().Select(choice => choice.Key).ToHashSet();
        var showAll = selectedCategories.Contains(null) || selectedCategories.Count == 0;
        if (!showAll)
        {
            var allowed = events.Where(e => selectedCategories.Contains(TraceStage(e))).Select(e => e.Sequence).ToHashSet();
            rows = rows.Where(row => allowed.Contains(row.序号)).ToList();
        }
        var selectedOperations = _traceOperation.CheckedItems.Cast<TraceOperationChoice>().Select(choice => choice.Key).ToHashSet();
        var showAllOperations = selectedOperations.Contains(null) || selectedOperations.Count == 0;
        if (!showAllOperations)
        {
            var operationEvents = events.Where(e => selectedOperations.Contains(TraceOperation(e).Key)).ToArray();
            var allowedOperations = operationEvents.Select(e => e.Sequence).ToHashSet();
            var hasSelectedCombatEvent = operationEvents.Any(e => e.Data is CombatTrace);
            rows = rows.Where(row => row.战斗汇总
                ? hasSelectedCombatEvent
                : allowedOperations.Contains(row.序号)).ToList();
        }
        BindRows(_traceTimeline, rows, row => row.Key, _traceFollowLatest.Checked);
        if (_traceTimeline.Columns[nameof(TraceRow.内容)] is { } contentColumn) contentColumn.FillWeight = 260;
        if (_traceTimeline.Columns[nameof(TraceRow.卡牌)] is { } cardColumn) cardColumn.FillWeight = 160;
        if (_traceTimeline.Columns[nameof(TraceRow.目标)] is { } targetColumn) targetColumn.FillWeight = 160;
        _traceOverview.Text = "最新记录在前；大分类和具体操作类型都可多选，选择全部显示全部记录；点击战斗过程展开碰撞详情。查看旧记录暂停跟随，勾选跟随最新可继续实时查看。";
        RenderTraceDetail();
    }

    private void RenderTraceDetail()
    {
        var e = SelectedEvent(_traceTimeline);
        var trace = e?.Data as RecruitmentTrace;
        var combat = e?.Data as CombatTrace;
        var selection = e?.Data as SelectionFrame;
        var isBattleGroup = _traceTimeline.CurrentRow?.DataBoundItem is TraceRow { 战斗汇总: true };
        if (isBattleGroup)
        {
            var battles = _viewEvents.Where(value => value.GameRound == SelectedRound(_traceRound) && value.Data is CombatTrace).OrderBy(value => value.Sequence).ToArray();
            if (battles.FirstOrDefault()?.Data is CombatTrace first && battles.LastOrDefault()?.Data is CombatTrace last)
                combat = last with { Before = first.Before };
        }
        var frame = trace?.After ?? e?.Data as RecruitmentStateFrame;
        var selectedKey = (_traceTimeline.CurrentRow?.DataBoundItem as TraceRow)?.Key;
        if (_traceSelectionKey != selectedKey)
        {
            _traceSelectionKey = selectedKey;
            _settingTimeline = true;
            try
            {
                _traceMoment.SelectedIndex = 0;
                _traceZone.SelectedIndex = selection is not null ? 5 : combat is not null ? 6
                    : trace is { Steps.Count: > 0, Action: "cast_spell" or "play_minion" or "use_hero_power" or "recruitment_effect" or "spell_effect" or "trinket_trigger" } ? 6 : trace?.Action switch
                {
                    "buy_minion" or "buy_spell" => 2,
                    "cast_spell" or "trinket_gain_card" or "trinket_trigger" => TargetZone(trace),
                    "play_minion" or "sell_minion" or "board_position_change" or "dark_gift_applied" or "dark_gift_revealed" => 1,
                    _ => 0
                };
            }
            finally { _settingTimeline = false; }
        }
        var rows = new List<BoardGridRow>();
        void AddState(string label, RecruitmentStateFrame? state)
        {
            if (state is null) return;
            if (_traceZone.SelectedIndex is 1 or 3) rows.AddRange(state.Board.Select(card => BoardRow(label + " · 己方", card)));
            if (_traceZone.SelectedIndex is 2 or 3) rows.AddRange(state.Hand.Select(card => BoardRow(label + " · 手牌", card)));
            if (_traceZone.SelectedIndex is 0 or 3) rows.AddRange(state.Shop.Select(card => BoardRow(label + " · 商店", card)));
        }
        if (_traceMoment.SelectedIndex is 1 or 2) AddState("之前", trace?.Before);
        if (_traceMoment.SelectedIndex is 0 or 2) AddState("之后", frame);
        void AddBattle(string label, BattleSnapshot? battle)
        {
            if (battle is null) return;
            if (_traceZone.SelectedIndex is 1 or 3) rows.AddRange(battle.FriendlyBoard.Select(card => BoardRow(label + " · 己方", card)));
            if (_traceZone.SelectedIndex is 4 or 3) rows.AddRange(battle.OpponentBoard.Select(card => BoardRow(label + " · 对手", card)));
        }
        if (_traceMoment.SelectedIndex is 1 or 2) AddBattle("之前", combat?.Before);
        if (_traceMoment.SelectedIndex is 0 or 2) AddBattle("之后", combat?.After);
        if (selection is not null && _traceZone.SelectedIndex is 5 or 3)
        {
            var selected = _traceMoment.SelectedIndex == 1 ? [] : selection.Selected;
            rows.AddRange(selection.Candidates.Select(card => BoardRow(selected.Any(pick => pick.EntityId == card.EntityId) ? "已选 · 候选" : "候选", card)));
            rows.AddRange(selected.Where(card => !selection.Candidates.Any(candidate => candidate.EntityId == card.EntityId)).Select(card => BoardRow("已选", card)));
        }
        if (_traceZone.SelectedIndex == 6)
        {
            if (_traceDetail.Parent is TableLayoutPanel detailPanel) detailPanel.RowStyles[1].Height = 65;
            var processEvents = isBattleGroup
                ? _viewEvents.Where(value => value.GameRound == SelectedRound(_traceRound) && value.Data is CombatTrace).OrderBy(value => value.Sequence).ToArray()
                : e is null ? [] : new[] { e };
            var processRows = new List<ProcessRow>();
            var observedSteps = new HashSet<long>();
            var orderedLines = new List<(long Sequence, CombatProcessLine Line)>();
            foreach (var processEvent in processEvents)
            {
                var lines = processEvent.Data is CombatTrace battle ? CombatTracePresenter.Describe(battle)
                    : processEvent.Data is RecruitmentTrace recruit ? CombatTracePresenter.Describe(recruit) : [];
                foreach (var line in lines)
                {
                    if (line.Kind != "攻击碰撞" && line.ObservationOrder is long stepOrder && !observedSteps.Add(stepOrder)) continue;
                    orderedLines.Add((processEvent.Sequence, line));
                }
            }
            foreach (var item in orderedLines.OrderBy(item => item.Line.ObservationOrder ?? item.Sequence)
                .ThenBy(item => item.Line.Kind == "攻击碰撞" ? 0 : 1))
                processRows.Add(new(item.Sequence, processRows.Count + 1, item.Line.Kind, item.Line.Side, item.Line.Name, item.Line.Description));
            _traceContents.DataSource = processRows;
            if (_traceContents.Columns[nameof(ProcessRow.过程)] is { } processColumn) processColumn.FillWeight = 520;
            if (_traceContents.Columns[nameof(ProcessRow.随从)] is { } entityColumn) entityColumn.FillWeight = 220;
            var processColumns = new[] { nameof(ProcessRow.步骤), nameof(ProcessRow.事件), nameof(ProcessRow.阵营), nameof(ProcessRow.随从), nameof(ProcessRow.过程), nameof(ProcessRow.记录序号) };
            for (var columnIndex = 0; columnIndex < processColumns.Length; columnIndex++)
                if (_traceContents.Columns[processColumns[columnIndex]] is { } column) column.DisplayIndex = columnIndex;
            _traceContents.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells;
            _traceContents.DefaultCellStyle.WrapMode = DataGridViewTriState.True;
        }
        else
        {
            if (_traceDetail.Parent is TableLayoutPanel detailPanel) detailPanel.RowStyles[1].Height = 140;
            _traceContents.DataSource = rows;
            _traceContents.AutoSizeRowsMode = selection is null ? DataGridViewAutoSizeRowsMode.None : DataGridViewAutoSizeRowsMode.AllCells;
            _traceContents.DefaultCellStyle.WrapMode = selection is null ? DataGridViewTriState.False : DataGridViewTriState.True;
        }
        if (_traceContents.Columns[nameof(BoardGridRow.名称)] is { } nameColumn) nameColumn.FillWeight = 150;
        if (_traceContents.Columns[nameof(BoardGridRow.赐福效果)] is { } effectColumn) effectColumn.FillWeight = 220;
        if (_traceContents.Columns[nameof(BoardGridRow.来源)] is { } originColumn) originColumn.FillWeight = 220;
        if (_traceContents.Columns[nameof(BoardGridRow.来源)] is { } sourceColumn)
        { sourceColumn.DefaultCellStyle.WrapMode = DataGridViewTriState.True; _traceContents.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells; }
        if (selection is not null)
        {
            var choiceText = new StringBuilder($"第 {e!.GameRound} 回合 · {SelectionTitle(selection)} · {(e.Kind == "selection_picked" ? "选择已确认" : "候选已观察，等待选择")}\r\n来源：{OriginText(selection.Origin == null ? selection.Source?.Origins : new[] { selection.Origin })}{OpportunityText(selection.Opportunity)}；已选：{(selection.Selected.Count == 0 ? "尚未确认" : string.Join("、", selection.Selected.Select(card => card.Name ?? CardNameCatalog.Resolve(card.CardId))))}\r\n");
            AppendOrigins(choiceText, selection.Candidates.Concat(selection.Selected).DistinctBy(card => card.EntityId));
            AppendEffects(choiceText, selection.Candidates.Concat(selection.Selected).DistinctBy(card => card.EntityId));
            SetTraceText(choiceText.ToString());
            return;
        }
        if (combat is not null)
        {
            var detail = new StringBuilder(isBattleGroup ? $"第 {e!.GameRound} 回合 · 战斗过程\r\n下方按实际顺序展示双方掉血、破盾、死亡、复生和效果触发；选择碰撞可查看该次过程，也可切换查看阵容。\r\n" : $"第 {e!.GameRound} 回合 · {CombatTracePresenter.Summary(combat)}\r\n下方为此次碰撞 / 效果的实际过程；阵容可用区域菜单切换。\r\n");
            AppendEffects(detail, combat.After.FriendlyBoard.Concat(combat.After.OpponentBoard));
            SetTraceText(detail.ToString()); return;
        }
        if (e?.Data is PlayerActivity activity)
        {
            SetTraceText($"第 {e.GameRound} 回合 · {PhaseText(e.Phase)} · {PlayerLabel(activity.PlayerId, activity.Name)}\r\n{ActivityText(activity.Action)}：{ActivityDetail(activity)}\r\n来源：{PlayerSourceText(activity.Source)}；证据：{activity.Evidence}"); return;
        }
        if (e?.Data is DarkGiftOpportunity gift)
        {
            SetTraceText($"主动黑暗之赐 · {PlayerLabel(gift.PlayerId)}\r\n剩余 {gift.Remaining?.ToString() ?? "?"}/3；已用 {gift.Used?.ToString() ?? "?"}。技能 / 饰品给予的黑暗之赐另行记录。\r\n{gift.Evidence}"); return;
        }
        if (e?.Data is LogObservation observation)
        {
            _traceContents.DataSource = observation.Fields.Select(pair => new ObservationFieldRow(pair.Key,
                LogObservationPresenter.FieldLabel(observation, pair.Key), pair.Key == observation.Tag ? observation.BeforeValue ?? "" : "",
                LogFieldCatalog.FormatValue(pair.Key, pair.Value))).ToArray();
            SetTraceText($"第 {e.GameRound} 回合 · {ObservationLabel(observation.Category)}\r\n{LogObservationDetail(observation)}\r\n实体 {observation.EntityId}；{LogObservationPresenter.FieldLabel(observation, observation.Tag)}：{LogObservationPresenter.Transition(observation.Tag, observation.BeforeValue, observation.Value)}"); return;
        }
        if (frame is null) { SetTraceText("等待招募记录；选择操作查看当时内容。"); return; }
        var text = new StringBuilder($"第 {frame.Round} 回合 · {(trace is null ? "招募快照" : TraceActionText(trace.Action))} · 冻结：{(frame.Frozen is null ? "未确认" : frame.Frozen.Value ? "是" : "否")} · 酒馆等级 {frame.TavernTier?.ToString() ?? "?"}\r\n");
        if (trace is not null)
        {
            text.AppendLine($"{trace.Name ?? CardNameCatalog.Resolve(trace.CardId) ?? trace.CardId} → {TargetText(trace)} · {ObservationText(trace.Observation)}");
            if (trace.Refresh is { } refresh)
                text.AppendLine($"刷新：{RefreshText(refresh)}；操作前按钮费用 {refresh.ButtonCost?.ToString() ?? "未观察"}；免费刷新次数 {Transition(refresh.FreeBefore, refresh.FreeAfter)}；来源 {OriginText(refresh.Sources)}");
            AppendChanges(text, trace.Changes);
            foreach (var effect in trace.Effects.Where(b => b.Operation == "start"))
                text.AppendLine($"效果块 {effect.BlockType} · 实体 {effect.ActorEntityId} → {effect.TargetEntityId}");
        }
        AppendEffects(text, frame.Board.Concat(frame.Shop).Concat(frame.Hand));
        AppendOrigins(text, frame.Board.Concat(frame.Shop).Concat(frame.Hand));
        SetTraceText(text.ToString());
    }
    private void SetTraceText(string text) { _traceDescription = text; _traceDetail.Text = text; }
    private static string SelectionTitle(SelectionFrame frame) => frame.Category != "dark_gift_discover" ? SelectionText(frame.Category)
        : frame.Origin?.Kind switch
        { "active_dark_gift" => "打开黑暗之赐 · 主动", "hero_power" => "黑暗之赐 · 技能", "trinket" => "黑暗之赐 · 饰品", _ => "打开黑暗之赐 · 来源未知" };
    private static string OpportunityText(DarkGiftOpportunity? gift) => gift == null ? "" : $" · 当时主动剩余 {gift.Remaining?.ToString() ?? "?"}/3";
    private static string RefreshText(RefreshDetails refresh) => string.Join("＋", refresh.Kinds.Select(kind => kind switch
    { "ordinary" => "普通刷新", "wisdom_ball" => "智慧球刷新", "warband_whistle" => "战队口哨刷新", "demon_feed" => "包含恶魔饲料", "free" => "免费刷新", _ => "类型未知" }));
    private static void AppendOrigins(StringBuilder text, IEnumerable<EntitySnapshot> cards)
    {
        foreach (var card in cards)
        {
            text.AppendLine($"{card.Name ?? CardNameCatalog.Resolve(card.CardId)} · 来源：{OriginText(card.Origins)}");
            foreach (var origin in card.Origins ?? [])
                text.AppendLine($"  {OriginLabel(origin.Kind)} · 实体 {origin.SourceEntityId?.ToString() ?? "?"} · 第 {origin.Round} 回合 / 观测 {origin.Order} · {origin.Evidence}");
        }
    }
    private static void AppendEffects(StringBuilder text, IEnumerable<EntitySnapshot> cards)
    {
        foreach (var card in cards.Where(card => card.Effects?.Count > 0))
            foreach (var effect in card.Effects!)
                text.AppendLine($"{card.Name ?? CardNameCatalog.Resolve(card.CardId)} · 黑暗之赐：{effect.Name ?? effect.CardId} · 效果说明：{effect.Text ?? "未读取"}（实际词条：{(KeywordText(card) is { Length: > 0 } keywords ? keywords : "无已知特殊词条")}）");
    }

    private static string TargetText(RecruitmentTrace trace) => trace.TargetName ?? CardNameCatalog.Resolve(trace.TargetCardId)
        ?? (trace.TargetEntityId is int id ? $"实体 {id}" : "未指定目标");
    private static int TargetZone(RecruitmentTrace trace)
    {
        if (trace.TargetEntityId is not int target) return 3;
        if (trace.After.Shop.Any(card => card.EntityId == target) || trace.Before?.Shop.Any(card => card.EntityId == target) == true) return 0;
        if (trace.After.Board.Any(card => card.EntityId == target) || trace.Before?.Board.Any(card => card.EntityId == target) == true) return 1;
        if (trace.After.Hand.Any(card => card.EntityId == target) || trace.Before?.Hand.Any(card => card.EntityId == target) == true) return 2;
        return 3;
    }
    private static string SelectionText(string category) => category switch
    { "trinket" => "饰品选择", "dark_gift_discover" => "黑暗之赐发现", "dark_gift" => "黑暗之赐选择", _ => "发现 / 选择" };
    private static string ActivityText(string action) => action switch
    { "upgrade_tavern" => "玩家升本", "gain_armor" => "玩家叠甲", "triple" => "玩家三连", _ => action };
    private static string ActivityDetail(PlayerActivity activity) => activity.Action switch
    {
        "upgrade_tavern" => $"酒馆等级 {Transition(activity.FromValue, activity.ToValue)}",
        "gain_armor" => $"护甲 {Transition(activity.FromValue, activity.ToValue)}",
        "triple" => $"三连计数 {Transition(activity.FromValue, activity.ToValue)}（本次 +{activity.ToValue - activity.FromValue}）",
        _ => Transition(activity.FromValue, activity.ToValue)
    };
    private static string ObservationLabel(string category) => LogObservationPresenter.Label(category);
    private static string TraceStage(CollectorEvent value) => value.Data is CombatTrace || value.Phase == "combat"
        ? "combat_process" : "recruitment_process";
    private static string TraceDomain(object data) => data switch
    {
        CombatTrace => "combat_process", RecruitmentTrace or RecruitmentStateFrame => "recruitment_process",
        SelectionFrame => "selection", PlayerActivity => "player_activity", DarkGiftOpportunity => "dark_gift",
        LogObservation observation => observation.Category, _ => "other"
    };
    private string ObservationSideText(LogObservation observation)
    {
        if (observation.PlayerId is not int player) return "玩家未知";
        var perspectivePlayer = _viewStatus?.Perspective?.WatchedPlayerId ?? _viewStatus?.LocalPlayerId;
        return perspectivePlayer is null ? $"玩家 {player}" : perspectivePlayer == player ? "己方" : "对手";
    }
    private string ObservationSubjectText(LogObservation observation) => observation.Name
        ?? (observation.EntityId > 0 ? $"实体 {observation.EntityId}" : observation.PlayerId is int player ? PlayerLabel(player) : "对局规则");
    private string LogObservationDetail(LogObservation observation) => $"归属：{ObservationSideText(observation)}\r\n"
        + LogObservationPresenter.Detail(observation, id => PlayerLabel(id));
    private static void AppendChanges(StringBuilder text, IReadOnlyList<ReplayEntityDelta> changes)
    {
        foreach (var change in changes.Where(c => c.Tag is not null))
            text.AppendLine($"{change.Name ?? CardNameCatalog.Resolve(change.CardId) ?? $"实体 {change.EntityId}"} · {TagText(change.Tag!)}：{(change.PreviousValue is null ? "" : TagValueText(change.Tag!, change.PreviousValue) + " → ")}{TagValueText(change.Tag!, change.Value)}");
    }
    private static string TagValueText(string tag, string? value) => value is null ? "未记录" : KeywordNames.ContainsKey(tag) || tag == "HAS_DARK_GIFT" ? value == "0" ? "无" : value == "1" ? "有" : value : value;

    private static string ObservationText(string observation) => observation switch
    {
        "play_record" => "操作已记录", "frozen_tag_change" => "冻结状态已确认",
        "observed_position_change" => "位置变化", "observed_effect" => "实际效果已观察",
        "observed_effect_binding" => "赐福关联已确认", "observed_card_metadata" => "效果身份已揭示",
        "observed_effect_block" => "饰品触发已记录",
        "observed_state" => "状态更新已观察", _ => observation
    };
    private static string TagText(string tag) => KeywordNames.GetValueOrDefault(tag) ?? (tag switch
    {
        "ATK" => "攻击", "HEALTH" => "最大生命", "DAMAGE" => "已受伤害", "ARMOR" => "护甲",
        "ZONE" => "区域", "ZONE_POSITION" => "位置", "FROZEN" => "冻结", "PLAYER_TECH_LEVEL" => "酒馆等级",
        "DIVINE_SHIELD" => "圣盾", "TAUNT" => "嘲讽", "REBORN" => "复生", "PREMIUM" => "金色",
        "CONTROLLER" => "控制侧", "WINDFURY" => "风怒", "VENOMOUS" => "烈毒",
        "DARK_GIFT_ENTITY" => "赐福实体", "DARK_GIFT_CARD_ID" => "赐福卡牌", "HAS_DARK_GIFT" => "黑暗之赐", _ => tag
    });
}
