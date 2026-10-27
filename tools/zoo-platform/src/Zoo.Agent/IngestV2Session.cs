using System.Text.Json;

namespace Zoo.Agent;

/// <summary>
/// Owns the v2 handshake for one capture.  The host can keep this object next
/// to its durable spool: a lost response is retried with the same event seq
/// and the returned ack becomes the next upload boundary.
/// </summary>
public sealed record IngestV2UploadResult(JsonElement Response, long Ack, string NextEpoch,
    int NextChunk, JsonElement BaselinePlayers);

public sealed class IngestV2Session : IDisposable
{
    private readonly IngestV2Client client;
    private readonly string deviceToken;
    private string? expectedAccountId;
    private IngestV2StreamEncoder? encoder;
    public string? SessionToken { get; private set; }
    public string? CaptureId { get; private set; }
    public long Ack { get; private set; }
    public bool ArchiveEnabled { get; private set; }
    public string? RoomId { get; private set; }
    public int? RoomRound { get; private set; }
    public string? GameUuid { get; private set; }
    public string? AccountId { get; private set; }
    public string WebState { get; private set; } = "unpaired";
    public long UploadedFrameBodyBytes => client.UploadedFrameBodyBytes;

    public IngestV2Session(IngestV2Client client, string deviceToken)
    {
        this.client = client ?? throw new ArgumentNullException(nameof(client));
        this.deviceToken = string.IsNullOrWhiteSpace(deviceToken)
            ? throw new ArgumentException("deviceToken is required.", nameof(deviceToken)) : deviceToken;
    }

    public async Task<JsonElement> LoginAsync(CancellationToken ct = default)
    {
        var result = await client.LoginAsync(deviceToken, ct);
        string? owner = result.TryGetProperty("accountId", out var account) && account.ValueKind == JsonValueKind.String ? account.GetString() : null;
        if (expectedAccountId is not null && owner != expectedAccountId)
            throw new HttpRequestException("ingest-v2 device account does not match the authenticated owner.", null, System.Net.HttpStatusCode.Forbidden);
        SessionToken = result.GetProperty("sessionToken").GetString() ?? throw new InvalidDataException("ingest-v2 sessionToken missing");
        AccountId = owner;
        return result;
    }

    public void RequireAccount(string accountId) => expectedAccountId =
        !string.IsNullOrWhiteSpace(accountId) ? accountId : throw new ArgumentException("accountId is required.");

    internal void ResumeLogin(JsonElement result, string accountId)
    {
        if (result.GetProperty("accountId").GetString() != accountId)
            throw new InvalidDataException("Recovered device does not belong to the authenticated account.");
        string token = result.GetProperty("sessionToken").GetString() ?? "";
        if (string.IsNullOrWhiteSpace(token)) throw new InvalidDataException("Recovered device session is missing.");
        // Retain the current capture, ACK, encoder and queued archives. This is
        // renewed account consent for the same device, not a new receiver.
        RequireAccount(accountId); AccountId = accountId; SessionToken = token;
    }

    public async Task<JsonElement> EnsureCaptureAsync(string captureId, string gameUuid, object context, CancellationToken ct = default)
    {
        if (SessionToken is null) throw new InvalidOperationException("LoginAsync must complete before capture creation.");
        if (CaptureId is not null && !string.Equals(CaptureId, captureId, StringComparison.Ordinal)) throw new InvalidOperationException("A v2 session cannot switch captures.");
        var result = await client.CreateCaptureAsync(SessionToken, captureId, gameUuid, context, ct);
        CaptureId = captureId;
        GameUuid = gameUuid;
        UpdateRoomState(result);
        if (!result.TryGetProperty("ack", out var ack) || !ack.TryGetInt64(out var value) || value < 0)
            throw new IngestV2TransportException("ingest-v2 capture ack is missing or invalid.");
        Ack = value;
        UpdateArchiveState(result);
        return result;
    }

    public void StartTransport(JsonElement baselinePlayers)
    {
        encoder?.Dispose();
        encoder = new IngestV2StreamEncoder(baselinePlayers);
    }

    public void RequireRecovery(bool requireLogin = false)
    {
        encoder?.Dispose(); encoder = null;
        CaptureId = null;
        if (requireLogin) SessionToken = null;
    }

    public async Task<JsonElement> StatusAsync(object? gameState = null, CancellationToken ct = default)
    {
        if (SessionToken is null || CaptureId is null) throw new InvalidOperationException("LoginAsync and EnsureCaptureAsync must complete before status.");
        var result = await client.StatusAsync(SessionToken, CaptureId, gameState, ct);
        UpdateArchiveState(result);
        UpdateRoomState(result);
        return result;
    }

    public async Task<JsonElement> RefreshStatusAsync(CancellationToken ct = default)
    {
        if (SessionToken is null) throw new InvalidOperationException("LoginAsync must complete before status.");
        var result = await client.StatusAsync(SessionToken, CaptureId, null, ct);
        UpdateArchiveState(result);
        UpdateRoomState(result);
        // A new authoritative resolution may leave the previously joined room.
        if (WebState != "in_room") { RoomId = null; RoomRound = null; }
        return result;
    }

    public async Task<IngestV2UploadResult> UploadAsync(IReadOnlyList<JsonElement> events,
        Action<IngestV2EncodedChunk>? prepared = null, CancellationToken ct = default)
    {
        if (SessionToken is null || CaptureId is null) throw new InvalidOperationException("LoginAsync and EnsureCaptureAsync must complete before upload.");
        if (events is null || events.Count == 0) throw new ArgumentException("events are required.", nameof(events));
        if (encoder is null) throw new InvalidOperationException("StartTransport must complete before upload.");
        long expected = checked(Ack + events.Count);
        var chunk = await encoder.EncodeAsync(CaptureId, Ack + 1, events, ct);
        prepared?.Invoke(chunk);
        JsonElement result;
        try { result = await client.UploadCompressedFrameAsync(SessionToken, CaptureId, chunk, ct); }
        catch (HttpRequestException error)
        {
            RequireRecovery(error.StatusCode == System.Net.HttpStatusCode.Unauthorized);
            throw;
        }
        catch { RequireRecovery(); throw; }
        if (!result.TryGetProperty("ack", out var ack) || !ack.TryGetInt64(out long next))
        {
            RequireRecovery();
            throw new IngestV2TransportException("ingest-v2 ack is missing or invalid.");
        }
        if (next != expected || result.TryGetProperty("gap", out var gap) && gap.ValueKind == JsonValueKind.True
            || result.TryGetProperty("resetRequired", out var reset) && reset.ValueKind == JsonValueKind.True)
        {
            RequireRecovery();
            throw new IngestV2TransportException(next < Ack
                ? "ingest-v2 ack regressed." : "ingest-v2 ack did not cover exactly the submitted frame.");
        }
        Ack = next;
        UpdateArchiveState(result);
        UpdateRoomState(result);
        JsonElement baseline = chunk.BaselinePlayers;
        if (encoder.Chunk >= 64)
        {
            encoder.Dispose();
            encoder = new IngestV2StreamEncoder(baseline);
        }
        return new(result, Ack, encoder.Epoch, encoder.Chunk, baseline);
    }

    private void UpdateArchiveState(JsonElement result)
    {
        if (result.TryGetProperty("archive", out var archive) && archive.ValueKind == JsonValueKind.Object
            && archive.TryGetProperty("enabled", out var enabled) && enabled.ValueKind is JsonValueKind.True or JsonValueKind.False)
            ArchiveEnabled = enabled.GetBoolean();
    }

    private void UpdateRoomState(JsonElement result)
    {
        if (result.TryGetProperty("webState", out var webState) && webState.ValueKind == JsonValueKind.Object
            && webState.TryGetProperty("state", out var state) && state.ValueKind == JsonValueKind.String)
            WebState = state.GetString() ?? "unpaired";
        if (result.TryGetProperty("gameUuid", out var game) && game.ValueKind == JsonValueKind.String)
            GameUuid = game.GetString();
        if (!result.TryGetProperty("context", out var context) || context.ValueKind != JsonValueKind.Object) return;
        if (context.TryGetProperty("roomId", out var room) && room.ValueKind == JsonValueKind.String) RoomId = room.GetString();
        if (context.TryGetProperty("roomRound", out var round) && round.TryGetInt32(out var value)) RoomRound = value;
        if (context.TryGetProperty("gameUuid", out game) && game.ValueKind == JsonValueKind.String)
            GameUuid = game.GetString();
    }

    public void Dispose() => encoder?.Dispose();
}
