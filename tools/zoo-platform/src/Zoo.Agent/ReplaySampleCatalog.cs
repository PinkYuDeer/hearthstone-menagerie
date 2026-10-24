using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Zoo.Agent;

public sealed record ReplaySampleSummary(string Id, string Title, string Description, string Completeness,
    int Rounds, long ByteLength, bool Available);
public sealed record ReplaySampleCatalogSnapshot(bool Enabled, string Message, ReplaySampleSummary[] Samples);

/// <summary>Local development examples are metadata only until an explicit selection hashes a sample.</summary>
public static class ReplaySampleCatalog
{
    private sealed record Entry(ReplaySampleSummary Summary, string Path, string Sha256);
    private sealed record Catalog(string? Directory, string Message, Entry[] Entries);
    private const string Missing = "本机尚未准备固定示例，准备完成后请刷新列表。";

    public static ReplaySampleCatalogSnapshot Snapshot(string serverUrl, string? searchRoot = null)
    {
        var catalog = Read(serverUrl, searchRoot);
        return new(catalog.Directory is not null, catalog.Message, catalog.Entries.Select(row => row.Summary).ToArray());
    }

    public static string Resolve(string sampleId, string serverUrl, string? searchRoot = null)
    {
        var catalog = Read(serverUrl, searchRoot);
        var entry = catalog.Entries.SingleOrDefault(row => row.Summary.Id == sampleId)
            ?? throw new InvalidOperationException(catalog.Directory is null ? catalog.Message : "所选固定示例不存在，请刷新本机示例列表。");
        if (!entry.Summary.Available) throw new InvalidOperationException("固定示例文件缺失或大小不符，请重新准备本机示例后再试。");
        using var source = new FileStream(entry.Path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (source.Length != entry.Summary.ByteLength ||
            !Convert.ToHexStringLower(SHA256.HashData(source)).Equals(entry.Sha256, StringComparison.Ordinal))
            throw new InvalidOperationException("固定示例已被替换或损坏；请重新准备本机示例后再试。");
        return entry.Path;
    }

    private static Catalog Read(string serverUrl, string? searchRoot)
    {
        if (!Uri.TryCreate(serverUrl, UriKind.Absolute, out var server) || !server.IsLoopback || server.Scheme is not ("http" or "https"))
            return new(null, "固定日志示例仅在本机测试网站启用。", []);
        var manifest = FindManifest(searchRoot);
        if (manifest is null) return new(null, Missing, []);
        try
        {
            if (new FileInfo(manifest).Length > 65536) throw new InvalidDataException();
            using var document = JsonDocument.Parse(File.ReadAllText(manifest));
            var root = document.RootElement;
            if (root.GetProperty("version").GetInt32() != 1) throw new InvalidDataException();
            var samples = root.GetProperty("samples");
            if (samples.ValueKind != JsonValueKind.Array || samples.GetArrayLength() is < 1 or > 6) throw new InvalidDataException();
            string directory = Path.GetDirectoryName(manifest)!;
            var entries = samples.EnumerateArray().Select(sample => ReadEntry(sample, directory)).ToArray();
            if (entries.Select(row => row.Summary.Id).Distinct(StringComparer.Ordinal).Count() != entries.Length) throw new InvalidDataException();
            return new(directory, $"固定本机示例 · {entries.Length} 局。选择时核对原始校验值，日志留在本机。", entries);
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException or FormatException)
        { return new(null, "本机示例清单无法读取或校验，请重新准备固定示例后刷新列表。", []); }
    }

    private static Entry ReadEntry(JsonElement sample, string directory)
    {
        string Text(string key, int maximum)
        {
            var text = sample.GetProperty(key).GetString();
            return !string.IsNullOrWhiteSpace(text) && text.Length <= maximum ? text : throw new InvalidDataException();
        }
        string id = Text("id", 80), file = Text("file", 100), sha256 = Text("sha256", 64);
        if (!Regex.IsMatch(id, "^[a-z0-9-]+$") || !Regex.IsMatch(sha256, "^[a-f0-9]{64}$") ||
            file.IndexOfAny(['/', '\\', ':']) >= 0 || file.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            file != Path.GetFileName(file) || Path.GetExtension(file) != ".log") throw new InvalidDataException();
        int rounds = sample.GetProperty("rounds").GetInt32();
        long bytes = sample.GetProperty("byteLength").GetInt64();
        var audit = sample.GetProperty("audit");
        if (rounds is < 1 or > 100 || bytes is < 1 or > 1073741824) throw new InvalidDataException();
        ValidateAudit(sample, audit, rounds);
        string path = Path.Combine(directory, file);
        var info = new FileInfo(path);
        bool available = info.Exists && info.Length == bytes;
        return new(new(id, Text("title", 100), Text("description", 400), Text("completeness", 400), rounds, bytes, available), path, sha256);
    }

    private static void ValidateAudit(JsonElement sample, JsonElement audit, int rounds)
    {
        string type = sample.TryGetProperty("sampleType", out var declared) ? declared.GetString() ?? "" : "complete-local-game";
        bool complete = audit.GetProperty("localGameComplete").GetBoolean();
        int creates = audit.GetProperty("createGameCount").GetInt32();
        var missing = audit.GetProperty("missingTurns");
        if (missing.ValueKind != JsonValueKind.Array || audit.GetProperty("stateCompleteCount").GetInt32() < 1
            || audit.GetProperty("reconnectMarkerCount").GetInt32() < 0 || !audit.GetProperty("fileTailComplete").GetBoolean())
            throw new InvalidDataException();
        if (type == "complete-local-game")
        {
            // Diagnostic admission never weakens the original complete-example contract.
            if (!complete || creates != 1 || missing.GetArrayLength() != 0 || audit.GetProperty("reconnectMarkerCount").GetInt32() != 0)
                throw new InvalidDataException();
            return;
        }
        if (type != "single-perspective-reconnect-diagnostic" || complete || creates is < 2 or > 32) throw new InvalidDataException();
        var turns = missing.EnumerateArray().Select(turn => turn.GetInt32()).ToArray();
        if (turns.Any(turn => turn < 1 || turn > rounds * 2) || turns.Distinct().Count() != turns.Length) throw new InvalidDataException();
        var diagnostic = sample.GetProperty("diagnostic");
        if (diagnostic.GetProperty("version").GetInt32() != 1 || diagnostic.GetProperty("gameCount").GetInt32() != 1
            || diagnostic.GetProperty("perspectiveCount").GetInt32() != 1 || diagnostic.GetProperty("expectedPlayers").GetInt32() != 8
            || diagnostic.GetProperty("fullTableComplete").GetBoolean() || !diagnostic.GetProperty("sameConnection").GetBoolean()
            || diagnostic.GetProperty("reconnectCount").GetInt32() != creates - 1
            || diagnostic.GetProperty("connectionBoundaryCount").GetInt32() != creates
            || diagnostic.GetProperty("turnGapPolicy").GetString() != "preserve-observed-tag-change-gaps"
            || !Regex.IsMatch(diagnostic.GetProperty("sourceManifestSha256").GetString() ?? "", "^[a-f0-9]{64}$")
            || !Regex.IsMatch(diagnostic.GetProperty("connectionEvidenceSha256").GetString() ?? "", "^[a-f0-9]{64}$"))
            throw new InvalidDataException();
    }

    private static string? FindManifest(string? searchRoot)
    {
        foreach (string start in searchRoot is null ? new[] { AppContext.BaseDirectory, Environment.CurrentDirectory } : new[] { searchRoot })
        {
            for (DirectoryInfo? directory = new(Path.GetFullPath(start)); directory is not null; directory = directory.Parent)
            {
                string candidate = Path.Combine(directory.FullName, "data", "live-test", "replay-samples", "catalog.json");
                if (File.Exists(candidate)) return candidate;
                // A development checkout is the discovery boundary; do not borrow a parent project's examples.
                if (File.Exists(Path.Combine(directory.FullName, "AGENTS.md"))) break;
            }
        }
        return null;
    }
}
