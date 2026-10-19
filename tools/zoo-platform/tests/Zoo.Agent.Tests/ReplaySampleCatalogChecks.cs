using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class ReplaySampleCatalogChecks
{
    public static Task CuratedSelection()
    {
        string root = Path.Combine(AppContext.BaseDirectory, "fixtures", "zoo-replay-catalog-" + Guid.NewGuid().ToString("N"));
        string directory = Path.Combine(root, "data", "live-test", "replay-samples");
        Directory.CreateDirectory(directory);
        File.WriteAllText(Path.Combine(root, "AGENTS.md"), "Isolated replay catalog fixture.");
        string log = Path.Combine(directory, "example.log");
        string manifest = Path.Combine(directory, "catalog.json");
        byte[] bytes = Encoding.UTF8.GetBytes("D 12:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\n");
        string hash = Convert.ToHexStringLower(SHA256.HashData(bytes));
        void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
        void Reject(Action action)
        {
            try { action(); } catch (InvalidOperationException) { return; }
            throw new Exception("Unsafe replay example was not rejected.");
        }
        void Write(string file = "example.log", bool complete = true, string? checksum = null) => File.WriteAllText(manifest,
            JsonSerializer.Serialize(new { version = 1, samples = new[] { new { id = "fixed-example", title = "固定示例", description = "本机日志",
                completeness = "本机边界完整；其它玩家视野有限。", file, rounds = 10, byteLength = bytes.Length, sha256 = checksum ?? hash,
                audit = new { localGameComplete = complete, createGameCount = 1, stateCompleteCount = 1, missingTurns = Array.Empty<int>(),
                    reconnectMarkerCount = 0, fileTailComplete = true } } } }, AgentJson.Options));
        try
        {
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "A missing local catalog must remain unavailable.");
            File.WriteAllBytes(log, bytes); Write();
            var catalog = ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root);
            Require(catalog.Enabled && catalog.Samples.Single().Available && catalog.Samples.Single().Rounds == 10,
                "A fixed manifest must expose the available local summary.");
            Require(ReplaySampleCatalog.Resolve("fixed-example", "http://127.0.0.1:4173", root) == log,
                "Selecting a curated ID must resolve the pinned local file.");
            Reject(() => ReplaySampleCatalog.Resolve("unknown-example", "http://127.0.0.1:4173", root));
            Require(!ReplaySampleCatalog.Snapshot("https://zoo.example", root).Enabled,
                "Production websites must not expose developer log examples even when a local manifest exists.");
            Reject(() => ReplaySampleCatalog.Resolve("fixed-example", "https://zoo.example", root));
            File.WriteAllBytes(log, bytes.Select(value => (byte)(value ^ 1)).ToArray());
            Require(ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Samples.Single().Available,
                "Summary refresh uses file metadata; full hashing belongs to explicit selection/start.");
            Reject(() => ReplaySampleCatalog.Resolve("fixed-example", "http://127.0.0.1:4173", root));
            File.Delete(log);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Samples.Single().Available,
                "Missing sample files must be visible as unavailable.");
            Write(file: "../outside.log");
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "A catalog must reject path traversal.");
            Write(file: Path.Combine(root, "outside.log"));
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "A catalog must reject absolute source paths.");
            Write(complete: false);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "Incomplete audits cannot label an example complete.");
            Write(checksum: "not-a-sha256");
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "A sample must have a pinned SHA-256.");
        }
        finally { Directory.Delete(root, recursive: true); }
        return Task.CompletedTask;
    }
}
