using System.Security.Cryptography;
using System.Text;

namespace Zoo.Agent;

public sealed record GameArchiveUploadContext(bool Enabled, string RoomId, int RoomRound,
    string GameUuid, string? DeviceAccount = null);
public sealed record GameArchiveCompletion(GameArchiveBoundary Boundary, GameArchivePackage Package,
    string ArchiveId, bool Uploaded);

/// <summary>Turns an explicit, authoritative room context and a completed log range into an archive.</summary>
public sealed class GameArchiveCoordinator(string archiveDirectory, GameArchiveUploader? uploader = null)
{
    private readonly string archiveDirectory = Path.GetFullPath(archiveDirectory);
    private readonly GameArchiveUploader? uploader = uploader;

    public async Task<GameArchiveCompletion?> CompleteAsync(GameArchiveBoundary boundary,
        GameArchiveUploadContext context, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(boundary);
        if (!context.Enabled) return null;
        Validate(context);
        if (!File.Exists(boundary.SourcePath)) throw new FileNotFoundException("Archive source log is unavailable.", boundary.SourcePath);
        if (boundary.StartOffset < 0 || boundary.EndOffset < boundary.StartOffset) throw new ArgumentOutOfRangeException(nameof(boundary));
        string archiveId = ArchiveId(boundary);
        Directory.CreateDirectory(archiveDirectory);
        string path = Path.Combine(archiveDirectory, archiveId + ".complete");
        var package = await GameArchivePackageWriter.WriteAsync(boundary.SourcePath, boundary.StartOffset, boundary.EndOffset, path, ct);
        var manifest = new
        {
            schema = "ingest-archive-v1",
            archiveId,
            roomId = context.RoomId,
            roomRound = context.RoomRound,
            sourceId = boundary.SourceEpoch,
            gameUuid = context.GameUuid,
            deviceAccount = context.DeviceAccount,
            sessionId = boundary.SessionId,
            byteRange = new { start = boundary.StartOffset, end = boundary.EndOffset },
            rawBytes = package.RawBytes,
            compressedBytes = package.CompressedBytes,
            compressedSha256 = package.Sha256,
            completedAt = boundary.CompletedAt
        };
        bool uploaded = uploader is not null;
        if (uploader is not null) await uploader.UploadPackageAsync(package, manifest, ct);
        GameArchivePackageWriter.MoveOlderToPendingDelete(archiveDirectory);
        return new(boundary, package, archiveId, uploaded);
    }

    private static void Validate(GameArchiveUploadContext context)
    {
        if (!Identifier(context.RoomId) || !Identifier(context.GameUuid) || (context.DeviceAccount is not null && !Identifier(context.DeviceAccount))
            || context.RoomRound < 1) throw new ArgumentException("Archive context must contain an authoritative room, round, game and account.");
    }
    private static bool Identifier(string value) => !string.IsNullOrWhiteSpace(value) && value.Length <= 128
        && value.All(c => char.IsLetterOrDigit(c) || c is '_' or '-');
    private static string ArchiveId(GameArchiveBoundary boundary)
    {
        byte[] bytes = Encoding.UTF8.GetBytes($"{boundary.SourceEpoch}:{boundary.SessionId}:{boundary.StartOffset}:{boundary.EndOffset}");
        return "archive_" + Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()[..24];
    }
}
