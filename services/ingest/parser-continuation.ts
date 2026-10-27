import { createHash } from 'node:crypto';
import { digest, fail, sha } from '../ingest/contracts.ts';

// This is the immutable Worker StreamingParser client-event envelope contract,
// not a compatibility promise for the raw-log parser or its card database.
export const SEMANTIC_CONTRACT = 'client.semantic.v1';
// Server-side materialization consumes the client's already-versioned facts;
// it has no dependency on a local Worker binary or its embedded card catalog.
export const SEMANTIC_INGEST_DIGESTS = Object.freeze({
  parserBuildDigest: SEMANTIC_CONTRACT, cardDataDigest: 'client-provided-card-data.v1',
});
export function semanticFact(runId: string, inputSeq: string, observation: any) {
  if (observation?.kind !== 'game_event' || observation.payload?.schemaVersion !== 1) return null;
  const event = observation.payload.event;
  if (!event || typeof event.eventId !== 'string' || typeof event.kind !== 'string'
      || typeof event.sourceId !== 'string' || !/^(0|[1-9][0-9]*)$/.test(String(event.offset))) return null;
  return { factId: sha(`${runId}:client:${event.eventId}:${event.kind}`), kind: event.kind,
    payload: event, capability: SEMANTIC_CONTRACT, status: 'observed',
    evidenceRefs: { inputSeq, source: 'client-semantic', sourceEpoch: event.sourceId, offset: String(event.offset) },
    coverage: { hasGap: event.kind === 'coverage_gap', windowComplete: false, perspective: 'client_observation', rawUploaded: false },
    parserVersion: '0.1.0', revision: 1 };
}

// Hold both capture and run locks while proving the entire journal is semantic
// and every committed fact is byte-for-byte equivalent after canonicalisation.
// Keeping runId preserves event identities, room sources and scoring receipts.
export async function proveSemanticContinuation(db: any, run: any, inputSeq: string) {
  const count = (await db.query(`SELECT count(*)::text AS total,
    count(*) FILTER (WHERE i.kind!='observation' OR o.body IS NULL
      OR o.body->>'kind' IS DISTINCT FROM 'game_event'
      OR o.body->'payload'->>'schemaVersion' IS DISTINCT FROM '1')::text AS unsupported
    FROM platform_inputs i LEFT JOIN platform_observations o
      ON o.capture_id=i.capture_id AND o.id=i.observation_id WHERE i.capture_id=$1`, [run.capture_id])).rows[0];
  if (count.total !== inputSeq || count.unsupported !== '0') return null;
  const facts = (await db.query('SELECT count(*)::text AS n FROM platform_facts WHERE run_id=$1', [run.id])).rows[0].n;
  if (facts !== run.committed_seq) return null;
  const proof = createHash('sha256'); let after = 0n;
  while (after < BigInt(run.committed_seq)) {
    const rows = (await db.query(`SELECT i.input_seq,o.body AS observation FROM platform_inputs i
      JOIN platform_observations o ON o.capture_id=i.capture_id AND o.id=i.observation_id
      WHERE i.capture_id=$1 AND i.input_seq>$2 AND i.input_seq<=$3 ORDER BY i.input_seq LIMIT 128`,
    [run.capture_id, after.toString(), run.committed_seq])).rows;
    if (!rows.length) return null;
    const expected = rows.map((row: any) => semanticFact(run.id, row.input_seq, row.observation));
    if (expected.some((fact: any) => !fact)) return null;
    const existing = (await db.query('SELECT id,body,digest FROM platform_facts WHERE run_id=$1 AND id=ANY($2::text[])',
      [run.id, expected.map((fact: any) => fact.factId)])).rows;
    const byId = new Map(existing.map((row: any) => [row.id, row]));
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index], fact = expected[index], old: any = byId.get(fact!.factId);
      if (BigInt(row.input_seq) !== after + 1n || !old || old.digest !== digest(fact) || digest(old.body) !== digest(fact)) return null;
      proof.update(row.input_seq + ':' + old.digest + '\n'); after++;
    }
  }
  return { throughInputSeq: run.committed_seq, facts, prefixDigest: 'sha256:' + proof.digest('hex') };
}

// Caller holds the capture lock before taking its run lock, just as ingest and
// continuation do. Mixed/raw journals are preserved for the explicit Worker
// compatibility mode; never guess how a raw parser checkpoint should advance.
export async function materializeSemanticCapture(db: any, captureId: string, store: any) {
  const run = (await db.query(`SELECT r.*,c.input_seq FROM platform_parser_runs r
    JOIN platform_captures c ON c.id=r.capture_id WHERE c.id=$1
      AND r.parser_build_digest=$2 AND r.card_data_digest=$3 FOR UPDATE OF r`,
  [captureId, store.parserBuildDigest, store.cardDataDigest])).rows[0];
  if (!run || run.committed_seq === run.input_seq) return;
  // Continuation deliberately refuses a competing interpretation. Do not
  // bypass that refusal here and replay old room effects under another runId.
  if ((await db.query('SELECT 1 FROM platform_parser_runs WHERE capture_id=$1 AND id!=$2 LIMIT 1',
    [captureId, run.id])).rowCount) return;
  if (run.checkpoint_state?.semanticMaterializer !== SEMANTIC_CONTRACT) {
    if (!await proveSemanticContinuation(db, run, run.input_seq)) return;
  } else {
    const unsupported = await db.query(`SELECT 1 FROM platform_inputs i LEFT JOIN platform_observations o
      ON o.capture_id=i.capture_id AND o.id=i.observation_id WHERE i.capture_id=$1
      AND i.input_seq>$2 AND (i.kind!='observation' OR o.body IS NULL
        OR o.body->>'kind' IS DISTINCT FROM 'game_event'
        OR o.body->'payload'->>'schemaVersion' IS DISTINCT FROM '1') LIMIT 1`, [captureId, run.committed_seq]);
    if (unsupported.rowCount) return;
  }
  while (BigInt(run.committed_seq) < BigInt(run.input_seq)) {
    const inputs = (await db.query(`SELECT i.input_seq,o.body AS observation FROM platform_inputs i
      JOIN platform_observations o ON o.capture_id=i.capture_id AND o.id=i.observation_id
      WHERE i.capture_id=$1 AND i.input_seq>$2 ORDER BY i.input_seq LIMIT 128`, [captureId, run.committed_seq])).rows;
    const facts = inputs.map((row: any, index: number) => {
      if (BigInt(row.input_seq) !== BigInt(run.committed_seq) + BigInt(index) + 1n) fail(409, 'checkpoint_input_missing');
      const fact = semanticFact(run.id, row.input_seq, row.observation);
      if (!fact) fail(409, 'semantic_input_requires_worker');
      return fact;
    });
    if (!facts.length) fail(409, 'checkpoint_input_missing');
    const throughInputSeq = inputs.at(-1).input_seq;
    const checkpointState = { semanticMaterializer: SEMANTIC_CONTRACT };
    const hash = digest({ expectedInputSeq: run.committed_seq, throughInputSeq, checkpointState, facts });
    for (const fact of facts) {
      const old = (await db.query('SELECT digest FROM platform_facts WHERE run_id=$1 AND id=$2', [run.id, fact.factId])).rows[0];
      if (old && old.digest !== digest(fact)) fail(409, 'fact_key_conflict');
      if (!old) await db.query('INSERT INTO platform_facts(run_id,id,body,digest,input_seq) VALUES($1,$2,$3,$4,$5)',
        [run.id, fact.factId, fact, digest(fact), throughInputSeq]);
    }
    await db.query(`UPDATE platform_parser_runs SET committed_seq=$2,checkpoint_state=$3,
      fencing_token=fencing_token+1,worker_id=NULL,lease_until=NULL WHERE id=$1`, [run.id, throughInputSeq, checkpointState]);
    await db.query('INSERT INTO platform_parser_commits(run_id,through_seq,digest) VALUES($1,$2,$3)', [run.id, throughInputSeq, hash]);
    await db.query('INSERT INTO platform_outbox(id,kind,body) VALUES($1,$2,$3)',
      ['facts:' + run.id + ':' + throughInputSeq, 'facts_committed',
        { runId: run.id, captureId, throughInputSeq, factIds: facts.map((fact: any) => fact.factId) }]);
    run.committed_seq = throughInputSeq;
  }
}

export async function recoverSemanticRuns(store: any) {
  const pending = (await store.pool.query(`SELECT DISTINCT c.id FROM platform_captures c
    JOIN platform_devices d ON d.id=c.device_id JOIN platform_parser_runs r ON r.capture_id=c.id
    WHERE d.revoked_at IS NULL AND r.committed_seq<c.input_seq
      AND r.parser_build_digest=$1 AND r.card_data_digest=$2`, [store.parserBuildDigest, store.cardDataDigest])).rows;
  for (const capture of pending) await store.tx(async (db: any) => {
    await db.query('SELECT id FROM platform_captures WHERE id=$1 FOR UPDATE', [capture.id]);
    await materializeSemanticCapture(db, capture.id, store);
  });
}
