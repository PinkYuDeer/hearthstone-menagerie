using System.Text.Json;

namespace Zoo.Desktop;

public static class UpdatePresentation
{
    public const string WebsiteUpdatePath = "/companion/download";
    public const string WebsiteUpdateMessage = "请从网站下载最新版伴侣。";
    public static bool UsesWebsiteDownload(JsonElement status) => status.Text("loginProtocol") == "ingest-v2";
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
            _ => $"本地复用 {TaskPresentation.FormatBytes(progress.ReusedBytes)}"
        };
        return $"整理文件 · {progress.PreparationPercent:0}% · {state}";
    }

    public static bool CanDownload(JsonElement status) => !UsesWebsiteDownload(status) && status.ValueKind == JsonValueKind.Object &&
        status.TryGetProperty("accountId", out var accountId) && accountId.ValueKind == JsonValueKind.String &&
        !string.IsNullOrWhiteSpace(accountId.GetString()) && status.TryGetProperty("privacyAccepted", out var accepted) &&
        accepted.ValueKind == JsonValueKind.True && ConnectionPresentation.State(status) != "authorization_required";

    public static bool ShowStartupGate(bool initializing, bool updateOffered, bool checkFailed, JsonElement status) =>
        initializing || !UsesWebsiteDownload(status) && updateOffered && (checkFailed || CanDownload(status));

}
