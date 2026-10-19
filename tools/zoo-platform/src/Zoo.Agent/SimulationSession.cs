using System.Globalization;
using System.Text.Json;

namespace Zoo.Agent;

public sealed partial class AgentHost
{
    private SimulationPlayback? playback;
    private string? simulationPath, simulationRunId, simulationBoundSession, simulationError;
    private string? simulationSampleId;
    private long simulationSize;
    private string simulationState = "idle";
    private bool simulationMode, simulationFinalized;
    private double simulationSpeed = 1;
    private bool IsSimulation => simulationMode;
    private string? ActiveInputPath => IsSimulation ? simulationPath : options.FixtureInput;

    private async Task<JsonElement> ExecuteSimulationAsync(string operation, JsonElement args, CancellationToken ct)
    {
        await nativeGate.WaitAsync(ct);
        try
        {
            await gate.WaitAsync(ct);
            try
            {
                if (accountSession is null || !NativePrivacyAccepted) throw new InvalidOperationException("请先登录网站账号，再使用日志模拟。");
                if (options.DiagnosticRaw) throw new InvalidOperationException("原始日志诊断模式不支持事件模拟。");
                switch (operation)
                {
                    case "simulationSamples":
                        return AgentJson.Element(ReplaySampleCatalog.Snapshot(serverUrl));
                    case "simulationSelect":
                        if (IsSimulation && simulationState is "seating" or "playing" or "paused" or "syncing") throw new InvalidOperationException("请先结束当前模拟，再选择其它日志。");
                        string? sampleId = args.TryGetProperty("sampleId", out var sample) ? sample.GetString() : null;
                        string selected = SimulationPlayback.Validate(sampleId is null ? args.GetProperty("path").GetString() ?? ""
                            : ReplaySampleCatalog.Resolve(sampleId, serverUrl));
                        simulationSampleId = sampleId;
                        simulationPath = selected; simulationSize = new FileInfo(selected).Length;
                        simulationState = "ready"; simulationError = null;
                        break;
                    case "simulationStart":
                        if (!args.TryGetProperty("authorized", out var accepted) || accepted.ValueKind != JsonValueKind.True) throw new InvalidOperationException("请先选择日志并明确开始模拟。");
                        if (simulationPath is null) throw new InvalidOperationException("请先选择本机 Power 日志。");
                        if (simulationSampleId is not null) simulationPath = ReplaySampleCatalog.Resolve(simulationSampleId, serverUrl);
                        if (!DeliveryDrained) throw new InvalidOperationException("已有事件仍在同步，请等传输队列排空后再开始新模拟；这些事件不会被清除。");
                        if (IsSimulation && simulationState is "seating" or "playing" or "syncing") throw new InvalidOperationException("当前模拟仍在运行，请先暂停或等待完成。");
                        double speed = args.TryGetProperty("speed", out var rate) ? rate.GetDouble() : simulationSpeed;
                        var next = new SimulationPlayback(simulationPath, speed);
                        next.Pause();
                        captureReads.Cancel();
                        collector.Stop(); collector.Dispose(); CloseSourcesForModeSwitch(); playback?.Dispose(); playback = next;
                        simulationMode = true; simulationRunId = Guid.NewGuid().ToString(); simulationBoundSession = null;
                        simulationState = "seating"; simulationFinalized = false; simulationError = null; simulationSpeed = speed; simulationSize = next.TotalBytes;
                        boundGameSession = null; nativeRoomId = null;
                        store.SetSetting("nativeGameSessionId", ""); store.SetSetting("nativeRoomId", "");
                        // The same original file gets a fresh source epoch on
                        // every explicit run. Its old observations stay immutable.
                        store.SetSetting("semanticSkipResume", "true");
                        collector = new LocalSemanticCollector(store, options with { FixtureInput = simulationPath,
                            StartFromEnd = false, PersistSemanticJournal = false, SimulationRunId = simulationRunId }, readLimit: () => playback?.ReadLimit ?? 0);
                        ((LocalSemanticCollector)collector).EnableNativeRouting();
                        store.SetSetting("nativePaused", "false"); captureEnabled = false; store.SetSetting("captureEnabled", "false");
                        if (captureReads.IsCancellationRequested) { captureReads.Dispose(); captureReads = new(); }
                        nextNativeHandshake = DateTimeOffset.MinValue; lastError = null;
                        break;
                    case "simulationPause":
                        if (!IsSimulation || simulationState != "playing") throw new InvalidOperationException("当前没有正在播放的模拟。");
                        playback!.Pause(); simulationState = "paused";
                        break;
                    case "simulationResume":
                        if (!IsSimulation || simulationState != "paused") throw new InvalidOperationException("当前没有已暂停的模拟。");
                        playback!.Resume(); simulationState = "playing";
                        break;
                    case "simulationSpeed":
                        double changed = args.GetProperty("speed").GetDouble(); SimulationPlayback.ValidateSpeed(changed);
                        playback?.SetSpeed(changed); simulationSpeed = changed;
                        break;
                    case "simulationLive":
                        if (!DeliveryDrained) throw new InvalidOperationException("模拟事件仍在同步，请等队列排空后再返回实战；已发送的模拟记录会保留。");
                        captureReads.Cancel();
                        collector.Stop(); collector.Dispose(); CloseSourcesForModeSwitch(); playback?.Dispose(); playback = null;
                        simulationMode = false; simulationState = simulationPath is null ? "idle" : "ready";
                        simulationRunId = null; simulationBoundSession = null; simulationError = null;
                        boundGameSession = null; nativeRoomId = null;
                        store.SetSetting("nativeGameSessionId", ""); store.SetSetting("nativeRoomId", "");
                        collector = new LocalSemanticCollector(store, options);
                        ((LocalSemanticCollector)collector).EnableNativeRouting();
                        store.SetSetting("nativePaused", "false"); nextNativeHandshake = DateTimeOffset.MinValue;
                        captureEnabled = false; store.SetSetting("captureEnabled", "false"); nativeConnectionState = "connecting";
                        break;
                    default: throw new ArgumentException("不支持的模拟命令。");
                }
                return AgentJson.Element(Status());
            }
            finally { gate.Release(); }
        }
        finally { nativeGate.Release(); }
    }

    private void TickSimulationCompletion()
    {
        if (!IsSimulation || simulationState == "seating" || playback?.InputEnded != true || collector is not LocalSemanticCollector semantic) return;
        if (semantic.HasPendingCommit) return;
        if (semantic.HasPendingNativeInput && semantic.PendingGameSessionId is null)
        { FailSimulation("日志结束时开局定义仍不完整，无法绑定新的模拟房间；请换用完整日志。"); return; }
        // A fixed source with an unterminated last line leaves the parser's
        // partial-line buffer nonempty by design; it is still safe to finalize
        // the complete preceding events and mark the run incomplete.
        if ((!semantic.CaughtUp && !playback.PartialTail) || semantic.HasPendingNativeInput) return;
        if (!simulationFinalized)
        {
            semantic.FinishSimulationInput(); simulationFinalized = true;
            var game = semantic.CurrentStatus;
            simulationError = game.SessionId is null ? "日志中未观察到完整开局，未生成可判定的对局。"
                : playback.PartialTail ? "日志末行不完整，已保留之前的完整行；未完成战斗仍需核对。"
                : game.Active ? "日志输入已结束，但未观察到本局结束；已知回合保留，缺失部分不补造。" : null;
        }
        simulationState = DeliveryDrained ? "completed" : "syncing";
    }
    private void FailSimulation(string message) { playback?.Pause(); simulationError = message; simulationState = "failed"; }
    private void CloseSourcesForModeSwitch()
    {
        // Closing a previous mode's cursors is metadata only. Letting the next
        // collector discover them as missing could attach a gap to its new game.
        foreach (var source in store.SemanticSources().Where(source => source.Status == "open"))
            store.CommitSemantic(source, source with { Status = "closed" }, [], []);
    }
    private SimulationStatus SimulationSnapshot()
    {
        bool ready = simulationState is "idle" or "ready";
        return new() { State = simulationState, FileName = simulationPath is null ? null : Path.GetFileName(simulationPath), Path = simulationPath,
            RunId = ready ? null : simulationRunId, Speed = simulationSpeed,
            PositionBytes = (ready ? 0 : (collector as LocalSemanticCollector)?.ConsumedInputBytes ?? 0).ToString(CultureInfo.InvariantCulture),
            TotalBytes = simulationSize.ToString(CultureInfo.InvariantCulture), ElapsedSeconds = ready ? 0 : playback?.ElapsedSeconds ?? 0,
            DurationSeconds = ready ? null : playback?.DurationSeconds, Error = simulationError };
    }
    private void ResetSimulationOnLogout()
    {
        if (!IsSimulation && playback is null) { simulationPath = null; simulationState = "idle"; return; }
        playback?.Dispose(); playback = null; collector.Dispose();
        simulationMode = false; simulationPath = null; simulationRunId = null; simulationBoundSession = null;
        simulationState = "idle"; simulationError = null; simulationSize = 0;
        collector = options.DiagnosticRaw ? new SourceCollector(store, options) : new LocalSemanticCollector(store, options);
    }
}
