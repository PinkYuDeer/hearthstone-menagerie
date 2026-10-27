using System.Text.Json;

namespace Zoo.Agent;

/// <summary>
/// Owns the v2 handshake for one capture.  The host can keep this object next
/// to its durable spool: a lost response is retried with the same event seq
/// and the returned ack becomes the next upload boundary.
/// </summary>
public sealed class IngestV2Session(IngestV2Client client, string deviceToken)
{
    private readonly IngestV2Client client = client ?? throw new ArgumentNullException(nameof(client));
    private readonly string deviceToken = string.IsNullOrWhiteSpace(deviceToken) ? throw new ArgumentException("deviceToken is required.", nameof(deviceToken)) : deviceToken;
    public string? SessionToken { get; private set; }
    public string? CaptureId { get; private set; }
    public long Ack { get; private set; }
    public bool ArchiveEnabled { get; private set; }
    public string? RoomId { get; private set; }
    public int? RoomRound { get; private set; }
    public string? GameUuid { get; private set; }
    public string? AccountId { get; private set; }
    public string WebState { get; private set; } = "unpaired";

    public async Task<JsonElement> LoginAsync(CancellationToken ct = default)
    {
        var result = await client.LoginAsync(deviceToken, ct);
        SessionToken = result.GetProperty("sessionToken").GetString() ?? throw new InvalidDataException("ingest-v2 sessionToken missing");
        if (result.TryGetProperty("accountId", out var account) && account.ValueKind == JsonValueKind.String) AccountId = account.GetString();
        return result;
    }

    public async Task<JsonElement> EnsureCaptureAsync(string captureId, string gameUuid, object context, CancellationToken ct = default)
    {
        if (SessionToken is null) throw new InvalidOperationException("LoginAsync must complete before capture creation.");
        if (CaptureId is not null && !string.Equals(CaptureId, captureId, StringComparison.Ordinal)) throw new InvalidOperationException("A v2 session cannot switch captures.");
        var result = await client.CreateCaptureAsync(SessionToken, captureId, gameUuid, context, ct);
        CaptureId = captureId;
        GameUuid = gameUuid;
        UpdateRoomState(result);
        Ack = result.TryGetProperty("ack", out var ack) && ack.TryGetInt64(out var value) ? value : 0;
        UpdateArchiveState(result);
        return result;
    }

    public async Task<JsonElement> StatusAsync(object? gameState = null, CancellationToken ct = default)
    {
        if (SessionToken is null || CaptureId is null) throw new InvalidOperationException("LoginAsync and EnsureCaptureAsync must complete before status.");
        var result = await client.StatusAsync(SessionToken, CaptureId, gameState, ct);
        UpdateArchiveState(result);
        UpdateRoomState(result);
        return result;
    }

    public async Task<JsonElement> UploadAsync(IReadOnlyList<JsonElement> events, CancellationToken ct = default)
    {
        if (SessionToken is null || CaptureId is null) throw new InvalidOperationException("LoginAsync and EnsureCaptureAsync must complete before upload.");
        if (events is null || events.Count == 0) throw new ArgumentException("events are required.", nameof(events));
        var result = await client.UploadEventsAsync(SessionToken, CaptureId, Ack + 1, events, ct: ct);
        if (!result.TryGetProperty("ack", out var ack) || !ack.TryGetInt64(out var next) || next < Ack)
            throw new InvalidDataException("ingest-v2 ack is missing or regressed");
        Ack = next;
        UpdateArchiveState(result);
        UpdateRoomState(result);
        return result;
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
}
