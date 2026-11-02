using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed record SemanticSourceState(string Epoch, string Path, string Kind, string FileIdentity,
    string Fingerprint, long Offset, string CursorFingerprint, byte[] PendingLine, bool DiscardPrefix, string Status);
public sealed record SemanticJournalEntry(string Kind, string Payload);

public sealed partial class SpoolStore
{
    private void InitializeSemantic()
    {
        Execute("CREATE TABLE IF NOT EXISTS semantic_sources(epoch TEXT PRIMARY KEY,path TEXT NOT NULL,kind TEXT NOT NULL,identity TEXT NOT NULL,fingerprint TEXT NOT NULL,offset INTEGER NOT NULL,tail_fingerprint TEXT NOT NULL,pending BLOB NOT NULL,discard_prefix INTEGER NOT NULL,status TEXT NOT NULL); CREATE TABLE IF NOT EXISTS semantic_journal(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,payload TEXT NOT NULL);");
        SetDefault("semanticEventSeq", "1");
        if (!options.PersistSemanticJournal && !options.DiagnosticRaw)
        {
            Execute("DELETE FROM semantic_journal; UPDATE semantic_sources SET pending=X''; DELETE FROM semantic_sources WHERE status!='open'; DELETE FROM capture_archive WHERE capture_id NOT IN (SELECT capture_id FROM capture_archive ORDER BY archived_at DESC LIMIT 16); DELETE FROM commands WHERE json_extract(result,'$.status') IN ('effective','rejected');");
            // Reclaim former raw replay copies on upgrade, preserving every
            // unsent semantic observation and the encrypted account credentials.
            Execute("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
        }
    }

    public SemanticSourceState[] SemanticSources()
    {
        lock (gate)
        {
            using var c = Command("SELECT epoch,path,kind,identity,fingerprint,offset,tail_fingerprint,pending,discard_prefix,status FROM semantic_sources ORDER BY rowid");
            using var r = c.ExecuteReader(); var result = new List<SemanticSourceState>();
            while (r.Read()) result.Add(new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetInt64(5), r.GetString(6), (byte[])r[7], r.GetInt32(8) != 0, r.GetString(9)));
            return result.ToArray();
        }
    }

    public SemanticSourceState OpenSemanticSource(string path, string kind, string identity,
        string fingerprint, long offset, bool discardPrefix)
    {
        lock (gate)
        {
            Reserve(16384, true);
            var source = new SemanticSourceState("sem_" + Guid.NewGuid().ToString("N"), path, kind, identity,
                fingerprint, offset, "", [], discardPrefix, "open");
            using var c = Command("INSERT INTO semantic_sources VALUES($e,$p,$k,$i,$f,$o,'',$b,$d,'open')",
                ("$e", source.Epoch), ("$p", path), ("$k", kind), ("$i", identity), ("$f", fingerprint),
                ("$o", offset), ("$b", Array.Empty<byte>()), ("$d", discardPrefix ? 1 : 0));
            c.ExecuteNonQuery(); Checkpoint(); return source;
        }
    }

    public SemanticJournalEntry[] SemanticJournal()
    {
        lock (gate)
        {
            using var c = Command("SELECT kind,payload FROM semantic_journal ORDER BY id");
            using var r = c.ExecuteReader(); var result = new List<SemanticJournalEntry>();
            while (r.Read()) result.Add(new(r.GetString(0), r.GetString(1)));
            return result.ToArray();
        }
    }

    // Inputs are a local recovery journal, never an upload frame. Cursor, partial UTF-8 line,
    // parser recovery inputs and selected observations commit together, or all remain unchanged.
    public void CommitSemantic(SemanticSourceState? before, SemanticSourceState? after,
        IReadOnlyList<SemanticJournalEntry> inputs, IReadOnlyList<CollectorEvent> events,
        int? gameStartInputIndex = null, string? nativeGameSessionId = null)
    {
        lock (gate)
        {
            long seq = long.Parse(GetSetting("semanticEventSeq")!, CultureInfo.InvariantCulture);
            long epoch = long.Parse(GetSetting("semanticCoalesceEpoch")!, CultureInfo.InvariantCulture);
            long liveEpoch = long.Parse(GetSetting("semanticLiveStateEpoch")!, CultureInfo.InvariantCulture);
            var selected = new List<(CollectorEvent Value, string? Key, long Epoch)>();
            var idleDiagnostics = events.Where(IsIdleCoverageGap).ToArray();
            var latest = new Dictionary<string, int>(StringComparer.Ordinal);
            string? stoppedGame = GetSetting("ingestStoppedGameSession");
            foreach (var value in events)
            {
                if (stoppedGame is not null && value.SessionId == stoppedGame) continue;
                if (IsIdleCoverageGap(value)) continue;
                if (CoalescingBarriers.Contains(value.Kind)) epoch++;
                if (CoalescingBarriers.Contains(value.Kind) && value.Kind is not ("round_changed" or "combat_started")) liveEpoch++;
                var key = SemanticCoalesceKey(value, epoch, liveEpoch);
                if (key is not null) latest[key] = selected.Count;
                selected.Add((value, key, epoch));
            }
            var signatures = new Dictionary<string, (string Signature, long Epoch)>(StringComparer.Ordinal);
            var observations = new List<(Observation Value, string? Key)>();
            long controlSeq = long.Parse(GetSetting("controlSeq")!, CultureInfo.InvariantCulture);
            for (int i = 0; i < selected.Count; i++)
            {
                var (value, key, stateEpoch) = selected[i];
                if (key is not null && latest[key] != i) continue;
                if (SnapshotSignature(value, stateEpoch) is { } snapshot)
                {
                    string? previous;
                    if (signatures.TryGetValue(snapshot.Scope, out var staged)) previous = staged.Signature;
                    else
                    {
                        using var query = Command("SELECT signature FROM semantic_snapshot_signatures WHERE scope=$s", ("$s", snapshot.Scope));
                        previous = query.ExecuteScalar() as string;
                    }
                    if (previous == snapshot.Signature) continue;
                    signatures[snapshot.Scope] = (snapshot.Signature, stateEpoch);
                }
                var item = value with { Sequence = seq++ };
                var observation = new Observation("event_" + item.EventId, Number(controlSeq++), 1,
                    "local-semantic/1", item.ObservedAt, [], "game_event", SemanticEnvelope(item));
                TrackSelection(item, observation.Payload);
                if (EncodingSize(JsonSerializer.Serialize(observation, AgentJson.Options)) > 32768)
                    throw new InvalidDataException("语义事件超过32 KiB；已保留本地读取位置，未上传原文。");
                observations.Add((observation, key));
            }
            var serialized = observations.Select(o => NormalizeSemanticObservation(JsonSerializer.Serialize(o.Value, AgentJson.Options))).ToArray();
            bool persist = options.PersistSemanticJournal;
            long bytes = (persist ? inputs.Sum(i => (long)EncodingSize(i.Payload)) : 0) + serialized.Sum(EncodingSize) + (persist ? after?.PendingLine.Length ?? 0 : 0) + 32768;
            Reserve(bytes, false);
            using var tx = db.BeginTransaction();
            if (idleDiagnostics.Length > 0)
            {
                var last = idleDiagnostics[^1];
                var detail = AgentJson.Element(last.Data);
                var reason = detail.TryGetProperty("reason", out var value) ? value.GetString() ?? "unknown" : "unknown";
                RecordIdleDiagnostics(idleDiagnostics.Length, reason, last.ObservedAt, tx);
            }
            if (before is not null && after is not null)
            {
                using var update = Command("UPDATE semantic_sources SET offset=$n,tail_fingerprint=$f,pending=$p,discard_prefix=$d,status=$t WHERE epoch=$e AND offset=$o AND status=$s",
                    ("$n", after.Offset), ("$f", after.CursorFingerprint), ("$p", persist ? after.PendingLine : Array.Empty<byte>()),
                    ("$d", after.DiscardPrefix ? 1 : 0), ("$t", after.Status), ("$e", before.Epoch), ("$o", before.Offset), ("$s", before.Status));
                update.Transaction = tx;
                if (update.ExecuteNonQuery() != 1) throw new InvalidOperationException("Stale semantic source cursor; nothing committed.");
            }
            // A CREATE_GAME resets the engine. Keep the latest verified identity and the new
            // game's inputs only; old games are never reread from the user's log directories.
            if (gameStartInputIndex is not null)
            {
                using var trim = Command("DELETE FROM semantic_journal WHERE kind!='identity' OR id!=(SELECT MAX(id) FROM semantic_journal WHERE kind='identity')");
                trim.Transaction = tx; trim.ExecuteNonQuery();
            }
            foreach (var entry in persist ? inputs.Skip(gameStartInputIndex ?? 0) : [])
            {
                using var insert = Command("INSERT INTO semantic_journal(kind,payload) VALUES($k,$p)", ("$k", entry.Kind), ("$p", entry.Payload));
                insert.Transaction = tx; insert.ExecuteNonQuery();
            }
            foreach (var ((observation, key), metadata) in observations.Zip(serialized))
            {
                if (key is not null)
                {
                    using var remove = Command("DELETE FROM observations WHERE coalesce_key=$k AND dispatched=0", ("$k", key));
                    remove.Transaction = tx; remove.ExecuteNonQuery();
                }
                using var insert = Command("INSERT INTO observations(observation_id,seq,metadata,dispatched,coalesce_key) VALUES($i,$s,$m,0,$k)",
                    ("$i", observation.ObservationId), ("$s", long.Parse(observation.ControlSeq, CultureInfo.InvariantCulture)),
                    ("$m", metadata), ("$k", (object?)key ?? DBNull.Value));
                insert.Transaction = tx; insert.ExecuteNonQuery();
            }
            Set("semanticEventSeq", Number(seq), tx); Set("controlSeq", Number(controlSeq), tx);
            Set("semanticCoalesceEpoch", Number(epoch), tx);
            Set("semanticLiveStateEpoch", Number(liveEpoch), tx);
            foreach (var (scope, snapshot) in signatures)
            {
                using var remember = Command("INSERT INTO semantic_snapshot_signatures(scope,signature,epoch) VALUES($s,$h,$e) ON CONFLICT(scope) DO UPDATE SET signature=excluded.signature,epoch=excluded.epoch",
                    ("$s", scope), ("$h", snapshot.Signature), ("$e", snapshot.Epoch));
                remember.Transaction = tx; remember.ExecuteNonQuery();
            }
            using (var clear = Command("DELETE FROM semantic_snapshot_signatures WHERE epoch!=$e OR rowid NOT IN (SELECT rowid FROM semantic_snapshot_signatures ORDER BY rowid DESC LIMIT 128)", ("$e", epoch))) { clear.Transaction = tx; clear.ExecuteNonQuery(); }
            if (nativeGameSessionId is not null) Set("nativeGameSessionId", nativeGameSessionId, tx);
            using (var prune = Command("DELETE FROM semantic_sources WHERE status!='open' AND epoch NOT IN (SELECT epoch FROM semantic_sources ORDER BY rowid DESC LIMIT 6); DELETE FROM capture_archive WHERE capture_id NOT IN (SELECT capture_id FROM capture_archive ORDER BY archived_at DESC LIMIT 16);")) { prune.Transaction = tx; prune.ExecuteNonQuery(); }
            tx.Commit();
            // FULL-sync WAL already owns this batch. A competing SQLite reader
            // can defer checkpoint maintenance without undoing that commit; do
            // not report BUSY as a failed input commit and replay its cursor.
            try { Checkpoint(); }
            catch (Microsoft.Data.Sqlite.SqliteException error) when (error.SqliteErrorCode is 5 or 6 or 13) { }
        }
    }

    private static JsonElement SemanticEnvelope(CollectorEvent item)
    {
        var envelope = JsonSerializer.SerializeToNode(new { schemaVersion = 1, @event = item }, AgentJson.Options)!.AsObject();
        var data = JsonSerializer.SerializeToNode(item.Data, AgentJson.Options) as JsonObject;
        int? owner = null;
        string? visibility = null;
        if (data is not null)
        {
            if (data["perspective"] is JsonObject perspective)
            {
                bool spectating = perspective["isSpectating"]?.GetValue<bool>() == true;
                int? watched = perspective["watchedPlayerId"]?.GetValue<int?>();
                if (spectating && watched is not null) { visibility = "public"; owner = watched; }
            }
            if (visibility is null && PrivateKinds.Contains(item.Kind))
            {
                owner = data["playerId"]?.GetValue<int?>() ?? data["viewPlayerId"]?.GetValue<int?>() ?? data["localPlayerId"]?.GetValue<int?>();
                if (owner is not null) visibility = "private";
            }
        }
        if (visibility is null && SemanticCapturePlan.BaseKinds.Contains(item.Kind, StringComparer.Ordinal))
            visibility = "public";
        if (visibility is not null) envelope["visibility"] = visibility;
        if (owner is not null) envelope["ownerPlayerId"] = owner.Value.ToString(CultureInfo.InvariantCulture);
        return AgentJson.Element(envelope);
    }

    // Own-view detail kinds (choices, shop/hand/board, upgrade gold) are private to the observing player.
    internal static readonly HashSet<string> PrivateKinds = ["selection_snapshot", "selection_picked", "dark_gift_opportunity",
        "recruitment_snapshot", "tavern_upgrade_affordability", "board_snapshot", "coin_cap_snapshot"];

    // The current game's latest choice events in their uploaded form, for the
    // website's live choice panel (status heartbeat). Display-only and in memory.
    private readonly List<JsonElement> currentSelections = [];
    private string? currentSelectionSession;

    public IReadOnlyList<JsonElement> CurrentSelections() { lock (gate) return currentSelections.ToArray(); }

    private void TrackSelection(CollectorEvent item, JsonElement payload)
    {
        if (item.Kind == "game_started" || item.SessionId is not null && item.SessionId != currentSelectionSession)
        { currentSelections.Clear(); currentSelectionSession = item.SessionId; }
        if (item.Kind is not ("selection_snapshot" or "selection_picked") || !payload.TryGetProperty("event", out var value)) return;
        // A chosen quest republishes its pick as progress changes; keep only the latest.
        if (item.Kind == "selection_picked" && ChoiceId(value) is long choice)
            currentSelections.RemoveAll(previous => previous.GetProperty("kind").GetString() == "selection_picked" && ChoiceId(previous) == choice);
        currentSelections.Add(value.Clone());
        // The quest offer and its pick stay for the whole game; other choices keep the latest.
        while (currentSelections.Count > 16)
        {
            int oldest = currentSelections.FindIndex(previous => Category(previous) != "quest");
            currentSelections.RemoveAt(oldest < 0 ? 0 : oldest);
        }
    }

    private static long? ChoiceId(JsonElement value) => value.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object
        && data.TryGetProperty("choiceId", out var id) && id.TryGetInt64(out long choice) ? choice : null;
    private static string? Category(JsonElement value) => value.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object
        && data.TryGetProperty("category", out var category) && category.ValueKind == JsonValueKind.String ? category.GetString() : null;

    public (int Count, long Bytes, DateTimeOffset? Oldest) PendingSemantic()
    {
        lock (gate)
        {
            using var c = Command("SELECT COUNT(*),COALESCE(SUM(length(CAST(metadata AS BLOB))),0),MIN(json_extract(metadata,'$.observedAt')) FROM observations WHERE json_extract(metadata,'$.kind')='game_event'");
            using var r = c.ExecuteReader(); r.Read();
            return (r.GetInt32(0), r.GetInt64(1), r.IsDBNull(2) ? null : DateTimeOffset.Parse(r.GetString(2), CultureInfo.InvariantCulture));
        }
    }

    public StoredObservation? NextSemanticObservation()
    {
        lock (gate)
        {
            using var c = Command("SELECT id,metadata,attempts,next_attempt FROM observations WHERE json_extract(metadata,'$.kind')='game_event' ORDER BY seq LIMIT 1");
            using var r = c.ExecuteReader(); return !r.Read() ? null : new(r.GetInt64(0),
                JsonSerializer.Deserialize<Observation>(r.GetString(1), AgentJson.Options)!, r.GetInt32(2),
                DateTimeOffset.Parse(r.GetString(3), CultureInfo.InvariantCulture));
        }
    }
}
