using System.Net;
using System.Text.Json;

namespace Zoo.Agent;

public sealed partial class AgentHost
{
    private bool nativeTaskBindingReady;
    private string? nativeTaskBindingError;
    private bool nativeReceiverMembershipRejected;
    private JsonElement? IngestCompanionContext => !CaptureStopping && accountSession?.Protocol == "ingest-v2" && ingestAccountVerified
        && nativeConnectionState is not ("offline" or "connecting" or "paused" or "authorization_required")
        ? ingestV2Session?.GetCompanionContext(accountSession.AccountId) : null;
    private bool NativeTaskBindingPending => accountSession is not null && (accountSession.Protocol == "ingest-v2"
        ? IngestCompanionContext is null : !nativeTaskBindingReady);

    private static bool IsMissingPlayerMembership(HttpRequestException error) =>
        error.StatusCode == HttpStatusCode.Forbidden && error.Data["platformCode"] is "active_player_membership_required";

    private JsonElement WaitingForTaskBinding() => AgentJson.Element(new
    {
        tasks = Array.Empty<object>(), devices = Array.Empty<object>(), roomBindingRequired = true,
        message = nativeTaskBindingError ?? "正在确认当前房间，任务会在连接恢复后自动更新。"
    });

    private void ConfirmNativeMembershipUnavailable()
    {
        nativeReceiverMembershipRejected = true; nativeTaskBindingReady = false;
        nativeTaskBindingError = DeliveryDrained
            ? "原房间成员身份已失效，正在自动寻找当前房间。（active_player_membership_required）"
            : "原房间成员身份已失效，旧房间仍有待同步记录；请保留缓存并联系支持对账。（active_player_membership_required）";
        lastError = nativeTaskBindingError;
        if (DeliveryDrained) nextNativeHandshake = DateTimeOffset.MinValue;
    }

    private async Task InvalidateNativeTaskBindingAsync(DeviceCredential? expected, CancellationToken ct, bool retryNow = true)
    {
        await gate.WaitAsync(ct);
        try
        {
            if (CaptureStopping || accountSession is null || credential != expected) return;
            // Keep the receiver credential and its journal: only a fresh account
            // handshake can select another receiver, after the old queue drains.
            nativeTaskBindingReady = false;
            nativeTaskBindingError = "当前房间成员身份已变化，正在自动重新连接；待同步记录保持原房间归属。（active_player_membership_required）";
            captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel();
            nativeConnectionState = store.GetSetting("nativePaused") == "true" ? "paused" : retryNow ? "connecting" : "waiting_room";
            lastError = nativeTaskBindingError;
            if (retryNow) nextNativeHandshake = DateTimeOffset.MinValue;
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> GetCurrentTasksAsync(CancellationToken ct)
    {
        if (accountSession?.Protocol == "ingest-v2")
        {
            await gate.WaitAsync(ct);
            try
            {
                var context = IngestCompanionContext;
                return AgentJson.Element(new { tasks = Array.Empty<object>(), devices = Array.Empty<object>(),
                    companionContext = context, roomBindingRequired = context is null });
            }
            finally { gate.Release(); }
        }
        var auth = credential;
        var session = accountSession;
        if (auth is null || NativeLoginRequired)
            return AgentJson.Element(new { tasks = Array.Empty<object>(), devices = Array.Empty<object>(), pairingRequired = true, loginRequired = NativeLoginRequired });
        if (NativeTaskBindingPending) return WaitingForTaskBinding();
        JsonElement tasks;
        try { tasks = await api.GetTasksAsync(auth, ct); }
        catch (HttpRequestException error) when (session is not null && IsMissingPlayerMembership(error))
        {
            await InvalidateNativeTaskBindingAsync(auth, ct);
            return WaitingForTaskBinding();
        }
        await gate.WaitAsync(ct);
        try
        {
            // A response from before a logout, receiver change or failed
            // membership check cannot reintroduce the old private task surface.
            if (credential != auth || accountSession != session || NativeTaskBindingPending) return WaitingForTaskBinding();
            return tasks;
        }
        finally { gate.Release(); }
    }
}
