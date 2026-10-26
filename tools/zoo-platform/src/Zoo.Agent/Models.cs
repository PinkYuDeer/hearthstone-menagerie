using System.Text.Json;

namespace Zoo.Agent;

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
    public bool StartFromEnd { get; init; }
    // Raw transfer is a separate, explicit diagnostic choice. It is never enabled by a server plan.
    public bool DiagnosticRaw { get; init; }
    // Used only by explicit recovery fixtures. Normal collection never copies
    // the game's raw log into a local replay journal.
    public bool PersistSemanticJournal { get; init; }
    public string? IdentityBridgePath { get; init; }
    public string? IdentityLibraryDirectory { get; init; }
    // Opt-in migration hook. The legacy CollectorApi remains the default until
    // the website pairing flow issues a v2 device token.
    public bool UseIngestV2 { get; init; }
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
public sealed record AccountSessionCredential(string SessionToken, string AccountId, string AccountName, string ServerUrl, string PrivacyVersion)
{
    // Credentials written before this option existed retain automatic login.
    public bool RememberMe { get; init; } = true;
}
public sealed record DeviceCredential(string DeviceToken, string CaptureId, string ServerRecoveryEpoch, string ProfileDigest);
public sealed record GameArchiveRange(string RangeId, string SourceEpoch, string SessionId,
    long StartOffset, long EndOffset, string State, DateTimeOffset RecordedAt);
public sealed record GameArchiveBoundary(string SourcePath, string SourceEpoch, string SessionId,
    long StartOffset, long EndOffset, DateTimeOffset CompletedAt);
public sealed class SpoolCapacityException(string message) : IOException(message);
