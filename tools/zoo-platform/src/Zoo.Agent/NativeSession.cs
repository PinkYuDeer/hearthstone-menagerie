using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Zoo.Agent;

public interface IAccountSessionStore
{
    AccountSessionCredential? Load();
    void Save(AccountSessionCredential session);
    void Clear();
}

public sealed class MemoryAccountSessionStore : IAccountSessionStore
{
    private AccountSessionCredential? value;
    public AccountSessionCredential? Load() => value;
    public void Save(AccountSessionCredential session) => value = session;
    public void Clear() => value = null;
}

public sealed class DpapiAccountSessionStore(string directory) : IAccountSessionStore
{
    private readonly string path = Path.Combine(directory, "account.dpapi");
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Zoo.Account.Session.v1");
    public AccountSessionCredential? Load()
    {
        if (!File.Exists(path)) return null;
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("登录凭据需要 Windows 当前用户加密。");
        byte[] plain = ProtectedData.Unprotect(File.ReadAllBytes(path), Entropy, DataProtectionScope.CurrentUser);
        try { return JsonSerializer.Deserialize<AccountSessionCredential>(plain, AgentJson.Options) ?? throw new InvalidDataException("登录凭据损坏，请重新登录。"); }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }
    public void Save(AccountSessionCredential session)
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("登录凭据需要 Windows 当前用户加密。");
        byte[] plain = JsonSerializer.SerializeToUtf8Bytes(session, AgentJson.Options);
        try
        {
            byte[] encrypted = ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
            string temporary = path + ".tmp";
            using (var file = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough)) { file.Write(encrypted); file.Flush(true); }
            File.Move(temporary, path, true);
        }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }
    public void Clear()
    {
        File.Delete(path);
        // A failed remembered save can leave its encrypted staging file.
        File.Delete(path + ".tmp");
    }
}

public sealed partial class AgentHost
{
    public const string PrivacyVersion = "2026-10-16";
    private IAccountSessionStore accountSessions = null!;
    private AccountSessionCredential? accountSession;
    private readonly SemaphoreSlim nativeGate = new(1, 1);
    private DateTimeOffset nextNativeHandshake, lastNativeHandshake;
    private string nativeConnectionState = "consent_required";
    private string? nativeRoomId, boundGameSession;
    private string? closedNativeGameSession;
    private bool rememberMe = true;
    private readonly object webLoginSync = new();
    // Device credentials retain queued capture ownership, but cannot authorize
    // native UI actions or collection until the account is logged in again.
    private bool NativeLoginRequired => accountSession is null && store.GetSetting("nativeMode") == "true";
    private bool NativePrivacyAccepted => store.GetSetting("nativePrivacyVersion") == PrivacyVersion
        && store.GetSetting("nativePrivacyServer") == serverUrl;

    private void InitializeNativeSession(IAccountSessionStore sessions, AccountSessionCredential? savedSession)
    {
        accountSessions = sessions; accountSession = savedSession;
        if (accountSession is not null && accountSession.ServerUrl != serverUrl) accountSession = null;
        rememberMe = accountSession?.RememberMe ?? store.GetSetting("nativeRememberMe") != "false";
        if (accountSession is { RememberMe: false }) { accountSession = null; accountSessions.Clear(); }
        nativeConnectionState = NativePrivacyAccepted ? "login_required" : "consent_required";
        if (NativeLoginRequired || !options.PersistSemanticJournal && !options.DiagnosticRaw)
        { captureEnabled = false; store.SetSetting("captureEnabled", "false"); }
        if (accountSession is not null && NativePrivacyAccepted)
        {
            nativeConnectionState = "connecting";
            boundGameSession = store.GetSetting("nativeGameSessionId");
            nativeRoomId = store.GetSetting("nativeRoomId");
            SaveNativeAccountOwner(accountSession);
            // Restored credentials reconnect automatically; no read happens
            // until the authenticated handshake succeeds for this launch.
            captureEnabled = false; store.SetSetting("captureEnabled", "false");
            if (accountSession.Protocol != "ingest-v2") (collector as LocalSemanticCollector)?.EnableNativeRouting(boundGameSession);
            else ingestV2Session?.RequireAccount(accountSession.AccountId);
            (collector as LocalSemanticCollector)?.ArmNativeInput(logDirectory);
        }
    }

    private async Task<JsonElement> GetUpdateAccessAsync(CancellationToken ct)
    {
        await nativeGate.WaitAsync(ct);
        try
        {
            if (accountSession is null || !NativePrivacyAccepted)
                throw new InvalidOperationException("请先登录网站账户，再下载伴侣更新。");
            JsonElement access;
            if (accountSession.Protocol == "ingest-v2")
                access = ingestV2Session is { } session ? await session.UpdateAccessAsync(ct)
                    : throw new InvalidOperationException("伴侣尚未连接网站，请稍后再检查更新。");
            else access = await api.UpdateAccessAsync(accountSession, ct);
            // Return only the short-lived, download-only capability through
            // the current-user pipe. The account session stays in the Agent.
            var token = access.GetProperty("token").GetString();
            var expiresAt = access.GetProperty("expiresAt").GetString();
            if (token is null || !token.StartsWith("zupdate_", StringComparison.Ordinal) || token.Length > 1500
                || token.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '_' or '-' or '.'))
                || !DateTimeOffset.TryParse(expiresAt, out var expiry) || expiry <= DateTimeOffset.UtcNow
                || expiry > DateTimeOffset.UtcNow.AddMinutes(11))
                throw new InvalidDataException("更新下载授权无效，请重试。");
            return AgentJson.Element(new { token, expiresAt });
        }
        catch (HttpRequestException error) when (error.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            await gate.WaitAsync(ct);
            try
            {
                RequireNativeReauthentication(error);
                lastError = "更新下载需要重新登录，已采集事件会保留。";
            }
            finally { gate.Release(); }
            throw new InvalidOperationException(lastError, error);
        }
        finally { nativeGate.Release(); }
    }

    private async Task<JsonElement> LoginNativeAsync(JsonElement args, CancellationToken ct)
    {
        bool accepted = NativePrivacyAccepted || args.TryGetProperty("privacyAccepted", out var agree) && agree.ValueKind == JsonValueKind.True
            && args.TryGetProperty("privacyVersion", out var version) && version.GetString() == PrivacyVersion;
        if (!accepted) throw new InvalidOperationException("首次使用请先阅读并同意隐私协议，再登录。");
        string name = args.TryGetProperty("name", out var n) ? n.GetString()?.Trim() ?? "" : "";
        string password = args.TryGetProperty("password", out var p) ? p.GetString() ?? "" : "";
        bool persist = !args.TryGetProperty("rememberMe", out var remember) || remember.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => throw new ArgumentException("记住我选项必须是布尔值。")
        };
        if (name.Length is < 1 or > 100 || password.Length is < 1 or > 1024) throw new ArgumentException("请输入网站的完整战网 ID 和密码。");
        await nativeGate.WaitAsync(ct);
        try
        {
            nativeConnectionState = "connecting";
            if (accountSession is not null && !DeliveryDrained && !string.Equals(name.Normalize(), accountSession.AccountName.Normalize(), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("旧账号还有待同步事件，请先用旧账号登录恢复同步，再切换账号。");
            var oldSession = accountSession;
            string? ownerId = oldSession?.AccountId ?? store.GetSetting("nativeAccountId");
            bool resumeDevice = oldSession is null && credential is not null && store.GetSetting("nativeMode") == "true" && !string.IsNullOrWhiteSpace(ownerId);
            var request = new Dictionary<string, object> { ["name"] = name, ["password"] = password, ["deviceName"] = Environment.MachineName, ["privacyVersion"] = PrivacyVersion };
            if (resumeDevice) request["resumeDeviceToken"] = credential!.DeviceToken;
            var result = await api.LoginAsync(request, ct, oldSession);
            ApplyNativeLoginResult(result, persist, oldSession, resumeDevice, ownerId);
            ingestWebLogin = null;
        }
        catch { nativeConnectionState = NativePrivacyAccepted ? "login_required" : "consent_required"; throw; }
        finally { nativeGate.Release(); }
        await TickNativeSessionAsync(ct);
        return AgentJson.Element(Status());
    }

    private void ApplyNativeLoginResult(JsonElement result, bool persist, AccountSessionCredential? oldSession, bool resumeDevice, string? ownerId)
    {
        if (CaptureStopping) throw new InvalidOperationException("采集后台正在退出，请重新打开后登录。");
        var account = result.GetProperty("account");
        var session = new AccountSessionCredential(result.GetProperty("sessionToken").GetString()!, account.GetProperty("id").GetString()!,
            account.GetProperty("name").GetString()!, serverUrl, PrivacyVersion) { RememberMe = persist };
        if (!DeliveryDrained && !string.IsNullOrWhiteSpace(ownerId) && session.AccountId != ownerId)
            throw new InvalidOperationException("旧账号还有待同步事件，请先用旧账号登录恢复同步，再切换账号。");
        if (persist) accountSessions.Save(session); else accountSessions.Clear();
        accountSession = session; rememberMe = persist; nativeTaskBindingReady = false; nativeTaskBindingError = null; nativeReceiverMembershipRejected = false;
        SaveNativeAccountOwner(session);
        store.SetSetting("nativeRememberMe", persist ? "true" : "false");
        store.SetSetting("nativePrivacyVersion", PrivacyVersion); store.SetSetting("nativePrivacyServer", serverUrl);
        if (store.GetSetting("nativeMode") != "true") store.SetSetting("nativePaused", "false");
        store.SetSetting("nativeMode", "true");
        store.SetSetting("nativeReauthenticationRequired", "false");
        // Fresh account authentication also authorizes update downloads. A
        // rejected old receiver remains paused independently of that account.
        nativeConnectionState = string.IsNullOrEmpty(store.GetSetting("uploadPausedReason")) ? "connecting" : "paused";
        if (resumeDevice)
        { boundGameSession = store.GetSetting("nativeGameSessionId"); nativeRoomId = store.GetSetting("nativeRoomId"); }
        else if (oldSession is null)
        { boundGameSession = null; nativeRoomId = null; closedNativeGameSession = null; store.SetSetting("nativeGameSessionId", ""); store.SetSetting("nativeRoomId", ""); }
        (collector as LocalSemanticCollector)?.EnableNativeRouting(boundGameSession);
        (collector as LocalSemanticCollector)?.ArmNativeInput(logDirectory);
        // Password/browser success authorizes an account, not an old receiver.
        // Only the following same-scope ready handshake may release its queue.
        lastError = string.IsNullOrEmpty(store.GetSetting("uploadPausedReason")) ? null : store.GetSetting("uploadPausedReason");
        nextNativeHandshake = DateTimeOffset.MinValue;
    }

    private async Task<JsonElement> LogoutNativeAsync(CancellationToken ct, bool discardPending = false)
    {
        await nativeGate.WaitAsync(ct);
        try
        {
            await gate.WaitAsync(ct);
            AccountSessionCredential? previous;
            try
            {
                if (!DeliveryDrained && !discardPending) throw new InvalidOperationException("仍有未发送事件。退出会清除这些记录，请明确确认后继续。");
                previous = accountSession; ingestWebLogin = null; captureEnabled = false; store.SetSetting("captureEnabled", "false");
                store.SetSetting("nativePaused", "true"); captureReads.Cancel(); collector.Stop();
                (collector as LocalSemanticCollector)?.ResetNativeUser();
                store.ResetLocalSession();
                if (credentialStore is IResettableCredentialStore reset) reset.Clear();
                credential = null;
                explicitLegacyAuthorization = false; store.SetSetting("nativeMode", "logged_out");
                accountSession = null; accountSessions.Clear(); nativeRoomId = null; boundGameSession = null; closedNativeGameSession = null;
                nativeTaskBindingReady = false; nativeTaskBindingError = null; nativeReceiverMembershipRejected = false;
                store.SetSetting("nativeAccountId", "");
                store.SetSetting("nativeGameSessionId", ""); store.SetSetting("nativeRoomId", "");
                nativeConnectionState = NativePrivacyAccepted ? "login_required" : "consent_required";
            }
            finally { gate.Release(); }
            if (previous is not null && previous.Protocol != "ingest-v2")
                try { await api.LogoutAsync(previous, ct); }
                catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or JsonException) { }
            return AgentJson.Element(Status());
        }
        finally { nativeGate.Release(); }
    }

    private void SaveNativeAccountOwner(AccountSessionCredential session)
    {
        // Bounded non-secret metadata is enough to verify queue ownership at
        // password-authenticated device recovery; no account bearer is stored.
        store.SetSetting("nativeAccountId", session.AccountId);
    }

    private async Task TickNativeSessionAsync(CancellationToken ct)
    {
        if (accountSession?.Protocol == "ingest-v2") { await TickIngestAccountAsync(ct); return; }
        if (CaptureStopping || accountSession is null || !NativePrivacyAccepted || NativeReauthenticationRequired) return;
        if (store.GetSetting("nativePaused") == "true") { nativeConnectionState = "paused"; return; }
        if (AuthorizationUploadPaused && UploadAuthorizationFailure.Read(store) is { } failure
            && (failure.Recoverable == false || nativeSessionClock() < failure.RetryNotBefore)) return;
        var semantic = collector as LocalSemanticCollector;
        if (semantic?.HasPendingCommit == true) return;
        // A restored CREATE_GAME can be staged before its shared UUID arrives.
        // Recovery must keep progressing even while a binding wait has paused
        // ordinary capture, or the next handshake can never prove the same game.
        if (!AuthorizationUploadPaused && closedNativeGameSession is null && semantic is not null)
        {
            await gate.WaitAsync(ct);
            try
            {
                if (accountSession is null || !NativePrivacyAccepted || NativeReauthenticationRequired
                    || CaptureStopping || store.GetSetting("nativePaused") == "true") return;
                if (semantic.RefreshPendingNativeRecovery(logDirectory)) return;
                semantic.RefreshPendingNativeConnectionIdentity(logDirectory);
            }
            catch (Exception error) when (error is InvalidDataException or InvalidOperationException)
            {
                // Recovery runs before the ordinary collector tick's fence.
                // Leave its cursor and queued receiver intact; do not Stop(),
                // which would revoke that boundary and clear the parser fault.
                captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel();
                nativeConnectionState = "waiting_game";
                lastError = "日志输入无法继续读取，采集已暂停：" + error.Message;
                return;
            }
            finally { gate.Release(); }
        }
        string? candidate = semantic?.PendingGameSessionId;
        bool recoveringBeforeNextGame = candidate is not null && !DeliveryDrained && AuthorizationUploadPaused;
        if (candidate is not null && !DeliveryDrained && !recoveringBeforeNextGame) return;
        // A staged new game cannot block recovery of the old immutable queue,
        // and its identity/context cannot be sent with the old receiver.
        if (recoveringBeforeNextGame) candidate = null;
        if (nativeSessionClock() < nextNativeHandshake) return;
        if (!await nativeGate.WaitAsync(0, ct)) return;
        try
        {
            var session = accountSession; if (CaptureStopping || session is null) return;
            nextNativeHandshake = nativeSessionClock().AddSeconds(5);
            if (closedNativeGameSession is not null && !AuthorizationUploadPaused)
            {
                // Closure revokes this game pin, never its immutable delivery
                // scope. Drain the original receiver before discovering another.
                if (!DeliveryDrained || store.GetSetting("recoveryRequired") == "true") return;
                await gate.WaitAsync(ct);
                try
                {
                    if (CaptureStopping || accountSession != session || store.GetSetting("nativePaused") == "true" || !DeliveryDrained
                        || NativeReauthenticationRequired || AuthorizationUploadPaused || store.GetSetting("recoveryRequired") == "true") return;
                    semantic?.RetireClosedNativeReceiver(logDirectory);
                    boundGameSession = null; nativeRoomId = null; closedNativeGameSession = null; candidate = null;
                    store.SetSetting("nativeGameSessionId", ""); store.SetSetting("nativeRoomId", ""); store.SetSetting("nativePlayerId", "");
                    nativeReceiverMembershipRejected = false;
                }
                finally { gate.Release(); }
            }
            if (nativeReceiverMembershipRejected && DeliveryDrained)
            {
                // The authority has explicitly rejected this old seat. Do not
                // bootstrap its still-running game into a newly found room.
                await gate.WaitAsync(ct);
                try
                {
                    if (accountSession != session || CaptureStopping || store.GetSetting("nativePaused") == "true") return;
                    semantic = collector as LocalSemanticCollector;
                    if (!DeliveryDrained) return;
                    semantic?.RetireRejectedNativeReceiver(logDirectory); candidate = null;
                }
                finally { gate.Release(); }
            }
            // A saved receiver owns queued evidence; it does not establish a
            // live game after restarting.
            bool retainReceiver = !DeliveryDrained || !nativeReceiverMembershipRejected && semantic?.CurrentStatus.SessionId == boundGameSession;
            string? gameSession = candidate ?? (retainReceiver && !string.IsNullOrWhiteSpace(boundGameSession) ? boundGameSession : null);
            var request = new Dictionary<string, object> { ["accountId"] = session.AccountId };
            if (!recoveringBeforeNextGame && credential is not null && semantic?.Matchmaking is { } matchmaking)
            {
                request["captureId"] = credential.CaptureId;
                request["matchmaking"] = matchmaking;
            }
            // Receiver ownership can outlive the game while its last events drain.
            // Report live presence independently of that immutable game binding.
            request["gameActive"] = !recoveringBeforeNextGame && (candidate is not null || semantic?.CurrentStatus.Active == true);
            if (gameSession is not null) request["gameSessionId"] = gameSession;
            if (candidate is not null && semantic?.PendingGameStartedAt is DateTimeOffset startedAt)
                request["gameStartedAt"] = startedAt.ToString("O");
            if (!string.IsNullOrWhiteSpace(boundGameSession)) request["previousGameSessionId"] = boundGameSession;
            if (!recoveringBeforeNextGame && semantic?.PendingRestoredSnapshot == true) request["restoredGameSnapshot"] = true;
            if (!recoveringBeforeNextGame && semantic?.PendingJoinedInProgress == true) request["joinedInProgress"] = true;
            if (!recoveringBeforeNextGame && semantic?.PendingGameUuid is string uuid) request["gameUuid"] = uuid;
            if (!recoveringBeforeNextGame && gameSession is not null
                && semantic?.GameConnectionKeyForSession(gameSession) is string connectionKey) request["gameConnectionKey"] = connectionKey;
            var result = await api.HandshakeAsync(session, request, ct);
            if (result.GetProperty("accountId").GetString() != session.AccountId)
            {
                await gate.WaitAsync(ct);
                try { if (CaptureStopping) return; PauseNativeCapture(discardParser: true); store.SetSetting("nativeReauthenticationRequired", "true"); }
                finally { gate.Release(); }
                throw new InvalidDataException("服务器握手账号不匹配，已停止连接。");
            }
            await gate.WaitAsync(ct);
            try
            {
                if (accountSession != session || CaptureStopping || store.GetSetting("nativePaused") == "true") return;
                lastNativeHandshake = DateTimeOffset.UtcNow;
                string state = result.GetProperty("status").GetString() ?? "waiting_room";
                if (state != "ready")
                {
                    nativeTaskBindingReady = false;
                    string? reason = result.TryGetProperty("reason", out var reasonValue) && reasonValue.ValueKind == JsonValueKind.String
                        ? reasonValue.GetString() : null;
                    if (state == "waiting_room" && reason == "saved_game_closed" && !string.IsNullOrWhiteSpace(gameSession))
                    {
                        closedNativeGameSession = gameSession;
                        if (DeliveryDrained) nextNativeHandshake = DateTimeOffset.MinValue;
                    }
                    if (reason == "saved_membership_unavailable")
                    {
                        ConfirmNativeMembershipUnavailable();
                        nativeConnectionState = "waiting_room";
                    }
                    else
                    {
                        var presentation = NativeHandshakePresentation.For(state, reason);
                        nativeConnectionState = presentation.ConnectionState;
                        nativeTaskBindingError = presentation.Message;
                    }
                    lastError = nativeTaskBindingError;
                    if (candidate is not null && result.TryGetProperty("discardGame", out var discard) && discard.ValueKind == JsonValueKind.True)
                        semantic?.RejectPendingNativeSession(candidate);
                    captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel();
                    return;
                }
                var binding = result.GetProperty("binding");
                var received = new DeviceCredential(binding.GetProperty("deviceToken").GetString()!, binding.GetProperty("captureId").GetString()!,
                    binding.GetProperty("serverRecoveryEpoch").GetString()!, binding.GetProperty("profileDigest").GetString()!);
                if (credential?.CaptureId == received.CaptureId && credential.ServerRecoveryEpoch != received.ServerRecoveryEpoch)
                {
                    store.SetSetting("recoveryRequired", "true"); PauseNativeCapture(discardParser: true);
                    throw new InvalidDataException("recovery_required：服务器恢复标识变化，旧事件保留，等待对账。");
                }
                if (credential?.CaptureId != received.CaptureId && !DeliveryDrained)
                {
                    nativeTaskBindingReady = false; nativeConnectionState = "connecting";
                    nativeTaskBindingError = lastError = "旧房间仍有待同步记录，任务连接等待原房间同步完成；请保留缓存并联系支持对账。";
                    return;
                }
                string roomId = binding.GetProperty("roomId").GetString() ?? "";
                string playerId = binding.TryGetProperty("playerId", out var player) && player.ValueKind == JsonValueKind.String ? player.GetString() ?? "" : "";
                bool recoverAuthorization = MayRecoverUploadAuthorization(received, roomId, playerId, session);
                if (store.GetSetting("recoveryRequired") == "true" || !string.IsNullOrEmpty(store.GetSetting("uploadPausedReason")) && !recoverAuthorization)
                {
                    PauseNativeCapture(discardParser: false);
                    nativeTaskBindingReady = false;
                    nativeConnectionState = "paused";
                    lastError = store.GetSetting("uploadPausedReason") ?? "recovery_required：需要先完成服务器对账。";
                    return;
                }
                if (credential != received) { store.BindCapture(received, preserveLiveSource: true); credentialStore.Save(received); credential = received; InitializeIngestV2(received); }
                else if (ingestV2Uploader is null) InitializeIngestV2(received);
                nativeRoomId = roomId; store.SetSetting("nativeRoomId", roomId); store.SetSetting("nativePlayerId", playerId);
                if (recoverAuthorization)
                {
                    store.SetSetting("uploadPausedReason", "");
                    store.SetSetting(UploadAuthorizationFailure.Setting, ""); ingestV2Uploader?.AuthorizationRecovered();
                }
                nativeTaskBindingReady = true; nativeTaskBindingError = null; nativeReceiverMembershipRejected = false; lastError = null;
                if (result.TryGetProperty("gameClosed", out var gameClosed) && gameClosed.ValueKind == JsonValueKind.True
                    && !string.IsNullOrWhiteSpace(gameSession ?? boundGameSession))
                {
                    // A pinned receiver may remain valid for final receipts and
                    // settlement tasks after its game closes. Its binding is
                    // still trusted for delivery, but cannot accept more input.
                    closedNativeGameSession = gameSession ?? boundGameSession;
                    captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel();
                    nativeConnectionState = "waiting_game";
                    lastError = NativeHandshakePresentation.For("waiting_room", "saved_game_closed").Message;
                    if (DeliveryDrained) nextNativeHandshake = DateTimeOffset.MinValue;
                    return;
                }
                if (candidate is not null) { semantic!.CommitNativeSession(candidate); boundGameSession = candidate; }
                bool readable = options.FixtureInput is string inputPath ? File.Exists(inputPath) : RefreshLogDirectory();
                if (readable && string.IsNullOrEmpty(store.GetSetting("uploadPausedReason")))
                {
                    if (captureReads.IsCancellationRequested) { captureReads.Dispose(); captureReads = new(); }
                    captureEnabled = true; store.SetSetting("captureEnabled", "true");
                }
                else if (!readable)
                {
                    captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel(); collector.Stop();
                }
                nativeConnectionState = "waiting_game";
            }
            finally { gate.Release(); }
        }
        catch (HttpRequestException ex) when (IsMissingPlayerMembership(ex))
        {
            await InvalidateNativeTaskBindingAsync(credential, ct, retryNow: false);
        }
        catch (HttpRequestException ex) when (ex.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            await gate.WaitAsync(ct);
            try { if (CaptureStopping) return; RequireNativeReauthentication(ex); }
            finally { gate.Release(); }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or InvalidDataException or JsonException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
        {
            if (semantic?.HasPendingCommit == true) localCommitError = lastError = ex.Message;
            else { nativeConnectionState = "offline"; lastError = "服务器暂时无法连接，正在自动重试。" + (ex is InvalidDataException ? ex.Message : ""); }
        }
        finally { nativeGate.Release(); }
    }
}
