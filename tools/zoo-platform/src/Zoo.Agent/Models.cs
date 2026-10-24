using System.Text.Json;

namespace Zoo.Agent;

public static class AgentPaths
{
    public static string DefaultDataDirectory => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Agent");
    public static string DataDirectoryForServer(string serverUrl)
    {
        var origin = CollectorApi.NormalizeServerUrl(serverUrl);
        var key = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(origin)))[..24];
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Sites", key, "Agent");
    }
    public static string ResolveDataDirectory(string? explicitDirectory, string? fixedServerUrl) => Path.GetFullPath(
        explicitDirectory ?? (fixedServerUrl is null ? DefaultDataDirectory : DataDirectoryForServer(fixedServerUrl)));
    public static string DeploymentDataDirectory(string packageDirectory)
    {
        var file = Path.Combine(packageDirectory, "app", "deployment.json");
        if (!File.Exists(file)) return DefaultDataDirectory;
        using var document = JsonDocument.Parse(File.ReadAllBytes(file));
        if (document.RootElement.ValueKind != JsonValueKind.Object ||
            !document.RootElement.TryGetProperty("serverUrl", out var server) || server.ValueKind != JsonValueKind.String)
            throw new InvalidDataException("伴侣的固定网站配置缺失，未连接或更改本地数据。");
        return DataDirectoryForServer(server.GetString()!);
    }
}

public static class AgentJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    public static JsonElement Element(object? value) => JsonSerializer.SerializeToElement(value, Options);
}

public sealed record AgentOptions
{
    private string? dataDirectory;
    public string DataDirectory { get => AgentPaths.ResolveDataDirectory(dataDirectory, FixedServerUrl); init => dataDirectory = value; }
    public string ServerUrl { get; init; } = "http://127.0.0.1:4180";
    // Packaged companions supply this deployment value; IPC cannot change it.
    public string? FixedServerUrl { get; init; }
    public string? LogDirectory { get; init; }
    public long HardLimitBytes { get; init; } = 16L * 1024 * 1024;
    public long ControlReserveBytes { get; init; } = 1024 * 1024;
    public long MinimumFreeDiskBytes { get; init; } = 16L * 1024 * 1024;
    public int FrameBytes { get; init; } = 256 * 1024;
    public int CandidatePrefixBytes { get; init; } = 1024 * 1024;
    public TimeSpan PollInterval { get; init; } = TimeSpan.FromSeconds(1);
    // Only an explicitly supplied fixture file is allowed; never recursively enumerated.
    public string? FixtureInput { get; init; }
    // Explicit interactive simulation, never enabled by a server capture plan.
    public string? SimulationRunId { get; init; }
    public bool StartFromEnd { get; init; }
    // Raw transfer is a separate, explicit diagnostic choice. It is never enabled by a server plan.
    public bool DiagnosticRaw { get; init; }
    // Used only by explicit recovery fixtures. Normal collection never copies
    // the game's raw log into a local replay journal.
    public bool PersistSemanticJournal { get; init; }
    public string? IdentityBridgePath { get; init; }
    public string? IdentityLibraryDirectory { get; init; }
}

public interface ILocalCollector : IDisposable
{
    void Tick(string? selectedDirectory);
    void Stop();
}

public sealed record FrameMetadata(int ProtocolMajor, int ProtocolMinor, string CaptureId, string SourceEpoch,
    string SourceKind, string FrameSeq, string OffsetStart, string OffsetEnd, int RawByteCount, string RawSha256,
    string Compression, string CaptureProfileDigest, string ClientVersion, DateTimeOffset ObservedAt);
public sealed record StoredFrame(long Id, FrameMetadata Metadata, byte[] Payload, int Attempts, DateTimeOffset NextAttempt);
public sealed record Observation(string ObservationId, string ControlSeq, int SchemaVersion, string ProviderVersion,
    DateTimeOffset ObservedAt, object[] RelatedSourceWatermarks, string Kind, JsonElement Payload);
public sealed record StoredObservation(long Id, Observation Metadata, int Attempts, DateTimeOffset NextAttempt);
public sealed record SourceState(string SourceEpoch, string SourceKind, string Path, string FileIdentity,
    string Fingerprint, long InitialOffset, long SpooledOffset, long NextFrameSeq, long RawAcceptedOffset,
    long DeliverySettledOffset, string Status)
{
    public string CursorFingerprint { get; init; } = "";
}
public sealed record SourceStatus(string SourceEpoch, string SourceKind, string Path, string SpooledOffset,
    string NextFrameSeq, string RawAcceptedOffset, string DeliverySettledOffset, string Status);
public sealed record AgentStatus(string ClientVersion, bool CaptureEnabled, string? LogDirectory, string ServerUrl,
    string PairingState, string? DeviceName, string? CaptureId, int PendingFrames, long PendingBytes,
    long DiskBytes, long HardLimitBytes, DateTimeOffset? OldestPendingAt, string? LastError, SourceStatus[] Sources)
{
    public string? AccountId { get; init; }
    public string? AccountName { get; init; }
    public bool PrivacyAccepted { get; init; }
    public bool RememberMe { get; init; } = true;
    public string ConnectionState { get; init; } = "login_required";
    public string? RoomId { get; init; }
    public string? GameSessionId { get; init; }
    public bool GameActive { get; init; }
    public int GameRound { get; init; }
    public string GamePhase { get; init; } = "unknown";
    public bool CaptureReady { get; init; }
    public bool TaskBindingReady { get; init; }
    public bool LogDirectoryAvailable { get; init; }
    public bool LogDirectoryNeedsConfiguration { get; init; }
    public string BridgeUpdateStatus { get; init; } = "not_checked";
    public string? BridgeUpdateMessage { get; init; }
    public BridgeIdentityDiagnostics BridgeIdentity { get; init; } = new();
    public bool IsSimulation { get; init; }
    public SimulationStatus Simulation { get; init; } = new();
    public JsonElement IdleCoverageDiagnostics { get; init; }
}
// Only bounded bridge metadata is exposed here. Player names, accounts, UUID
// values, paths and exception messages never belong in readiness diagnostics.
public sealed record BridgeIdentityDiagnostics
{
    public string Status { get; init; } = "not_checked";
    public string Message { get; init; } = "等待本地身份桥检查。";
    public DateTimeOffset? CheckedAt { get; init; }
    public DateTimeOffset? FileUpdatedAt { get; init; }
    public DateTimeOffset? ObservedAt { get; init; }
    public double? SnapshotAgeSeconds { get; init; }
    public string? Source { get; init; }
    public string? PluginDiagnostic { get; init; }
    public string? PluginBuildId { get; init; }
    public bool? Active { get; init; }
    public bool? IsSpectating { get; init; }
    public bool HasGameUuid { get; init; }
    public bool HasLocalAccount { get; init; }
    public int PlayerCount { get; init; }
    public int FullBattleTagCount { get; init; }
    public int AccountCount { get; init; }
    public int? GameProcessId { get; init; }
}
public sealed record SimulationStatus
{
    public string State { get; init; } = "idle";
    public string? FileName { get; init; }
    public string? Path { get; init; }
    public string? RunId { get; init; }
    public double Speed { get; init; } = 1;
    public string PositionBytes { get; init; } = "0";
    public string TotalBytes { get; init; } = "0";
    public double ElapsedSeconds { get; init; }
    public double? DurationSeconds { get; init; }
    public string? Error { get; init; }
}
public sealed record AccountSessionCredential(string SessionToken, string AccountId, string AccountName, string ServerUrl, string PrivacyVersion)
{
    // Credentials written before this option existed retain automatic login.
    public bool RememberMe { get; init; } = true;
}
public sealed record PairingView(string PairingId, string UserCode, string VerificationUri, DateTimeOffset ExpiresAt, string Status);
public sealed record DeviceCredential(string DeviceToken, string CaptureId, string ServerRecoveryEpoch, string ProfileDigest);
public sealed class SpoolCapacityException(string message) : IOException(message);
public sealed class AgentIpcException(string message) : Exception(message);
