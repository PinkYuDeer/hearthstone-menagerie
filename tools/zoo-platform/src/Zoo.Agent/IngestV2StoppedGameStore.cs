namespace Zoo.Agent;

public sealed partial class SpoolStore
{
    /// <summary>The website finished this physical game under its animal rules.
    /// Retain parser offsets, but neither queue nor retry its later observations.</summary>
    public bool StopIngestV2GameUpload(string sessionId, long serverAck, string scope)
    {
        if (string.IsNullOrWhiteSpace(sessionId)) return false;
        lock (gate)
        {
            if (GetSetting("ingestStoppedGameSession") == sessionId && GetSetting("ingestStoppedGameScope") == scope) return false;
            ReconcileIngestV2Ack(serverAck);
            Reserve(16384, true);
            using var tx = db.BeginTransaction();
            Set("ingestStoppedGameSession", sessionId, tx);
            Set("ingestStoppedGameScope", scope, tx);
            using (var delete = Command("DELETE FROM observations WHERE json_extract(metadata,'$.kind')='game_event' "
                + "AND json_extract(metadata,'$.payload.event.sessionId')=$session", ("$session", sessionId)))
            { delete.Transaction = tx; delete.ExecuteNonQuery(); }
            using (var release = Command("UPDATE observations SET ingest_seq=NULL,ingest_capture=NULL WHERE ingest_seq>$ack",
                ("$ack", serverAck)))
            { release.Transaction = tx; release.ExecuteNonQuery(); }
            Set("ingestV2Epoch", "", tx); Set("ingestV2Chunk", "0", tx);
            tx.Commit(); Reclaim();
            return true;
        }
    }

    /// <summary>Only an authoritative in-room heartbeat permitting upload calls
    /// this, including a judge's correction within the same round/attempt.</summary>
    public void ResumeIngestV2GameUpload()
    {
        lock (gate)
        {
            if (GetSetting("ingestStoppedGameSession") is not { Length: > 0 }) return;
            SetSetting("ingestStoppedGameSession", "");
            SetSetting("ingestStoppedGameScope", "");
        }
    }
}
