using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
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
        var raw = new byte[checked(endOffset - startOffset)];
        await using (var input = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 65536, true))
        { input.Seek(startOffset, SeekOrigin.Begin); await input.ReadExactlyAsync(raw, ct); }
        await using var compressed = new MemoryStream();
        await using (var brotli = new BrotliStream(compressed, CompressionLevel.SmallestSize, true)) await brotli.WriteAsync(raw, ct);
        var bytes = compressed.ToArray();
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(manifest, AgentJson.Options));
        var enriched = JsonSerializer.Deserialize<Dictionary<string, object?>>(doc.RootElement.GetRawText()) ?? new();
        enriched["rawBytes"] = raw.LongLength; enriched["compressedBytes"] = bytes.LongLength;
        enriched["compressedSha256"] = Convert.ToHexStringLower(SHA256.HashData(bytes));
        var created = await client.CreateArchiveAsync(sessionToken, enriched, ct);
        string uploadId = created.GetProperty("uploadId").GetString()!;
        long offset = created.GetProperty("nextOffset").GetInt64();
        for (; offset < bytes.LongLength; offset += ChunkBytes)
        {
            int count = (int)Math.Min(ChunkBytes, bytes.LongLength - offset);
            await client.UploadArchiveChunkAsync(sessionToken, uploadId, offset, bytes.AsMemory((int)offset, count), ct);
            await Task.Delay(TimeSpan.FromSeconds(count / 262144d), ct);
        }
        return await client.CompleteArchiveAsync(sessionToken, uploadId, enriched["compressedSha256"]!.ToString()!, ct);
    }
}
