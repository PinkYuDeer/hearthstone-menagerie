import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PlatformStore } from '../../services/platform/store.ts';
import { createPlatformApp } from '../../services/platform/app.ts';
import { SEMANTIC_CONTRACT, SEMANTIC_INGEST_DIGESTS, semanticFact } from '../../services/platform/parser-continuation.ts';
import { PROFILE_DIGEST, digest } from '../../services/platform/contracts.ts';

const enabled = Boolean(process.env.PLATFORM_TEST_DATABASE_URL);
const secret = 'semantic-ingest-isolated-fixture-at-least-32-bytes';
const observation = (seq, kind = 'round_changed') => ({ observationId: 'observation-' + seq,
  controlSeq: String(seq), kind: 'game_event', schemaVersion: 1, providerVersion: 'fixture/1',
  observedAt: '2026-10-22T14:00:00Z', relatedSourceWatermarks: [], payload: { schemaVersion: 1,
    event: { eventId: 'event-' + seq, kind, sourceId: 'client-source', offset: String(seq),
      sessionId: 'game', sequence: seq, observedAt: '2026-10-22T14:00:00Z', phase: 'recruit',
      gameRound: seq, historical: false, data: { round: seq } } } });

async function fixture(t, { direct = true, runId = 'run' } = {}) {
  const connection = new URL(process.env.PLATFORM_TEST_DATABASE_URL);
  assert.match(connection.hostname, /^127\.0\.0\.1$/);
  assert.match(connection.pathname.slice(1), /^zoo_oracle_collector_[a-f0-9]{32}$/);
  const schema = 'semantic_ingest_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString: connection.href, max: 1 });
  await admin.query('CREATE SCHEMA ' + schema);
  connection.searchParams.set('options', '-csearch_path=' + schema);
  const stores = [];
  t.after(async () => { try {
    await Promise.all(stores.map(store => store.close())); await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
  } finally { await admin.end(); } });
  const open = async (semanticIngest, build = 'fixture-worker', contract = semanticIngest ? SEMANTIC_CONTRACT : undefined) => {
    const store = new PlatformStore({ connectionString: connection.href, secret, semanticIngest,
      ...(build === SEMANTIC_CONTRACT ? SEMANTIC_INGEST_DIGESTS
        : { parserBuildDigest: build, cardDataDigest: 'cards-' + build }),
      parserContinuationContract: contract });
    stores.push(store); return store.init();
  };
  const store = await open(direct);
  await store.tx(async db => {
    await db.query('INSERT INTO platform_rooms(id,ruleset_digest) VALUES($1,$2)', ['room', store.ruleset.digest]);
    await db.query(`INSERT INTO platform_devices(id,token_hash,account_id,room_id,player_id,device_name,client_version)
      VALUES('device','hash','account','room','player','fixture','test')`);
    await db.query(`INSERT INTO platform_captures(id,device_id,room_id,profile_digest)
      VALUES('capture','device','room',$1)`, [PROFILE_DIGEST]);
    await db.query(`INSERT INTO platform_parser_runs(id,capture_id,interpretation_id,parser_build_digest,card_data_digest)
      VALUES($1,'capture','interpretation',$2,$3)`, [runId, store.parserBuildDigest, store.cardDataDigest]);
  });
  return { store, open, runId, principal: { accountId: 'account', deviceId: 'device', roomId: 'room', playerId: 'player' } };
}

async function snapshot(store) {
  const result = {};
  for (const table of ['platform_captures', 'platform_observations', 'platform_game_events',
    'platform_game_event_states', 'platform_inputs', 'platform_facts', 'platform_parser_commits', 'platform_outbox'])
    result[table] = (await store.pool.query('SELECT * FROM ' + table)).rows;
  return result;
}

test('direct ingestion materializes the frozen C# Worker golden facts, commits and outbox before returning receipts', { skip: !enabled }, async t => {
  const samples = JSON.parse(await readFile(new URL('../fixtures/semantic-continuation-v1.json', import.meta.url), 'utf8'));
  for (const sample of samples) await t.test(sample.expected.kind, async t => {
    const { store, principal } = await fixture(t, { runId: sample.runId });
    const input = { ...observation(1), ...sample.input.observation };
    const receipt = await store.acceptObservation('capture', principal, input);
    assert.equal(receipt.status, 'accepted');
    const fact = (await store.pool.query('SELECT body FROM platform_facts')).rows[0].body;
    assert.deepEqual(fact, sample.expected);
    const commit = (await store.pool.query('SELECT * FROM platform_parser_commits')).rows;
    assert.equal(commit.length, 1); assert.equal(commit[0].through_seq, '1');
    const run = (await store.pool.query('SELECT * FROM platform_parser_runs')).rows[0];
    assert.equal(run.committed_seq, '1'); assert.equal(run.worker_id, null); assert.equal(run.lease_until, null);
    assert.equal(run.checkpoint_state.semanticMaterializer, SEMANTIC_CONTRACT);
    assert.equal(commit[0].digest, digest({ expectedInputSeq: '0', throughInputSeq: '1',
      checkpointState: run.checkpoint_state, facts: [sample.expected] }));
    assert.deepEqual((await store.pool.query('SELECT id,kind,body FROM platform_outbox')).rows,
      [{ id: 'facts:' + sample.runId + ':1', kind: 'facts_committed', body: { runId: sample.runId,
        captureId: 'capture', throughInputSeq: '1', factIds: [sample.expected.factId] } }]);
    assert.equal((await store.parserHealth()).pendingInputs, '0');
    assert.equal(await store.claim({ workerId: 'unused-worker', parserBuildDigest: store.parserBuildDigest,
      cardDataDigest: store.cardDataDigest, leaseSeconds: 60 }), null);
  });
});

test('duplicates, concurrent retries and conflicting contents retain exact receipts and cannot duplicate effects', { skip: !enabled }, async t => {
  const { store, principal } = await fixture(t);
  const batch = [observation(1), observation(2)];
  const replies = await Promise.all([store.acceptObservations('capture', principal, batch), store.acceptObservations('capture', principal, batch)]);
  assert.deepEqual(replies.map(reply => reply.receipts.map(value => value.status)), [['accepted', 'accepted'], ['duplicate', 'duplicate']]);
  assert.deepEqual(replies[1].receipts, replies[0].receipts.map(receipt => ({ ...receipt, status: 'duplicate' })));
  const before = await snapshot(store);
  const retry = await store.acceptObservations('capture', principal, batch);
  assert.deepEqual(retry.receipts, replies[1].receipts); assert.deepEqual(await snapshot(store), before);
  const changed = structuredClone(batch[0]); changed.payload.event.data.round = 9;
  await assert.rejects(store.acceptObservations('capture', principal, [observation(3), changed]), { code: 'observation_key_conflict' });
  assert.deepEqual(await snapshot(store), before);
  const alias = { ...changed, observationId: 'alias', controlSeq: '3' };
  await assert.rejects(store.acceptObservation('capture', principal, alias), { code: 'semantic_event_key_conflict' });
  assert.deepEqual(await snapshot(store), before);
  // A distinct observation cannot silently rewrite a fact's inputSeq evidence.
  const sameEventAlias = { ...batch[0], observationId: 'alias', controlSeq: '3' };
  await assert.rejects(store.acceptObservation('capture', principal, sameEventAlias), { code: 'fact_key_conflict' });
  assert.deepEqual(await snapshot(store), before);
});

test('an outbox failure rolls back observation receipts, live state, facts and checkpoints together', { skip: !enabled }, async t => {
  const { store, principal } = await fixture(t);
  const before = await snapshot(store);
  await store.pool.query("ALTER TABLE platform_outbox ADD CONSTRAINT injected_failure CHECK(kind!='facts_committed') NOT VALID");
  await assert.rejects(store.acceptObservations('capture', principal, [observation(1), observation(2)]), { code: '23514' });
  assert.deepEqual(await snapshot(store), before);
  assert.equal((await store.pool.query('SELECT committed_seq FROM platform_parser_runs')).rows[0].committed_seq, '0');
  await store.pool.query('ALTER TABLE platform_outbox DROP CONSTRAINT injected_failure');
  const result = await store.acceptObservations('capture', principal, [observation(1), observation(2)]);
  assert.equal(result.receipts.length, 2); assert.equal((await store.pool.query('SELECT count(*)::int AS n FROM platform_facts')).rows[0].n, 2);
});

test('restart adopts and resumes a proven Worker prefix, fences its lease and preserves sealed capture identities', { skip: !enabled }, async t => {
  const { store, open, principal, runId } = await fixture(t, { direct: false });
  const inputs = [observation(1), observation(2), observation(3)];
  const accepted = await store.acceptObservations('capture', principal, inputs);
  const lease = await store.claim({ workerId: 'old-worker', parserBuildDigest: store.parserBuildDigest,
    cardDataDigest: store.cardDataDigest, leaseSeconds: 60 });
  const firstFact = semanticFact(runId, '1', inputs[0]);
  await store.commit(runId, { workerId: 'old-worker', fencingToken: lease.fencingToken,
    expectedInputSeq: '0', throughInputSeq: '1', checkpointState: { recovery: 'full-input-journal' }, facts: [firstFact] });
  await store.pool.query("UPDATE platform_captures SET sealed=true WHERE id='capture'");
  const firstOutbox = (await store.pool.query('SELECT * FROM platform_outbox')).rows[0];
  const next = await open(true, SEMANTIC_CONTRACT);
  const run = (await next.pool.query('SELECT * FROM platform_parser_runs')).rows[0];
  assert.equal(run.id, runId); assert.equal(run.committed_seq, '3');
  assert.equal(run.parser_build_digest, SEMANTIC_CONTRACT);
  const facts = (await next.pool.query('SELECT body FROM platform_facts ORDER BY body->\'evidenceRefs\'->>\'inputSeq\'')).rows;
  assert.deepEqual(facts.map(row => row.body), inputs.map((input, index) => semanticFact(runId, String(index + 1), input)));
  assert.deepEqual((await next.pool.query('SELECT * FROM platform_outbox WHERE id=$1', [firstOutbox.id])).rows[0], firstOutbox);
  assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM platform_outbox')).rows[0].n, 2);
  await assert.rejects(store.renew(runId, { workerId: 'old-worker', fencingToken: lease.fencingToken, leaseSeconds: 60 }), { code: 'worker_lease_lost' });
  const retry = await next.acceptObservations('capture', principal, inputs);
  assert.deepEqual(retry.receipts, accepted.receipts.map(value => ({ ...value, status: 'duplicate' })));
  const before = await snapshot(next);
  const reopened = await open(true, SEMANTIC_CONTRACT);
  assert.deepEqual(await snapshot(reopened), before);
  assert.equal((await reopened.parserHealth()).pendingInputs, '0');
});

test('mixed controls and divergent historical facts remain intact and visibly require compatibility review', { skip: !enabled }, async t => {
  for (const mode of ['control', 'changed-fact']) await t.test(mode, async t => {
    const { store, open, principal, runId } = await fixture(t, { direct: false });
    await store.acceptObservations('capture', principal, [observation(1), observation(2)]);
    if (mode === 'control') await store.acceptObservation('capture', principal,
      { ...observation(3), kind: 'source_opened', payload: { sourceEpoch: 'raw-source', sourceKind: 'power-log',
        initialOffset: '0', firstFrameSeq: '1', initialCoverage: 'from_start' } });
    else {
      const lease = await store.claim({ workerId: 'worker', parserBuildDigest: store.parserBuildDigest,
        cardDataDigest: store.cardDataDigest, leaseSeconds: 60 });
      const changed = semanticFact(runId, '1', observation(1)); changed.payload.data = { changed: true };
      await store.commit(runId, { workerId: 'worker', fencingToken: lease.fencingToken, expectedInputSeq: '0',
        throughInputSeq: '1', checkpointState: {}, facts: [changed] });
    }
    const before = await snapshot(store);
    const next = await open(true, SEMANTIC_CONTRACT);
    assert.deepEqual(await snapshot(next), before);
    assert.equal((await next.parserHealth()).incompatibleRuns, 1);
    assert.equal((await next.pool.query('SELECT parser_build_digest FROM platform_parser_runs')).rows[0].parser_build_digest, 'fixture-worker');
  });
});

test('recovery spans bounded commit batches and can return to the explicit Worker contract without changing facts', { skip: !enabled }, async t => {
  const { store, open, principal, runId } = await fixture(t, { direct: false });
  const inputs = Array.from({ length: 257 }, (_, index) => {
    const value = observation(index + 1); value.payload.event.gameRound = 1; return value;
  });
  for (let at = 0; at < inputs.length; at += 64)
    await store.acceptObservations('capture', principal, inputs.slice(at, at + 64));
  const next = await open(true, SEMANTIC_CONTRACT);
  assert.deepEqual((await next.pool.query('SELECT through_seq FROM platform_parser_commits ORDER BY through_seq')).rows,
    [{ through_seq: '128' }, { through_seq: '256' }, { through_seq: '257' }]);
  const savedFacts = (await next.pool.query('SELECT body FROM platform_facts ORDER BY id')).rows;
  assert.equal(savedFacts.length, 257);
  const worker = await open(false, 'compat-worker', SEMANTIC_CONTRACT);
  assert.deepEqual((await worker.pool.query('SELECT body FROM platform_facts ORDER BY id')).rows, savedFacts);
  assert.equal((await worker.pool.query('SELECT id FROM platform_parser_runs')).rows[0].id, runId);
  const final = observation(258);
  await worker.acceptObservation('capture', principal, final);
  const lease = await worker.claim({ workerId: 'compat-worker', parserBuildDigest: worker.parserBuildDigest,
    cardDataDigest: worker.cardDataDigest, leaseSeconds: 60 });
  assert.equal(lease.checkpoint.inputSeq, '257');
  const body = { workerId: 'compat-worker', fencingToken: lease.fencingToken, expectedInputSeq: '257',
    throughInputSeq: '258', checkpointState: { recovery: 'full-input-journal' }, facts: [semanticFact(runId, '258', final)] };
  await worker.commit(runId, body); assert.equal((await worker.commit(runId, body)).duplicate, true);
  assert.equal((await worker.pool.query('SELECT count(*)::int AS n FROM platform_facts')).rows[0].n, 258);
  assert.equal((await worker.parserHealth()).pendingInputs, '0');
});

test('a competing interpretation never replays old effects under a new runId in direct mode', { skip: !enabled }, async t => {
  const { store, open, principal } = await fixture(t, { direct: false });
  await store.acceptObservation('capture', principal, observation(1));
  await store.pool.query(`INSERT INTO platform_parser_runs(id,capture_id,interpretation_id,parser_build_digest,card_data_digest)
    VALUES('competing','capture','second-interpretation',$1,$2)`,
    [SEMANTIC_INGEST_DIGESTS.parserBuildDigest, SEMANTIC_INGEST_DIGESTS.cardDataDigest]);
  const before = await snapshot(store);
  const next = await open(true, SEMANTIC_CONTRACT);
  assert.deepEqual(await snapshot(next), before);
  assert.equal((await next.parserHealth()).incompatibleRuns, 2);
});

test('HTTP option enables direct compact-event materialization while generic Worker mode remains available', { skip: !enabled }, async t => {
  const { store, principal, runId } = await fixture(t);
  // The constructor option is exercised independently from options.store so a
  // missing createPlatformApp passthrough cannot leave production in Worker mode.
  const app = await createPlatformApp({ connectionString: store.pool.options.connectionString,
    internalToken: secret, pairingSecret: secret, semanticIngest: true,
    parserBuildDigest: store.parserBuildDigest, cardDataDigest: store.cardDataDigest,
    bridge: async () => ({ valid: true }) });
  t.after(() => app.close());
  app.platformStore.device = async () => ({ ...principal, captureId: 'capture' });
  const input = observation(1);
  const event = input.payload.event;
  const response = await app.inject({ method: 'POST', url: '/collector/v1/captures/capture/events',
    headers: { authorization: 'Bearer zdev_fixture' }, payload: { v: 1, p: 'fixture/1',
      c: [[event.sessionId, event.sourceId, event.phase]],
      e: [[event.eventId, '1', 1, event.observedAt, '1', 1, 0, 5, { _round: 1 }]] } });
  assert.equal(response.statusCode, 201, response.body);
  const expected = semanticFact(runId, '1', { ...input, payload: { schemaVersion: 1, event: { ...event, logTime: null } } });
  assert.deepEqual((await store.pool.query('SELECT body FROM platform_facts')).rows[0].body, expected);
  assert.equal((await app.inject({ method: 'GET', url: '/healthz' })).json().parser.pendingInputs, '0');
});
