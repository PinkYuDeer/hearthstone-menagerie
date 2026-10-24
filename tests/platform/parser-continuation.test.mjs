import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PlatformStore } from '../../services/platform/store.ts';
import { semanticFact, SEMANTIC_CONTRACT } from '../../services/platform/parser-continuation.ts';
import { PROFILE_DIGEST, digest } from '../../services/platform/contracts.ts';

const enabled = Boolean(process.env.PLATFORM_TEST_DATABASE_URL);
const event = (seq, kind = 'round_changed') => ({ kind: 'game_event', observedAt: '2026-10-22T14:00:00Z',
  payload: { schemaVersion: 1, event: { eventId: 'event-' + seq, kind, sourceId: 'client-source', offset: String(seq),
    sessionId: 'game', sequence: seq, observedAt: '2026-10-22T14:00:00Z', phase: 'recruit', gameRound: seq,
    historical: false, data: { round: seq } } } });

test('semantic continuation accepts only the stable one-event one-fact contract', () => {
  const fact = semanticFact('run', '1', event(1));
  assert.equal(fact.kind, 'round_changed'); assert.equal(fact.payload.sequence, 1);
  assert.deepEqual(fact.evidenceRefs, { inputSeq: '1', source: 'client-semantic', sourceEpoch: 'client-source', offset: '1' });
  assert.equal(fact.coverage.rawUploaded, false);
  assert.equal(semanticFact('run', '2', event(2, 'coverage_gap')).coverage.hasGap, true);
  for (const observation of [{ kind: 'source_opened' }, { ...event(1), payload: { schemaVersion: 2 } }, {}])
    assert.equal(semanticFact('run', '1', observation), null);
});

test('server continuation matches the same frozen contract fixtures checked by the real C# Worker', async () => {
  const samples = JSON.parse(await readFile(new URL('../fixtures/semantic-continuation-v1.json', import.meta.url), 'utf8'));
  for (const sample of samples) assert.deepEqual(semanticFact(sample.runId, sample.input.inputSeq, sample.input.observation), sample.expected);
});

async function fixture(t) {
  const connection = new URL(process.env.PLATFORM_TEST_DATABASE_URL);
  assert.match(connection.pathname.slice(1), /^zoo_oracle_collector_[a-f0-9]{32}$/);
  const schema = 'continuation_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString: connection.href, max: 1 });
  await admin.query('CREATE SCHEMA ' + schema); connection.searchParams.set('options', '-csearch_path=' + schema);
  const stores = [];
  t.after(async () => { try { await Promise.all(stores.map(s => s.close())); await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await admin.end(); } });
  const open = async (build, contract) => {
    const store = new PlatformStore({ connectionString: connection.href, secret: 'continuation-test-secret-at-least-32-bytes',
      parserBuildDigest: build, cardDataDigest: 'cards-' + build, parserContinuationContract: contract });
    stores.push(store); return store.init();
  };
  const old = await open('old');
  const room = 'room', capture = 'capture', run = 'run';
  await old.tx(async db => {
    await db.query('INSERT INTO platform_rooms(id,ruleset_digest) VALUES($1,$2)', [room, old.ruleset.digest]);
    await db.query(`INSERT INTO platform_devices(id,token_hash,account_id,room_id,player_id,device_name,client_version)
      VALUES('device','hash','account',$1,'player','fixture','test')`, [room]);
    await db.query('INSERT INTO platform_captures(id,device_id,room_id,profile_digest) VALUES($1,\'device\',$2,$3)', [capture, room, PROFILE_DIGEST]);
    await db.query(`INSERT INTO platform_parser_runs(id,capture_id,interpretation_id,parser_build_digest,card_data_digest)
      VALUES($1,$2,'interpretation','old','cards-old')`, [run, capture]);
    for (let seq = 1; seq <= 3; seq++) {
      await db.query("INSERT INTO platform_observations(capture_id,id,control_seq,body,digest,input_seq,receipt) VALUES($1,$2,$3,$4,$5,$3,'{}')",
        [capture, 'observation-' + seq, String(seq), event(seq), digest(event(seq))]);
      await db.query('INSERT INTO platform_inputs(capture_id,input_seq,kind,observation_id) VALUES($1,$2,\'observation\',$3)',
        [capture, String(seq), 'observation-' + seq]);
    }
    await db.query('UPDATE platform_captures SET input_seq=3 WHERE id=$1', [capture]);
  });
  const lease = await old.claim({ workerId: 'old-worker', parserBuildDigest: 'old', cardDataDigest: 'cards-old', leaseSeconds: 60 });
  const commit = { workerId: 'old-worker', fencingToken: lease.fencingToken, expectedInputSeq: '0', throughInputSeq: '1',
    checkpointState: { original: true }, facts: [semanticFact(run, '1', event(1))] };
  await old.commit(run, commit);
  return { old, open, lease, commit, run, capture };
}

test('upgrade verifies the prefix, preserves identities and receipts, fences old leases, then catches up exactly once', { skip: !enabled }, async t => {
  const { old, open, lease, run } = await fixture(t);
  const before = (await old.pool.query('SELECT * FROM platform_facts ORDER BY id')).rows;
  const next = await open('new', SEMANTIC_CONTRACT);
  assert.deepEqual((await next.pool.query('SELECT * FROM platform_facts ORDER BY id')).rows, before);
  const current = (await next.pool.query('SELECT * FROM platform_parser_runs')).rows;
  assert.equal(current.length, 1); assert.equal(current[0].id, run); assert.equal(current[0].committed_seq, '1');
  assert.equal(current[0].parser_build_digest, 'new'); assert.equal(current[0].worker_id, null);
  assert.equal(Number(current[0].fencing_token), Number(lease.fencingToken) + 1);
  assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM platform_parser_continuations')).rows[0].n, 1);
  assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM platform_outbox')).rows[0].n, 1);
  await assert.rejects(old.renew(run, { workerId: 'old-worker', fencingToken: lease.fencingToken, leaseSeconds: 60 }), { code: 'worker_lease_lost' });
  await next.continueSemanticRuns();
  assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM platform_parser_continuations')).rows[0].n, 1);
  assert.equal(await old.claim({ workerId: 'old-worker', parserBuildDigest: 'old', cardDataDigest: 'cards-old', leaseSeconds: 60 }), null);
  const fresh = await next.claim({ workerId: 'new-worker', parserBuildDigest: 'new', cardDataDigest: 'cards-new', leaseSeconds: 60 });
  const body = { workerId: 'new-worker', fencingToken: fresh.fencingToken, expectedInputSeq: '1', throughInputSeq: '3',
    checkpointState: { semanticContract: SEMANTIC_CONTRACT }, facts: [semanticFact(run, '2', event(2)), semanticFact(run, '3', event(3))] };
  await next.commit(run, body); assert.equal((await next.commit(run, body)).duplicate, true);
  assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM platform_facts')).rows[0].n, 3);
  const health = await next.parserHealth(); assert.equal(health.pendingInputs, '0'); assert.equal(health.incompatibleRuns, 0);
});

test('raw/control inputs or changed historical facts cannot be relabelled as compatible', { skip: !enabled }, async t => {
  for (const mode of ['control', 'changed-fact']) await t.test(mode, async t => {
    const { old, open, run, capture } = await fixture(t);
    if (mode === 'control') await old.pool.query(`UPDATE platform_observations SET body=jsonb_set(body,'{kind}','"source_opened"') WHERE capture_id=$1 AND control_seq=3`, [capture]);
    else {
      const changed = semanticFact(run, '1', event(1)); changed.payload.data = { changed: true };
      await old.pool.query('UPDATE platform_facts SET body=$2,digest=$3 WHERE run_id=$1', [run, changed, digest(changed)]);
    }
    const next = await open('new', SEMANTIC_CONTRACT);
    assert.equal((await next.pool.query('SELECT parser_build_digest FROM platform_parser_runs')).rows[0].parser_build_digest, 'old');
    assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM platform_parser_continuations')).rows[0].n, 0);
    assert.equal((await next.parserHealth()).incompatibleRuns, 1);
  });
});

test('an unspecified executable contract never promotes old runs', { skip: !enabled }, async t => {
  const { open } = await fixture(t); const next = await open('new');
  assert.equal((await next.pool.query('SELECT parser_build_digest FROM platform_parser_runs')).rows[0].parser_build_digest, 'old');
});
