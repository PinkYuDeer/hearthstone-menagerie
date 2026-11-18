using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Security.Cryptography;

namespace Zoo.Agent;

/// <summary>Small v2 client.  Pairing confirmation remains website-owned.</summary>
public sealed class IngestV2Client : IDisposable
{
    private readonly HttpClient http;
    private readonly TimeSpan requestTimeout;
    public long UploadedFrameBodyBytes { get; private set; }
    public IngestV2Client(string serverUrl, HttpMessageHandler? handler = null, TimeSpan? requestTimeout = null)
    {
        this.requestTimeout = requestTimeout ?? TimeSpan.FromSeconds(20);
        if (this.requestTimeout <= TimeSpan.Zero || this.requestTimeout.TotalMilliseconds > uint.MaxValue - 1)
            throw new ArgumentOutOfRangeException(nameof(requestTimeout));
        http = handler is null ? new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) : new HttpClient(handler, false);
        http.BaseAddress = new Uri(AgentServerUrl.Normalize(serverUrl).TrimEnd('/') + "/");
        http.Timeout = Timeout.InfiniteTimeSpan;
    }

    public async Task<JsonElement> LoginAsync(string deviceToken, CancellationToken ct)
        => await JsonAsync(HttpMethod.Post, "ingest/v2/sessions", new { deviceToken }, null, ct);

    /// <summary>Starts website-owned pairing and returns the one-time device token/code.</summary>
    public async Task<JsonElement> CreatePairingAsync(CancellationToken ct = default)
        => await JsonAsync(HttpMethod.Post, "ingest/v2/pairings", new { }, null, ct);

    public async Task<JsonElement> CreateCaptureAsync(string sessionToken, string captureId, string gameUuid, object context, CancellationToken ct)
        => await JsonAsync(HttpMethod.Post, "ingest/v2/captures",
            new { protocol = Zoo.Collector.Core.ProtocolEvents.Version, captureId, gameUuid, context }, sessionToken, ct);

    /// <param name="party">Pre-game party roster decision: Omit writes no <c>party</c> property (unchanged),
    /// SendNull writes an explicit <c>"party": null</c> (no party now), SendRoster writes the object.</param>
    public async Task<JsonElement> StatusAsync(string sessionToken, string? captureId, object? gameState, CancellationToken ct,
        PartyStatusDecision party = default, PartyStatusDecision selections = default, PartyStatusDecision matchmaking = default)
        => await JsonAsync(HttpMethod.Post, "ingest/v2/status", StatusBody(captureId, gameState, party, selections, matchmaking), sessionToken, ct);

    internal static object StatusBody(string? captureId, object? gameState, PartyStatusDecision party, PartyStatusDecision selections = default, PartyStatusDecision matchmaking = default)
    {
        if (party.Action == PartyStatusAction.Omit && selections.Action == PartyStatusAction.Omit && matchmaking.Action == PartyStatusAction.Omit) return new { captureId, gameState };
        // An anonymous object cannot express "present but null"; build the body explicitly.
        var body = new System.Text.Json.Nodes.JsonObject
        {
            ["captureId"] = captureId,
            ["gameState"] = JsonSerializer.SerializeToNode(gameState, AgentJson.Options)
        };
        if (party.Action != PartyStatusAction.Omit)
            body["party"] = party.Action == PartyStatusAction.SendRoster ? JsonSerializer.SerializeToNode(party.Roster, AgentJson.Options) : null;
        if (selections.Action != PartyStatusAction.Omit)
            body["selections"] = selections.Action == PartyStatusAction.SendRoster ? JsonSerializer.SerializeToNode(selections.Roster, AgentJson.Options) : null;
        if (matchmaking.Action != PartyStatusAction.Omit)
            body["matchmaking"] = matchmaking.Action == PartyStatusAction.SendRoster ? JsonSerializer.SerializeToNode(matchmaking.Roster, AgentJson.Options) : null;
        return body;
    }

    /// <summary>Short-lived, download-only capability for signed companion update blobs.</summary>
    public Task<JsonElement> UpdateAccessAsync(string sessionToken, CancellationToken ct = default)
        => JsonAsync(HttpMethod.Post, "ingest/v2/update-access", new { }, sessionToken, ct);

    public async Task<JsonElement> CreateArchiveAsync(string sessionToken, object manifest, CancellationToken ct = default)
        => await JsonAsync(HttpMethod.Post, "ingest/v2/archives", manifest, sessionToken, ct);

    public async Task<JsonElement> UploadArchiveChunkAsync(string sessionToken, string uploadId, long offset, ReadOnlyMemory<byte> bytes, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(uploadId) || offset < 0 || bytes.Length is < 1 or > 262144) throw new ArgumentOutOfRangeException(nameof(bytes));
        using var request = new HttpRequestMessage(HttpMethod.Put, $"ingest/v2/archives/{Uri.EscapeDataString(uploadId)}/chunks?offset={offset}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", sessionToken);
        request.Headers.Add("x-archive-sha256", Convert.ToHexStringLower(SHA256.HashData(bytes.Span)));
        request.Content = new ByteArrayContent(bytes.ToArray());
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        return await SendAsync(request, ct);
    }

    public Task<JsonElement> CompleteArchiveAsync(string sessionToken, string uploadId, string sha256, CancellationToken ct = default)
        => JsonAsync(HttpMethod.Post, $"ingest/v2/archives/{Uri.EscapeDataString(uploadId)}/complete", new { sha256 }, sessionToken, ct);

    public async Task<JsonElement> UploadFrameAsync(string sessionToken, string captureId, JsonElement frame,
        string codec = "json", string? epoch = null, int? chunk = null, bool reset = false, CancellationToken ct = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"ingest/v2/captures/{Uri.EscapeDataString(captureId)}/frames");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", sessionToken);
        request.Headers.Add("x-ingest-codec", codec);
        if (epoch is not null) request.Headers.Add("x-ingest-epoch", epoch);
        if (chunk is not null) request.Headers.Add("x-ingest-chunk", chunk.Value.ToString(System.Globalization.CultureInfo.InvariantCulture));
        if (reset) request.Headers.Add("x-ingest-reset", "1");
        request.Content = new StringContent(frame.GetRawText(), Encoding.UTF8, "application/json");
        return await SendAsync(request, ct);
    }

    public async Task<JsonElement> UploadCompressedFrameAsync(string sessionToken, string captureId,
        IngestV2EncodedChunk chunk, CancellationToken ct = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"ingest/v2/captures/{Uri.EscapeDataString(captureId)}/frames");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", sessionToken);
        request.Headers.Add("x-ingest-codec", "br-stream-v1");
        request.Headers.Add("x-ingest-epoch", chunk.Epoch);
        request.Headers.Add("x-ingest-chunk", chunk.Chunk.ToString(System.Globalization.CultureInfo.InvariantCulture));
        if (chunk.Reset) request.Headers.Add("x-ingest-reset", "1");
        request.Content = new ByteArrayContent(chunk.Body);
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        UploadedFrameBodyBytes = checked(UploadedFrameBodyBytes + chunk.Body.LongLength);
        return await SendAsync(request, ct);
    }

    /// <summary>Builds the v2 frame envelope from an ordered event batch.</summary>
    /// <remarks>The caller owns durable sequencing. This method refuses empty or
    /// non-positive sequences so a reconnect cannot silently create a new stream.</remarks>
    public Task<JsonElement> UploadEventsAsync(string sessionToken, string captureId,
        long firstSeq, IReadOnlyList<JsonElement> events, string codec = "json",
        string? epoch = null, int? chunk = null, bool reset = false, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(captureId)) throw new ArgumentException("captureId is required.", nameof(captureId));
        if (firstSeq < 1) throw new ArgumentOutOfRangeException(nameof(firstSeq));
        if (events is null || events.Count is < 1 or > 4096) throw new ArgumentOutOfRangeException(nameof(events));
        long lastSeq = checked(firstSeq + events.Count - 1);
        var frame = AgentJson.Element(new { schema = 2, captureId, firstSeq, lastSeq, events });
        return UploadFrameAsync(sessionToken, captureId, frame, codec, epoch, chunk, reset, ct);
    }

    private async Task<JsonElement> JsonAsync(HttpMethod method, string path, object body, string? token, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, path);
        if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json");
        return await SendAsync(request, ct);
    }

    private static async Task<JsonElement> Read(HttpResponseMessage response, CancellationToken ct)
    {
        string text = await response.Content.ReadAsStringAsync(ct);
        try { return JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text).RootElement.Clone(); }
        catch (JsonException ex) { throw new HttpRequestException("ingest-v2 returned invalid JSON", ex, response.StatusCode); }
    }

    private async Task<JsonElement> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        // ResponseHeadersRead ends HttpClient's timeout once headers arrive.
        // One deadline must also cover a truncated or stalled JSON response,
        // otherwise the upload worker retains its send gate indefinitely.
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(requestTimeout);
        try
        {
            return await SendWithinDeadlineAsync(request, deadline.Token);
        }
        catch (OperationCanceledException error) when (!ct.IsCancellationRequested && deadline.IsCancellationRequested)
        {
            throw new TimeoutException("ingest-v2 response timed out.", error);
        }
    }

    private async Task<JsonElement> SendWithinDeadlineAsync(HttpRequestMessage request, CancellationToken ct)
    {
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        var json = await Read(response, ct);
        if ((int)response.StatusCode is < 200 or >= 300)
        {
            string code = json.TryGetProperty("error", out var reason) && reason.ValueKind == JsonValueKind.String
                ? reason.GetString() ?? "" : "";
            if (code.Length > 80 || code.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '_')) code = "";
            var error = new HttpRequestException($"ingest-v2 returned {(int)response.StatusCode}" + (code.Length > 0 ? ": " + code : ""), null, response.StatusCode);
            double? seconds = response.Headers.RetryAfter?.Delta?.TotalSeconds
                ?? (response.Headers.RetryAfter?.Date - DateTimeOffset.UtcNow)?.TotalSeconds;
            if (seconds is > 0) error.Data["retryAfter"] = (int)Math.Clamp(Math.Ceiling(seconds.Value), 1, 3600);
            throw error;
        }
        return json;
    }

    public void Dispose() => http.Dispose();
}

