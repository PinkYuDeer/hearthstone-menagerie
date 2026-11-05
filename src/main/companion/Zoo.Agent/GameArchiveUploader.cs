using System.Text.Json;

namespace Zoo.Agent;

/// <summary>Packages a completed log byte range and uploads it in 256 KiB chunks.</summary>
public sealed class GameArchiveUploader
{
    public const int ChunkBytes = 262144;
    private readonly IngestV2Client client;
    private readonly string sessionToken;
    public GameArchiveUploader(IngestV2Client client, string sessionToken)
    { this.client = client ?? throw new ArgumentNullException(nameof(client)); this.sessionToken = sessionToken; }

    public async Task<JsonElement> UploadRangeAsync(string sourcePath, long startOffset, long endOffset,
        object manifest, CancellationToken ct = default)
    {
        if (startOffset < 0 || endOffset < startOffset) throw new ArgumentOutOfRangeException(nameof(startOffset));
        string temporary = Path.Combine(Path.GetTempPath(), "zoo-archive-" + Guid.NewGuid().ToString("N") + ".upload");
        var package = await GameArchivePackageWriter.WriteAsync(sourcePath, startOffset, endOffset, temporary, ct);
        try { return await UploadPackageAsync(package, manifest, ct); }
        finally { try { File.Delete(temporary); } catch { } }
    }

    public async Task<JsonElement> UploadPackageAsync(GameArchivePackage package, object manifest, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(package);
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(manifest, AgentJson.Options));
        var enriched = JsonSerializer.Deserialize<Dictionary<string, object?>>(doc.RootElement.GetRawText()) ?? new();
        enriched["rawBytes"] = package.RawBytes; enriched["compressedBytes"] = package.CompressedBytes;
        enriched["compressedSha256"] = package.Sha256;
        var created = await client.CreateArchiveAsync(sessionToken, enriched, ct);
        string uploadId = created.GetProperty("uploadId").GetString()!;
        long offset = created.GetProperty("nextOffset").GetInt64();
        await using var input = new FileStream(package.Path, FileMode.Open, FileAccess.Read, FileShare.Read, ChunkBytes, true);
        input.Seek(offset, SeekOrigin.Begin);
        var buffer = new byte[ChunkBytes];
        for (; offset < package.CompressedBytes; offset += ChunkBytes)
        {
            int count = await input.ReadAsync(buffer.AsMemory(0, (int)Math.Min(ChunkBytes, package.CompressedBytes - offset)), ct);
            if (count == 0) throw new EndOfStreamException("Archive package ended before its manifest length.");
            await client.UploadArchiveChunkAsync(sessionToken, uploadId, offset, buffer.AsMemory(0, count), ct);
            await Task.Delay(TimeSpan.FromSeconds(count / (double)ChunkBytes), ct);
        }
        return await client.CompleteArchiveAsync(sessionToken, uploadId, package.Sha256, ct);
    }
}
