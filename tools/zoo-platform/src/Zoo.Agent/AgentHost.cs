using System.Globalization;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed partial class AgentHost : IAsyncDisposable
{
    private readonly AgentOptions options;
    private readonly FileStream instanceLock;
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly ICredentialStore credentialStore;
    private readonly SpoolStore store;
    private ILocalCollector collector;
    private readonly Func<string?> locateLogDirectory;
    private readonly HttpMessageHandler? httpHandler;
    private CollectorApi api;
    private UploadWorker? uploader;
    private IngestV2Client? ingestV2Client;
    private IngestV2Session? ingestV2Session;
    private IngestV2UploadWorker? ingestV2Uploader;
    private GameArchiveCoordinator? archiveCoordinator;
    private DeviceCredential? credential;
    private string serverUrl;
    private string? logDirectory;
    private bool captureEnabled;
    private volatile bool updateShutdownRequested;
    private bool explicitLegacyAuthorization;
    private string? lastError;
    private string? localCommitError;
    private bool DeliveryDrained => store.IsDrained && collector is not LocalSemanticCollector { HasPendingCommit: true };
    private string? deviceName;
    private PairingView? pairing;
    private string? pollToken;
    private DateTimeOffset nextPlanPoll;
    private DateTimeOffset nextIdentityPoll;
    private long scheduledMatchmakingSequence;
    private CancellationTokenSource captureReads = new();
    public CancellationTokenSource Shutdown { get; } = new();

    public AgentHost(AgentOptions options, ICredentialStore? credentialStore = null, HttpMessageHandler? handler = null, Func<FileStream, string>? fileIdentity = null, IAccountSessionStore? accountSessionStore = null, Func<string?>? logLocator = null,
        Func<DateTimeOffset>? nativeSessionClock = null, ICardDataClient? cardDataClient = null)
    {
        this.options = options;
        this.httpHandler = handler;
        this.nativeSessionClock = nativeSessionClock ?? (() => DateTimeOffset.UtcNow);
        this.cardDataClient = cardDataClient ?? new CardDataClient(handler: handler);
        locateLogDirectory = logLocator ?? WindowsLogLocator.Locate;
        Directory.CreateDirectory(options.DataDirectory);
        // FileShare.None is an OS-held lock and is released even after a hard process kill.
        try { instanceLock = new FileStream(Path.Combine(options.DataDirectory, "agent.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException ex) when ((ex.HResult & 0xffff) is 32 or 33)
        { throw new StartupFailureException("DATA_IN_USE", "同一缓存目录的采集后台已经运行。", ex); }
        try
        {
            // A desktop can dispatch an old Agent before migration and the
            // child may acquire this lock only after the copy has completed.
            // Fence that final boundary before opening or rewriting the spool.
            DataDirectoryRetirement.ThrowIfRetired(options.DataDirectory);
            store = new SpoolStore(options);
            this.credentialStore = credentialStore ?? new DpapiCredentialStore(options.DataDirectory);
            string? savedServer = store.GetSetting("serverUrl");
            serverUrl = CollectorApi.NormalizeServerUrl(options.FixedServerUrl ?? savedServer ?? options.ServerUrl);
            if (options.FixedServerUrl is not null && savedServer is not null && CollectorApi.NormalizeServerUrl(savedServer) != serverUrl)
                throw new StartupFailureException("SERVER_SCOPE_MISMATCH", "已保存的服务器与此伴侣的固定网站地址不同；已停止启动，旧凭据和待同步事件保持原服务器归属。请使用原版本完成同步，或为此网站使用新的数据目录。");
            var sessions = accountSessionStore ?? (credentialStore is null ? new DpapiAccountSessionStore(options.DataDirectory) : new MemoryAccountSessionStore());
            var savedSession = ReadStartupCredential(sessions.Load);
            if (options.FixedServerUrl is not null && savedSession is not null && CollectorApi.NormalizeServerUrl(savedSession.ServerUrl) != serverUrl)
                throw new StartupFailureException("SERVER_SCOPE_MISMATCH", "已保存的账号凭据属于另一网站；已停止启动，旧凭据和待同步事件未改绑。请使用原网站伴侣完成同步。");
            credential = ReadStartupCredential(this.credentialStore.Load);
            if (options.FixedServerUrl is not null && savedServer is null && (credential is not null || savedSession is not null || !store.IsDrained))
                throw new StartupFailureException("SERVER_SCOPE_MISMATCH", "现有凭据或待同步事件缺少服务器归属；已停止启动，不能自动绑定到此伴侣的网站。请保留原数据目录并联系支持恢复同步。");
            logDirectory = options.LogDirectory ?? store.GetSetting("logDirectory");
            RefreshLogDirectory();
            if (store.GetSetting("serverUrl") != serverUrl) store.SetSetting("serverUrl", serverUrl);
            if (logDirectory is not null) store.SetSetting("logDirectory", logDirectory);
            captureEnabled = store.GetSetting("captureEnabled") == "true";
            deviceName = store.GetSetting("deviceName");
            if (credential is not null) store.BindCapture(credential);
            api = new CollectorApi(serverUrl, handler);
            if (!options.UseIngestV2)
                uploader = new UploadWorker(store, api, () => credential, options.DiagnosticRaw, this.nativeSessionClock);
            if (options.UseIngestV2 && credential is not null)
            {
                ingestV2Client = new IngestV2Client(serverUrl, handler);
                ingestV2Session = new IngestV2Session(ingestV2Client, credential.DeviceToken);
                archiveCoordinator = new GameArchiveCoordinator(Path.Combine(options.DataDirectory, "archives"));
                ingestV2Uploader = new IngestV2UploadWorker(store, ingestV2Session, () => credential, IngestV2Gate, true, archiveCoordinator);
            }
            collector = options.DiagnosticRaw ? new SourceCollector(store, options, fileIdentity)
                : new LocalSemanticCollector(store, options, fileIdentity);
            if (collector is LocalSemanticCollector semanticCollector)
            {
                semanticCollector.GameCompleted += boundary =>
                {
                    try { store.RecordGameArchiveRange(boundary.SourceEpoch, boundary.SessionId, boundary.StartOffset, boundary.EndOffset, "ready"); }
                    catch (Exception error) when (error is ArgumentException or IOException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException) { }
                };
                if (ingestV2Uploader is not null) semanticCollector.GameCompleted += ingestV2Uploader.EnqueueArchive;
            }
            InitializeNativeSession(sessions, savedSession);
            if (store.GetSetting("recoveryRequired") == "true") lastError = "recovery_required：服务器恢复后需要对账，上传已暂停。";
            if (!string.IsNullOrEmpty(store.GetSetting("uploadPausedReason"))) lastError = store.GetSetting("uploadPausedReason");
        }
        catch { store?.Dispose(); instanceLock.Dispose(); throw; }

        static T ReadStartupCredential<T>(Func<T> read)
        {
            try { return read(); }
            catch (Exception error) when (error is System.Security.Cryptography.CryptographicException or InvalidDataException or JsonException or PlatformNotSupportedException)
            { throw new StartupFailureException("CREDENTIAL_UNAVAILABLE", "当前 Windows 账户无法读取已保存的登录；原数据已保留。", error); }
        }
    }

    public async Task RunAsync(CancellationToken cancellationToken = default)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, Shutdown.Token);
        var ct = linked.Token;
        var ipc = new AgentIpcServer(options.DataDirectory, ExecuteAsync).RunAsync(ct);
        try
        {
            while (!ct.IsCancellationRequested)
            {
                // A failed pipe listener must not leave an unreachable process
                // holding the data lock and pretending the backend is ready.
                if (ipc.IsCompleted) { await ipc; throw new IOException("采集后台通信服务已停止。"); }
                bool progressed = await TickCoreAsync(ct);
                // Drain a ready backlog at network speed. Idle/retry polling keeps
                // the normal interval; every pass still observes stop/shutdown.
                if (progressed) await Task.Yield();
                else await Task.Delay(collector is LocalSemanticCollector { IsBootstrapping: true }
                    ? TimeSpan.FromMilliseconds(50) : options.PollInterval, ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally { linked.Cancel(); try { await ipc; } catch (OperationCanceledException) when (ct.IsCancellationRequested) { } }
    }
    public async Task TickAsync(CancellationToken ct = default) => await TickCoreAsync(ct);
    private async Task<bool> TickCoreAsync(CancellationToken ct)
    {
        if (updateShutdownRequested) return false;
        await RefreshCardDataAsync(ct);
        RefreshLogDirectory();
        await TickNativeSessionAsync(ct);
        bool uploaded = false;
        bool unreadAfterHorizon = false;
        bool matchmakingChanged = false;
        UploadWorker? activeUploader = null;
        DeviceCredential? planCredential = null;
        CollectorApi? planApi = null;
        CancellationToken identityToken = default;
        bool readIdentity = false;
        LocalSemanticCollector? identityCollector = null;
        await gate.WaitAsync(ct);
        try
        {
            if (updateShutdownRequested) return false;
            bool commitBlocked = false;
            if (collector is LocalSemanticCollector { HasPendingCommit: true } pending)
            {
                try
                {
                    pending.RetryPendingCommit();
                    if (lastError == localCommitError) lastError = null;
                    localCommitError = null;
                    if (accountSession is not null && pending.BoundNativeSessionId is string restored)
                        boundGameSession = restored;
                }
                catch (Exception ex) when (ex is IOException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
                { localCommitError = lastError = ex.Message; commitBlocked = true; }
            }
            if (captureEnabled && !commitBlocked)
            {
                try
                {
                    collector.Tick(logDirectory);
                    if (accountSession is not null && collector is LocalSemanticCollector { Matchmaking: { } progress }
                        && progress.Sequence != scheduledMatchmakingSequence)
                    {
                        scheduledMatchmakingSequence = progress.Sequence;
                        if (nativeConnectionState != "offline")
                        { nextNativeHandshake = DateTimeOffset.MinValue; matchmakingChanged = true; }
                    }
                    // Parse to a fixed visible horizon before claiming snapshots for upload.
                    // Yield the gate between chunks, without PollInterval or a network
                    // round trip per chunk. This also drains event-free/retrying logs.
                    if (collector is LocalSemanticCollector semanticReader)
                    {
                        if (semanticReader.ContinueCatchUp()) return true;
                        unreadAfterHorizon = semanticReader.HasUnreadInput;
                    }
                    if ((accountSession is null || nativeConnectionState == "waiting_game") && lastError is not null && !lastError.StartsWith("recovery_required", StringComparison.Ordinal)) lastError = null;
                }
                catch (Exception ex) when (ex is IOException or InvalidDataException or UnauthorizedAccessException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
                {
                    lastError = ex.Message;
                    if (collector is LocalSemanticCollector { HasPendingCommit: true }) localCommitError = lastError;
                }
            }
            if (collector is LocalSemanticCollector route && route.PendingGameSessionId is not null && nativeConnectionState != "offline")
                nextNativeHandshake = DateTimeOffset.MinValue;
            if (!options.UseIngestV2 && !NativeLoginRequired && !NativeReauthenticationRequired && credential is not null && (accountSession is not null || options.DiagnosticRaw || options.PersistSemanticJournal || explicitLegacyAuthorization) && store.GetSetting("nativeMode") != "logged_out" && store.GetSetting("recoveryRequired") != "true")
                activeUploader = uploader;
            if (!options.UseIngestV2 && !NativeLoginRequired && !NativeTaskBindingPending && credential is not null && (accountSession is not null || options.PersistSemanticJournal || explicitLegacyAuthorization)
                && store.GetSetting("nativeMode") != "logged_out" && !options.DiagnosticRaw && DateTimeOffset.UtcNow >= nextPlanPoll)
            { planCredential = credential; planApi = api; nextPlanPoll = DateTimeOffset.UtcNow.AddSeconds(5); }
            if (captureEnabled && collector is LocalSemanticCollector semantic && semantic.CaughtUp
                && options.IdentityBridgePath is not null && options.IdentityLibraryDirectory is not null
                && DateTimeOffset.UtcNow >= nextIdentityPoll)
            { readIdentity = true; identityCollector = semantic; identityToken = captureReads.Token; nextIdentityPoll = DateTimeOffset.UtcNow.AddSeconds(5); }
        }
        finally { gate.Release(); }
        if (matchmakingChanged) await TickNativeSessionAsync(ct);
        if (planCredential is not null && planApi is not null)
        {
            try
            {
                var tasks = await planApi.GetTasksAsync(planCredential, ct);
                await gate.WaitAsync(ct);
                try { if (credential == planCredential && collector is LocalSemanticCollector semantic && tasks.TryGetProperty("capturePlan", out var capturePlan)) semantic.ApplyCapturePlan(capturePlan); }
                finally { gate.Release(); }
            }
            catch (HttpRequestException ex) when (IsMissingPlayerMembership(ex)) { await InvalidateNativeTaskBindingAsync(planCredential, ct); }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or JsonException or Microsoft.Data.Sqlite.SqliteException) { }
        }
        if (readIdentity)
        {
            using var identityCancellation = CancellationTokenSource.CreateLinkedTokenSource(ct, identityToken);
            try
            {
                var observation = await new IdentityBridgeClient().ReadAsync(options.IdentityBridgePath!, options.IdentityLibraryDirectory!, identityCancellation.Token);
                await gate.WaitAsync(ct);
                try { if (captureEnabled && !identityToken.IsCancellationRequested && ReferenceEquals(collector, identityCollector) && identityCollector is not null) identityCollector.ObserveFreshIdentity(observation); }
                finally { gate.Release(); }
            }
            catch (OperationCanceledException) when (identityCancellation.IsCancellationRequested) { }
            catch (Exception ex) when (ex is IOException or InvalidOperationException or Microsoft.Data.Sqlite.SqliteException)
            {
                await gate.WaitAsync(ct);
                try
                {
                    if (ReferenceEquals(collector, identityCollector))
                    {
                        lastError = ex.Message;
                        if (identityCollector?.HasPendingCommit == true) localCommitError = lastError;
                    }
                }
                finally { gate.Release(); }
            }
        }
        // Network I/O never holds the authorization/configuration gate.
        // A slow telemetry request cannot delay the user's stop action or a task command.
        if (activeUploader is not null)
        {
            try { uploaded = await activeUploader.TickAsync(ct); }
            catch (Exception ex) when (ex is IOException or Microsoft.Data.Sqlite.SqliteException) { lastError = "上传状态无法持久保存，原始缓存保留：" + ex.Message; }
            await gate.WaitAsync(ct);
            try
            {
                if (activeUploader.LastError is not null) lastError = activeUploader.LastError;
                if ((!string.IsNullOrEmpty(store.GetSetting("uploadPausedReason")) || store.GetSetting("recoveryRequired") == "true") && captureEnabled)
                {
                    bool recoverable = AuthorizationUploadPaused && UploadAuthorizationFailure.Read(store) is { Recoverable: true };
                    PauseNativeCapture(discardParser: !recoverable);
                    if (AuthorizationUploadPaused) { nativeTaskBindingReady = false; nativeConnectionState = "authorization_required"; }
                }
            }
            finally { gate.Release(); }
        }
        if (options.UseIngestV2 && ingestV2Uploader is not null && !NativeLoginRequired && !NativeReauthenticationRequired
            && credential is not null && (accountSession is not null || options.PersistSemanticJournal || explicitLegacyAuthorization)
            && store.GetSetting("nativeMode") != "logged_out" && store.GetSetting("recoveryRequired") != "true")
        {
            try { uploaded = await ingestV2Uploader.TickAsync(ct) || uploaded; }
            catch (Exception ex) when (ex is IOException or Microsoft.Data.Sqlite.SqliteException) { lastError = "v2 上传状态无法持久保存，缓存保留：" + ex.Message; }
            if (ingestV2Uploader.LastError is not null) lastError = ingestV2Uploader.LastError;
        }
        return uploaded || unreadAfterHorizon;
    }
    public async Task<JsonElement> ExecuteAsync(string operation, JsonElement args, CancellationToken ct = default)
    {
        if (operation == "changeLogDirectory") return await ChangeLogDirectoryAsync(args, ct);
        if (operation == "login")
        {
            try { return await LoginNativeAsync(args, ct); }
            catch (HttpRequestException error) when ((int?)error.StatusCode == 428 && Equals(error.Data["platformCode"], "ORACLE_REQUIRED"))
            { return await BeginWebLoginAsync(args, ct); }
        }
        if (operation == "beginWebLogin") return await BeginWebLoginAsync(args, ct);
        if (operation == "pollWebLogin") return await PollWebLoginAsync(ct);
        if (operation == "cancelWebLogin")
        {
            if (!args.TryGetProperty("authorizationId", out var id) || id.ValueKind != JsonValueKind.String)
                throw new ArgumentException("取消网页登录需要本次授权标识。");
            lock (webLoginSync)
            {
                if (webLogin?.Id == id.GetString()) webLogin = null;
                return AgentJson.Element(new { status = "cancelled" });
            }
        }
        if (operation == "getUpdateAccess") return await GetUpdateAccessAsync(ct);
        if (operation == "retryAuthorization" && accountSession is not null)
        {
            // Native recovery always proves receiver ownership with account auth.
            // It must not clear protocol/recovery blocks or an explicit stop.
            nextNativeHandshake = DateTimeOffset.MinValue;
            await TickNativeSessionAsync(ct); return AgentJson.Element(Status());
        }
        if (operation == "handshake")
        {
            await gate.WaitAsync(ct);
            try
            {
                // Keep the input boundary atomic with a user directory change.
                if (accountSession is not null && NativePrivacyAccepted)
                    (collector as LocalSemanticCollector)?.ArmNativeInput(logDirectory);
                store.SetSetting("nativePaused", "false"); nextNativeHandshake = DateTimeOffset.MinValue;
            }
            finally { gate.Release(); }
            await TickNativeSessionAsync(ct); return AgentJson.Element(Status());
        }
        if (operation == "logout") return await LogoutNativeAsync(ct, args.TryGetProperty("discardPending", out var discard) && discard.ValueKind == JsonValueKind.True);
        if (operation == "resetLocal" && !captureEnabled && args.TryGetProperty("confirmed", out var clear) && clear.ValueKind == JsonValueKind.True)
            await LogoutNativeAsync(ct, true);
        if (operation == "getStatus") return AgentJson.Element(Status());
        if (operation == "getTasks") return await GetCurrentTasksAsync(ct);
        await gate.WaitAsync(ct);
        try
        {
            switch (operation)
            {
                case "getStatus": return AgentJson.Element(Status());
                case "checkLogs": return AgentJson.Element(LogConfiguration.Check());
                case "enableLogs":
                    if (!args.TryGetProperty("authorized", out var logAuth) || logAuth.ValueKind != JsonValueKind.True) throw new InvalidOperationException("启用日志需要用户明确授权修改炉石 log.config。");
                    if (captureEnabled) throw new InvalidOperationException("请先停止采集再修改日志配置。");
                    return AgentJson.Element(LogConfiguration.Enable());
                case "configure":
                    if (captureEnabled && options.FixedServerUrl is not null && options.FixtureInput is null && !RefreshLogDirectory())
                    {
                        // A disappeared directory already prevents readiness. Revoke
                        // its read handle before accepting the visible recovery action.
                        captureEnabled = false; store.SetSetting("captureEnabled", "false"); captureReads.Cancel(); collector.Stop();
                    }
                    if (captureEnabled) throw new InvalidOperationException("请先停止采集，再修改授权路径或服务器。");
                    string? nextServer = null, nextDirectory = null;
                    if (args.TryGetProperty("serverUrl", out var server))
                    {
                        string next = CollectorApi.NormalizeServerUrl(server.GetString() ?? throw new ArgumentException("服务器地址不能为空。"));
                        if (next != serverUrl)
                        {
                            if (options.FixedServerUrl is not null) throw new InvalidOperationException("此伴侣的网站地址由发布配置固定，不能更换服务器。");
                            if (credential is not null || accountSession is not null || !DeliveryDrained) throw new InvalidOperationException("现有凭据或待同步事件已绑定服务器；请使用新的数据目录连接另一服务器。");
                            nextServer = next;
                        }
                    }
                    if (args.TryGetProperty("logDirectory", out var path))
                    {
                        string? next = path.GetString();
                        nextDirectory = ValidateLogDirectory(next);
                        if (options.FixedServerUrl is not null && RefreshLogDirectory() && !string.Equals(logDirectory, nextDirectory, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidOperationException("已找到可用的炉石日志目录；仅在自动识别失败时需要手动选择目录。");
                    }
                    if (nextServer is not null)
                    {
                        var replacement = new CollectorApi(nextServer); api.Dispose(); api = replacement; serverUrl = nextServer;
                        if (!options.UseIngestV2)
                            uploader = new UploadWorker(store, api, () => credential, options.DiagnosticRaw, nativeSessionClock);
                        store.SetSetting("serverUrl", nextServer);
                    }
                    if (nextDirectory is not null) { logDirectory = nextDirectory; store.SetSetting("logDirectory", logDirectory); }
                    return AgentJson.Element(Status());
                case "start":
                    if (NativeLoginRequired) throw new InvalidOperationException("请先登录网站账号，再开始采集。");
                    if (NativeReauthenticationRequired || store.GetSetting("recoveryRequired") == "true")
                        throw new InvalidOperationException("登录授权或服务器对账尚未恢复，采集保持暂停。");
                    if (!args.TryGetProperty("authorized", out var auth) || auth.ValueKind != JsonValueKind.True) throw new InvalidOperationException("开始前需要用户明确授权读取所选日志目录。");
                    if (!string.IsNullOrEmpty(store.GetSetting("uploadPausedReason"))) throw new InvalidOperationException(store.GetSetting("uploadPausedReason"));
                    if (options.FixtureInput is null && !RefreshLogDirectory()) throw new InvalidOperationException("自动识别未找到炉石日志目录，请先手动选择。");
                    if (options.FixtureInput is not null && !File.Exists(options.FixtureInput)) throw new InvalidOperationException("所选测试fixture不存在。");
                    if (captureReads.IsCancellationRequested) { captureReads.Dispose(); captureReads = new(); }
                    if (accountSession is null) explicitLegacyAuthorization = true;
                    store.SetSetting("captureEnabled", "true"); store.SetSetting("unsealed", "true"); captureEnabled = true; lastError = null; return AgentJson.Element(Status());
                case "stop":
                    // Persist revoked authorization before touching source handles.
                    store.SetSetting("captureEnabled", "false"); if (accountSession is not null) { store.SetSetting("nativePaused", "true"); nativeConnectionState = "paused"; } captureEnabled = false; captureReads.Cancel(); collector.Stop(); store.SetSetting("unsealed", "false"); return AgentJson.Element(Status());
                case "resetLocal":
                    if (!args.TryGetProperty("confirmed", out var resetConfirmed) || resetConfirmed.ValueKind != JsonValueKind.True)
                        throw new InvalidOperationException("清除本地测试会话需要明确确认。");
                    if (captureEnabled) throw new InvalidOperationException("请先停止采集，再清除本地测试会话。");
                    // This is the only operation allowed to discard an
                    // undelivered local journal. PairAsync intentionally keeps
                    // refusing a busy spool so a normal re-pair cannot lose data.
                    captureReads.Cancel(); collector.Stop();
                    (collector as LocalSemanticCollector)?.DiscardPendingCommit();
                    store.ResetLocalSession();
                    if (credentialStore is IResettableCredentialStore resettable) resettable.Clear();
                    credential = null; pairing = null; pollToken = null; lastError = null;
                    return AgentJson.Element(Status());
                case "pair":
                    if (NativeLoginRequired) throw new InvalidOperationException("请先登录原网站账号，恢复已绑定的采集会话。");
                    return AgentJson.Element(await PairAsync(args, ct));
                case "pollPair":
                    if (NativeLoginRequired) throw new InvalidOperationException("请先登录原网站账号，恢复已绑定的采集会话。");
                    return AgentJson.Element(await PollPairAsync(ct));
                case "getTasks":
                    if (credential is null) return AgentJson.Element(new { tasks = Array.Empty<object>(), devices = Array.Empty<object>(), pairingRequired = true });
                    return await api.GetTasksAsync(credential, ct);
                case "retryAuthorization":
                    if (NativeLoginRequired) throw new InvalidOperationException("请先登录网站账号，再恢复授权。");
                    if (credential is null) throw new InvalidOperationException("请先配对账号。");
                    if (!AuthorizationUploadPaused || store.GetSetting("recoveryRequired") == "true"
                        || UploadAuthorizationFailure.Read(store) is { Recoverable: false })
                        throw new InvalidOperationException("当前暂停需要先对账，不能通过重试授权解除。");
                    var verified = await api.GetTasksAsync(credential, ct);
                    if (verified.GetProperty("serverRecoveryEpoch").GetString() != credential.ServerRecoveryEpoch) throw new InvalidOperationException("recovery_required：服务器恢复标识变化，需要先对账。");
                    store.SetSetting("uploadPausedReason", ""); lastError = null;
                    return AgentJson.Element(Status());
                case "submitCommand":
                    if (NativeLoginRequired) throw new InvalidOperationException("请先登录网站账号，再执行任务。");
                    if (NativeTaskBindingPending) throw new InvalidOperationException(nativeTaskBindingError ?? "当前房间尚未确认，请等待自动重新连接。");
                    if (credential is null) throw new InvalidOperationException("请先配对账号。");
                    string commandId = args.GetProperty("commandId").GetString() ?? throw new ArgumentException("命令ID不能为空。");
                    if (!Guid.TryParse(commandId, out _)) throw new ArgumentException("命令ID必须是UUID。");
                    store.SaveCommand(commandId, args);
                    try { var result = await api.SubmitCommandAsync(args, credential, ct); store.SaveCommandResult(commandId, result); return result; }
                    catch (HttpRequestException) { return AgentJson.Element(new { commandId, status = "unknown", message = "命令结果待确认；联网后使用同一命令ID回查。" }); }
                    catch (TaskCanceledException) when (!ct.IsCancellationRequested) { return AgentJson.Element(new { commandId, status = "unknown", message = "命令请求超时；请回查原命令。" }); }
                case "getCommand":
                    if (NativeLoginRequired) throw new InvalidOperationException("请先登录网站账号，再查看任务。");
                    if (NativeTaskBindingPending) throw new InvalidOperationException(nativeTaskBindingError ?? "当前房间尚未确认，请等待自动重新连接。");
                    if (credential is null) throw new InvalidOperationException("请先配对账号。");
                    string id = args.GetProperty("commandId").GetString() ?? throw new ArgumentException("命令ID不能为空。");
                    var command = await api.GetCommandAsync(id, credential, ct); store.SaveCommandResult(id, command); return command;
                case "getPendingCommands":
                    return NativeLoginRequired ? AgentJson.Element(Array.Empty<object>()) : AgentJson.Element(store.PendingCommands());
                case "shutdownForUpdate":
                    // No network drain and no ordinary Stop(): preserve the
                    // original receiver, durable queue and auto-connect intent.
                    // Refuse shutdown if a parsed batch still cannot be saved.
                    if (collector is LocalSemanticCollector pendingUpdate) pendingUpdate.RetryPendingCommit();
                    captureEnabled = false;
                    captureReads.Cancel();
                    updateShutdownRequested = true;
                    Shutdown.CancelAfter(TimeSpan.FromMilliseconds(150));
                    return AgentJson.Element(new { shuttingDown = true, captureEnabled = false });
                case "shutdown":
                    if (collector is LocalSemanticCollector { HasPendingCommit: true })
                        throw new InvalidOperationException("仍有已解析事件尚未落盘，请保持后台运行，等待缓存空间释放后重试；不能将这些记录视为已安全保存。");
                    Shutdown.CancelAfter(TimeSpan.FromMilliseconds(150)); return AgentJson.Element(new { shuttingDown = true });
                default: throw new ArgumentException("不支持的后台命令：" + operation);
            }
        }
        finally { gate.Release(); }
    }
    private IngestV2CaptureDecision IngestV2Gate()
    {
        var game = (collector as LocalSemanticCollector)?.CurrentStatus;
        return IngestV2CaptureGate.Decide(nativeRoomId is null ? "paired_idle" : "in_room", game?.GameState,
            ingestV2Session?.CaptureId is not null);
    }

    private AgentStatus Status()
    {
        bool logDirectoryAvailable = RefreshLogDirectory();
        var pending = store.Pending();
        var semanticPending = store.PendingSemantic();
        var volatilePending = collector as LocalSemanticCollector;
        string state = pairing?.Status == "pending" ? pairing.ExpiresAt <= DateTimeOffset.UtcNow ? "expired" : "pending" : credential is not null ? "paired" : pairing is null ? "unpaired" : "expired";
        var sources = store.GetSources().Select(s => new SourceStatus(s.SourceEpoch, s.SourceKind, s.Path, s.SpooledOffset.ToString(CultureInfo.InvariantCulture), s.NextFrameSeq.ToString(CultureInfo.InvariantCulture), s.RawAcceptedOffset.ToString(CultureInfo.InvariantCulture), s.DeliverySettledOffset.ToString(CultureInfo.InvariantCulture), s.Status))
            .Concat(store.SemanticSources().Select(s => new SourceStatus(s.Epoch, "semantic-" + s.Kind, s.Path, s.Offset.ToString(CultureInfo.InvariantCulture), "0", "0", "0", s.Status))).ToArray();
        var oldest = new[] { pending.Oldest, semanticPending.Oldest }.Where(t => t.HasValue).OrderBy(t => t).FirstOrDefault();
        var game = (collector as LocalSemanticCollector)?.CurrentStatus;
        string connection = nativeConnectionState;
        if (captureEnabled && collector is LocalSemanticCollector { IsBootstrapping: true }) connection = "reading_current_game";
        if (accountSession is not null && connection == "waiting_game" && game?.Active == true && game.Round > 0) connection = "in_game";
        var gameState = game?.GameState;
        string webState = nativeRoomId is not null ? "in_room" : credential is null ? "unpaired" : "paired_idle";
        string? localRole = game?.Perspective?.IsSpectating == true ? "spectator"
            : game?.LocalPlayerId is not null ? "player" : "unknown";
        string uploadState = !options.UseIngestV2 ? "legacy" : ingestV2Uploader?.LastError is not null ? "error"
            : semanticPending.Count > 0 || pending.Frames > 0 ? "pending"
            : ingestV2Session?.SessionToken is not null ? "idle" : "waiting";
        return new(AgentBuild.Version, captureEnabled, logDirectory, serverUrl, state, deviceName, credential?.CaptureId,
            pending.Frames + semanticPending.Count + (volatilePending?.PendingCommitEvents ?? 0),
            pending.Bytes + semanticPending.Bytes + (volatilePending?.PendingCommitBytes ?? 0), store.DiskBytes,
            options.HardLimitBytes, oldest, volatilePending?.HasPendingCommit == true
                ? "已解析事件等待落盘，请保持后台运行；旧上传队列仍可继续同步。" + lastError : lastError, sources)
        { AccountId = accountSession?.AccountId, AccountName = accountSession?.AccountName, PrivacyAccepted = NativePrivacyAccepted, RememberMe = rememberMe,
            IngestV2Enabled = options.UseIngestV2, IngestV2SessionReady = ingestV2Session?.SessionToken is not null, IngestV2Ack = ingestV2Session?.Ack ?? 0,
            WebState = webState,
            GameState = gameState is null ? null : new AgentGameState(gameState.State, gameState.Scene, gameState.Round,
                gameState.IsSpectating, gameState.Evidence, gameState.ObservedAt, gameState.GameType),
            UploadState = uploadState, GameType = gameState?.GameType, LocalRole = localRole,
            WatchedPlayer = game?.Perspective?.WatchedPlayerName,
            ConnectionState = connection, RoomId = NativeTaskBindingPending ? null : nativeRoomId, GameSessionId = game?.SessionId,
            TaskBindingReady = !NativeTaskBindingPending,
            GameActive = game?.Active == true, GameRound = game?.Active == true ? game.Round : 0,
            GamePhase = game?.Phase ?? "unknown",
            IdleCoverageDiagnostics = store.IdleCoverageDiagnostics,
            CardData = CardDataSnapshot(volatilePending),
            LogDirectoryAvailable = logDirectoryAvailable, LogDirectoryNeedsConfiguration = !logDirectoryAvailable,
            CaptureReady = accountSession is not null && credential is not null && nativeRoomId is not null && captureEnabled
                && (options.FixtureInput is string inputPath ? File.Exists(inputPath) : logDirectoryAvailable)
                && nativeConnectionState == "waiting_game" && DateTimeOffset.UtcNow - lastNativeHandshake < TimeSpan.FromSeconds(15) };
    }
    private bool RefreshLogDirectory()
    {
        if (logDirectory is not null)
        {
            string normalized = NormalizeSessionDirectory(logDirectory);
            if (!string.Equals(normalized, logDirectory, StringComparison.OrdinalIgnoreCase))
            { logDirectory = normalized; store.SetSetting("logDirectory", logDirectory); }
        }
        if (logDirectory is not null && Directory.Exists(logDirectory)) return true;
        string? discovered = locateLogDirectory();
        if (discovered is null || !Directory.Exists(discovered)) return false;
        logDirectory = Path.GetFullPath(discovered);
        store.SetSetting("logDirectory", logDirectory);
        return true;
    }
    private static string ValidateLogDirectory(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Directory.Exists(path)) throw new ArgumentException("请选择存在的炉石日志目录，或包含 Logs 的炉石安装目录。");
        string full = NormalizeSessionDirectory(path);
        try
        {
            string nested = Path.Combine(full, "Logs");
            if (Directory.Exists(nested) && (WindowsLogLocator.CurrentSession(nested) is not null || IsGameInstallation(full))) return nested;
            if (WindowsLogLocator.CurrentSession(full) is not null || Path.GetFileName(Path.TrimEndingDirectorySeparator(full)).Equals("Logs", StringComparison.OrdinalIgnoreCase)
                && Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(full)) is string parent && IsGameInstallation(parent)) return full;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { throw new ArgumentException("无法读取所选炉石日志目录，请检查路径和访问权限。", ex); }
        throw new ArgumentException("所选目录未找到炉石日志结构。请选择含 Power.log、Bob.log、Zone.log 或 Hearthstone_* 会话的目录，或炉石安装目录中的 Logs。");
    }
    private static string NormalizeSessionDirectory(string path)
    {
        string full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        string? parent = Path.GetDirectoryName(full);
        return Path.GetFileName(full).StartsWith("Hearthstone_", StringComparison.OrdinalIgnoreCase) && parent is not null
            && Path.GetFileName(parent).Equals("Logs", StringComparison.OrdinalIgnoreCase) && Directory.Exists(parent) ? parent : full;
    }
    private static bool IsGameInstallation(string directory) => File.Exists(Path.Combine(directory, "Hearthstone.exe"))
        || Path.GetFileName(Path.TrimEndingDirectorySeparator(directory)).Equals("Hearthstone", StringComparison.OrdinalIgnoreCase);
    private async Task<PairingView> PairAsync(JsonElement args, CancellationToken ct)
    {
        if (credential is not null && (captureEnabled || !DeliveryDrained)) throw new InvalidOperationException("请先停止采集并完成旧会话全部同步，再重新配对。");
        deviceName = args.TryGetProperty("deviceName", out var name) ? name.GetString() : Environment.MachineName;
        if (string.IsNullOrWhiteSpace(deviceName) || deviceName.Length > 80) throw new ArgumentException("设备名称需要1至80个字符。");
        var response = await api.PairAsync(deviceName, ct);
        if ((int)response.Code is < 200 or >= 300) throw new HttpRequestException($"无法发起设备配对（HTTP {(int)response.Code}）\n请求地址：{serverUrl}/collector/v1/pairings\n{response.Json}");
        var json = response.Json;
        pollToken = json.GetProperty("pollToken").GetString();
        pairing = new(json.GetProperty("pairingId").GetString()!, json.GetProperty("userCode").GetString()!, json.GetProperty("verificationUri").GetString()!, json.GetProperty("expiresAt").GetDateTimeOffset(), "pending");
        store.SetSetting("deviceName", deviceName); return pairing;
    }
    private async Task<PairingView> PollPairAsync(CancellationToken ct)
    {
        if (pairing?.Status == "approved") return pairing;
        if (pairing is null || pollToken is null) throw new InvalidOperationException("请先生成配对码。");
        if (pairing.ExpiresAt <= DateTimeOffset.UtcNow) return pairing = pairing with { Status = "expired" };
        var response = await api.PollAsync(pairing.PairingId, pollToken, ct);
        if (response.Code == System.Net.HttpStatusCode.Accepted) return pairing;
        if (response.Code == System.Net.HttpStatusCode.Gone) return pairing = pairing with { Status = "expired" };
        if (response.Code != System.Net.HttpStatusCode.OK) throw new HttpRequestException("配对检查失败：" + response.Json);
        var json = response.Json;
        var received = new DeviceCredential(json.GetProperty("deviceToken").GetString()!, json.GetProperty("captureId").GetString()!, json.GetProperty("serverRecoveryEpoch").GetString()!, json.GetProperty("profile").GetProperty("digest").GetString()!);
        store.ValidateBindCapture(received.CaptureId); credentialStore.Save(received); store.BindCapture(received); credential = received;
        if (options.UseIngestV2) { ingestV2Client?.Dispose(); ingestV2Client = new IngestV2Client(serverUrl, httpHandler); ingestV2Session = new IngestV2Session(ingestV2Client, received.DeviceToken); archiveCoordinator ??= new GameArchiveCoordinator(Path.Combine(options.DataDirectory, "archives")); ingestV2Uploader = new IngestV2UploadWorker(store, ingestV2Session, () => credential, IngestV2Gate, true, archiveCoordinator); if (collector is LocalSemanticCollector semanticCollector) semanticCollector.GameCompleted += ingestV2Uploader.EnqueueArchive; }
        pollToken = null;
        return pairing = pairing with { Status = "approved" };
    }
    public async ValueTask DisposeAsync()
    {
        Shutdown.Cancel(); await gate.WaitAsync();
        try { captureReads.Cancel(); collector.Dispose(); ingestV2Client?.Dispose(); api.Dispose(); cardDataClient.Dispose(); store.Dispose(); instanceLock.Dispose(); }
        finally { captureReads.Dispose(); gate.Release(); gate.Dispose(); Shutdown.Dispose(); }
    }
}
