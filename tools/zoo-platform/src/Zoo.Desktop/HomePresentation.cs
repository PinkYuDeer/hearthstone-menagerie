using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Home labels reflect Agent state; task authority remains in the server-provided task.</summary>
public static class HomePresentation
{
    public static string Page(bool authorizationChecked, JsonElement status)
    {
        if (!authorizationChecked || !HasStatus(status)) return "loading";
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

    public static string BridgeNotice(JsonElement status)
    {
        if (!ConnectionPresentation.CanEnterWorkspace(status) || status.Flag("isSimulation")) return "";
        // Installation is an explicit pending action. Disk currency alone does
        // not prove that the running game has loaded its identity exporter.
        if (status.Text("bridgeUpdateStatus") == "waiting_game_exit") return status.Text("bridgeUpdateMessage");
        if (!status.Flag("gameActive")) return "";
        if (!status.TryGetProperty("bridgeIdentity", out var bridge) || bridge.ValueKind != JsonValueKind.Object) return "";
        if (bridge.Flag("isSpectating")) return "";
        if (status.Text("bridgeUpdateStatus") is "unavailable" or "blocked") return status.Text("bridgeUpdateMessage");
        // An unmodified game has no optional bridge file. Its absence is normal
        // and does not ask the player to install a loader. Detailed coverage is
        // still reported by the Agent diagnostics, never assumed complete.
        if (bridge.Text("status") == "snapshot_missing") return "";
        string reason = bridge.Text("status") switch {
            "snapshot_stale" => "身份桥心跳已停止，本局完整名单暂未同步。",
            "snapshot_future" => "身份桥时间异常，请检查系统时间。",
            "snapshot_oversize" or "snapshot_invalid" or "invalid_players" or "source_rejected" => "身份桥快照未通过校验，完整名单暂未同步。",
            "snapshot_unreadable" => "身份桥暂时无法读取，正在重试。",
            "waiting_log_catchup" => "正在追上本局日志，随后核对完整名单。",
            "log_game_inactive" or "no_active_lobby" => "游戏日志与身份桥尚未同时识别本局名单。",
            "game_uuid_mismatch" => "身份桥与日志的对局不一致，已暂停采用名单。",
            "account_conflict" => "身份桥与日志的玩家账号冲突，已暂停采用名单。",
            "account_anchor_missing" => "身份桥尚未对应本局玩家账号，完整名单暂未同步。",
            "accepted" or "ready" or "already_observed" => "",
            "spectating" => "",
            _ => "正在检查本局身份桥，完整名单暂未同步。" };
        if (reason.Length > 0 || bridge.Text("status") == "spectating") return reason;
        if (!bridge.Flag("hasLocalAccount")) return "本局本人账号尚未对应，完整名单暂未同步。";
        if (!bridge.Flag("hasGameUuid")) return "本局共享对局标识尚未取得，完整名单暂未同步。";
        if (bridge.Number("playerCount") < 8 || bridge.Number("fullBattleTagCount") < 8)
            return "本局八人完整身份尚未到齐，正在等待游戏缓存。";
        return "";
    }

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
        !RoomLifecyclePresentation.ClearsAnimal(context) && context.Number("animalId") > 0 ? context.Text("animalName").Trim() : "";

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
