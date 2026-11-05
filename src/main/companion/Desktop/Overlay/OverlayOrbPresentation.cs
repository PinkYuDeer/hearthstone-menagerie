using System.Globalization;
using System.Text.Json;

namespace Zoo.Desktop;

public enum OverlayOrbMode { Idle, Attention, Ready }

public sealed record OverlayOrbView(OverlayOrbMode Mode, string Headline, string Detail, int PendingCount);

/// <summary>Projects the current server task feed; never derives skill timing from animal names or local game rounds.</summary>
public static class OverlayOrbPresentation
{
    public static OverlayOrbView Read(JsonElement status, JsonElement context, JsonElement[] tasks, DateTimeOffset? now = null)
    {
        if (status.ValueKind != JsonValueKind.Object || !status.EnumerateObject().Any())
            return Idle("正在确认连接", "连接完成后，会自动同步当前房间的技能与通知。");
        if (!ConnectionPresentation.CanEnterWorkspace(status))
            return Idle(ConnectionPresentation.Badge(status), ConnectionPresentation.Description(status));
        if (!ConnectionPresentation.HasTaskBinding(status))
            return Idle("等待房间确认", "当前房间正在重新确认。连接恢复后，技能与通知会自动更新。");
        if (!CanReadTasks(status))
            return Idle(HomePresentation.Connection(status), "连接恢复后自动同步；当前技能与通知操作已暂停。");
        if (!HomePresentation.MatchesContext(status, context))
            return Idle("正在确认房间身份", "正在同步当前账号与房间的动物身份、技能和通知。");

        var current = Filter(status, context, tasks, now);
        var acknowledgements = current.Where(task => task.Text("actionKey") == "legacy.acknowledge-skill").ToArray();
        if (acknowledgements.Length > 0)
            return new(OverlayOrbMode.Attention, $"{acknowledgements.Length} 条技能通知待确认",
                TaskDetail(acknowledgements[0], "请阅读技能对本局的要求，并确认已收到。"), acknowledgements.Length);

        var lifecycle = RoomLifecyclePresentation.Read(status, context);
        if (lifecycle is not null) return Idle(lifecycle.Stage, lifecycle.Hint);
        var activations = HomePresentation.ActivationTasks(current);
        if (context.Text("skillMode") == "active" && context.Text("skillState") == "available" && activations.Length > 0)
            return new(OverlayOrbMode.Ready, "你的技能可以发动", TaskDetail(activations[0], "展开详情，核对后发动技能。"), 0);

        var skill = HomePresentation.SkillStatus(status, context);
        // A label alone cannot create a button or suggest that a missing task is actionable.
        if (context.Text("skillState") == "available") skill = "当前没有可操作的技能任务，请在网页查看完整状态。";
        return Idle("暂无待确认消息", skill);
    }

    /// <summary>Returns open tasks in the confirmed current scope. Unknown forms retain their existing web fallback.</summary>
    public static JsonElement[] Filter(JsonElement status, JsonElement context, JsonElement[] tasks, DateTimeOffset? now = null)
    {
        if (!CanReadTasks(status) || !HomePresentation.MatchesContext(status, context)) return [];
        var timestamp = now ?? DateTimeOffset.UtcNow;
        // Server acknowledgement history is a current-room fact and supersedes an old open copy.
        var received = HomePresentation.Notifications(status, context, []).Where(task => MatchesTask(status, context, task));
        return tasks.Where(task => MatchesTask(status, context, task)).Concat(received)
            .GroupBy(task => task.Text("taskId"), StringComparer.Ordinal).Select(group => group.Last())
            .Where(task => IsOpen(task, timestamp)).ToArray();
    }

    /// <summary>Uses explicit task status, server deadline and the server's receipt window verdict.</summary>
    public static bool IsOpen(JsonElement task, DateTimeOffset? now = null)
    {
        if (task.Text("status") != "open" || string.IsNullOrWhiteSpace(task.Text("taskId")) || task.Number("actionRevision") < 1)
            return false;
        if (task.TryGetProperty("deadline", out var deadline) && deadline.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined))
        {
            if (deadline.ValueKind != JsonValueKind.String || !DateTimeOffset.TryParse(deadline.GetString(), CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out var endsAt) || endsAt <= (now ?? DateTimeOffset.UtcNow)) return false;
        }
        if (task.TryGetProperty("receiptWindow", out var window) && window.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined)
            && (window.ValueKind != JsonValueKind.Object || window.Text("state") != "active" || !window.Flag("receiptRequired"))) return false;
        return true;
    }

    private static bool CanReadTasks(JsonElement status) => ConnectionPresentation.CanQueryTasks(status) &&
        ConnectionPresentation.State(status) is "waiting_game" or "reading_current_game" or "in_game";

    private static bool MatchesTask(JsonElement status, JsonElement context, JsonElement task) =>
        task.Text("roomId") == status.Text("roomId") &&
        (task.Text("accountId").Length == 0 || task.Text("accountId") == status.Text("accountId")) &&
        (task.Text("playerId").Length == 0 || task.Text("playerId") == context.Text("playerId"));

    private static string TaskDetail(JsonElement task, string fallback)
    {
        var instructions = task.Items("fields").Where(field => field.Text("widget") == "info")
            .Select(field => field.Text("text", field.Text("description"))).Where(text => !string.IsNullOrWhiteSpace(text)).ToArray();
        var detail = instructions.Length > 0 ? string.Join("\n", instructions) : task.Text("description", task.Text("title", fallback));
        if (string.IsNullOrWhiteSpace(detail)) detail = fallback;
        return TaskPresentation.CanRender(task) ? detail : detail + "\n请在网页继续。";
    }

    private static OverlayOrbView Idle(string headline, string detail) => new(OverlayOrbMode.Idle, headline, detail, 0);
}
