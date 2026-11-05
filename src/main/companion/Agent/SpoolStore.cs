using Microsoft.Data.Sqlite;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Zoo.Agent;

// Every cursor advance and its immutable compressed payload share one FULL-sync transaction.
public sealed partial class SpoolStore : IDisposable
{
    private readonly object gate = new();
    private readonly AgentOptions options;
    private readonly string directory;
    private readonly SqliteConnection db;
    public SpoolStore(AgentOptions options)
    {
        this.options = options;
        if (options.FrameBytes is <= 0 or > 262144) throw new ArgumentOutOfRangeException(nameof(options.FrameBytes));
        if (options.HardLimitBytes < 1024 * 1024 || options.ControlReserveBytes < 65536 || options.ControlReserveBytes >= options.HardLimitBytes / 2)
            throw new ArgumentOutOfRangeException(nameof(options.HardLimitBytes), "Spool requires at least 1 MiB and a smaller control reserve.");
        directory = Path.Combine(Path.GetFullPath(options.DataDirectory), "spool");
        Directory.CreateDirectory(directory);
        db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = Path.Combine(directory, "spool.db"), Pooling = false }.ToString());
        db.Open();
        Execute("PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=64; PRAGMA journal_size_limit=0; PRAGMA temp_store=MEMORY;");
        Execute("CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sources(epoch TEXT PRIMARY KEY,kind TEXT NOT NULL,path TEXT NOT NULL,identity TEXT NOT NULL,fingerprint TEXT NOT NULL,initial_offset INTEGER NOT NULL,spooled INTEGER NOT NULL,next_seq INTEGER NOT NULL,raw_accepted INTEGER NOT NULL,settled INTEGER NOT NULL,status TEXT NOT NULL); CREATE TABLE IF NOT EXISTS frames(id INTEGER PRIMARY KEY,epoch TEXT NOT NULL,seq INTEGER NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL,hash TEXT NOT NULL,raw_count INTEGER NOT NULL,payload BLOB,observed TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_attempt TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.0000000+00:00',receipt TEXT,UNIQUE(epoch,seq)); CREATE TABLE IF NOT EXISTS observations(id INTEGER PRIMARY KEY,observation_id TEXT NOT NULL UNIQUE,seq INTEGER NOT NULL,metadata TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.0000000+00:00'); CREATE TABLE IF NOT EXISTS commands(command_id TEXT PRIMARY KEY,args TEXT NOT NULL,result TEXT,created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS capture_archive(capture_id TEXT PRIMARY KEY,profile_digest TEXT,recovery_epoch TEXT,archived_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS game_archive_ranges(range_id TEXT PRIMARY KEY,source_epoch TEXT NOT NULL,session_id TEXT NOT NULL,start_offset INTEGER NOT NULL,end_offset INTEGER NOT NULL,state TEXT NOT NULL,recorded_at TEXT NOT NULL,UNIQUE(source_epoch,session_id,start_offset,end_offset));");
        using (var schema = Command("SELECT COUNT(*) FROM pragma_table_info('sources') WHERE name='tail_fingerprint'"))
            if (Convert.ToInt32(schema.ExecuteScalar(), CultureInfo.InvariantCulture) == 0) Execute("ALTER TABLE sources ADD COLUMN tail_fingerprint TEXT NOT NULL DEFAULT '';");
        // Bound the database separately; reservation also accounts for WAL growth before every write.
        Execute($"PRAGMA max_page_count={Math.Max(64, (options.HardLimitBytes - options.ControlReserveBytes) / 8192)};");
        SetDefault("captureId", "local_" + Guid.NewGuid().ToString("N"));
        SetDefault("controlSeq", "1");
        InitializeSemanticCoalescing();
        InitializeIngestV2Transport();
        InitializeSemantic();
        MigrateSemanticObservationOffsets();
        MigrateSemanticCoalescing();
        MigrateIdleCoverageDiagnostics();
        Checkpoint();
    }

    public string? GetSetting(string key) { lock (gate) { using var c = Command("SELECT value FROM settings WHERE key=$key", ("$key", key)); return c.ExecuteScalar() as string; } }
    public void SetSetting(string key, string value) { lock (gate) { Reserve(EncodingSize(key) + EncodingSize(value) + 4096, true); Set(key, value); Checkpoint(); } }
    private void SetDefault(string key, string value) { if (GetSetting(key) is null) SetSetting(key, value); }
    private void Set(string key, string value, SqliteTransaction? tx = null) { using var c = Command("INSERT INTO settings(key,value) VALUES($k,$v) ON CONFLICT(key) DO UPDATE SET value=excluded.value", ("$k", key), ("$v", value)); c.Transaction = tx; c.ExecuteNonQuery(); }

    // JSON numbers above JavaScript's safe-integer range lose precision at the
    // platform boundary. Older semantic observations were written with a
    // numeric event offset; migrate them to canonical decimal strings once so
    // they can be retried without changing their event identity or sequence.
    private void MigrateSemanticObservationOffsets()
    {
        var updates = new List<(long Id, string Metadata)>();
        using (var query = Command("SELECT id,metadata FROM observations WHERE json_extract(metadata,'$.kind')='game_event'"))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                string original = reader.GetString(1);
                string normalized = NormalizeSemanticObservation(original);
                if (!string.Equals(original, normalized, StringComparison.Ordinal)) updates.Add((reader.GetInt64(0), normalized));
            }
        }
        if (updates.Count == 0) return;
        Reserve(updates.Sum(update => (long)EncodingSize(update.Metadata)) + 32768, true);
        using var tx = db.BeginTransaction();
        foreach (var update in updates)
        {
            using var command = Command("UPDATE observations SET metadata=$m,attempts=0,next_attempt=$n WHERE id=$i",
                ("$m", update.Metadata), ("$n", DateTimeOffset.UnixEpoch.ToString("O")), ("$i", update.Id));
            command.Transaction = tx; command.ExecuteNonQuery();
        }
        tx.Commit();
    }

    private static string NormalizeSemanticObservation(string metadata)
    {
        JsonNode? root;
        try { root = JsonNode.Parse(metadata); }
        catch (JsonException) { return metadata; }
        if (root is not JsonObject observation) return metadata;
        string? kind;
        try { kind = observation["kind"]?.GetValue<string>(); }
        catch (InvalidOperationException) { return metadata; }
        if (kind != "game_event") return metadata;
        if (observation["payload"] is not JsonObject payload || payload["event"] is not JsonObject gameEvent) return metadata;
        if (gameEvent["offset"] is not JsonValue value) return metadata;
        string? normalized = null;
        if (value.TryGetValue<long>(out var number)) normalized = number.ToString(CultureInfo.InvariantCulture);
        else if (value.TryGetValue<string>(out var text) && long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) && parsed >= 0)
            normalized = parsed.ToString(CultureInfo.InvariantCulture);
        if (normalized is null) return metadata;
        gameEvent["offset"] = normalized;
        return observation.ToJsonString(AgentJson.Options);
    }
    public string CaptureId => GetSetting("captureId")!;
    public void BindCapture(DeviceCredential credential, bool preserveLiveSource = false)
    {
        lock (gate)
        {
            var old = CaptureId;
            if (preserveLiveSource) { if (old != credential.CaptureId && !IsDrained) throw new InvalidOperationException("旧房间事件仍待同步，暂不能更换接收器。"); }
            else ValidateBindCapture(credential.CaptureId);
            Reserve(16384, true);
            string? profile = GetSetting("profileDigest"), recovery = GetSetting("serverRecoveryEpoch");
            using var tx = db.BeginTransaction();
            if (!old.StartsWith("local_", StringComparison.Ordinal) && old != credential.CaptureId)
            {
                using var archive = Command("INSERT OR IGNORE INTO capture_archive VALUES($c,$p,$e,$t)", ("$c", old), ("$p", profile ?? "unknown"), ("$e", recovery ?? "unknown"), ("$t", DateTimeOffset.UtcNow.ToString("O"))); archive.Transaction = tx; archive.ExecuteNonQuery();
                using var sources = Command("UPDATE sources SET status='archived' WHERE status='open'"); sources.Transaction = tx; sources.ExecuteNonQuery();
                Set("controlSeq", "1", tx);
                Set("uploadPausedReason", "", tx);
                Set("recoveryRequired", "false", tx);
                using var semanticArchive = Command((preserveLiveSource ? "" : "UPDATE semantic_sources SET status='archived' WHERE status='open'; ") + "DELETE FROM semantic_journal; DELETE FROM semantic_snapshot_signatures;"); semanticArchive.Transaction = tx; semanticArchive.ExecuteNonQuery();
                Set("semanticEventSeq", "1", tx); Set("capturePlan", "{}", tx);
                Set("ingestV2Ack", "0", tx); Set("ingestV2Epoch", "", tx);
                Set("ingestV2Chunk", "0", tx); Set("ingestV2BaselinePlayers", "[]", tx);
                Set("ingestV2PendingCapture", "", tx); Set("ingestV2PendingFrom", "0", tx);
                Set("ingestV2PendingThrough", "0", tx); Set("ingestV2PendingBaselinePlayers", "[]", tx);
            }
            Set("captureId", credential.CaptureId, tx); Set("profileDigest", credential.ProfileDigest, tx); Set("serverRecoveryEpoch", credential.ServerRecoveryEpoch, tx);
            tx.Commit(); Checkpoint();
        }
    }
    public void ValidateBindCapture(string captureId)
    {
        lock (gate)
        {
            if (CaptureId == captureId || CaptureId.StartsWith("local_", StringComparison.Ordinal)) return;
            if (GetSetting("captureEnabled") == "true" || !IsDrained) throw new InvalidOperationException("请先停止采集并完成旧会话全部同步，再配对新的会话；旧缓存不会改绑或丢弃。");
        }
    }
    public bool IsDrained { get { lock (gate) { using var c = Command("SELECT (SELECT COUNT(*) FROM frames WHERE status='pending') + (SELECT COUNT(*) FROM observations)"); return Convert.ToInt64(c.ExecuteScalar(), CultureInfo.InvariantCulture) == 0; } } }
    public SourceState[] GetSources()
    {
        lock (gate)
        {
            using var c = Command("SELECT epoch,kind,path,identity,fingerprint,initial_offset,spooled,next_seq,raw_accepted,settled,status,tail_fingerprint FROM sources ORDER BY rowid");
            using var r = c.ExecuteReader(); var list = new List<SourceState>();
            while (r.Read()) list.Add(new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetInt64(5), r.GetInt64(6), r.GetInt64(7), r.GetInt64(8), r.GetInt64(9), r.GetString(10)) { CursorFingerprint = r.GetString(11) });
            return list.ToArray();
        }
    }
    public SourceState OpenSource(string path, string kind, string identity, string fingerprint, long initialOffset, string coverage, string? previousEpoch = null)
    {
        lock (gate)
        {
            Reserve(16384, true);
            string epoch = "src_" + Guid.NewGuid().ToString("N");
            using var tx = db.BeginTransaction();
            using var c = Command("INSERT INTO sources(epoch,kind,path,identity,fingerprint,initial_offset,spooled,next_seq,raw_accepted,settled,status) VALUES($e,$k,$p,$i,$f,$o,$o,1,$o,$o,'open')", ("$e", epoch), ("$k", kind), ("$p", path), ("$i", identity), ("$f", fingerprint), ("$o", initialOffset)); c.Transaction = tx; c.ExecuteNonQuery();
            AddObservationCore("source_opened", AgentJson.Element(new { sourceEpoch = epoch, sourceKind = kind, initialOffset = Number(initialOffset), firstFrameSeq = "1", initialCoverage = coverage, previousSourceEpoch = previousEpoch }), tx);
            tx.Commit(); Checkpoint();
            return GetSources().Single(s => s.SourceEpoch == epoch);
        }
    }
    public StoredFrame AppendFrame(SourceState source, ReadOnlySpan<byte> raw)
    {
        if (raw.Length == 0 || raw.Length > options.FrameBytes) throw new ArgumentOutOfRangeException(nameof(raw));
        using var output = new MemoryStream();
        using (var gzip = new GZipStream(output, CompressionLevel.Fastest, true)) gzip.Write(raw);
        byte[] compressed = output.ToArray(); string hash = Convert.ToHexStringLower(SHA256.HashData(raw));
        lock (gate)
        {
            Reserve(compressed.Length + 32768, false);
            using var tx = db.BeginTransaction();
            var now = DateTimeOffset.UtcNow;
            using var c = Command("INSERT INTO frames(epoch,seq,start,end,hash,raw_count,payload,observed) VALUES($e,$q,$s,$n,$h,$r,$b,$t); SELECT last_insert_rowid();", ("$e", source.SourceEpoch), ("$q", source.NextFrameSeq), ("$s", source.SpooledOffset), ("$n", source.SpooledOffset + raw.Length), ("$h", hash), ("$r", raw.Length), ("$b", compressed), ("$t", now.ToString("O"))); c.Transaction = tx;
            long id = Convert.ToInt64(c.ExecuteScalar(), CultureInfo.InvariantCulture);
            int tailCount = Math.Min(4096, raw.Length);
            string tail = $"{tailCount}:{Convert.ToHexStringLower(SHA256.HashData(raw[^tailCount..]))}";
            using var advance = Command("UPDATE sources SET spooled=$n,next_seq=next_seq+1,tail_fingerprint=$t WHERE epoch=$e AND spooled=$s AND next_seq=$q", ("$n", source.SpooledOffset + raw.Length), ("$e", source.SourceEpoch), ("$s", source.SpooledOffset), ("$q", source.NextFrameSeq), ("$t", tail)); advance.Transaction = tx;
            if (advance.ExecuteNonQuery() != 1) throw new InvalidOperationException("Stale source cursor; transaction was not committed.");
            tx.Commit(); Checkpoint();
            return new(id, Metadata(source, source.NextFrameSeq, source.SpooledOffset, source.SpooledOffset + raw.Length, raw.Length, hash, now), compressed, 0, DateTimeOffset.MinValue);
        }
    }
    public void AddObservation(string kind, object payload)
    {
        if (kind is not ("identity_observation" or "source_opened" or "source_gap" or "source_closed" or "capture_closed")) throw new ArgumentException("Unsupported observation kind.");
        lock (gate) { var element = AgentJson.Element(payload); int size = EncodingSize(element.GetRawText()); if (size > 16384) throw new ArgumentException("Observation exceeds 16 KiB."); Reserve(size + 8192, true); using var tx = db.BeginTransaction(); AddObservationCore(kind, element, tx); tx.Commit(); Checkpoint(); }
    }
    public void CloseSource(SourceState source, string reason, bool gap)
    {
        lock (gate)
        {
            Reserve(16384, true); using var tx = db.BeginTransaction();
            if (gap) AddObservationCore("source_gap", AgentJson.Element(new { sourceEpoch = source.SourceEpoch, offsetStart = Number(source.SpooledOffset), offsetEnd = Number(source.SpooledOffset), nextFrameSeq = Number(source.NextFrameSeq), unknownTail = true, reason }), tx);
            AddObservationCore("source_closed", AgentJson.Element(new { sourceEpoch = source.SourceEpoch, finalOffset = Number(source.SpooledOffset), finalFrameSeq = Number(source.NextFrameSeq - 1), reason }), tx);
            using var c = Command("UPDATE sources SET status='closed' WHERE epoch=$e", ("$e", source.SourceEpoch)); c.Transaction = tx; c.ExecuteNonQuery(); tx.Commit(); Checkpoint();
        }
    }
    public GameArchiveRange RecordGameArchiveRange(string sourceEpoch, string sessionId, long startOffset, long endOffset, string state = "pending", string? rangeId = null)
    {
        if (!ValidIdentifier(sourceEpoch) || !ValidIdentifier(sessionId) || startOffset < 0 || endOffset < startOffset
            || state is not ("pending" or "ready" or "uploaded")) throw new ArgumentException("Invalid game archive range.");
        lock (gate)
        {
            string id = rangeId ?? "range_" + Guid.NewGuid().ToString("N"), recorded = DateTimeOffset.UtcNow.ToString("O");
            using var existing = Command("SELECT range_id,source_epoch,session_id,start_offset,end_offset,state,recorded_at FROM game_archive_ranges WHERE range_id=$id OR (source_epoch=$e AND session_id=$s AND start_offset=$a AND end_offset=$b)",
                ("$id", id), ("$e", sourceEpoch), ("$s", sessionId), ("$a", startOffset), ("$b", endOffset));
            using var reader = existing.ExecuteReader();
            if (reader.Read())
            {
                var prior = new GameArchiveRange(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetString(5), DateTimeOffset.Parse(reader.GetString(6), CultureInfo.InvariantCulture));
                if (prior.SourceEpoch != sourceEpoch || prior.SessionId != sessionId || prior.StartOffset != startOffset || prior.EndOffset != endOffset || prior.State != state)
                    throw new InvalidOperationException("Archive range identity conflict.");
                return prior;
            }
            Reserve(4096, true);
            using var insert = Command("INSERT INTO game_archive_ranges(range_id,source_epoch,session_id,start_offset,end_offset,state,recorded_at) VALUES($id,$e,$s,$a,$b,$state,$t)",
                ("$id", id), ("$e", sourceEpoch), ("$s", sessionId), ("$a", startOffset), ("$b", endOffset), ("$state", state), ("$t", recorded));
            insert.ExecuteNonQuery(); Checkpoint();
            return new(id, sourceEpoch, sessionId, startOffset, endOffset, state, DateTimeOffset.Parse(recorded, CultureInfo.InvariantCulture));
        }
    }
    public GameArchiveRange[] GetGameArchiveRanges(string? sessionId = null)
    {
        lock (gate)
        {
            using var query = Command("SELECT range_id,source_epoch,session_id,start_offset,end_offset,state,recorded_at FROM game_archive_ranges WHERE ($s IS NULL OR session_id=$s) ORDER BY recorded_at,range_id", ("$s", (object?)sessionId ?? DBNull.Value));
            using var reader = query.ExecuteReader(); var ranges = new List<GameArchiveRange>();
            while (reader.Read()) ranges.Add(new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetString(5), DateTimeOffset.Parse(reader.GetString(6), CultureInfo.InvariantCulture)));
            return ranges.ToArray();
        }
    }
    private static bool ValidIdentifier(string value) => !string.IsNullOrWhiteSpace(value) && value.Length <= 128 && value.All(c => char.IsLetterOrDigit(c) || c is '_' or '-');
    private void AddObservationCore(string kind, JsonElement payload, SqliteTransaction tx)
    {
        using var sequence = Command("SELECT value FROM settings WHERE key='controlSeq'"); sequence.Transaction = tx;
        long seq = long.Parse((string)sequence.ExecuteScalar()!, CultureInfo.InvariantCulture);
        var observation = new Observation(Guid.NewGuid().ToString("N"), Number(seq), 1, "0.1.0", DateTimeOffset.UtcNow, [], kind, payload);
        using var c = Command("INSERT INTO observations(observation_id,seq,metadata) VALUES($i,$s,$m)", ("$i", observation.ObservationId), ("$s", seq), ("$m", JsonSerializer.Serialize(observation, AgentJson.Options))); c.Transaction = tx; c.ExecuteNonQuery(); Set("controlSeq", Number(seq + 1), tx);
    }
    public StoredFrame? NextFrame()
    {
        lock (gate)
        {
            // A failed earlier frame blocks later frames for that source.
            using var c = Command("SELECT f.id,f.epoch,f.seq,f.start,f.end,f.hash,f.raw_count,f.payload,f.observed,f.attempts,f.next_attempt FROM frames f WHERE f.status='pending' AND NOT EXISTS(SELECT 1 FROM frames p WHERE p.epoch=f.epoch AND p.seq<f.seq AND p.status='pending') ORDER BY f.id LIMIT 1");
            using var r = c.ExecuteReader(); if (!r.Read()) return null;
            var source = GetSources().Single(s => s.SourceEpoch == r.GetString(1));
            return new(r.GetInt64(0), Metadata(source, r.GetInt64(2), r.GetInt64(3), r.GetInt64(4), r.GetInt32(6), r.GetString(5), DateTimeOffset.Parse(r.GetString(8), CultureInfo.InvariantCulture)), (byte[])r[7], r.GetInt32(9), DateTimeOffset.Parse(r.GetString(10), CultureInfo.InvariantCulture));
        }
    }
    public StoredObservation? NextObservation()
    {
        lock (gate) { using var c = Command("SELECT id,metadata,attempts,next_attempt FROM observations ORDER BY seq LIMIT 1"); using var r = c.ExecuteReader(); return !r.Read() ? null : new(r.GetInt64(0), JsonSerializer.Deserialize<Observation>(r.GetString(1), AgentJson.Options)!, r.GetInt32(2), DateTimeOffset.Parse(r.GetString(3), CultureInfo.InvariantCulture)); }
    }
    // Take only a ready prefix. A retry deadline must never let a later control
    // overtake an earlier one; semantic mode also leaves legacy raw controls alone.
    public StoredObservation[] NextObservations(bool semanticOnly = false,
        int maximumCount = IngestV2UploadWorker.MaximumObservationBatchCount,
        int maximumBytes = IngestV2UploadWorker.MaximumObservationBatchBytes, DateTimeOffset? now = null)
    {
        if (maximumCount is < 1 or > IngestV2UploadWorker.MaximumObservationBatchCount || maximumBytes < 32768)
            throw new ArgumentOutOfRangeException(nameof(maximumCount));
        lock (gate)
        {
            using var c = Command("SELECT id,metadata,attempts,next_attempt,dispatched,COALESCE(length(CAST(coalesce_key AS BLOB)),0) FROM observations "
                + (semanticOnly ? "WHERE json_extract(metadata,'$.kind')='game_event' " : "")
                + "ORDER BY seq LIMIT $limit", ("$limit", maximumCount));
            using var r = c.ExecuteReader(); var result = new List<StoredObservation>();
            var claimCosts = new List<long> { 0 };
            int bytes = EncodingSize("{\"observations\":[]}");
            while (r.Read())
            {
                var nextAttempt = DateTimeOffset.Parse(r.GetString(3), CultureInfo.InvariantCulture);
                if (nextAttempt > (now ?? DateTimeOffset.UtcNow)) break;
                var metadata = JsonSerializer.Deserialize<Observation>(r.GetString(1), AgentJson.Options)!;
                int itemBytes = JsonSerializer.SerializeToUtf8Bytes(metadata, AgentJson.Options).Length + (result.Count == 0 ? 0 : 1);
                if (result.Count > 0 && bytes + itemBytes > maximumBytes) break;
                // An oversized singleton is surfaced through the ordinary endpoint;
                // it is never silently removed to make room for subsequent events.
                result.Add(new(r.GetInt64(0), metadata, r.GetInt32(2), nextAttempt)); bytes += itemBytes;
                // Updating the row and removing its partial-index entry can
                // rewrite metadata, both key copies, and their containing pages.
                long claimBytes = r.GetInt32(4) == 0 ? EncodingSize(r.GetString(1)) + 2 * r.GetInt64(5) + 8192 : 0;
                claimCosts.Add(claimCosts[^1] + claimBytes);
            }
            r.Close();
            if (claimCosts[^1] == 0) return result.ToArray();
            // Reserve only for new claims. An immutable retry remains readable
            // even when no additional control write fits on disk.
            SpoolCapacityException? capacityError = null;
            bool CanReserve(int count)
            {
                if (claimCosts[count] == 0) return true;
                try { Reserve(8192 + claimCosts[count], true); return true; }
                catch (SpoolCapacityException ex) { capacityError = ex; return false; }
            }
            if (!CanReserve(result.Count))
            {
                // A smaller ready prefix may fit the control reserve even when
                // the full batch does not. Search at most log2(64) prefixes.
                int lower = 0, upper = result.Count - 1;
                while (lower < upper)
                {
                    int middle = (lower + upper + 1) / 2;
                    if (CanReserve(middle)) lower = middle;
                    else upper = middle - 1;
                }
                if (lower == 0) throw capacityError!;
                result.RemoveRange(lower, result.Count - lower);
            }
            if (claimCosts[result.Count] == 0) return result.ToArray();
            using var tx = db.BeginTransaction();
            // Claim before releasing the store lock or starting HTTP I/O. A lost
            // receipt must retry exactly this body, even after a process restart.
            for (int i = 0; i < result.Count; i++)
            {
                if (claimCosts[i + 1] == claimCosts[i]) continue;
                using var claim = Command("UPDATE observations SET dispatched=1 WHERE id=$i AND dispatched=0", ("$i", result[i].Id));
                claim.Transaction = tx; claim.ExecuteNonQuery();
            }
            tx.Commit(); Checkpoint();
            return result.ToArray();
        }
    }
    private FrameMetadata Metadata(SourceState source, long seq, long start, long end, int rawCount, string hash, DateTimeOffset observed)
        => new(1, 0, CaptureId, source.SourceEpoch, source.SourceKind, Number(seq), Number(start), Number(end), rawCount, hash, "gzip", GetSetting("profileDigest") ?? "unpaired", "0.1.0", observed);
    public void RetryFrame(long id, int attempts, DateTimeOffset when) => Retry("frames", id, attempts, when);
    public void RetryObservation(long id, int attempts, DateTimeOffset when) => Retry("observations", id, attempts, when);
    public void RetryObservations(IReadOnlyList<StoredObservation> observations, DateTimeOffset now)
    {
        lock (gate)
        {
            Reserve(8192 + observations.Count * 512L, true); using var tx = db.BeginTransaction();
            foreach (var observation in observations)
            {
                int attempts = observation.Attempts + 1;
                using var c = Command("UPDATE observations SET attempts=$a,next_attempt=$n WHERE id=$i",
                    ("$a", attempts), ("$n", (now + IngestV2UploadWorker.Backoff(attempts)).ToString("O")), ("$i", observation.Id));
                c.Transaction = tx; c.ExecuteNonQuery();
            }
            tx.Commit(); Checkpoint();
        }
    }
    private void Retry(string table, long id, int attempts, DateTimeOffset when) { lock (gate) { Reserve(8192, true); using var c = Command($"UPDATE {table} SET attempts=$a,next_attempt=$n WHERE id=$i", ("$a", attempts), ("$n", when.ToString("O")), ("$i", id)); c.ExecuteNonQuery(); Checkpoint(); } }
    public void AcceptFrame(StoredFrame frame, JsonElement receipt)
    {
        lock (gate)
        {
            ValidateReceipt(frame.Metadata, receipt);
            string status = receipt.GetProperty("status").GetString()!;
            if (status is not ("accepted" or "duplicate")) throw new InvalidOperationException("Only durable raw acceptance can reclaim a frame in this client version.");
            Reserve(16384, true); using var tx = db.BeginTransaction();
            using var c = Command("UPDATE frames SET status='accepted',payload=NULL,receipt=$r WHERE id=$i AND status='pending'", ("$r", receipt.GetRawText()), ("$i", frame.Id)); c.Transaction = tx; c.ExecuteNonQuery();
            using var advance = Command("UPDATE sources SET raw_accepted=$o,settled=$o WHERE epoch=$e AND raw_accepted=$s", ("$o", long.Parse(frame.Metadata.OffsetEnd, CultureInfo.InvariantCulture)), ("$e", frame.Metadata.SourceEpoch), ("$s", long.Parse(frame.Metadata.OffsetStart, CultureInfo.InvariantCulture))); advance.Transaction = tx;
            if (advance.ExecuteNonQuery() != 1) throw new InvalidOperationException("Receipt is not contiguous with source acceptance cursor.");
            tx.Commit(); Reclaim();
        }
    }
    public static void ValidateReceipt(FrameMetadata m, JsonElement receipt)
    {
        foreach (var (key, expected) in new[] { ("captureId", m.CaptureId), ("sourceEpoch", m.SourceEpoch), ("frameSeq", m.FrameSeq), ("offsetStart", m.OffsetStart), ("offsetEnd", m.OffsetEnd), ("rawSha256", m.RawSha256) })
            if (!receipt.TryGetProperty(key, out var v) || v.GetString() != expected) throw new InvalidDataException("Receipt mismatch: " + key);
        if (!receipt.TryGetProperty("receiptId", out var id) || string.IsNullOrWhiteSpace(id.GetString())) throw new InvalidDataException("Missing durable receipt ID.");
        foreach (string watermark in new[] { "deliverySettledThrough", "rawAcceptedThrough" })
        {
            if (!receipt.TryGetProperty(watermark, out var w) || !w.TryGetProperty("offset", out var offset) || !long.TryParse(offset.GetString(), NumberStyles.None, CultureInfo.InvariantCulture, out long through) || through < long.Parse(m.OffsetEnd, CultureInfo.InvariantCulture) || !w.TryGetProperty("frameSeq", out var seq) || !long.TryParse(seq.GetString(), NumberStyles.None, CultureInfo.InvariantCulture, out long frameSeq) || frameSeq < long.Parse(m.FrameSeq, CultureInfo.InvariantCulture))
                throw new InvalidDataException("Receipt is missing a valid durable watermark: " + watermark);
        }
    }
    public void AcceptObservation(StoredObservation observation, JsonElement receipt)
        => AcceptObservations([observation], [receipt]);
    public void AcceptObservations(IReadOnlyList<StoredObservation> observations, IReadOnlyList<JsonElement> receipts)
    {
        lock (gate)
        {
            if (observations.Count == 0 || observations.Count != receipts.Count) throw new InvalidDataException("Observation receipt count mismatch.");
            // Validate the complete response before reclaiming any event. Truncated,
            // reordered or mixed receipts leave the whole durable batch retryable.
            for (int i = 0; i < observations.Count; i++) ValidateObservationReceipt(observations[i], receipts[i]);
            using var tx = db.BeginTransaction();
            foreach (var observation in observations)
            {
                using var c = Command("DELETE FROM observations WHERE id=$i AND observation_id=$o AND seq=$s",
                    ("$i", observation.Id), ("$o", observation.Metadata.ObservationId), ("$s", observation.Metadata.ControlSeq));
                c.Transaction = tx; c.ExecuteNonQuery();
            }
            tx.Commit(); Reclaim();
        }
    }
    private static void ValidateObservationReceipt(StoredObservation observation, JsonElement receipt)
    {
        if (receipt.ValueKind != JsonValueKind.Object
            || !receipt.TryGetProperty("status", out var status) || status.ValueKind != JsonValueKind.String || status.GetString() is not ("accepted" or "duplicate")
            || !receipt.TryGetProperty("receiptId", out var receiptId) || receiptId.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(receiptId.GetString())
            || !receipt.TryGetProperty("observationId", out var id) || id.ValueKind != JsonValueKind.String || id.GetString() != observation.Metadata.ObservationId
            || !receipt.TryGetProperty("controlSeq", out var seq) || seq.ValueKind != JsonValueKind.String || seq.GetString() != observation.Metadata.ControlSeq)
            throw new InvalidDataException("Observation receipt mismatch.");
    }
    public (int Frames, long Bytes, DateTimeOffset? Oldest) Pending()
    {
        lock (gate) { using var c = Command("SELECT COUNT(*),COALESCE(SUM(raw_count),0),MIN(observed) FROM frames WHERE status='pending'"); using var r = c.ExecuteReader(); r.Read(); return (r.GetInt32(0), r.GetInt64(1), r.IsDBNull(2) ? null : DateTimeOffset.Parse(r.GetString(2), CultureInfo.InvariantCulture)); }
    }
    /// <summary>
    /// Explicitly discard the local test session so a stopped device can be
    /// paired with a fresh room. This is deliberately separate from PairAsync:
    /// normal re-pairing must never silently drop an undelivered journal.
    /// </summary>
    public void ResetLocalSession()
    {
        lock (gate)
        {
            Reserve(32768, true);
            using var tx = db.BeginTransaction();
            foreach (var table in new[] { "frames", "observations", "sources", "commands", "capture_archive", "game_archive_ranges", "semantic_sources", "semantic_journal", "semantic_snapshot_signatures" })
            {
                using var exists = Command("SELECT 1 FROM sqlite_master WHERE type='table' AND name=$name", ("$name", table));
                exists.Transaction = tx;
                if (exists.ExecuteScalar() is not null)
                {
                    using var clear = Command($"DELETE FROM {table}");
                    clear.Transaction = tx; clear.ExecuteNonQuery();
                }
            }
            Set("captureId", "local_" + Guid.NewGuid().ToString("N"), tx);
            Set("controlSeq", "1", tx);
            Set("semanticEventSeq", "1", tx);
            Set("captureEnabled", "false", tx);
            Set("unsealed", "false", tx);
            Set("semanticSkipResume", "true", tx);
            Set("capturePlan", "{}", tx);
            Set("uploadPausedReason", "", tx);
            Set("recoveryRequired", "false", tx);
            Set("profileDigest", "", tx);
            Set("serverRecoveryEpoch", "", tx);
            Set("ingestV2Ack", "0", tx);
            Set("ingestV2Epoch", "", tx);
            Set("ingestV2Chunk", "0", tx);
            Set("ingestV2BaselinePlayers", "[]", tx);
            Set("ingestV2PendingCapture", "", tx);
            Set("ingestV2PendingFrom", "0", tx);
            Set("ingestV2PendingThrough", "0", tx);
            Set("ingestV2PendingBaselinePlayers", "[]", tx);
            tx.Commit();
            Reclaim();
        }
    }
    public void SaveCommand(string commandId, JsonElement args)
    {
        lock (gate)
        {
            string text = args.GetRawText(); if (EncodingSize(text) > 32768) throw new ArgumentException("Command exceeds 32 KiB.");
            using (var existing = Command("SELECT args FROM commands WHERE command_id=$i", ("$i", commandId)))
            { if (existing.ExecuteScalar() is string old) { if (old != text) throw new InvalidOperationException("同一命令ID不可用于不同内容。"); return; } }
            Reserve(EncodingSize(text) + 8192, true); using var c = Command("INSERT INTO commands VALUES($i,$a,NULL,$t)", ("$i", commandId), ("$a", text), ("$t", DateTimeOffset.UtcNow.ToString("O"))); c.ExecuteNonQuery(); Checkpoint();
        }
    }
    public void SaveCommandResult(string commandId, JsonElement result) { lock (gate) { Reserve(EncodingSize(result.GetRawText()) + 8192, true); using var c = Command("UPDATE commands SET result=$r WHERE command_id=$i", ("$r", result.GetRawText()), ("$i", commandId)); c.ExecuteNonQuery(); Checkpoint(); } }
    public JsonElement? CommandArguments(string commandId) { lock (gate) { using var c = Command("SELECT args FROM commands WHERE command_id=$i", ("$i", commandId)); return c.ExecuteScalar() is string s ? JsonDocument.Parse(s).RootElement.Clone() : null; } }
    public JsonElement[] PendingCommands()
    {
        lock (gate) { using var c = Command("SELECT args FROM commands WHERE result IS NULL OR COALESCE(json_extract(result,'$.status'),json_extract(result,'$.state'),'') NOT IN ('effective','rejected') ORDER BY created LIMIT 128"); using var r = c.ExecuteReader(); var results = new List<JsonElement>(); while (r.Read()) results.Add(JsonDocument.Parse(r.GetString(0)).RootElement.Clone()); return results.ToArray(); }
    }
    public long DiskBytes { get { lock (gate) return Directory.EnumerateFiles(directory).Sum(f => new FileInfo(f).Length); } }
    private void Reserve(long bytes, bool control)
    {
        Checkpoint();
        if (!control)
        {
            using var pages = Command("PRAGMA page_count");
            using var free = Command("PRAGMA freelist_count");
            long usedBytes = (Convert.ToInt64(pages.ExecuteScalar(), CultureInfo.InvariantCulture) - Convert.ToInt64(free.ExecuteScalar(), CultureInfo.InvariantCulture)) * 4096;
            long databaseBudget = Math.Max(64, (options.HardLimitBytes - options.ControlReserveBytes) / 8192) * 4096;
            if (usedBytes + bytes + options.ControlReserveBytes > databaseBudget)
                throw new SpoolCapacityException("缓存达到数据额度；已保留控制记录空间，暂停读取直到上传回收。");
        }
        long limit = options.HardLimitBytes - (control ? 0 : options.ControlReserveBytes);
        long projected = checked(DiskBytes + 2 * bytes + 65536);
        if (projected > limit) throw new SpoolCapacityException(control ? "缓存控制预留空间不足；采集已暂停，保留未上传内容。" : "缓存已达到磁盘上限；采集已暂停，源文件仍在时将按原偏移补读。");
        try { if (new DriveInfo(Path.GetPathRoot(directory)!).AvailableFreeSpace < 2 * bytes + options.MinimumFreeDiskBytes) throw new SpoolCapacityException("磁盘剩余空间不足；采集已暂停。"); } catch (ArgumentException) { }
    }
    private void Checkpoint() => Execute("PRAGMA wal_checkpoint(TRUNCATE);");
    private void Reclaim() { Checkpoint(); Execute("PRAGMA incremental_vacuum(128);"); Checkpoint(); }
    private static int EncodingSize(string s) => System.Text.Encoding.UTF8.GetByteCount(s);
    private static string Number(long n) => n.ToString(CultureInfo.InvariantCulture);
    private SqliteCommand Command(string sql, params (string Key, object Value)[] parameters) { var c = db.CreateCommand(); c.CommandText = sql; foreach (var p in parameters) c.Parameters.AddWithValue(p.Key, p.Value); return c; }
    private void Execute(string sql) { using var c = Command(sql); c.ExecuteNonQuery(); }
    public void Dispose() { lock (gate) { Checkpoint(); db.Dispose(); } }
}
