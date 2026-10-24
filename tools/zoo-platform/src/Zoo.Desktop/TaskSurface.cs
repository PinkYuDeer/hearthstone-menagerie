using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;

namespace Zoo.Desktop;

/// <summary>The surface renders only server-provided data. Candidate and revision authority stays in Agent/API.</summary>
public sealed class TaskSurface
{
    private readonly AgentSession _session;
    private readonly Action<string> _status;
    private readonly Func<string> _server;
    private readonly bool _paper;
    private readonly Dictionary<string, TaskDraft> _drafts = [];
    private readonly Dictionary<string, JsonElement> _notificationHistory = [];
    private string _fingerprint = "";
    private int _pendingCursor;
    public event Action? StateChanged;

    // A local receipt closes the action immediately, even before the next task
    // snapshot arrives. No command is manufactured or retried by the indicator.
    public JsonElement[] WithLocalReceipts(JsonElement[] tasks) => tasks.Select(task =>
    {
        _drafts.TryGetValue(DraftKey(task), out var draft);
        if (draft?.CommandId is null)
            draft = _drafts.Values.FirstOrDefault(d => d.TaskId == task.Text("taskId") && d.CommandId is not null && !d.Terminal);
        if (draft is null || draft.CommandId is null) return task;
        var fields = task.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.Clone());
        fields["status"] = JsonSerializer.SerializeToElement(draft.State == "effective" ? "effective" : "pending");
        return JsonSerializer.SerializeToElement(fields);
    }).ToArray();
    public TaskSurface(AgentSession session, Func<string> server, Action<string> status, bool paper = false)
    { _session = session; _server = server; _status = status; _paper = paper; }

    public void ClearPrivateState()
    { _drafts.Clear(); _notificationHistory.Clear(); _fingerprint = ""; }

    public void RestorePending(JsonElement commands)
    {
        if (commands.ValueKind != JsonValueKind.Array) return;
        foreach (var command in commands.EnumerateArray())
        {
            var taskId = command.Text("taskId");
            var key = DraftKey(command);
            if (taskId.Length == 0 || _drafts.ContainsKey(key)) continue;
            var draft = new TaskDraft(taskId, command.Number("actionRevision"))
            {
                CommandId = command.Text("commandId"),
                Receipt = "结果待确认 · 正在查询原提交"
            };
            if (command.TryGetProperty("payload", out var payload) && payload.ValueKind == JsonValueKind.Object)
                foreach (var field in payload.EnumerateObject()) draft.Values[field.Name] = PayloadValue(field.Value);
            _drafts[key] = draft;
        }
    }

    public async Task QueryPendingAsync()
    {
        var pending = _drafts.Values.Where(d => d.CommandId is not null && !d.Terminal).DistinctBy(d => d.CommandId).ToArray();
        if (pending.Length == 0) return;
        var batch = Enumerable.Range(0, Math.Min(3, pending.Length)).Select(i => pending[(_pendingCursor + i) % pending.Length]).ToArray();
        _pendingCursor = (_pendingCursor + batch.Length) % pending.Length;
        foreach (var draft in batch)
        {
            try
            {
                var result = await _session.SendAsync("getCommand", new { commandId = draft.CommandId });
                draft.Receipt = DescribeReceipt(result);
                var nextState = result.Text("status", result.Text("state"));
                if (nextState == "effective" && draft.State != "effective") draft.Expanded = false;
                draft.State = nextState;
                draft.Terminal = draft.State is "effective" or "rejected";
                _fingerprint = "";
                StateChanged?.Invoke();
            }
            catch (Exception e) { _status(AgentSession.FriendlyError(e)); }
        }
    }

    public void Render(StackPanel host, JsonElement[] tasks, bool force = false)
        => RenderCore(host, tasks, force, false);

    public void RenderNotifications(StackPanel host, JsonElement[] tasks, bool force = false)
    {
        foreach (var task in tasks) _notificationHistory[task.Text("taskId")] = task.Clone();
        var current = tasks.Select(t => t.Text("taskId")).ToHashSet();
        foreach (var entry in _notificationHistory.ToArray())
            if (!current.Contains(entry.Key) && entry.Value.Text("status") != "effective" &&
                !_drafts.Values.Any(d => d.TaskId == entry.Key && d.CommandId is not null)) _notificationHistory.Remove(entry.Key);
        // A bounded, scope-local memory history; no extra disk cache is created.
        while (_notificationHistory.Count > 128)
        {
            var removable = _notificationHistory.FirstOrDefault(entry => !current.Contains(entry.Key) &&
                (entry.Value.Text("status") == "effective" || _drafts.Values.Any(d => d.TaskId == entry.Key && d.State == "effective")) &&
                !_drafts.Values.Any(d => d.TaskId == entry.Key && d.CommandId is not null && !d.Terminal));
            if (removable.Key is null) break;
            _notificationHistory.Remove(removable.Key);
            foreach (var key in _drafts.Where(d => d.Value.TaskId == removable.Key && d.Value.Terminal).Select(d => d.Key).ToArray()) _drafts.Remove(key);
        }
        RenderCore(host, _notificationHistory.Values.ToArray(), force, true);
    }

    private void RenderCore(StackPanel host, JsonElement[] tasks, bool force, bool notifications)
    {
        var fingerprint = string.Join("|", tasks.Select(x => x.GetRawText()));
        if (!force && fingerprint == _fingerprint) return;
        _fingerprint = fingerprint;
        host.Children.Clear();
        foreach (var task in tasks)
        {
            var taskId = task.Text("taskId");
            var revision = task.Number("actionRevision");
            var key = DraftKey(task);
            if (!_drafts.TryGetValue(key, out var draft))
                _drafts[key] = draft = new TaskDraft(taskId, revision);
            host.Children.Add(BuildTask(task, draft, notifications));
        }
    }

    private Control BuildTask(JsonElement task, TaskDraft draft, bool notification)
    {
        var body = new StackPanel { Spacing = 12 };
        var status = task.Text("status", "open");
        if (status == "effective") { if (draft.State != "effective") draft.Expanded = false; draft.State = "effective"; draft.Terminal = true; }
        var titleText = task.Text("title", "房间任务");
        var notificationHeading = new TextBlock { TextWrapping = TextWrapping.Wrap, FontSize = 14, FontWeight = FontWeight.Medium };
        var disclosure = notification ? new Expander { Header = notificationHeading, HorizontalAlignment = HorizontalAlignment.Stretch, HorizontalContentAlignment = HorizontalAlignment.Stretch,
            IsExpanded = draft.Expanded ?? draft.State != "effective" } : null;
        void UpdateNotification(bool justConfirmed)
        {
            if (disclosure is null) return;
            notificationHeading.Text = (draft.State == "effective" ? "已收到 · " : "") + titleText;
            if (justConfirmed) disclosure.IsExpanded = false;
        }
        UpdateNotification(false);
        if (disclosure is not null) disclosure.PropertyChanged += (_, e) => { if (e.Property == Expander.IsExpandedProperty) draft.Expanded = disclosure.IsExpanded; };
        Control Finish()
        {
            if (disclosure is null) return Wrap(body);
            disclosure.Content = Wrap(body); return disclosure;
        }
        if (status != "open") body.Children.Add(Hint("任务已更新"));
        var title = new TextBlock { Text = task.Text("title", "房间任务"), FontSize = _paper ? 27 : 19, FontWeight = FontWeight.Medium, TextWrapping = TextWrapping.Wrap, LineHeight = _paper ? 38 : 29 };
        if (_paper) title.Classes.Add("serif");
        if (!notification) body.Children.Add(title);
        var description = task.Text("description");
        if (description.Length > 0) body.Children.Add(Hint(description));
        if (DateTimeOffset.TryParse(task.Text("deadline"), out var deadline))
            body.Children.Add(Hint($"截止 {deadline.ToLocalTime():HH:mm:ss} · 以服务器接收为准"));
        if (!TaskPresentation.CanRender(task))
        {
            body.Children.Add(Hint("此任务需要完整表单，请在网页继续。"));
            body.Children.Add(WebButton(task));
            return Finish();
        }

        var validators = new List<Func<string?>>();
        foreach (var field in task.Items("fields"))
        {
            var key = field.Text("key");
            var label = field.Text("label", field.Text("title", key));
            var widget = field.Text("widget");
            if (widget == "info")
            {
                body.Children.Add(Hint(field.Text("text", field.Text("description", label))));
                continue;
            }
            if (widget != "confirmation")
                body.Children.Add(new TextBlock { Text = label + (field.Flag("required") ? " *" : ""), FontSize = 12, TextWrapping = TextWrapping.Wrap });
            if (widget == "choice")
            {
                var options = field.Items("options");
                var choice = new ComboBox { HorizontalAlignment = HorizontalAlignment.Stretch, PlaceholderText = "请选择", ItemsSource = options.Select(x => x.Text("label", x.Text("value"))).ToArray() };
                if (draft.Values.TryGetValue(key, out var chosen)) choice.SelectedIndex = Array.FindIndex(options, x => x.Text("value") == chosen?.ToString());
                choice.SelectionChanged += (_, _) =>
                {
                    if (choice.SelectedIndex >= 0) draft.Values[key] = PayloadValue(options[choice.SelectedIndex].GetProperty("value"));
                };
                validators.Add(() => field.Flag("required") && choice.SelectedIndex < 0 ? $"请选择“{label}”。" : null);
                body.Children.Add(choice);
            }
            else if (widget == "integer")
            {
                var minimum = field.Text("minimum", field.Text("min"));
                var maximum = field.Text("maximum", field.Text("max"));
                if (!draft.Values.ContainsKey(key) && long.TryParse(field.Text("defaultValue"), out var defaultNumber)) draft.Values[key] = defaultNumber;
                var input = new TextBox { PlaceholderText = minimum.Length > 0 && maximum.Length > 0 ? $"{minimum} – {maximum}" : "输入整数", Text = draft.Values.TryGetValue(key, out var n) ? n?.ToString() : "" };
                input.TextChanged += (_, _) => { if (long.TryParse(input.Text, out var value)) draft.Values[key] = value; else draft.Values.Remove(key); };
                validators.Add(() =>
                {
                    if (string.IsNullOrWhiteSpace(input.Text) && !field.Flag("required")) return null;
                    if (!long.TryParse(input.Text, out var value)) return $"“{label}”需要填写整数。";
                    if (long.TryParse(minimum, out var low) && value < low) return $"“{label}”不能小于 {low}。";
                    if (long.TryParse(maximum, out var high) && value > high) return $"“{label}”不能大于 {high}。";
                    return null;
                });
                body.Children.Add(input);
            }
            else if (widget == "confirmation")
            {
                var check = new CheckBox { Content = field.Text("confirmationLabel", label) + (field.Flag("required") ? " *" : ""), IsChecked = draft.Values.TryGetValue(key, out var value) && value is true };
                ToolTip.SetTip(check, label);
                check.IsCheckedChanged += (_, _) => draft.Values[key] = check.IsChecked == true;
                validators.Add(() => field.Flag("required") && check.IsChecked != true ? $"请先确认“{label}”。" : null);
                body.Children.Add(check);
            }
        }

        var receipt = Hint(draft.Receipt);
        receipt.IsVisible = draft.Receipt.Length > 0;
        var submit = new Button { Content = task.Text("submitLabel", task.Items("fields").All(x => x.Text("widget") == "info") ? "我已知晓" : "确认提交  →"), HorizontalAlignment = HorizontalAlignment.Stretch, IsEnabled = status == "open" && draft.CommandId is null };
        if (draft.State == "effective") submit.IsEnabled = false;
        if (_drafts.Values.Any(d => d.TaskId == draft.TaskId && d != draft && d.CommandId is not null && !d.Terminal))
        {
            submit.IsEnabled = false;
            body.Children.Add(Hint("上一提交结果待确认，正在查询原提交。"));
        }
        submit.Classes.Add("primary");
        submit.HorizontalContentAlignment = HorizontalAlignment.Center;
        var query = new Button { Content = "查询提交结果", IsVisible = draft.CommandId is not null && !draft.Terminal, HorizontalAlignment = HorizontalAlignment.Stretch };
        submit.Click += async (_, _) =>
        {
            receipt.IsVisible = true;
            var validation = validators.Select(v => v()).FirstOrDefault(x => x is not null);
            if (validation is not null) { receipt.Text = validation; return; }
            if (task.Text("actionKey") == "legacy.acknowledge-skill" && task.TryGetProperty("submitPayload", out var fixedPayload) && fixedPayload.Flag("confirmed"))
                draft.Values["confirmed"] = true;
            draft.CommandId ??= Guid.NewGuid().ToString("N");
            submit.IsEnabled = false;
            query.IsVisible = true;
            receipt.Text = TaskPresentation.ReceiptLabel("sending");
            StateChanged?.Invoke();
            try
            {
                var result = await _session.SendAsync("submitCommand", new
                {
                    roomId = task.Text("roomId"), commandId = draft.CommandId,
                    taskId = task.Text("taskId"), actionRevision = task.Number("actionRevision"), payload = draft.Values
                });
                receipt.Text = draft.Receipt = DescribeReceipt(result);
                draft.State = result.Text("status", result.Text("state"));
                draft.Terminal = draft.State is "effective" or "rejected";
                query.IsVisible = !draft.Terminal;
                UpdateNotification(draft.State == "effective");
                _fingerprint = "";
                StateChanged?.Invoke();
            }
            catch (Exception e) { receipt.Text = draft.Receipt = TaskPresentation.ReceiptLabel("unknown"); _status(AgentSession.FriendlyError(e)); }
        };
        query.Click += async (_, _) =>
        {
            if (draft.CommandId is null) return;
            query.IsEnabled = false;
            try
            {
                var result = await _session.SendAsync("getCommand", new { commandId = draft.CommandId });
                receipt.Text = draft.Receipt = DescribeReceipt(result);
                draft.State = result.Text("status", result.Text("state")); draft.Terminal = draft.State is "effective" or "rejected";
                query.IsVisible = !draft.Terminal; UpdateNotification(draft.State == "effective");
                _fingerprint = "";
                StateChanged?.Invoke();
            }
            catch (Exception e) { receipt.Text = draft.Receipt = TaskPresentation.ReceiptLabel("unknown"); _status(AgentSession.FriendlyError(e)); }
            finally { query.IsEnabled = true; }
        };
        body.Children.Add(submit);
        body.Children.Add(receipt);
        body.Children.Add(query);
        body.Children.Add(WebButton(task));
        return Finish();
    }

    private Button WebButton(JsonElement task)
    {
        var button = new Button { Content = "在网页查看 ↗", FontSize = 11, HorizontalAlignment = HorizontalAlignment.Left, Padding = new Thickness(10, 7) };
        button.Click += (_, _) => { try { _session.OpenBrowser(_server(), task.Text("webPath", "/")); } catch (Exception e) { _status(AgentSession.FriendlyError(e)); } };
        return button;
    }

    private static string DescribeReceipt(JsonElement result)
    {
        var state = result.Text("status", result.Text("state"));
        return TaskPresentation.ReceiptLabel(state) + (result.Text("message") is { Length: > 0 } message ? $"\n{message}" : "");
    }
    private static object? PayloadValue(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.True => true, JsonValueKind.False => false,
        JsonValueKind.String => value.GetString(),
        JsonValueKind.Number when value.TryGetInt64(out var n) => n,
        JsonValueKind.Null => null, _ => value.Clone()
    };
    private static SolidColorBrush Brush(string color) => new(Color.Parse(color));
    private TextBlock Hint(string text) => new() { Text = text, FontSize = 12, Foreground = Brush(_paper ? "#605846" : "#B6ACA0"), TextWrapping = TextWrapping.Wrap, LineHeight = 21 };
    private Border Wrap(Control control) => new() { Child = control, BorderBrush = Brush(_paper ? "#B9AC94" : "#51483C"), BorderThickness = new Thickness(0, 0, 0, _paper ? 1 : 0), Padding = new Thickness(0, 0, 0, _paper ? 22 : 0) };
    private static string DraftKey(JsonElement task) => JsonSerializer.Serialize(new { taskId = task.Text("taskId"), revision = task.Number("actionRevision") });
    private sealed class TaskDraft(string taskId, long revision)
    {
        public string TaskId { get; } = taskId;
        public long Revision { get; } = revision;
        public Dictionary<string, object?> Values { get; } = [];
        public string? CommandId { get; set; }
        public string Receipt { get; set; } = "";
        public bool Terminal { get; set; }
        public string State { get; set; } = "";
        public bool? Expanded { get; set; }
    }
}
