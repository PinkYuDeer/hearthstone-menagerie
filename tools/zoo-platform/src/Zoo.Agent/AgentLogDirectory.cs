using System.Text.Json;

namespace Zoo.Agent;

public sealed partial class AgentHost
{
    private async Task<JsonElement> ChangeLogDirectoryAsync(JsonElement args, CancellationToken ct)
    {
        // This operation grants only a new local read path. It cannot change
        // the deployment website or transfer existing evidence to another owner.
        if (args.ValueKind != JsonValueKind.Object || args.EnumerateObject().Any(property => property.Name is not ("logDirectory" or "authorized")))
            throw new ArgumentException("更换日志目录只接受目录和本次读取授权。");
        if (!args.TryGetProperty("authorized", out var authorized) || authorized.ValueKind != JsonValueKind.True)
            throw new InvalidOperationException("更换目录需要用户明确授权读取所选日志目录。");
        string nextDirectory = ValidateLogDirectory(args.TryGetProperty("logDirectory", out var selected) ? selected.GetString() : null);
        bool reconnect = false;
        // Native handshakes take the same lock order. No old handshake result
        // may reopen a revoked handle or bind a candidate from the previous path.
        await nativeGate.WaitAsync(ct);
        try
        {
            await gate.WaitAsync(ct);
            try
            {
                if (options.FixtureInput is not null)
                    throw new InvalidOperationException("测试输入期间不能更换游戏日志目录。");
                if (collector is not LocalSemanticCollector semantic)
                    throw new InvalidOperationException("原始日志诊断模式不支持在线更换目录，请先停止采集。");
                if (semantic.CurrentStatus.Active || semantic.IsBootstrapping || semantic.HasPendingNativeInput)
                    throw new InvalidOperationException("当前对局仍在进行或正在识别开局，请在对局结束后更换日志目录。");
                // A parsed batch is evidence too. Commit it or reject the change;
                // ResetNativeUser must never discard a volatile pending batch.
                if (semantic.HasPendingCommit)
                {
                    semantic.RetryPendingCommit();
                    if (lastError == localCommitError) lastError = null;
                    localCommitError = null;
                    if (accountSession is not null && semantic.BoundNativeSessionId is string restored) boundGameSession = restored;
                }
                if (string.Equals(logDirectory, nextDirectory, StringComparison.OrdinalIgnoreCase)) return AgentJson.Element(Status());

                bool wasEnabled = captureEnabled;
                bool wasPaused = store.GetSetting("nativePaused") == "true";
                // Persist a safe stopped state before invalidating any handle.
                // A failed local metadata write leaves the queue and pause intact.
                store.SetSetting("captureEnabled", "false"); captureEnabled = false;
                if (accountSession is not null) store.SetSetting("nativePaused", "true");
                captureReads.Cancel(); semantic.Stop(); CloseSourcesForModeSwitch();
                if (options.PersistSemanticJournal)
                    store.CommitSemantic(null, null, [], [], gameStartInputIndex: 0);
                semantic.ResetNativeUser();
                if (accountSession is not null) semantic.EnableNativeRouting();
                // Keep host/store receiver ownership for queued events. The reset
                // parser has no live game, so the handshake reports gameActive=false.
                logDirectory = nextDirectory; store.SetSetting("logDirectory", logDirectory);
                semantic.ArmNativeInput(logDirectory);
                nextIdentityPoll = DateTimeOffset.MinValue; nextPlanPoll = DateTimeOffset.MinValue;
                if (accountSession is not null)
                {
                    store.SetSetting("nativePaused", wasPaused ? "true" : "false");
                    reconnect = !wasPaused && NativePrivacyAccepted;
                    if (reconnect) { nextNativeHandshake = DateTimeOffset.MinValue; nativeConnectionState = "connecting"; }
                }
                else if (wasEnabled && !NativeLoginRequired)
                {
                    if (captureReads.IsCancellationRequested) { captureReads.Dispose(); captureReads = new(); }
                    store.SetSetting("captureEnabled", "true"); captureEnabled = true;
                }
            }
            finally { gate.Release(); }
        }
        finally { nativeGate.Release(); }
        if (reconnect) await TickNativeSessionAsync(ct);
        return AgentJson.Element(Status());
    }
    private void CloseSourcesForModeSwitch()
    {
        // Closing the previous directory's cursors is metadata only. Letting the next
        // collector discover them as missing could attach a gap to its new game.
        foreach (var source in store.SemanticSources().Where(source => source.Status == "open"))
            store.CommitSemantic(source, source with { Status = "closed" }, [], []);
    }
}
