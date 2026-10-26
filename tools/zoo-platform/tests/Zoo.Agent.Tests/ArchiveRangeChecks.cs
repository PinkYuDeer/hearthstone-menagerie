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
}
