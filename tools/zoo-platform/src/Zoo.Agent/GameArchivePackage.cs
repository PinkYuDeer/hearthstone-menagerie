using System.IO.Compression;
using System.Security.Cryptography;

namespace Zoo.Agent;

public sealed record GameArchivePackage(string Path, long RawBytes, long CompressedBytes, string Sha256);

/// <summary>Creates bounded local archive files and moves expired files to pending-delete.</summary>
public static class GameArchivePackageWriter
{
    public static async Task<GameArchivePackage> WriteAsync(string sourcePath, long startOffset, long endOffset,
        string destination, CancellationToken ct = default)
    {
        if (startOffset < 0 || endOffset < startOffset) throw new ArgumentOutOfRangeException(nameof(startOffset));
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(destination))!);
        var temporary = destination + ".upload";
        await using (var input = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 65536, true))
        await using (var output = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None, 65536, true))
        await using (var brotli = new BrotliStream(output, CompressionLevel.SmallestSize, true))
        {
            input.Seek(startOffset, SeekOrigin.Begin);
            var remaining = endOffset - startOffset; var buffer = new byte[65536];
            while (remaining > 0)
            {
                int read = await input.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining)), ct);
                if (read == 0) throw new EndOfStreamException("Archive range ended before the declared offset.");
                await brotli.WriteAsync(buffer.AsMemory(0, read), ct); remaining -= read;
            }
        }
        File.Move(temporary, destination, true);
        var info = new FileInfo(destination);
        await using var stored = new FileStream(destination, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, true);
        return new(destination, endOffset - startOffset, info.Length, Convert.ToHexStringLower(await SHA256.HashDataAsync(stored, ct)));
    }

    public static int MoveOlderToPendingDelete(string archiveDirectory, int retain = 20)
    {
        if (retain < 1) throw new ArgumentOutOfRangeException(nameof(retain));
        if (!Directory.Exists(archiveDirectory)) return 0;
        var files = Directory.EnumerateFiles(archiveDirectory, "*.complete", SearchOption.TopDirectoryOnly)
            .Select(path => new FileInfo(path)).OrderByDescending(file => file.LastWriteTimeUtc).ToArray();
        if (files.Length <= retain) return 0;
        var pending = Path.Combine(Directory.GetParent(Path.GetFullPath(archiveDirectory))!.FullName, "pending-delete");
        Directory.CreateDirectory(pending); int moved = 0;
        foreach (var file in files.Skip(retain))
        {
            var target = Path.Combine(pending, file.Name);
            if (File.Exists(target)) target = Path.Combine(pending, $"{Path.GetFileNameWithoutExtension(file.Name)}-{Guid.NewGuid():N}.complete");
            File.Move(file.FullName, target); moved++;
        }
        return moved;
    }
}
