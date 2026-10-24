using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Zoo.Agent;

public interface ICredentialStore
{
    DeviceCredential? Load();
    void Save(DeviceCredential credential);
}

public interface IResettableCredentialStore
{
    void Clear();
}

public sealed class DpapiCredentialStore(string dataDirectory) : ICredentialStore, IResettableCredentialStore
{
    private readonly string path = Path.Combine(dataDirectory, "device.dpapi");
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Zoo.Agent.device.v1");
    public DeviceCredential? Load()
    {
        if (!File.Exists(path)) return null;
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("设备凭据仅支持 Windows 当前用户 DPAPI。");
        byte[] plain;
        try { plain = ProtectedData.Unprotect(File.ReadAllBytes(path), Entropy, DataProtectionScope.CurrentUser); }
        catch (CryptographicException ex) { throw new InvalidDataException("设备凭据无法由当前 Windows 用户解密；原缓存保持不变，请恢复原用户或联系支持重新绑定。", ex); }
        try { return JsonSerializer.Deserialize<DeviceCredential>(plain, AgentJson.Options) ?? throw new InvalidDataException("设备凭据格式损坏；原缓存保持不变。"); }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }
    public void Save(DeviceCredential credential)
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("设备凭据仅支持 Windows 当前用户 DPAPI。");
        byte[] plain = JsonSerializer.SerializeToUtf8Bytes(credential, AgentJson.Options);
        try
        {
            byte[] encrypted = ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
            string temporary = path + ".tmp";
            using (var file = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough)) { file.Write(encrypted); file.Flush(true); }
            File.Move(temporary, path, true);
        }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }

    public void Clear() => File.Delete(path);
}

public sealed class CollectorApi : IDisposable
{
    public const int MaximumObservationBatchCount = 64;
    public const int MaximumObservationBatchBytes = 512 * 1024;
    private readonly HttpClient http;
    private bool compactEvents;
    private bool compactRejected;
    public static string NormalizeServerUrl(string serverUrl)
    {
        if (!Uri.TryCreate(serverUrl.Trim(), UriKind.Absolute, out var uri) || !string.IsNullOrEmpty(uri.UserInfo) || (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)))
            throw new ArgumentException("服务器地址必须使用 HTTPS；本机开发服务可使用 HTTP。请勿在地址中填写账号密码。");
        // Settings accept a pasted room link, but APIs and pairing pages share
        // the website origin rather than a path below that HTML document.
        return uri.GetLeftPart(UriPartial.Authority);
    }
    public CollectorApi(string serverUrl, HttpMessageHandler? handler = null)
    {
        var uri = new Uri(NormalizeServerUrl(serverUrl) + "/");
        http = handler is null ? new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) : new HttpClient(handler, false);
        http.BaseAddress = uri; http.Timeout = TimeSpan.FromSeconds(20);
    }
    public Task<(HttpStatusCode Code, JsonElement Json)> PairAsync(string deviceName, CancellationToken ct)
        => JsonAsync(HttpMethod.Post, "collector/v1/pairings", new { deviceName, clientVersion = AgentBuild.Version }, null, ct);
    public Task<(HttpStatusCode Code, JsonElement Json)> PollAsync(string pairingId, string pollToken, CancellationToken ct)
        => JsonAsync(HttpMethod.Post, $"collector/v1/pairings/{Uri.EscapeDataString(pairingId)}/token", new { pollToken }, null, ct);
    public async Task<JsonElement> BeginWebLoginAsync(object body, AccountSessionCredential? previous, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Post, "collector/v1/authorizations", null);
        if (previous is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", previous.SessionToken);
        request.Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json");
        return await SendSuccessfulAsync(request, ct);
    }
    public async Task<(HttpStatusCode Code, JsonElement Json)> PollWebLoginAsync(string authorizationId, string pollToken, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Post, $"collector/v1/authorizations/{Uri.EscapeDataString(authorizationId)}/token", null);
        request.Content = new StringContent(JsonSerializer.Serialize(new { pollToken }, AgentJson.Options), Encoding.UTF8, "application/json");
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        var result = await ReadLimitedAsync(response, ct);
        try { if (response.StatusCode != HttpStatusCode.Gone) RequireSuccess(response.StatusCode, result); }
        catch (HttpRequestException error) { PreserveRetryAfter(error, response); throw; }
        return (response.StatusCode, result);
    }
    public async Task<JsonElement> LoginAsync(object body, CancellationToken ct, AccountSessionCredential? previous = null)
    {
        using var request = Request(HttpMethod.Post, "collector/v1/sessions/login", null);
        if (previous is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", previous.SessionToken);
        request.Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json");
        return await SendSuccessfulAsync(request, ct);
    }
    public async Task<JsonElement> HandshakeAsync(AccountSessionCredential session, object body, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Post, "collector/v1/sessions/handshake", null);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.SessionToken);
        request.Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json");
        var result = await SendSuccessfulAsync(request, ct);
        compactEvents = !compactRejected && result.TryGetProperty("eventWireVersion", out var version) && version.ValueKind == JsonValueKind.Number
            && version.TryGetInt32(out int wireVersion) && wireVersion == 1;
        return result;
    }
    public async Task<JsonElement> UpdateAccessAsync(AccountSessionCredential session, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Post, "collector/v1/sessions/update-access", null);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.SessionToken);
        request.Content = new StringContent("{}", Encoding.UTF8, "application/json");
        return await SendSuccessfulAsync(request, ct);
    }
    public async Task LogoutAsync(AccountSessionCredential session, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Post, "collector/v1/sessions/logout", null);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.SessionToken);
        request.Content = new StringContent("{}", Encoding.UTF8, "application/json");
        await SendSuccessfulAsync(request, ct);
    }
    public async Task<JsonElement> UploadFrameAsync(StoredFrame frame, DeviceCredential credential, CancellationToken ct)
    {
        using var multipart = new MultipartFormDataContent();
        var metadata = new StringContent(JsonSerializer.Serialize(frame.Metadata, AgentJson.Options), Encoding.UTF8, "application/json");
        var payload = new ByteArrayContent(frame.Payload); payload.Headers.ContentType = new MediaTypeHeaderValue("application/gzip");
        multipart.Add(metadata, "metadata"); multipart.Add(payload, "payload", "frame.gz");
        using var request = Request(HttpMethod.Post, $"collector/v1/captures/{Uri.EscapeDataString(credential.CaptureId)}/frames", credential);
        request.Content = multipart; return await SendSuccessfulAsync(request, ct);
    }
    public async Task<JsonElement> UploadObservationAsync(StoredObservation observation, DeviceCredential credential, CancellationToken ct)
    {
        if (compactEvents && CompactEventWire.TryEncode([observation], out var packed))
        {
            var compact = await UploadCompactAsync(packed, credential, ct);
            if (compact is { } result)
            {
                var receipts = result.GetProperty("receipts");
                if (result.GetProperty("captureId").GetString() != credential.CaptureId || receipts.GetArrayLength() != 1)
                    throw new InvalidDataException("Compact observation receipt mismatch.");
                // Preserve the envelope so the uploader checks its recovery
                // epoch as well as the individual event's receipt.
                return result;
            }
        }
        var response = await JsonAsync(HttpMethod.Post, $"collector/v1/captures/{Uri.EscapeDataString(credential.CaptureId)}/observations", observation.Metadata, credential, ct);
        RequireSuccess(response.Code, response.Json); return response.Json;
    }
    public async Task<JsonElement> UploadObservationsAsync(IReadOnlyList<StoredObservation> observations, DeviceCredential credential, CancellationToken ct)
    {
        if (observations.Count is < 1 or > MaximumObservationBatchCount) throw new ArgumentOutOfRangeException(nameof(observations));
        if (compactEvents && CompactEventWire.TryEncode(observations, out var packed))
        {
            var compact = await UploadCompactAsync(packed, credential, ct);
            if (compact is { } result) return result;
        }
        var body = new { observations = observations.Select(o => o.Metadata).ToArray() };
        if (JsonSerializer.SerializeToUtf8Bytes(body, AgentJson.Options).Length > MaximumObservationBatchBytes)
            throw new InvalidDataException("Observation batch exceeds 512 KiB.");
        var response = await JsonAsync(HttpMethod.Post, $"collector/v1/captures/{Uri.EscapeDataString(credential.CaptureId)}/observations/batch",
            body, credential, ct);
        RequireSuccess(response.Code, response.Json); return response.Json;
    }
    private async Task<JsonElement?> UploadCompactAsync(JsonElement body, DeviceCredential credential, CancellationToken ct)
    {
        if (JsonSerializer.SerializeToUtf8Bytes(body, AgentJson.Options).Length > MaximumObservationBatchBytes)
            throw new InvalidDataException("Compact event batch exceeds 512 KiB.");
        try
        {
            var response = await JsonAsync(HttpMethod.Post, $"collector/v1/captures/{Uri.EscapeDataString(credential.CaptureId)}/events", body, credential, ct);
            if (response.Code is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed) { compactRejected = true; compactEvents = false; return null; }
            RequireSuccess(response.Code, response.Json); return response.Json;
        }
        catch (HttpRequestException error) when (error.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed)
        { compactRejected = true; compactEvents = false; return null; }
    }
    public async Task<JsonElement> GetTasksAsync(DeviceCredential credential, CancellationToken ct)
    { var response = await JsonAsync(HttpMethod.Get, "api/v1/me/tasks", null, credential, ct); RequireSuccess(response.Code, response.Json); return response.Json; }
    public async Task<JsonElement> SubmitCommandAsync(JsonElement args, DeviceCredential credential, CancellationToken ct)
    {
        string room = args.GetProperty("roomId").GetString() ?? throw new ArgumentException("roomId is required.");
        var response = await JsonAsync(HttpMethod.Post, $"api/v1/rooms/{Uri.EscapeDataString(room)}/commands", new { commandId = args.GetProperty("commandId").GetString(), taskId = args.GetProperty("taskId").GetString(), actionRevision = args.GetProperty("actionRevision").Clone(), payload = args.GetProperty("payload").Clone() }, credential, ct);
        // A durable rejected command is a result, even if the API uses 409.
        if (response.Json.TryGetProperty("commandId", out _) && response.Json.TryGetProperty("status", out var status) && status.GetString() is "effective" or "rejected" or "accepted") return response.Json;
        RequireSuccess(response.Code, response.Json); return response.Json;
    }
    public async Task<JsonElement> GetCommandAsync(string commandId, DeviceCredential credential, CancellationToken ct)
    { var response = await JsonAsync(HttpMethod.Get, $"api/v1/commands/{Uri.EscapeDataString(commandId)}", null, credential, ct); RequireSuccess(response.Code, response.Json); return response.Json; }
    private async Task<(HttpStatusCode Code, JsonElement Json)> JsonAsync(HttpMethod method, string path, object? body, DeviceCredential? credential, CancellationToken ct)
    {
        using var request = Request(method, path, credential);
        if (body is not null) request.Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json");
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        return (response.StatusCode, await ReadLimitedAsync(response, ct));
    }
    private static HttpRequestMessage Request(HttpMethod method, string path, DeviceCredential? credential)
    { var request = new HttpRequestMessage(method, path); if (credential is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", credential.DeviceToken); return request; }
    private async Task<JsonElement> SendSuccessfulAsync(HttpRequestMessage request, CancellationToken ct)
    {
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        var result = await ReadLimitedAsync(response, ct);
        try { RequireSuccess(response.StatusCode, result); }
        catch (HttpRequestException error) { PreserveRetryAfter(error, response); throw; }
        return result;
    }
    private static void PreserveRetryAfter(HttpRequestException error, HttpResponseMessage response)
    {
        var header = response.Headers.RetryAfter;
        double? seconds = header?.Delta?.TotalSeconds ?? (header?.Date - DateTimeOffset.UtcNow)?.TotalSeconds;
        if (seconds is > 0) error.Data["retryAfter"] = (int)Math.Clamp(Math.Ceiling(seconds.Value), 1, 3600);
    }
    private static async Task<JsonElement> ReadLimitedAsync(HttpResponseMessage response, CancellationToken ct)
    {
        await using var stream = await response.Content.ReadAsStreamAsync(ct); using var output = new MemoryStream();
        byte[] buffer = new byte[4096]; int read;
        while ((read = await stream.ReadAsync(buffer, ct)) != 0) { if (output.Length + read > 256 * 1024) throw new InvalidDataException("Server response exceeds 256 KiB."); output.Write(buffer, 0, read); }
        if (output.Length == 0) return AgentJson.Element(new { });
        try { return JsonDocument.Parse(output.ToArray()).RootElement.Clone(); }
        catch (JsonException ex) when (!response.IsSuccessStatusCode)
        {
            // Older servers and proxies may return HTML for an unknown route.
            // Preserve the HTTP status so batch compatibility still works.
            throw new HttpRequestException($"服务器返回 {(int)response.StatusCode}：响应不是有效 JSON。", ex, response.StatusCode);
        }
    }
    private static void RequireSuccess(HttpStatusCode code, JsonElement json)
    {
        if ((int)code is >= 200 and < 300) return;
        string? platformCode = json.ValueKind == JsonValueKind.Object && json.TryGetProperty("code", out var platformReason)
            && platformReason.ValueKind == JsonValueKind.String ? platformReason.GetString() : null;
        platformCode = UploadAuthorizationFailure.SafeCode(platformCode);
        string message = $"服务器返回 {(int)code}：{platformCode}";
        if ((int)code == 428 && platformCode == "ORACLE_REQUIRED")
            message = "登录需要在网站完成神谕之门验证。请使用伴侣的“在网页验证并登录”，批准本次登录后会自动连接；本地待同步记录已保留。";
        else if (code == HttpStatusCode.TooManyRequests && platformCode is "ORACLE_COOLDOWN" or "ORACLE_RATE_LIMITED")
            message = "登录尝试过于频繁，请稍后重试。也可使用伴侣的“在网页验证并登录”，在网站验证并批准本次登录；本地待同步记录已保留。";
        var error = new HttpRequestException(message, null, code);
        if (json.ValueKind == JsonValueKind.Object)
        {
            if (json.TryGetProperty("code", out var reason) && reason.ValueKind == JsonValueKind.String)
                error.Data["platformCode"] = platformCode;
            if (json.TryGetProperty("observationIndex", out var index) && index.ValueKind == JsonValueKind.Number && index.TryGetInt32(out int number))
                error.Data["observationIndex"] = number;
            if (json.TryGetProperty("retryAfter", out var retry) && retry.ValueKind == JsonValueKind.Number && retry.TryGetInt32(out int seconds) && seconds > 0)
                error.Data["retryAfter"] = seconds;
        }
        throw error;
    }
    public void Dispose() => http.Dispose();
}

public sealed class UploadWorker(SpoolStore store, CollectorApi api, Func<DeviceCredential?> credential, bool allowRaw = false, Func<DateTimeOffset>? clock = null)
{
    private readonly SemaphoreSlim sendGate = new(1, 1);
    private bool batchSupported = true;
    private int batchCount = CollectorApi.MaximumObservationBatchCount;
    public string? LastError { get; private set; }
    public void AuthorizationRecovered() => LastError = null;
    public async Task<bool> TickAsync(CancellationToken ct = default)
    {
        if (!await sendGate.WaitAsync(0, ct)) return false;
        try { return await TickCoreAsync(ct); }
        finally { sendGate.Release(); }
    }
    private async Task<bool> TickCoreAsync(CancellationToken ct)
    {
        var auth = credential(); if (auth is null || store.GetSetting("recoveryRequired") == "true" || !string.IsNullOrEmpty(store.GetSetting("uploadPausedReason"))) return false;
        for (;;)
        {
            var observations = store.NextObservations(!allowRaw, batchSupported ? batchCount : 1);
            // A delayed observation still precedes raw frames in diagnostic mode.
            var head = allowRaw ? store.NextObservation() : store.NextSemanticObservation();
            StoredFrame? frame = observations.Length == 0 && head is null && allowRaw ? store.NextFrame() : null;
            if (observations.Length == 0 && (frame is null || frame.NextAttempt > DateTimeOffset.UtcNow))
            { if (head is null) batchCount = CollectorApi.MaximumObservationBatchCount; return false; }
            bool batch = batchSupported && observations.Length > 1;
            try
            {
                var receipt = observations.Length > 0
                    ? batch ? await api.UploadObservationsAsync(observations, auth, ct) : await api.UploadObservationAsync(observations[0], auth, ct)
                    : await api.UploadFrameAsync(frame!, auth, ct);
                if (!RecoveryMatches(receipt, auth)) return false;
                if (batch || (observations.Length > 0 && receipt.TryGetProperty("receipts", out _)))
                {
                    if (!receipt.TryGetProperty("captureId", out var capture) || capture.ValueKind != JsonValueKind.String || capture.GetString() != auth.CaptureId
                        || !receipt.TryGetProperty("receipts", out var values) || values.ValueKind != JsonValueKind.Array)
                        throw new InvalidDataException("Observation batch receipt mismatch.");
                    var receipts = values.EnumerateArray().ToArray();
                    if (receipts.Length != observations.Length) throw new InvalidDataException("Observation batch receipt count mismatch.");
                    foreach (var value in receipts) if (!RecoveryMatches(value, auth)) return false;
                    store.AcceptObservations(observations, receipts);
                }
                else if (observations.Length > 0) store.AcceptObservation(observations[0], receipt);
                else store.AcceptFrame(frame!, receipt);
                LastError = null; return true;
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                LastError = ex.Message;
                if (batch && ex is HttpRequestException unsupported && unsupported.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed)
                { batchSupported = false; continue; }
                // Rejected batches are atomic on the server. Split a failing batch
                // so valid earlier events can advance and a poison item is named.
                if (batch && ex is HttpRequestException rejected && rejected.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge or HttpStatusCode.Conflict)
                { batchCount = Math.Max(1, observations.Length / 2); continue; }
                bool quota = ex is HttpRequestException limited && limited.StatusCode == HttpStatusCode.TooManyRequests
                    && limited.Data["platformCode"] is "capture_observation_limit" or "capture_event_storage_limit";
                if (batch && quota && ex.Data["observationIndex"] is int rejectedIndex && rejectedIndex > 0 && rejectedIndex < observations.Length)
                { batchCount = rejectedIndex; continue; }
                if (quota)
                {
                    LastError = "capture_limit：本局事件接收额度已满，采集与上传已暂停，未同步记录已保留。请联系支持或准备下一局后处理。";
                    store.SetSetting("uploadPausedReason", LastError); return false;
                }
                if (ex is HttpRequestException http && http.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.Conflict or HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge or HttpStatusCode.Gone)
                {
                    UploadAuthorizationFailure? failure = http.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden
                        ? UploadAuthorizationFailure.Save(store, auth, http, clock?.Invoke() ?? DateTimeOffset.UtcNow) : null;
                    LastError = http.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden
                        ? "authorization_required：设备授权失效或被撤销；采集与上传已暂停，未上传缓存保留。请恢复授权后重试。"
                            + $"（HTTP {failure!.HttpStatus}，{failure.Code}）"
                        : "protocol_conflict：服务器拒绝事件或帧；上传已暂停，缓存保留，请联系支持对账。"
                            + (observations.Length > 0 ? $" 事件 {observations[0].Metadata.ObservationId}，controlSeq={observations[0].Metadata.ControlSeq}。" : "")
                            + " " + ex.Message;
                    store.SetSetting("uploadPausedReason", LastError); return false;
                }
                if (observations.Length > 0) store.RetryObservations(observations, DateTimeOffset.UtcNow);
                else { int attempts = frame!.Attempts + 1; store.RetryFrame(frame.Id, attempts, DateTimeOffset.UtcNow + Backoff(attempts)); }
                return false;
            }
        }
    }
    private bool RecoveryMatches(JsonElement receipt, DeviceCredential auth)
    {
        if (receipt.ValueKind == JsonValueKind.Object && receipt.TryGetProperty("serverRecoveryEpoch", out var epoch)
            && epoch.ValueKind == JsonValueKind.String && epoch.GetString() == auth.ServerRecoveryEpoch) return true;
        LastError = "recovery_required：服务器恢复标识变化，上传已暂停；需要服务器对账后恢复。";
        store.SetSetting("recoveryRequired", "true"); return false;
    }
    public static TimeSpan Backoff(int attempts) => TimeSpan.FromSeconds(Math.Min(300, Math.Pow(2, Math.Min(8, attempts))) * (0.8 + Random.Shared.NextDouble() * 0.4));
}
