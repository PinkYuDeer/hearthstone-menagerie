using System.Globalization;
using System.Text.Json;

namespace Zoo.Desktop;

/// <summary>Simulation progress is local input evidence; pending events are a separate delivery measure.</summary>
public static class SimulationPresentation
{
    public static readonly int[] Speeds = [1, 2, 4, 8, 16, 32, 64];
    public const string SafetyNotice = "模拟期间暂停实战采集；每次重播创建独立测试局；返回实战后等待下一局；原始日志不上传。";

    public static string SampleTitle(JsonElement sample) => sample.Text("title", "未命名示例") +
        (sample.Flag("available") ? "" : " · 本机文件不可用");
    public static string SampleDetails(JsonElement sample) => sample.ValueKind != JsonValueKind.Object
        ? "请选择一个可用的固定本机示例。"
        : $"{sample.Number("rounds")} 回合 · {TaskPresentation.FormatBytes(sample.Number("byteLength"))}\n{sample.Text("description")}\n{sample.Text("completeness")}";

    public static JsonElement Simulation(JsonElement status) => status.ValueKind == JsonValueKind.Object &&
        status.TryGetProperty("simulation", out var simulation) && simulation.ValueKind == JsonValueKind.Object ? simulation : default;
    public static bool Available(JsonElement status) => Simulation(status).ValueKind == JsonValueKind.Object;
    public static string State(JsonElement status) => Simulation(status).Text("state", "unavailable");
    public static bool HasFile(JsonElement status) => !string.IsNullOrWhiteSpace(Simulation(status).Text("path"));
    public static bool HasRun(JsonElement status) => !string.IsNullOrWhiteSpace(Simulation(status).Text("runId"));
    public static bool CanSelect(JsonElement status) => Allowed(status) &&
        (State(status) is "idle" or "ready" || State(status) is "completed" or "failed" && status.Number("pendingFrames") == 0);
    public static bool CanStart(JsonElement status) => Allowed(status) && HasFile(status) && status.Number("pendingFrames") == 0 &&
        State(status) is "ready" or "paused" or "completed" or "failed";
    public static bool CanPause(JsonElement status) => Allowed(status) && State(status) == "playing";
    public static bool CanResume(JsonElement status) => Allowed(status) && State(status) == "paused";
    public static bool CanChangeSpeed(JsonElement status) => Allowed(status) && State(status) is "idle" or "ready" or "seating" or "playing" or "paused" or "completed" or "failed";
    public static bool CanReturnLive(JsonElement status) => Allowed(status) && status.Number("pendingFrames") == 0;
    private static bool Allowed(JsonElement status) => Available(status) && ConnectionPresentation.CanEnterWorkspace(status);

    public static string StateLabel(JsonElement status) => State(status) switch
    {
        "idle" => "尚未选择日志",
        "ready" => "日志已就绪",
        "seating" => "等待分配动物",
        "playing" => "正在模拟",
        "paused" => "模拟已暂停",
        "syncing" => "输入完成 · 等待同步",
        "completed" => Simulation(status).Text("error").Length > 0 ? "输入结束 · 日志不完整" : status.Number("pendingFrames") > 0 ? "输入完成 · 等待同步" : "模拟已完成",
        "failed" => "模拟未完成",
        _ => "模拟状态待确认"
    };

    public static string Description(JsonElement status) => State(status) switch
    {
        "idle" => "从固定的本机示例列表选择对局，核对回合数与完整程度。仅选择示例不会暂停实战采集。",
        "ready" => "开始后先创建 8 人入座的模拟房间。在网页一键分配猫头鹰后，自动按日志时间回放。",
        "seating" => "正在准备 8 人模拟房间。打开当前房间，一键为全部玩家分配猫头鹰；分配完成后自动回放，此前不读取日志。",
        "playing" => "正在按日志时间回放；实战采集已暂停。输入进度与待同步事件分别显示。",
        "paused" => "已暂停读取日志；已产生的事件仍会继续同步。“继续模拟”从当前位置读取，“从头重播”创建独立测试局。",
        "syncing" => "本机日志已输入完毕，仍有事件等待同步。请等待队列排空，再重播或返回实战。",
        "completed" when Simulation(status).Text("error").Length > 0 => "日志已读到末尾，但本局记录不完整。请查看下方说明；保留已有记录，可在网页核对。",
        "completed" when status.Number("pendingFrames") > 0 => "本机日志已输入完毕，仍有事件等待同步；当前尚未确认全部同步。",
        "completed" => "日志输入已结束，当前待同步队列为空。重播会创建新的测试局；返回实战后等待下一局。",
        "failed" => "模拟遇到问题，已有记录与待同步事件保留。查看错误后可重试；队列排空后可从头重播或返回实战。",
        _ => "暂时无法确认模拟状态，请重新连接本地后台。"
    };

    public static string Progress(JsonElement status)
    {
        var simulation = Simulation(status);
        if (!TryBytes(simulation, "positionBytes", out var position) || !TryBytes(simulation, "totalBytes", out var total)) return "输入进度待确认";
        if (total == 0) return position == 0 ? "尚未读取日志" : $"已输入 {TaskPresentation.FormatBytes(position)} · 总量待确认";
        var label = position >= total ? "已完成输入" : "已输入";
        return $"{label} {TaskPresentation.FormatBytes(position)} / {TaskPresentation.FormatBytes(total)} · {ProgressPercent(status):0.#}%";
    }

    public static double ProgressPercent(JsonElement status)
    {
        var simulation = Simulation(status);
        return TryBytes(simulation, "positionBytes", out var position) && TryBytes(simulation, "totalBytes", out var total) && total > 0
            ? Math.Clamp(position / (double)total * 100, 0, 100) : 0;
    }

    public static string LogTime(JsonElement status)
    {
        var simulation = Simulation(status);
        return $"日志时间 {FormatSeconds(simulation.Text("elapsedSeconds"))} / {FormatSeconds(simulation.Text("durationSeconds"))}";
    }

    public static string Round(JsonElement status) => status.Number("gameRound") > 0
        ? $"第 {status.Number("gameRound")} 回合 · {MatchPresentation.Phase(status.Text("gamePhase"))}"
        : status.Text("gamePhase") == "hero_selection" ? "选择英雄" : "等待日志中的回合信息";

    public static string Queue(JsonElement status) => status.Number("pendingFrames") > 0
        ? $"{status.Number("pendingFrames"):N0} 条事件待同步 · {TaskPresentation.FormatBytes(status.Number("pendingBytes"))}"
        : "当前待同步队列为空";

    public static string RoomWebPath(JsonElement status) => status.Text("roomId").Length > 0
        ? "/live-test.html?roomId=" + Uri.EscapeDataString(status.Text("roomId")) : "/live-test.html";

    public static int Speed(JsonElement status) => int.TryParse(Simulation(status).Text("speed"), out var speed) && Speeds.Contains(speed) ? speed : 1;

    private static bool TryBytes(JsonElement simulation, string name, out long value) =>
        long.TryParse(simulation.Text(name), NumberStyles.None, CultureInfo.InvariantCulture, out value) && value >= 0;

    private static string FormatSeconds(string value)
    {
        if (!double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds) || !double.IsFinite(seconds) || seconds < 0 || seconds > TimeSpan.MaxValue.TotalSeconds - 1) return "时长未知";
        var time = TimeSpan.FromSeconds(Math.Floor(seconds));
        return time.TotalHours >= 1 ? $"{(long)time.TotalHours}:{time.Minutes:00}:{time.Seconds:00}" : $"{time.Minutes:00}:{time.Seconds:00}";
    }
}
