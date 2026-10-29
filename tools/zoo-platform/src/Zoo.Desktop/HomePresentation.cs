using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Home labels reflect Agent state; task authority remains in the server-provided task.</summary>
public static class HomePresentation
{
    public static string Page(bool authorizationChecked, JsonElement status)
    {
        if (!authorizationChecked || !HasStatus(status) || status.Flag("loginRestorePending")) return "loading";
        return ConnectionPresentation.CanEnterWorkspace(status) ? "home" : "login";
    }

    public static string Connection(JsonElement status)
    {
        if (!HasStatus(status)) return "正在检查连接";
        return ConnectionPresentation.State(status) switch
        {
            "waiting_room" or "ambiguous_room" or "waiting_game" or "reading_current_game" or "in_game" => "已连接",
            "connecting" => "正在连接",
            "consent_required" => "等待隐私同意",
            "login_required" => "未登录",
            "authorization_required" => "登录已失效",
            "paused" => "已暂停",
            "offline" => "连接已中断",
            _ => "连接状态待确认"
        };
    }

    public static string Stage(JsonElement status)
    {
        if (!HasStatus(status)) return "正在检查对局";
        if (!status.Flag("gameActive") || string.IsNullOrWhiteSpace(status.Text("gameSessionId")))
            return status.Text("gamePhase") is "complete" or "ended" ? "本局结束" : "等待开局";
        var round = status.Number("gameRound");
        return round > 0 ? $"第 {round} 回合 · {Phase(status)}" : Phase(status);
    }

    public static string Phase(JsonElement status) => MatchPresentation.Phase(status.Text("gamePhase"));

    public static string Animal(JsonElement status, JsonElement summary)
    {
        if (!status.Flag("gameActive") || !MatchPresentation.IsObservedGame(status, summary)) return "等待确认";
        var animal = summary.Text("animalName").Trim();
        return animal.Length > 0 ? animal : "等待确认";
    }

    public static bool MatchesContext(JsonElement status, JsonElement context) =>
        HasStatus(status) && HasStatus(context) && ConnectionPresentation.HasTaskBinding(status) &&
        status.Text("accountId") == context.Text("accountId") && status.Text("roomId") == context.Text("roomId") &&
        !string.IsNullOrWhiteSpace(context.Text("playerId"));

    public static string ContextAnimal(JsonElement status, JsonElement context) => MatchesContext(status, context) &&
        !RoomLifecyclePresentation.ClearsAnimal(context) && (context.Text("animalKey").Length > 0
            || context.Number("animalId") > 0) ? context.Text("animalName").Trim() : "";

    public static string Animal(JsonElement status, JsonElement summary, JsonElement context) => MatchesContext(status, context)
        ? ContextAnimal(status, context) is { Length: > 0 } animal ? animal : "等待确认"
        : Animal(status, summary);

    public static string SkillDescription(JsonElement status, JsonElement context) => MatchesContext(status, context) &&
        !RoomLifecyclePresentation.ClearsAnimal(context) ? context.Text("skillDescription") : "";

    public static string SkillStatus(JsonElement status, JsonElement context) => !MatchesContext(status, context) ? "正在确认技能" :
        RoomLifecyclePresentation.ClearsAnimal(context) ? "本局动物已收起" :
        context.Text("skillStateText", context.Text("skillMode") switch { "passive" => "被动技能 · 无需发动", "automatic" => "自动结算 · 无需发动", "active" => "当前无需操作", _ => "等待分配技能" });

    public static string SkillHint(JsonElement status, JsonElement context) => !MatchesContext(status, context) ? "连接确认后，会自动同步技能状态。" :
        RoomLifecyclePresentation.ClearsAnimal(context) ? "下一局分配动物后，会自动显示新的技能。" :
        context.Text("skillState") switch
        {
            "pending" => "处理结果会自动同步。",
            "passive" or "automatic" => "效果会根据对局自动判定。",
            "used" => "",
            _ when context.Text("skillMode") is "passive" or "automatic" => "效果会根据对局自动判定。",
            _ => ""
        };

    public static JsonElement[] ConfirmationTasks(JsonElement[] tasks) => tasks.Where(task => !IsActivation(task)).ToArray();

    public static JsonElement[] Notifications(JsonElement status, JsonElement context, JsonElement[] tasks) => ConfirmationTasks(tasks)
        .Concat(MatchesContext(status, context) ? context.Items("receivedNotifications").Where(task => task.Text("roomId") == status.Text("roomId") &&
            task.Text("actionKey") == "legacy.acknowledge-skill" && task.Text("status") == "effective" && task.Number("taskSchemaVersion") == 1) : [])
        .GroupBy(task => task.Text("taskId")).Select(group => group.Last()).ToArray();

    // Only explicit server action keys place a task in the activation section.
    // Both sections use TaskSurface and the same authoritative command flow;
    // titles and animal names never create a local activation.
    public static JsonElement[] ActivationTasks(JsonElement[] tasks) => tasks.Where(IsActivation).ToArray();

    private static bool IsActivation(JsonElement task) => task.Text("actionKey") is "legacy.request-skill" or "legacy.activate-skill";
    private static bool HasStatus(JsonElement status) => status.ValueKind == JsonValueKind.Object && status.EnumerateObject().Any();
}
