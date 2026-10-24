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
        void Write(string file = "example.log", bool complete = true, string? checksum = null, int creates = 1) => File.WriteAllText(manifest,
            JsonSerializer.Serialize(new { version = 1, samples = new[] { new { id = "fixed-example", title = "固定示例", description = "本机日志",
                completeness = "本机边界完整；其它玩家视野有限。", file, rounds = 10, byteLength = bytes.Length, sha256 = checksum ?? hash,
                audit = new { localGameComplete = complete, createGameCount = creates, stateCompleteCount = 1, missingTurns = Array.Empty<int>(),
                    reconnectMarkerCount = 0, fileTailComplete = true } } } }, AgentJson.Options));
        void WriteDiagnostic(string type = "single-perspective-reconnect-diagnostic", bool complete = false, bool sameConnection = true,
            bool fullTableComplete = false, int reconnects = 7, int perspectives = 1, int[]? missing = null, string? evidenceHash = null) => File.WriteAllText(manifest,
            JsonSerializer.Serialize(new { version = 1, samples = new[] { new { id = "fixed-example", title = "十三回合·七次重连诊断",
                description = "同一局含重连恢复，单视角。", completeness = "存在中断；TAG_CHANGE TURN 缺 19/20/21/25，非全桌完整。",
                sampleType = type, file = "example.log", rounds = 13, byteLength = bytes.Length, sha256 = hash,
                audit = new { localGameComplete = complete, createGameCount = 8, stateCompleteCount = 2,
                    missingTurns = missing ?? new[] { 19, 20, 21, 25 }, reconnectMarkerCount = 0, fileTailComplete = true },
                diagnostic = new { version = 1, gameCount = 1, perspectiveCount = perspectives, expectedPlayers = 8, fullTableComplete,
                    sameConnection, reconnectCount = reconnects, connectionBoundaryCount = 8,
                    turnGapPolicy = "preserve-observed-tag-change-gaps", sourceManifestSha256 = hash, connectionEvidenceSha256 = evidenceHash ?? hash }
            } } }, AgentJson.Options));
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
            Write(creates: 8);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "The strict complete contract must still reject reconnect boundaries.");
            File.WriteAllBytes(log, bytes); WriteDiagnostic();
            var diagnostic = ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root);
            Require(diagnostic.Enabled && diagnostic.Samples.Single().Available && diagnostic.Samples.Single().Completeness.Contains("存在中断"),
                "Explicit reconnect diagnostics must expose their true interrupted coverage.");
            Require(ReplaySampleCatalog.Resolve("fixed-example", "http://127.0.0.1:4173", root) == log,
                "A pinned diagnostic file must be selectable through the existing simulation catalog.");
            File.WriteAllBytes(log, bytes.Select(value => (byte)(value ^ 1)).ToArray());
            Reject(() => ReplaySampleCatalog.Resolve("fixed-example", "http://127.0.0.1:4173", root));
            WriteDiagnostic(complete: true);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "Diagnostics cannot claim strict local completeness.");
            WriteDiagnostic(fullTableComplete: true);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "One perspective cannot claim full-table completeness.");
            WriteDiagnostic(sameConnection: false);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "Reconnect diagnostics require same-connection evidence.");
            WriteDiagnostic(reconnects: 6);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "The restore count must match the CREATE boundaries.");
            WriteDiagnostic(perspectives: 8);
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "This diagnostic contract admits exactly one perspective.");
            WriteDiagnostic(missing: new[] { 27 });
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "Missing turns must remain within the declared game.");
            WriteDiagnostic(missing: new[] { 19, 19 });
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "Duplicate gap values are invalid.");
            WriteDiagnostic(evidenceHash: "unverified");
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "Diagnostic evidence must also be pinned.");
            WriteDiagnostic(type: "anything-incomplete");
            Require(!ReplaySampleCatalog.Snapshot("http://127.0.0.1:4173", root).Enabled, "Unknown contracts cannot bypass the complete audit.");
        }
        finally { Directory.Delete(root, recursive: true); }
        return Task.CompletedTask;
    }
}
