using System.Net;
using System.Security.Cryptography;
using System.Text.Json;

namespace Zoo.Agent;

public sealed partial class AgentHost
{
    private sealed record IngestWebLogin(string Id, string DeviceToken, DateTimeOffset ExpiresAt,
        bool RememberMe, AccountSessionCredential? Previous, DeviceCredential? PreviousDevice, string Server);
    private IngestWebLogin? ingestWebLogin;
    private bool ingestAccountVerified;

    private async Task<JsonElement> BeginIngestWebLoginAsync(JsonElement args, CancellationToken ct)
    {
        bool accepted = NativePrivacyAccepted || args.TryGetProperty("privacyAccepted", out var agree)
            && agree.ValueKind == JsonValueKind.True && args.TryGetProperty("privacyVersion", out var version)
            && version.GetString() == PrivacyVersion;
        if (!accepted) throw new InvalidOperationException("首次使用请先阅读并同意隐私协议，再登录。");
        bool persist = !args.TryGetProperty("rememberMe", out var remember) || remember.ValueKind switch
        {
            JsonValueKind.True => true, JsonValueKind.False => false,
            _ => throw new ArgumentException("记住我选项必须是布尔值。")
        };
        await nativeGate.WaitAsync(ct);
        try
        {
            if (CaptureStopping) throw new InvalidOperationException("采集后台正在退出，请重新打开后登录。");
            if (!DeliveryDrained && !IsIngestDevice(credential))
                throw new InvalidOperationException("原设备还有待同步记录，请先恢复原登录并完成同步，再重新配对；本地记录已保留。");
            lock (webLoginSync) ingestWebLogin = null;
            using var client = new IngestV2Client(serverUrl, httpHandler);
            var result = await client.CreatePairingAsync(ct);
            string id = result.GetProperty("pairingId").GetString() ?? "";
            string code = result.GetProperty("code").GetString() ?? "";
            string token = result.GetProperty("deviceToken").GetString() ?? "";
            var expires = DateTimeOffset.FromUnixTimeMilliseconds(result.GetProperty("expiresAt").GetInt64());
            if (!Guid.TryParseExact(id, "D", out _) || code.Length != 12 || code.Any(c => !char.IsAsciiHexDigit(c))
                || token.Length is < 24 or > 200 || token.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not '_' and not '-')
                || expires <= DateTimeOffset.UtcNow || expires > DateTimeOffset.UtcNow.AddMinutes(10))
                throw new InvalidDataException("网页登录配对信息无效，请重新发起。");
            var uri = serverUrl.TrimEnd('/') + "/collector-pairing.html?code=" + Uri.EscapeDataString(code);
            lock (webLoginSync) ingestWebLogin = new(id, token, expires, persist, accountSession, credential, serverUrl);
            return AgentJson.Element(new { status = "web_authorization_required", authorizationId = id,
                verificationUri = uri, expiresAt = expires });
        }
        finally { nativeGate.Release(); }
    }

    private async Task<JsonElement> PollIngestWebLoginAsync(CancellationToken ct)
    {
        await nativeGate.WaitAsync(ct);
        try
        {
            IngestWebLogin pending;
            lock (webLoginSync) pending = ingestWebLogin ?? throw new InvalidOperationException("请先发起网页登录。");
            if (pending.Server != serverUrl || pending.Previous != accountSession || pending.PreviousDevice != credential)
                throw new InvalidOperationException("登录状态已变化，请重新发起网页登录。");
            if (pending.ExpiresAt <= DateTimeOffset.UtcNow)
            {
                lock (webLoginSync) if (ReferenceEquals(ingestWebLogin, pending)) ingestWebLogin = null;
                return AgentJson.Element(new { status = "expired" });
            }
            using var client = new IngestV2Client(serverUrl, httpHandler);
            JsonElement result;
            try { result = await client.LoginAsync(pending.DeviceToken, ct); }
            catch (HttpRequestException error) when (error.StatusCode == HttpStatusCode.Unauthorized)
            { return AgentJson.Element(new { status = "pending" }); }
            if (CaptureStopping) return AgentJson.Element(new { status = "cancelled" });
            JsonElement? existingDeviceLogin = null;
            if (!DeliveryDrained && IsIngestDevice(pending.PreviousDevice))
            {
                // Browser approval proves the account; only the original device
                // can authorize the original capture and its durable outbox.
                try { existingDeviceLogin = await client.LoginAsync(pending.PreviousDevice!.DeviceToken, ct); }
                catch (HttpRequestException error) when (error.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                { throw new InvalidOperationException("原设备授权已失效，待同步记录已保留；不能用新设备替换旧记录的归属。", error); }
            }
            await gate.WaitAsync(ct);
            try
            {
                lock (webLoginSync)
                {
                    if (!ReferenceEquals(ingestWebLogin, pending)) return AgentJson.Element(new { status = "cancelled" });
                    if (CaptureStopping || Shutdown.IsCancellationRequested)
                    { ingestWebLogin = null; return AgentJson.Element(new { status = "cancelled" }); }
                    if (pending.ExpiresAt <= DateTimeOffset.UtcNow)
                    { ingestWebLogin = null; return AgentJson.Element(new { status = "expired" }); }
                    ApplyIngestLogin(result, pending, existingDeviceLogin);
                    ingestWebLogin = null;
                }
            }
            finally { gate.Release(); }
            return AgentJson.Element(Status());
        }
        catch (HttpRequestException error) when (ingestWebLogin is not null
            && (error.StatusCode is null || (int)error.StatusCode >= 500 || error.StatusCode == HttpStatusCode.TooManyRequests))
        { return IngestLoginRetry("连接暂时中断，正在重试网页授权；本地记录已保留。",
            error.Data["retryAfter"] is int seconds ? Math.Clamp(seconds, 1, 3600) : 3); }
        catch (Exception error) when (ingestWebLogin is not null && error is IOException or UnauthorizedAccessException or CryptographicException)
        { return IngestLoginRetry("登录凭据暂时无法保存，正在重试；本地记录已保留。"); }
        catch (OperationCanceledException) when (ingestWebLogin is not null && !ct.IsCancellationRequested)
        { return IngestLoginRetry("连接超时，正在重试网页授权；本地记录已保留。"); }
        finally { nativeGate.Release(); }
    }

    private static JsonElement IngestLoginRetry(string message, int retryAfterSeconds = 3) =>
        AgentJson.Element(new { status = "retry", retryAfterSeconds, message });

    private static bool IsIngestDevice(DeviceCredential? device) =>
        device is { ServerRecoveryEpoch: "ingest-v2", ProfileDigest: "ingest-v2-semantic-v1" };

    private void ApplyIngestLogin(JsonElement result, IngestWebLogin pending, JsonElement? existingDeviceLogin)
    {
        if (pending.Server != serverUrl || pending.Previous != accountSession || pending.PreviousDevice != credential)
            throw new InvalidOperationException("登录状态已变化，请重新发起网页登录。");
        string owner = result.GetProperty("accountId").GetString() ?? "";
        string sessionToken = result.GetProperty("sessionToken").GetString() ?? "";
        if (string.IsNullOrWhiteSpace(owner) || owner.Length > 128 || string.IsNullOrWhiteSpace(sessionToken))
            throw new InvalidDataException("网页尚未确认账号身份，请重新发起登录。");
        bool resumeDevice = !DeliveryDrained;
        if (resumeDevice)
        {
            string? knownOwner = store.GetSetting("nativeAccountId");
            if (!IsIngestDevice(credential) || existingDeviceLogin is not { } proof
                || proof.GetProperty("accountId").GetString() != owner
                || pending.Previous is { } previous && previous.AccountId != owner
                || !string.IsNullOrWhiteSpace(knownOwner) && knownOwner != owner)
                throw new InvalidOperationException("原账号还有待同步记录，请在网页使用原账号登录；本地记录已保留。");
            sessionToken = proof.GetProperty("sessionToken").GetString() ?? "";
            if (string.IsNullOrWhiteSpace(sessionToken) || ingestV2Session is null)
                throw new InvalidDataException("原设备登录信息无效；本地记录已保留。");
        }
        string name = result.TryGetProperty("accountName", out var accountName) && accountName.ValueKind == JsonValueKind.String
            ? accountName.GetString() ?? owner : pending.Previous?.AccountId == owner ? pending.Previous.AccountName : owner;
        var session = new AccountSessionCredential(sessionToken, owner, name, serverUrl, PrivacyVersion)
            { Protocol = "ingest-v2", RememberMe = pending.RememberMe };
        var received = resumeDevice ? credential!
            : new DeviceCredential(pending.DeviceToken, pending.Id, "ingest-v2", "ingest-v2-semantic-v1");
        if (!resumeDevice) { store.ValidateBindCapture(received.CaptureId); credentialStore.Save(received); }
        if (pending.RememberMe) accountSessions.Save(session); else accountSessions.Clear();
        if (resumeDevice) ingestV2Session!.ResumeLogin(existingDeviceLogin!.Value, owner);
        else { store.BindCapture(received); credential = received; InitializeIngestV2(received); }
        ingestV2Session!.RequireAccount(owner);
        accountSession = session; ingestAccountVerified = true; rememberMe = pending.RememberMe;
        SaveNativeAccountOwner(session);
        store.SetSetting("nativeRememberMe", rememberMe ? "true" : "false");
        store.SetSetting("nativePrivacyVersion", PrivacyVersion); store.SetSetting("nativePrivacyServer", serverUrl);
        store.SetSetting("nativeMode", "true"); store.SetSetting("nativePaused", "false");
        store.SetSetting("nativeReauthenticationRequired", "false");
        nativeTaskBindingReady = false;
        if (!resumeDevice) { nativeRoomId = null; boundGameSession = null; }
        else { nativeRoomId ??= store.GetSetting("nativeRoomId"); boundGameSession ??= store.GetSetting("nativeGameSessionId"); }
        nativeTaskBindingError = null; lastError = null;
        captureEnabled = false; store.SetSetting("captureEnabled", "false");
        nativeConnectionState = "waiting_room"; nextNativeHandshake = DateTimeOffset.MinValue;
        if (!resumeDevice) (collector as LocalSemanticCollector)?.UseIngestRouting();
        (collector as LocalSemanticCollector)?.ArmNativeInput(logDirectory);
    }

    private async Task TickIngestAccountAsync(CancellationToken ct)
    {
        if (accountSession is null || credential is null || ingestV2Session is null || !NativePrivacyAccepted
            || CaptureStopping || NativeReauthenticationRequired) return;
        if (store.GetSetting("nativePaused") == "true" && ingestAccountVerified)
        { nativeConnectionState = "paused"; ingestV2Session.ClearCompanionContext(); return; }
        if (DateTimeOffset.UtcNow < nextNativeHandshake || !await nativeGate.WaitAsync(0, ct)) return;
        try
        {
            if (accountSession is null || credential is null || CaptureStopping) return;
            nextNativeHandshake = DateTimeOffset.UtcNow.AddSeconds(5);
            if (ingestV2Session.SessionToken is null)
            {
                var login = await ingestV2Session.LoginAsync(ct);
                if (CaptureStopping) return;
                if (login.GetProperty("accountId").GetString() != accountSession.AccountId)
                {
                    ingestV2Session.RequireRecovery(requireLogin: true); ingestAccountVerified = false;
                    store.SetSetting("nativeReauthenticationRequired", "true");
                    captureEnabled = false; store.SetSetting("captureEnabled", "false");
                    nativeConnectionState = "authorization_required";
                    lastError = "保存的设备与登录账号不一致，请重新网页登录；本地记录已保留。";
                    return;
                }
                ingestAccountVerified = true;
            }
            if (CaptureStopping) return;
            // Pausing collection must not prevent a remembered account from
            // being verified on cold startup. Keep collection and room reads paused.
            if (store.GetSetting("nativePaused") == "true")
            { nativeConnectionState = "paused"; ingestV2Session.ClearCompanionContext(); return; }
            try { await ingestV2Session.RefreshStatusAsync(ct); }
            catch (HttpRequestException error) when (error.StatusCode == HttpStatusCode.Unauthorized)
            {
                // A short-lived ingest session can expire while the remembered
                // device remains valid. Revalidate its owner on the next tick.
                ingestV2Session.RequireRecovery(requireLogin: true);
                ingestAccountVerified = false;
                captureEnabled = false; store.SetSetting("captureEnabled", "false");
                nativeConnectionState = "connecting"; nextNativeHandshake = DateTimeOffset.MinValue;
                return;
            }
            await gate.WaitAsync(ct);
            try
            {
                if (CaptureStopping || accountSession is null || store.GetSetting("nativePaused") == "true") return;
                nativeRoomId = ingestV2Session.RoomId;
                // Assignment display is website-owned and available before a
                // Hearthstone game starts. Skill actions remain on the website.
                nativeTaskBindingReady = ingestV2Session.GetCompanionContext(accountSession.AccountId) is not null;
                nativeConnectionState = ingestV2Session.WebState switch
                { "in_room" => "waiting_game", "ambiguous_room" => "ambiguous_room", _ => "waiting_room" };
                captureEnabled = ingestV2Session.WebState == "in_room";
                if (captureEnabled && captureReads.IsCancellationRequested) { captureReads.Dispose(); captureReads = new(); }
                store.SetSetting("captureEnabled", captureEnabled ? "true" : "false");
                lastNativeHandshake = DateTimeOffset.UtcNow; lastError = null;
            }
            finally { gate.Release(); }
        }
        catch (HttpRequestException error) when (error.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            ingestV2Session.ClearCompanionContext(); nativeTaskBindingReady = false;
            ingestAccountVerified = false; captureEnabled = false; store.SetSetting("captureEnabled", "false");
            store.SetSetting("nativeReauthenticationRequired", "true"); nativeConnectionState = "authorization_required";
            lastError = "登录已失效，请重新网页登录；本地记录已保留。";
        }
        catch (Exception error) when (error is HttpRequestException or IOException or InvalidDataException or OperationCanceledException)
        {
            ingestV2Session.ClearCompanionContext(); nativeTaskBindingReady = false;
            captureEnabled = false; store.SetSetting("captureEnabled", "false");
            nativeConnectionState = "offline"; lastError = "网站暂时无法连接，正在自动重试；本地记录已保留。";
        }
        finally { nativeGate.Release(); }
    }
}
