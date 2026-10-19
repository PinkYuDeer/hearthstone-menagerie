using System.Text.Json;

namespace Zoo.Desktop;

public static class TaskPresentation
{
    private static readonly HashSet<string> Widgets = ["info", "choice", "integer", "confirmation"];
    public static bool CanRender(JsonElement task) => task.Number("taskSchemaVersion") == 1 &&
        task.Items("fields").All(field => Widgets.Contains(field.Text("widget")));

    public static Uri? ResolveWebUri(string serverUrl, string? path)
    {
        if (!Uri.TryCreate(serverUrl, UriKind.Absolute, out var origin)) return null;
        if (origin.Scheme != "https" && !(origin.Scheme == "http" && origin.IsLoopback)) return null;
        if (!string.IsNullOrWhiteSpace(path) && (!path.StartsWith('/') || path.StartsWith("//") || path.Contains('\\'))) return null;
        return Uri.TryCreate(origin, path ?? "/", out var target) && target.Scheme == origin.Scheme && target.Authority == origin.Authority ? target : null;
    }

    public static string ReceiptLabel(string state) => state switch
    {
        "sending" => "发送中",
        "accepted" => "已受理 · 等待处理",
        "processing" => "已受理 · 正在处理",
        "effective" => "已生效",
        "rejected" => "被拒绝",
        "unknown" => "结果待确认 · 请查询原提交",
        _ => "结果待确认"
    };

    public static string FormatBytes(long value) => value switch
    {
        < 1024 => $"{value} B",
        < 1024 * 1024 => $"{value / 1024d:0.#} KB",
        < 1024L * 1024 * 1024 => $"{value / (1024d * 1024):0.#} MB",
        _ => $"{value / (1024d * 1024 * 1024):0.#} GB"
    };
}
