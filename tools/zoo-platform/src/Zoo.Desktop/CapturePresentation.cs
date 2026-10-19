using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Describe only capture evidence supplied by the Agent, without inferring game state.</summary>
public static class CapturePresentation
{
    public static string Progress(JsonElement status)
    {
        if (status.Text("connectionState") == "reading_current_game") return "正在读取当前对局";
        if (status.TryGetProperty("logDirectoryNeedsConfiguration", out var missing) && missing.ValueKind == JsonValueKind.True &&
            ConnectionPresentation.CanEnterWorkspace(status)) return "等待选择游戏日志目录";
        if (!status.Flag("captureEnabled")) return status.Text("connectionState") switch
        {
            "consent_required" or "login_required" => "登录后自动准备",
            "connecting" => "正在自动准备",
            "waiting_room" => "等待房间连接",
            "ambiguous_room" => "等待房间确认",
            "waiting_game" => ConnectionPresentation.NeedsDirectoryConfiguration(status) ? "等待选择游戏日志目录" : "已准备 · 等待游戏开始",
            "in_game" => "正在同步对局状态",
            "paused" => "已暂停",
            "authorization_required" => "重新登录后自动继续",
            "offline" => "连接恢复后自动继续",
            _ => "尚未开始采集"
        };
        return status.Items("sources").Length == 0
            ? "已开启 · 等待游戏生成日志"
            : "正在监听对局事件";
    }

    public static string Description(JsonElement status)
    {
        if (status.Text("connectionState").Length > 0) return ConnectionPresentation.Description(status);
        if (!status.Flag("captureEnabled"))
            return "使用网页账号登录后，伴侣会自动连接房间。\n采集状态和游戏任务会在这里清楚呈现。";
        return status.Items("sources").Length == 0
            ? "采集已开启，正在等待游戏生成日志。\n关闭此窗口，后台仍会继续等待。"
            : "已发现游戏日志，按需同步对局事件。\n关闭此窗口，采集仍会在后台继续。";
    }
}
