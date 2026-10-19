using System.Text.Json;
using Zoo.Desktop;

internal static class SimulationPresentationChecks
{
    public static void Run(Action<bool, string> check)
    {
        JsonElement Status(string state, int pending = 0, string position = "512", string total = "1024", string? error = null,
            string? accountId = "account-1", string authorization = "waiting_game", string? duration = "125") => JsonSerializer.SerializeToElement(new
        {
            accountId,
            privacyAccepted = true,
            connectionState = authorization,
            isSimulation = state is not ("idle" or "ready"),
            roomId = "room /?#测试",
            gameRound = 3,
            gamePhase = "combat",
            pendingFrames = pending,
            pendingBytes = pending * 512,
            simulation = new
            {
                state,
                fileName = state == "idle" ? null : "Power_old.log",
                path = state == "idle" ? null : @"C:\保存的日志\Power_old.log",
                runId = state is "idle" or "ready" ? null : "simulation-1",
                speed = 8,
                positionBytes = position,
                totalBytes = total,
                elapsedSeconds = 61,
                durationSeconds = duration,
                error
            }
        });

        var idle = Status("idle", position: "0", total: "0");
        check(SimulationPresentation.CanSelect(idle) && !SimulationPresentation.CanStart(idle), "simulation requires a selected file before starting");
        check(SimulationPresentation.CanStart(Status("ready")) && !SimulationPresentation.HasRun(Status("ready")), "selected log permits first start without inventing a run");
        foreach (var state in new[] { "seating", "playing", "paused", "syncing" })
            check(!SimulationPresentation.CanSelect(Status(state)), "active simulation cannot replace its log while " + state);
        check(SimulationPresentation.CanPause(Status("playing")) && !SimulationPresentation.CanStart(Status("playing")), "playing simulation permits pause and prevents overlapping replay");
        check(!SimulationPresentation.CanStart(Status("seating")) && !SimulationPresentation.CanPause(Status("seating")) &&
            !SimulationPresentation.CanResume(Status("seating")) && SimulationPresentation.CanReturnLive(Status("seating")) &&
            SimulationPresentation.CanChangeSpeed(Status("seating")) && SimulationPresentation.Description(Status("seating")).Contains("猫头鹰"),
            "seating waits for website allocation before input and permits returning to live without data loss");
        check(SimulationPresentation.CanResume(Status("paused", pending: 2)) && !SimulationPresentation.CanStart(Status("paused", pending: 2)), "paused simulation can continue while queued events prevent replay");
        check(SimulationPresentation.CanStart(Status("paused")) && SimulationPresentation.HasRun(Status("paused")), "paused simulation exposes explicit new-run replay after its queue drains");
        var syncing = Status("syncing", pending: 4, position: "1024");
        check(SimulationPresentation.Progress(syncing).Contains("已完成输入") && SimulationPresentation.Queue(syncing).Contains("4") &&
            SimulationPresentation.StateLabel(syncing).Contains("等待同步"), "completed local input remains distinct from events awaiting delivery");
        check(!SimulationPresentation.CanReturnLive(syncing) && !SimulationPresentation.CanStart(syncing), "pending event queue blocks return to live and replay without discarding data");
        check(!SimulationPresentation.CanSelect(Status("completed", pending: 1)), "completed input does not permit log replacement before pending delivery drains");
        check(SimulationPresentation.StateLabel(Status("completed", pending: 1)).Contains("等待同步"), "completed state with pending events does not claim fully synchronized");
        check(SimulationPresentation.StateLabel(Status("completed", error: "缺少局尾事件")).Contains("不完整") &&
            SimulationPresentation.Description(Status("completed", error: "缺少局尾事件")).Contains("不完整"), "partial log completion keeps its incomplete-round warning visible");
        check(SimulationPresentation.CanStart(Status("failed")) && !SimulationPresentation.CanStart(Status("failed", pending: 1)), "failed simulation can be retried after its previous event queue drains");
        check(!SimulationPresentation.CanSelect(Status("ready", accountId: null)) &&
            !SimulationPresentation.CanStart(Status("ready", authorization: "authorization_required")), "missing or expired account cannot select or start simulation");
        check(!SimulationPresentation.Available(JsonSerializer.SerializeToElement(new { accountId = "account-1", privacyAccepted = true })) &&
            !SimulationPresentation.CanStart(default), "missing simulation capability disables controls instead of assuming backend support");
        check(SimulationPresentation.ProgressPercent(Status("playing")) == 50 && SimulationPresentation.ProgressPercent(Status("playing", position: "2048")) == 100,
            "simulation progress uses reported byte offsets and stays within the progress bar bounds");
        check(SimulationPresentation.Progress(Status("playing", position: "broken")).Contains("待确认") &&
            SimulationPresentation.ProgressPercent(Status("idle", position: "0", total: "0")) == 0, "invalid and empty offsets never fabricate completed input");
        check(SimulationPresentation.LogTime(Status("playing")).Contains("01:01 / 02:05") &&
            SimulationPresentation.LogTime(Status("ready", duration: null)).Contains("时长未知"), "simulation displays log time and keeps unknown duration explicit");
        check(SimulationPresentation.LogTime(Status("playing", duration: "NaN")).Contains("时长未知"), "nonfinite duration cannot crash or invent a log duration");
        check(SimulationPresentation.Round(Status("playing")) == "第 3 回合 · 战斗阶段", "simulation round and phase come from authoritative Agent status");
        var roomPath = SimulationPresentation.RoomWebPath(Status("playing"));
        check(roomPath == "/live-test.html?roomId=room%20%2F%3F%23%E6%B5%8B%E8%AF%95" &&
            TaskPresentation.ResolveWebUri("https://zoo.example", roomPath)?.Host == "zoo.example", "simulation room link encodes room identifiers and stays on the configured website origin");
        check(SimulationPresentation.Speeds.SequenceEqual(new[] { 1, 2, 4, 8, 16, 32, 64 }) && SimulationPresentation.Speed(Status("playing")) == 8,
            "simulation offers all supported speeds and reflects backend speed");
        var sample = JsonSerializer.SerializeToElement(new { id = "fixed-example", title = "十回合示例", description = "真实本机记录", completeness = "本机边界完整；视野之外不补造。", rounds = 10, byteLength = 32757744, available = true });
        check(SimulationPresentation.SampleTitle(sample) == "十回合示例" && SimulationPresentation.SampleDetails(sample).Contains("10 回合") &&
            SimulationPresentation.SampleDetails(sample).Contains("视野之外不补造"), "fixed sample selection retains its observed rounds and completeness limits");
        check(SimulationPresentation.SampleTitle(JsonSerializer.SerializeToElement(new { title = "固定示例", available = false })).Contains("不可用") &&
            SimulationPresentation.SampleDetails(default).Contains("请选择"), "missing sample files cannot masquerade as selectable complete logs");
    }
}
