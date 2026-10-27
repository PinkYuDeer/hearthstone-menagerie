using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Player-facing account and room state comes only from the Agent handshake.</summary>
public static class ConnectionPresentation
{
    public const string PrivacyVersion = "2026-10-16";
    public const string PrivacySummary = "伴侣在本机读取炉石传说游戏日志，只向当前动物园网站同步房间所需的最少对局事件。原始日志文件不会上传；不会操作游戏进程。勾选“记住我”时，登录会话由 Windows 加密保存在本机，不保存密码。你可以随时退出登录或退出应用以停止采集。";

    public static bool RemembersAccount(JsonElement status) => !status.TryGetProperty("rememberMe", out var remember) || remember.ValueKind == JsonValueKind.True;

    public static string AccountSessionNote(JsonElement status) => RemembersAccount(status)
        ? "已记住登录，下次打开伴侣会自动连接。"
        : "仅本次登录，彻底退出应用后需要重新登录。";

    public static bool HasAccount(JsonElement status) => !string.IsNullOrWhiteSpace(status.Text("accountId"));

    public static bool CanEnterWorkspace(JsonElement status) => HasAccount(status) && status.Flag("privacyAccepted") &&
        State(status) is not ("consent_required" or "login_required" or "authorization_required");

    // A remembered receiver can still own queued evidence after its seat has
    // gone away. Account login alone does not authorize that room's task feed.
    public static bool HasTaskBinding(JsonElement status) => CanEnterWorkspace(status) &&
        !string.IsNullOrWhiteSpace(status.Text("roomId")) && State(status) is not ("waiting_room" or "ambiguous_room") &&
        (!status.TryGetProperty("taskBindingReady", out var ready) || ready.ValueKind == JsonValueKind.True);

    public static bool CanQueryTasks(JsonElement status) => HasTaskBinding(status) && State(status) is not ("offline" or "connecting");

    public static bool NeedsDirectoryConfiguration(JsonElement status) =>
        status.ValueKind == JsonValueKind.Object && status.TryGetProperty("logDirectoryNeedsConfiguration", out _)
            ? status.Flag("logDirectoryNeedsConfiguration")
            : string.IsNullOrWhiteSpace(status.Text("logDirectory"));

    public static string State(JsonElement status)
    {
        var state = status.Text("connectionState");
        if (state.Length > 0) return state;
        if (!status.Flag("privacyAccepted")) return "consent_required";
        return HasAccount(status) ? "connecting" : "login_required";
    }

    public static string Badge(JsonElement status) => State(status) switch
    {
        "consent_required" => "请先阅读隐私说明",
        "login_required" => "等待登录",
        "connecting" => "正在自动连接",
        "waiting_room" => "等待加入房间",
        "ambiguous_room" => "房间待确认",
        "waiting_game" => "等待游戏开始",
        "reading_current_game" => "正在读取当前对局",
        "in_game" => "对局进行中",
        "paused" => "已暂停",
        "authorization_required" => "请重新登录",
        _ => "连接暂时中断"
    };

    public static string HeroTitle(JsonElement status) => State(status) switch
    {
        "consent_required" or "login_required" or "authorization_required" => "登录一次，\n安心开始对局。",
        "in_game" => "把注意力，\n留给这一局。",
        "paused" => "稍作停留，\n随时继续。",
        "waiting_room" => "进入网页房间，\n伴侣自动跟上。",
        _ => "连接在后台，\n专注眼前这一局。"
    };

    public static string Title(JsonElement status) => State(status) switch
    {
        "consent_required" => "先了解，再放心使用。",
        "login_required" or "authorization_required" => "使用你的网页账号登录。",
        "connecting" => "正在寻找你的房间。",
        "waiting_room" => "还没有加入房间。",
        "ambiguous_room" => "找到了多个可加入房间。",
        "waiting_game" => "房间已连接，静候开局。",
        "reading_current_game" => "已发现正在进行的对局。",
        "in_game" => status.Flag("captureEnabled") ? "采集在安静进行。" : "对局状态同步中。",
        "paused" => "采集已暂停。",
        _ => "连接正在恢复。"
    };

    public static string Description(JsonElement status) => State(status) switch
    {
        "consent_required" => "阅读并同意隐私说明，再在网页完成安全验证和登录授权。\n也可以切换账号密码登录；之后伴侣会自动连接房间。",
        "login_required" => "在网页完成安全验证并授权伴侣登录，也可切换账号密码。\n登录后，伴侣会自动发现你加入的房间。",
        "authorization_required" => "登录已失效。请在网页重新验证并授权登录，也可切换账号密码。\n连接恢复后会自动继续。",
        "connecting" => "正在连接网站并查找你加入的房间。\n准备完成后会自动开始，无需额外确认。",
        "waiting_room" => "登录已保存。加入网页房间后，伴侣会自动连接。\n你可以收起窗口，继续在网页准备对局。",
        "ambiguous_room" => "当前账号同时出现在多个房间中。\n请在网页确认要继续的房间，伴侣会重新查找。",
        "waiting_game" => NeedsDirectoryConfiguration(status)
            ? "房间已自动连接。自动识别游戏目录失败，请在设置中选择目录，\n之后游戏开始时会自动采集。"
            : "房间已自动连接。游戏开始后会自动读取日志，\n同步房间所需的对局事件。",
        "reading_current_game" => "正在本地恢复当前回合与阵容。\n只同步必要状态，先前未采集的过程会标记为不完整。",
        "in_game" => status.Items("sources").Length == 0
            ? "已进入对局，正在等待游戏生成日志。\n关闭此窗口，后台仍会继续等待。"
            : "已发现游戏日志，正在同步必要的对局事件。\n关闭此窗口，采集仍会在后台继续。",
        "paused" => "已停止读取新日志。点击“恢复自动连接”即可继续。\n已保存的数据会留在本机。",
        _ => "网站连接暂时中断，伴侣会自动重试。\n已保存的本地数据会保留。"
    };

    public static string Room(JsonElement status)
    {
        var roomId = status.Text("roomId");
        if (roomId.Length == 0) return "自动发现你加入的网页房间";
        var title = status.Text("roomTitle", "房间 " + roomId);
        var round = status.Number("gameRound");
        var phase = status.Text("gamePhase");
        if (State(status) == "waiting_game") return title + " · 等待下一局开始";
        return title + (State(status) == "in_game" && round > 0 ? $" · 第 {round} 回合" : "")
            + (State(status) == "in_game" && phase.Length > 0 ? " · " + MatchPresentation.Phase(phase) : "");
    }

    public static string IngestV2Summary(JsonElement status)
    {
        if (!status.Flag("ingestV2Enabled")) return "";
        string session = status.Flag("ingestV2SessionReady") ? "会话已建立" : "等待会话";
        string game = status.Flag("gameActive") ? "游戏中" : "等待游戏";
        string upload = status.Number("pendingFrames") > 0 ? $"待传 {status.Number("pendingFrames")}" : "队列为空";
        string summary = $"v2 · {session} · {game} · {upload}";
        if (!status.TryGetProperty("webState", out _)) return summary;
        string web = status.Text("webState") switch { "in_room" => "网页在房间", "paired_idle" => "网页待入房", _ => "网页未配对" };
        string gameState = status.TryGetProperty("gameState", out var snapshot) && snapshot.ValueKind == JsonValueKind.Object
            ? snapshot.Text("state", "未知游戏状态") : "未知游戏状态";
        string type = status.Text("gameType");
        string role = status.Text("localRole") switch { "player" => "选手", "spectator" => "观战", _ => "身份未知" };
        string watched = status.Text("watchedPlayer");
        string watchText = watched.Length == 0 ? "" : " · 观战 " + watched;
        return summary + $" · {web} · {gameState} · {type switch { "GT_BATTLEGROUNDS" or "BATTLEGROUNDS" => "酒馆战棋", "" => "类型未知", _ => type }} · {role}{watchText} · 上传 {status.Text("uploadState", "等待")}";
    }

    public static string WebState(JsonElement status) => status.Text("webState", "unpaired");
    public static string GameState(JsonElement status) => status.TryGetProperty("gameState", out var game) && game.ValueKind == JsonValueKind.Object
        ? game.Text("state", "unknown") : "unknown";
    public static string UploadState(JsonElement status) => status.Text("uploadState", status.Flag("ingestV2SessionReady") ? "idle" : "waiting");

    public static bool SameServer(string? edited, string current)
    {
        try { return Zoo.Agent.AgentServerUrl.Normalize(edited ?? "") == current; }
        catch (ArgumentException) { return false; }
    }
}
