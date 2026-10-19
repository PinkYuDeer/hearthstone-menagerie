using System.Text.Json;

namespace Zoo.Desktop;

public static class UpdatePresentation
{
    public static string? RestartBlockedReason(JsonElement status)
    {
        if (status.ValueKind != JsonValueKind.Object ||
            !status.TryGetProperty("gameActive", out var active) || active.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            return "请先连接采集后台，确认当前对局状态。";
        if (active.ValueKind == JsonValueKind.True || ConnectionPresentation.State(status) is "in_game" or "reading_current_game")
            return "正在对局中。更新可提前下载，请在对局结束后重启安装。";
        if (SimulationPresentation.State(status) is "playing" or "paused" or "syncing")
            return "请先完成日志模拟或返回实战，再重启安装。";
        return null;
    }
}
