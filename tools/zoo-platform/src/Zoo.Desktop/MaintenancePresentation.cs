using System.Text.Json;

namespace Zoo.Desktop;

// Maintenance can change source or data ownership; explicit updates preserve both.
public static class MaintenancePresentation
{
    public static string? BlockedReason(JsonElement status)
    {
        if (status.ValueKind != JsonValueKind.Object ||
            !status.TryGetProperty("gameActive", out var active) || active.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            return "请先连接采集后台，确认当前对局状态。";
        if (active.ValueKind == JsonValueKind.True || ConnectionPresentation.State(status) is "in_game" or "reading_current_game")
            return "正在对局中，请在对局结束后进行此维护操作。";
        return null;
    }
}
