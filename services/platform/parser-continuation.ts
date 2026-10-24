import { createHash } from 'node:crypto';
import { digest, sha } from './contracts.ts';

// This is the immutable Worker StreamingParser client-event envelope contract,
// not a compatibility promise for the raw-log parser or its card database.
export const SEMANTIC_CONTRACT = 'client.semantic.v1';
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
