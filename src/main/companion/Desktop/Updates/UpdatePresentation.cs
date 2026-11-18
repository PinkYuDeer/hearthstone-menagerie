using System.Text.Json;

namespace Zoo.Desktop;

public static class UpdatePresentation
{
    public static string ProgressDescription(CompanionUpdateProgress progress) => progress.Phase switch
    {
        "initializing" => "正在核对所需文件，未变化的文件直接复用。",
        "verifying" => "正在校验更新文件，请稍候。",
        "retrying" => "连接中断，正在重试当前文件；已完成的文件会保留。",
        "preparing" => "正在整理更新文件，已校验的本地文件直接复用。",
        _ => "正在下载更新文件，已校验的本地文件直接复用。"
    };

    public static string Summary(CompanionUpdateProgress progress)
    {
        string phase = progress.Phase switch
        {
            "verifying" => " · 正在校验",
            "preparing" => " · 正在整理文件",
            "retrying" => " · 连接中断，正在重试当前文件",
            _ => ""
        };
        string downloaded = TaskPresentation.FormatBytes(progress.CompletedBytes);
        string total = TaskPresentation.FormatBytes(progress.TotalBytes);
        string reused = TaskPresentation.FormatBytes(progress.ReusedBytes);
        return $"已下载 {downloaded} / {total} · 本地复用 {reused}" + phase;
    }

    // Every login updates in-app: ingest-v2 sessions obtain the download-only
    // capability from POST /ingest/v2/update-access (2026-10-28).
    public static string DownloadProgressText(CompanionUpdateProgress progress) => progress.Phase == "initializing"
        ? "下载 · 正在核对所需文件"
        : progress.TotalBytes == 0 ? "下载 · 无需下载，使用本地文件"
        : $"下载 · {progress.DownloadPercent:0}% · {TaskPresentation.FormatBytes(progress.CompletedBytes)} / {TaskPresentation.FormatBytes(progress.TotalBytes)}";

    public static string PreparationProgressText(CompanionUpdateProgress progress)
    {
        var state = progress.Phase switch
        {
            "initializing" => "等待开始",
            "verifying" => "正在校验",
            "ready" => "已完成校验",
            "cancelled" => "已取消，可重试",
            "failed" => "未完成，可重试",
            "retrying" => "连接中断，正在重试",
            _ => $"本地复用 {TaskPresentation.FormatBytes(progress.ReusedBytes)}"
        };
        return $"整理文件 · {progress.PreparationPercent:0}% · {state}";
    }

    public static bool CanDownload(JsonElement status) => status.ValueKind == JsonValueKind.Object &&
        status.TryGetProperty("accountId", out var accountId) && accountId.ValueKind == JsonValueKind.String &&
        !string.IsNullOrWhiteSpace(accountId.GetString()) && status.TryGetProperty("privacyAccepted", out var accepted) &&
        accepted.ValueKind == JsonValueKind.True && ConnectionPresentation.State(status) != "authorization_required";

    public static bool ShowStartupGate(bool initializing, bool updateOffered, bool checkFailed, JsonElement status) =>
        initializing || updateOffered && (checkFailed || CanDownload(status));

}
