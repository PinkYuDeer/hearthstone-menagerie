using System.IO.Compression;
using System.Text;
using Zoo.Agent;

public static class ArchiveRangeChecks
{
    public static Task RecordsIdempotentRangesAndFiltersBySession()
    {
        string root = Path.Combine(Path.GetTempPath(), "zoo-agent-archive-range-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            using var store = new SpoolStore(new AgentOptions { DataDirectory = root, MinimumFreeDiskBytes = 0 });
            var first = store.OpenSource("Power.log", "power-log", "identity", "0:" + new string('a', 64), 100, "from_start");
            var range = store.RecordGameArchiveRange(first.SourceEpoch, "game-1", 100, 240, "ready", "range-1");
            var duplicate = store.RecordGameArchiveRange(first.SourceEpoch, "game-1", 100, 240, "ready", "range-1");
            if (range != duplicate || store.GetGameArchiveRanges("game-1").Length != 1) throw new InvalidOperationException("archive range idempotency failed");
            store.RecordGameArchiveRange(first.SourceEpoch, "game-2", 241, 400);
            if (store.GetGameArchiveRanges().Length != 2 || store.GetGameArchiveRanges("game-2").Single().StartOffset != 241) throw new InvalidOperationException("archive range filter failed");
            try { store.RecordGameArchiveRange(first.SourceEpoch, "game-1", 100, 240, "uploaded", "range-1"); throw new InvalidOperationException("conflict accepted"); }
            catch (InvalidOperationException ex) when (ex.Message.Contains("identity conflict", StringComparison.Ordinal)) { }
            return Task.CompletedTask;
        }
        finally { try { Directory.Delete(root, true); } catch { } }
    }

    public static async Task PackageWriterCompressesDeclaredRangeAndRetainsTwenty()
    {
        string root = Path.Combine(Path.GetTempPath(), "zoo-agent-archive-package-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            string source = Path.Combine(root, "Power.log");
            byte[] bytes = Encoding.UTF8.GetBytes("prefix|CREATE_GAME|game-body|GAME_END|suffix");
            await File.WriteAllBytesAsync(source, bytes);
            string archiveDir = Path.Combine(root, "archives");
            var package = await GameArchivePackageWriter.WriteAsync(source, 7, 32, Path.Combine(archiveDir, "game-1.complete"));
            if (package.RawBytes != 25 || package.CompressedBytes <= 0 || !File.Exists(package.Path)) throw new InvalidOperationException("archive package metadata failed");
            using (var input = new FileStream(package.Path, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var brotli = new BrotliStream(input, CompressionMode.Decompress))
            using (var output = new MemoryStream()) { await brotli.CopyToAsync(output); if (!output.ToArray().AsSpan().SequenceEqual(bytes.AsSpan(7, 25))) throw new InvalidOperationException("archive package range mismatch"); }
            for (int i = 0; i < 22; i++) { string path = Path.Combine(archiveDir, $"game-{i + 2}.complete"); await File.WriteAllBytesAsync(path, [1]); File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddMinutes(-i)); }
            if (GameArchivePackageWriter.MoveOlderToPendingDelete(archiveDir, 20) != 3) throw new InvalidOperationException("archive retention count failed");
            if (Directory.EnumerateFiles(archiveDir, "*.complete").Count() != 20 || Directory.EnumerateFiles(Path.Combine(root, "pending-delete"), "*.complete").Count() != 3) throw new InvalidOperationException("archive retention layout failed");
        }
        finally { try { Directory.Delete(root, true); } catch { } }
    }

    public static async Task CoordinatorRequiresAuthoritativeContextAndPackagesBoundary()
    {
        string root = Path.Combine(Path.GetTempPath(), "zoo-agent-archive-coordinator-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            string source = Path.Combine(root, "Power.log");
            byte[] bytes = Encoding.UTF8.GetBytes("CREATE_GAME|completed-game|GAME_END");
            await File.WriteAllBytesAsync(source, bytes);
            var boundary = new GameArchiveBoundary(source, "source-epoch", "game-session", 0, bytes.LongLength, DateTimeOffset.UtcNow);
            var coordinator = new GameArchiveCoordinator(Path.Combine(root, "archives"));
            if (await coordinator.CompleteAsync(boundary, new(false, "room", 1, "game", "account")) is not null) throw new InvalidOperationException("disabled archive was created");
            await AssertThrowsAsync<ArgumentException>(() => coordinator.CompleteAsync(boundary, new(true, "", 1, "game", "account")));
            var result = await coordinator.CompleteAsync(boundary, new(true, "room", 1, "game", "account"));
            if (result is null || result.Uploaded || result.Package.RawBytes != bytes.Length || !File.Exists(result.Package.Path)) throw new InvalidOperationException("coordinator package failed");
        }
        finally { try { Directory.Delete(root, true); } catch { } }
    }

    private static async Task AssertThrowsAsync<T>(Func<Task> action) where T : Exception
    {
        try { await action(); throw new InvalidOperationException("expected exception"); }
        catch (T) { }
    }
}
