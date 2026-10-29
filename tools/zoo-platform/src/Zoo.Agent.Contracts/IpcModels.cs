using System.Text.Json;

namespace Zoo.Agent;

public sealed record SourceStatus(string SourceEpoch, string SourceKind, string Path, string SpooledOffset,
    string NextFrameSeq, string RawAcceptedOffset, string DeliverySettledOffset, string Status);
public sealed record AgentGameState(string State, string? Scene, int? Round, bool? IsSpectating,
    string Evidence, DateTimeOffset ObservedAt, string? GameType = null);
public sealed record AgentStatus(string ClientVersion, bool CaptureEnabled, string? LogDirectory, string ServerUrl,
    string PairingState, string? DeviceName, string? CaptureId, int PendingFrames, long PendingBytes,
    long DiskBytes, long HardLimitBytes, DateTimeOffset? OldestPendingAt, string? LastError, SourceStatus[] Sources)
{
    public string? AccountId { get; init; }
    public bool LoginRestorePending { get; init; }
    public string LoginProtocol { get; init; } = "legacy";
    public string? AccountName { get; init; }
    public bool PrivacyAccepted { get; init; }
    public bool RememberMe { get; init; } = true;
    public string ConnectionState { get; init; } = "login_required";
    public string? RoomId { get; init; }
    public string? GameSessionId { get; init; }
    public string WebState { get; init; } = "unpaired";
    public AgentGameState? GameState { get; init; }
    public string UploadState { get; init; } = "idle";
    public string? GameType { get; init; }
    public string? LocalRole { get; init; }
    public string? WatchedPlayer { get; init; }
    public bool GameActive { get; init; }
    public int GameRound { get; init; }
    public string GamePhase { get; init; } = "unknown";
    public bool CaptureReady { get; init; }
    public bool TaskBindingReady { get; init; }
    public bool LogDirectoryAvailable { get; init; }
    public bool LogDirectoryNeedsConfiguration { get; init; }
    public CardDataStatus CardData { get; init; } = new();
    public JsonElement IdleCoverageDiagnostics { get; init; }
    public bool IngestV2Enabled { get; init; }
    public bool IngestV2SessionReady { get; init; }
    public long IngestV2Ack { get; init; }
}
public sealed record CardDataStatus(string Status = "not_checked", string? Build = null, int? Revision = null,
    string Message = "等待识别游戏版本。", bool Matched = false);
public sealed record PairingView(string PairingId, string UserCode, string VerificationUri, DateTimeOffset ExpiresAt, string Status);
public sealed class AgentIpcException(string message) : Exception(message);
