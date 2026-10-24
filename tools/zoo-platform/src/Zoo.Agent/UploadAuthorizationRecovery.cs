using System.Net;
using System.Text.Json;

namespace Zoo.Agent;

// Only bounded, non-secret server codes and receiver identity are persisted.
// Neither a response body nor any account/device bearer belongs in diagnostics.
internal sealed record UploadAuthorizationFailure(string Code, int HttpStatus, string AccountId, string ServerUrl,
    string CaptureId, string ServerRecoveryEpoch, string ProfileDigest, string RoomId, string PlayerId,
    DateTimeOffset RetryNotBefore)
{
    internal const string Setting = "uploadAuthorizationFailure";
    internal bool Recoverable => Code is "unknown" or "device_token_required" or "device_token_invalid" or "active_player_membership_required";
    internal static string SafeCode(object? value) => value is string text && text.Length is > 0 and <= 96
        && text.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-') ? text : "unknown";
    internal static UploadAuthorizationFailure? Read(SpoolStore store)
    {
        string? value = store.GetSetting(Setting);
        if (string.IsNullOrEmpty(value)) return null;
        try { return JsonSerializer.Deserialize<UploadAuthorizationFailure>(value, AgentJson.Options); }
        catch (JsonException) { return null; }
    }
    internal static UploadAuthorizationFailure Save(SpoolStore store, DeviceCredential credential, HttpRequestException error, DateTimeOffset now)
    {
        var failure = new UploadAuthorizationFailure(SafeCode(error.Data["platformCode"]), (int)error.StatusCode!,
            store.GetSetting("nativeAccountId") ?? "", store.GetSetting("serverUrl") ?? "", credential.CaptureId,
            credential.ServerRecoveryEpoch, credential.ProfileDigest, store.GetSetting("nativeRoomId") ?? "",
            store.GetSetting("nativePlayerId") ?? "", now.AddSeconds(5));
        store.SetSetting(Setting, JsonSerializer.Serialize(failure, AgentJson.Options));
        return failure;
    }
}

public sealed partial class AgentHost
{
    private readonly Func<DateTimeOffset> nativeSessionClock;
    private bool NativeReauthenticationRequired => store.GetSetting("nativeReauthenticationRequired") == "true";
    private bool AuthorizationUploadPaused => store.GetSetting("uploadPausedReason")?.StartsWith("authorization_required", StringComparison.Ordinal) == true;

    private void PauseNativeCapture(bool discardParser)
    {
        captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel();
        // Stop means an explicit authorization boundary and skips unread bytes.
        // A temporary device refusal must keep the parser and source cursor alive.
        if (discardParser) collector.Stop();
    }

    private void RequireNativeReauthentication(HttpRequestException error)
    {
        store.SetSetting("nativeReauthenticationRequired", "true");
        store.SetSetting("nativeAuthorizationFailureCode", UploadAuthorizationFailure.SafeCode(error.Data["platformCode"]));
        nativeTaskBindingReady = false; PauseNativeCapture(discardParser: true);
        nativeConnectionState = "authorization_required";
        lastError = "网站登录已失效，请重新登录；待同步事件已保留。";
    }

    private bool MayRecoverUploadAuthorization(DeviceCredential received, string roomId, string playerId, AccountSessionCredential session)
    {
        if (!AuthorizationUploadPaused || credential is null || NativeReauthenticationRequired
            || store.GetSetting("nativePaused") == "true" || store.GetSetting("recoveryRequired") == "true") return false;
        var saved = UploadAuthorizationFailure.Read(store);
        // Pre-0.1.19 pauses lost their HTTP code. A fresh account handshake must
        // prove the original immutable capture/epoch/room before its queue moves.
        // Old versions did not persist playerId; that capture is still server-bound
        // to exactly one player. New pauses require its explicit player match too.
        if (saved is null && !string.IsNullOrEmpty(store.GetSetting(UploadAuthorizationFailure.Setting))) return false;
        if (saved is { Recoverable: false } || saved is not null && (nativeSessionClock() < saved.RetryNotBefore
            || string.IsNullOrWhiteSpace(saved.PlayerId) || string.IsNullOrWhiteSpace(saved.ServerUrl)
            || string.IsNullOrWhiteSpace(saved.ProfileDigest))) return false;
        string owner = saved?.AccountId ?? store.GetSetting("nativeAccountId") ?? "";
        string oldRoom = saved?.RoomId ?? store.GetSetting("nativeRoomId") ?? "";
        string oldPlayer = saved?.PlayerId ?? store.GetSetting("nativePlayerId") ?? "";
        return !string.IsNullOrWhiteSpace(received.CaptureId) && !string.IsNullOrWhiteSpace(received.ServerRecoveryEpoch)
            && !string.IsNullOrWhiteSpace(received.ProfileDigest) && !string.IsNullOrWhiteSpace(received.DeviceToken)
            && owner.Length > 0 && owner == session.AccountId && oldRoom.Length > 0 && oldRoom == roomId
            && (oldPlayer.Length == 0 || oldPlayer == playerId)
            && (saved?.ServerUrl ?? serverUrl) == serverUrl
            && (saved?.CaptureId ?? credential.CaptureId) == received.CaptureId && credential.CaptureId == received.CaptureId
            && (saved?.ServerRecoveryEpoch ?? credential.ServerRecoveryEpoch) == received.ServerRecoveryEpoch
            && credential.ServerRecoveryEpoch == received.ServerRecoveryEpoch
            && (saved?.ProfileDigest ?? credential.ProfileDigest) == received.ProfileDigest;
    }
}
