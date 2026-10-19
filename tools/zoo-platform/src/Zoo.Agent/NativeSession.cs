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
    private bool rememberMe = true;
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
            store.SetSetting("nativePaused", "false");
            // Restored credentials reconnect automatically; no read happens
            // until the authenticated handshake succeeds for this launch.
            captureEnabled = false; store.SetSetting("captureEnabled", "false");
            (collector as LocalSemanticCollector)?.EnableNativeRouting(boundGameSession);
            (collector as LocalSemanticCollector)?.ArmNativeInput(logDirectory);
        }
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
            var account = result.GetProperty("account");
            var session = new AccountSessionCredential(result.GetProperty("sessionToken").GetString()!, account.GetProperty("id").GetString()!,
                account.GetProperty("name").GetString()!, serverUrl, PrivacyVersion) { RememberMe = persist };
            if (!DeliveryDrained && !string.IsNullOrWhiteSpace(ownerId) && session.AccountId != ownerId)
                throw new InvalidOperationException("旧账号还有待同步事件，请先用旧账号登录恢复同步，再切换账号。");
            if (persist) accountSessions.Save(session); else accountSessions.Clear();
            accountSession = session; rememberMe = persist;
            SaveNativeAccountOwner(session);
            store.SetSetting("nativeRememberMe", persist ? "true" : "false");
            store.SetSetting("nativePrivacyVersion", PrivacyVersion); store.SetSetting("nativePrivacyServer", serverUrl);
            store.SetSetting("nativeMode", "true");
            store.SetSetting("nativePaused", "false");
            if (resumeDevice)
            { boundGameSession = store.GetSetting("nativeGameSessionId"); nativeRoomId = store.GetSetting("nativeRoomId"); }
            else if (oldSession is null)
            { boundGameSession = null; nativeRoomId = null; store.SetSetting("nativeGameSessionId", ""); store.SetSetting("nativeRoomId", ""); }
            (collector as LocalSemanticCollector)?.EnableNativeRouting(boundGameSession);
            (collector as LocalSemanticCollector)?.ArmNativeInput(logDirectory);
            store.SetSetting("uploadPausedReason", "");
            lastError = null; nextNativeHandshake = DateTimeOffset.MinValue;
        }
        catch { nativeConnectionState = NativePrivacyAccepted ? "login_required" : "consent_required"; throw; }
        finally { nativeGate.Release(); }
        await TickNativeSessionAsync(ct);
        return AgentJson.Element(Status());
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
                previous = accountSession; captureEnabled = false; store.SetSetting("captureEnabled", "false");
                store.SetSetting("nativePaused", "true"); captureReads.Cancel(); collector.Stop();
                (collector as LocalSemanticCollector)?.ResetNativeUser();
                store.ResetLocalSession();
                ResetSimulationOnLogout();
                if (credentialStore is IResettableCredentialStore reset) reset.Clear();
                credential = null;
                explicitLegacyAuthorization = false; store.SetSetting("nativeMode", "logged_out");
                accountSession = null; accountSessions.Clear(); nativeRoomId = null; boundGameSession = null;
                store.SetSetting("nativeAccountId", "");
                store.SetSetting("nativeGameSessionId", ""); store.SetSetting("nativeRoomId", "");
                nativeConnectionState = NativePrivacyAccepted ? "login_required" : "consent_required";
            }
            finally { gate.Release(); }
            if (previous is not null)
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
        if (accountSession is null || !NativePrivacyAccepted) return;
        if (store.GetSetting("nativePaused") == "true") { nativeConnectionState = "paused"; return; }
        var semantic = collector as LocalSemanticCollector;
        if (semantic?.HasPendingCommit == true) return;
        string? candidate = semantic?.PendingGameSessionId;
        if (candidate is not null && !DeliveryDrained) return;
        if (DateTimeOffset.UtcNow < nextNativeHandshake) return;
        if (!await nativeGate.WaitAsync(0, ct)) return;
        try
        {
            var session = accountSession; if (session is null) return;
            nextNativeHandshake = DateTimeOffset.UtcNow.AddSeconds(5);
            // A saved receiver owns queued evidence; it does not establish a
            // live game after restarting (it may even belong to a log replay).
            bool preparingSimulation = IsSimulation && simulationState == "seating";
            bool retainReceiver = !preparingSimulation && (!DeliveryDrained || semantic?.CurrentStatus.SessionId == boundGameSession);
            string? gameSession = candidate ?? (retainReceiver && !string.IsNullOrWhiteSpace(boundGameSession) ? boundGameSession : null);
            var request = new Dictionary<string, object> { ["accountId"] = session.AccountId };
            // Receiver ownership can outlive the game while its last events drain.
            // Report live presence independently of that immutable game binding.
            request["gameActive"] = candidate is not null || semantic?.CurrentStatus.Active == true;
            if (gameSession is not null) request["gameSessionId"] = gameSession;
            if (!string.IsNullOrWhiteSpace(boundGameSession)) request["previousGameSessionId"] = boundGameSession;
            if (semantic?.PendingRestoredSnapshot == true) request["restoredGameSnapshot"] = true;
            if (semantic?.PendingJoinedInProgress == true) request["joinedInProgress"] = true;
            if (semantic?.PendingGameUuid is string uuid) request["gameUuid"] = uuid;
            if (preparingSimulation) request["simulation"] = new { runId = simulationRunId, setupOnly = true };
            else if (IsSimulation && gameSession is not null && (candidate is not null || gameSession == simulationBoundSession)) request["simulation"] = new { runId = simulationRunId };
            var result = await api.HandshakeAsync(session, request, ct);
            if (result.GetProperty("accountId").GetString() != session.AccountId) throw new InvalidDataException("服务器握手账号不匹配，已停止连接。");
            await gate.WaitAsync(ct);
            try
            {
                if (accountSession != session || store.GetSetting("nativePaused") == "true") return;
                lastNativeHandshake = DateTimeOffset.UtcNow; lastError = null;
                string state = result.GetProperty("status").GetString() ?? "waiting_room";
                if (state != "ready")
                {
                    captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel();
                    nativeConnectionState = state is "waiting_room" or "ambiguous_room" ? state : "waiting_room"; return;
                }
                var binding = result.GetProperty("binding");
                var received = new DeviceCredential(binding.GetProperty("deviceToken").GetString()!, binding.GetProperty("captureId").GetString()!,
                    binding.GetProperty("serverRecoveryEpoch").GetString()!, binding.GetProperty("profileDigest").GetString()!);
                if (credential?.CaptureId == received.CaptureId && credential.ServerRecoveryEpoch != received.ServerRecoveryEpoch)
                    throw new InvalidDataException("recovery_required：服务器恢复标识变化，旧事件保留，等待对账。");
                if (credential?.CaptureId != received.CaptureId && !DeliveryDrained) { nativeConnectionState = "connecting"; return; }
                if (credential != received) { store.BindCapture(received, preserveLiveSource: true); credentialStore.Save(received); credential = received; }
                nativeRoomId = binding.GetProperty("roomId").GetString(); store.SetSetting("nativeRoomId", nativeRoomId ?? "");
                if (result.TryGetProperty("capturePlan", out var plan)) semantic?.ApplyCapturePlan(plan);
                if (preparingSimulation)
                {
                    if (!result.TryGetProperty("simulationReady", out var simulationReady) || simulationReady.ValueKind != JsonValueKind.True)
                    {
                        captureEnabled = false; store.SetSetting("captureEnabled", "false");
                        nativeConnectionState = "waiting_game"; return;
                    }
                    playback!.Resume(); simulationState = "playing";
                }
                if (candidate is not null)
                {
                    semantic!.CommitNativeSession(candidate); boundGameSession = candidate;
                    if (IsSimulation) simulationBoundSession = candidate;
                }
                bool readable = ActiveInputPath is string inputPath ? File.Exists(inputPath) : RefreshLogDirectory();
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
        catch (HttpRequestException ex) when (ex.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            await gate.WaitAsync(ct);
            try { captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel(); collector.Stop(); nativeConnectionState = "authorization_required"; lastError = "网站登录已失效，请重新登录；待同步事件已保留。"; }
            finally { gate.Release(); }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or JsonException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
        {
            if (semantic?.HasPendingCommit == true) localCommitError = lastError = ex.Message;
            else { nativeConnectionState = "offline"; lastError = "服务器暂时无法连接，正在自动重试。" + (ex is InvalidDataException ? ex.Message : ""); }
        }
        finally { nativeGate.Release(); }
    }
}
