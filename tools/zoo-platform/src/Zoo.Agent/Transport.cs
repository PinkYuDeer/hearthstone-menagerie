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
    private readonly HttpClient http;
    public static string NormalizeServerUrl(string serverUrl) => AgentServerUrl.Normalize(serverUrl);
    public CollectorApi(string serverUrl, HttpMessageHandler? handler = null)
    {
        var uri = new Uri(NormalizeServerUrl(serverUrl) + "/");
        http = handler is null ? new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) : new HttpClient(handler, false);
        http.BaseAddress = uri; http.Timeout = TimeSpan.FromSeconds(20);
    }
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
        return await SendSuccessfulAsync(request, ct);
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
