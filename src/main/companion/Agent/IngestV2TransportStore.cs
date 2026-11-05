using System.Globalization;
using System.Text.Json;

namespace Zoo.Agent;

public sealed partial class SpoolStore
{
    private void InitializeIngestV2Transport()
    {
        bool HasObservationColumn(string name)
        {
            using var query = Command("SELECT COUNT(*) FROM pragma_table_info('observations') WHERE name=$name", ("$name", name));
            return Convert.ToInt32(query.ExecuteScalar(), CultureInfo.InvariantCulture) != 0;
        }
        if (!HasObservationColumn("ingest_seq")) Execute("ALTER TABLE observations ADD COLUMN ingest_seq INTEGER;");
        if (!HasObservationColumn("ingest_capture")) Execute("ALTER TABLE observations ADD COLUMN ingest_capture TEXT;");
        Execute("DROP INDEX IF EXISTS observations_ingest_seq; CREATE UNIQUE INDEX observations_ingest_seq ON observations(ingest_capture,ingest_seq) WHERE ingest_seq IS NOT NULL;");
        SetDefault("ingestV2Ack", "0");
        SetDefault("ingestV2Epoch", "");
        SetDefault("ingestV2Chunk", "0");
        SetDefault("ingestV2BaselinePlayers", "[]");
        SetDefault("ingestV2PendingCapture", "");
        SetDefault("ingestV2PendingFrom", "0");
        SetDefault("ingestV2PendingThrough", "0");
        SetDefault("ingestV2PendingBaselinePlayers", "[]");
    }

    public JsonElement IngestV2BaselinePlayers()
    {
        lock (gate)
        {
            try
            {
                var value = JsonDocument.Parse(GetSetting("ingestV2BaselinePlayers") ?? "[]").RootElement.Clone();
                return value.ValueKind == JsonValueKind.Array ? value : AgentJson.Element(Array.Empty<object>());
            }
            catch (JsonException) { return AgentJson.Element(Array.Empty<object>()); }
        }
    }

    public void ReconcileIngestV2Ack(long serverAck)
    {
        if (serverAck < 0) throw new IngestV2TransportException("ingest-v2 server ack is invalid.");
        lock (gate)
        {
            long localAck = long.Parse(GetSetting("ingestV2Ack") ?? "0", CultureInfo.InvariantCulture);
            using var wrongCapture = Command("SELECT COUNT(*) FROM observations WHERE ingest_seq IS NOT NULL AND ingest_capture<>$capture",
                ("$capture", CaptureId));
            if (Convert.ToInt64(wrongCapture.ExecuteScalar(), CultureInfo.InvariantCulture) != 0)
                throw new IngestV2TransportException("ingest-v2 local assignment belongs to another capture.");
            using var maximum = Command("SELECT COALESCE(MAX(ingest_seq),$ack) FROM observations WHERE ingest_capture=$capture",
                ("$ack", localAck), ("$capture", CaptureId));
            long assigned = Convert.ToInt64(maximum.ExecuteScalar(), CultureInfo.InvariantCulture);
            if (serverAck < localAck) throw new IngestV2TransportException("ingest-v2 server ack regressed.");
            if (serverAck > Math.Max(localAck, assigned)) throw new IngestV2TransportException("ingest-v2 server ack leads local assignments.");
            string pendingCapture = GetSetting("ingestV2PendingCapture") ?? "";
            long pendingFrom = long.Parse(GetSetting("ingestV2PendingFrom") ?? "0", CultureInfo.InvariantCulture);
            long pendingThrough = long.Parse(GetSetting("ingestV2PendingThrough") ?? "0", CultureInfo.InvariantCulture);
            if (serverAck != localAck && (pendingCapture != CaptureId || pendingFrom != localAck + 1 || pendingThrough != serverAck))
                throw new IngestV2TransportException("ingest-v2 server ack does not match the prepared batch.");
            string baseline = serverAck == pendingThrough && serverAck > localAck
                ? GetSetting("ingestV2PendingBaselinePlayers") ?? "[]"
                : GetSetting("ingestV2BaselinePlayers") ?? "[]";
            Reserve(16384, true);
            using var tx = db.BeginTransaction();
            using (var settled = Command("DELETE FROM observations WHERE ingest_capture=$capture AND ingest_seq IS NOT NULL AND ingest_seq<=$ack",
                ("$capture", CaptureId), ("$ack", serverAck)))
            { settled.Transaction = tx; settled.ExecuteNonQuery(); }
            Set("ingestV2Ack", Number(serverAck), tx);
            Set("ingestV2BaselinePlayers", baseline, tx);
            Set("ingestV2Epoch", "", tx);
            Set("ingestV2Chunk", "0", tx);
            ClearPending(tx);
            tx.Commit(); Reclaim();
        }
    }

    /// <summary>Drops queued events nobody can be shown (see
    /// IngestV2EventMapper.Unattributed) and releases the unacknowledged
    /// transport numbers after them, so the rest upload contiguously. Waits
    /// while a prepared batch is unsettled.</summary>
    public bool DropUnattributedObservations(IReadOnlyList<StoredObservation> observations)
    {
        lock (gate)
        {
            if (!string.IsNullOrEmpty(GetSetting("ingestV2PendingCapture"))) return false;
            long localAck = long.Parse(GetSetting("ingestV2Ack") ?? "0", CultureInfo.InvariantCulture);
            Reserve(8192 + observations.Count * 512L, true);
            using var tx = db.BeginTransaction();
            foreach (var observation in observations)
            {
                using var delete = Command("DELETE FROM observations WHERE id=$i AND observation_id=$o",
                    ("$i", observation.Id), ("$o", observation.Metadata.ObservationId));
                delete.Transaction = tx; delete.ExecuteNonQuery();
            }
            using (var release = Command("UPDATE observations SET ingest_seq=NULL,ingest_capture=NULL WHERE ingest_seq IS NOT NULL AND ingest_seq>$ack",
                ("$ack", localAck)))
            { release.Transaction = tx; release.ExecuteNonQuery(); }
            tx.Commit(); Checkpoint();
            return true;
        }
    }

    public void PrepareIngestV2Upload(IReadOnlyList<StoredObservation> observations,
        IngestV2EncodedChunk chunk)
    {
        lock (gate)
        {
            if (observations.Count == 0 || observations.Any(row => row.IngestSequence is null))
                throw new IngestV2TransportException("ingest-v2 prepared batch is incomplete.");
            long localAck = long.Parse(GetSetting("ingestV2Ack") ?? "0", CultureInfo.InvariantCulture);
            long first = observations[0].IngestSequence!.Value;
            long through = observations[^1].IngestSequence!.Value;
            if (first != localAck + 1 || observations.Where((row, index) => row.IngestSequence != first + index).Any())
                throw new IngestV2TransportException("ingest-v2 prepared batch is not contiguous.");
            string baseline = chunk.BaselinePlayers.GetRawText();
            Reserve(32768 + EncodingSize(baseline), true);
            using var tx = db.BeginTransaction();
            Set("ingestV2PendingCapture", CaptureId, tx);
            Set("ingestV2PendingFrom", Number(first), tx);
            Set("ingestV2PendingThrough", Number(through), tx);
            Set("ingestV2PendingBaselinePlayers", baseline, tx);
            Set("ingestV2Epoch", chunk.Epoch, tx);
            Set("ingestV2Chunk", Number(chunk.Chunk), tx);
            tx.Commit(); Checkpoint();
        }
    }

    public StoredObservation[] AssignIngestV2Sequences(IReadOnlyList<StoredObservation> observations, long firstSeq)
    {
        if (observations.Count == 0 || firstSeq < 1) throw new ArgumentOutOfRangeException(nameof(firstSeq));
        lock (gate)
        {
            Reserve(8192 + observations.Count * 512L, true);
            using var tx = db.BeginTransaction();
            var result = new StoredObservation[observations.Count];
            for (int i = 0; i < observations.Count; i++)
            {
                long expected = checked(firstSeq + i);
                using var query = Command("SELECT ingest_seq,ingest_capture FROM observations WHERE id=$i", ("$i", observations[i].Id));
                query.Transaction = tx;
                using var reader = query.ExecuteReader();
                if (!reader.Read()) throw new IngestV2TransportException("ingest-v2 assignment row is missing.");
                long? existing = reader.IsDBNull(0) ? null : reader.GetInt64(0);
                string? existingCapture = reader.IsDBNull(1) ? null : reader.GetString(1);
                reader.Close();
                if (existing is not null && (existing != expected || existingCapture != CaptureId))
                    throw new IngestV2TransportException("ingest-v2 local assignment is not contiguous.");
                if (existing is null)
                {
                    using var assign = Command("UPDATE observations SET ingest_seq=$s,ingest_capture=$capture WHERE id=$i AND ingest_seq IS NULL",
                        ("$s", expected), ("$capture", CaptureId), ("$i", observations[i].Id));
                    assign.Transaction = tx;
                    if (assign.ExecuteNonQuery() != 1) throw new IngestV2TransportException("ingest-v2 assignment was lost.");
                }
                result[i] = observations[i] with { IngestSequence = expected };
            }
            tx.Commit(); Checkpoint();
            return result;
        }
    }

    public void CommitIngestV2Batch(IReadOnlyList<StoredObservation> observations,
        IReadOnlyList<JsonElement> receipts, long ack, string nextEpoch, int nextChunk, JsonElement baselinePlayers)
    {
        lock (gate)
        {
            if (observations.Count == 0 || observations.Count != receipts.Count
                || observations.Any(row => row.IngestSequence is null))
                throw new IngestV2TransportException("ingest-v2 settlement is incomplete.");
            long first = observations[0].IngestSequence!.Value;
            long last = observations[^1].IngestSequence!.Value;
            long localAck = long.Parse(GetSetting("ingestV2Ack") ?? "0", CultureInfo.InvariantCulture);
            if (first != localAck + 1 || last != ack || nextChunk is < 0 or > 63)
                throw new IngestV2TransportException("ingest-v2 settlement ack is not contiguous.");
            if (GetSetting("ingestV2PendingCapture") != CaptureId
                || long.Parse(GetSetting("ingestV2PendingFrom") ?? "0", CultureInfo.InvariantCulture) != first
                || long.Parse(GetSetting("ingestV2PendingThrough") ?? "0", CultureInfo.InvariantCulture) != last
                || GetSetting("ingestV2PendingBaselinePlayers") != baselinePlayers.GetRawText())
                throw new IngestV2TransportException("ingest-v2 settlement does not match its prepared batch.");
            for (int i = 0; i < observations.Count; i++)
            {
                if (observations[i].IngestSequence != first + i)
                    throw new IngestV2TransportException("ingest-v2 settlement assignments are not contiguous.");
                ValidateObservationReceipt(observations[i], receipts[i]);
            }
            string baseline = baselinePlayers.GetRawText();
            Reserve(32768 + EncodingSize(baseline), true);
            using var tx = db.BeginTransaction();
            foreach (var observation in observations)
            {
                using var delete = Command("DELETE FROM observations WHERE id=$i AND observation_id=$o AND seq=$s AND ingest_capture=$capture AND ingest_seq=$q",
                    ("$i", observation.Id), ("$o", observation.Metadata.ObservationId),
                    ("$s", observation.Metadata.ControlSeq), ("$capture", CaptureId),
                    ("$q", observation.IngestSequence!.Value));
                delete.Transaction = tx;
                if (delete.ExecuteNonQuery() != 1) throw new IngestV2TransportException("ingest-v2 settlement row changed.");
            }
            Set("ingestV2Ack", Number(ack), tx);
            Set("ingestV2Epoch", nextEpoch, tx);
            Set("ingestV2Chunk", Number(nextChunk), tx);
            Set("ingestV2BaselinePlayers", baseline, tx);
            ClearPending(tx);
            tx.Commit(); Reclaim();
        }
    }

    private void ClearPending(Microsoft.Data.Sqlite.SqliteTransaction tx)
    {
        Set("ingestV2PendingCapture", "", tx);
        Set("ingestV2PendingFrom", "0", tx);
        Set("ingestV2PendingThrough", "0", tx);
        Set("ingestV2PendingBaselinePlayers", "[]", tx);
    }
}

public sealed class IngestV2TransportException(string message) : Exception(message);
