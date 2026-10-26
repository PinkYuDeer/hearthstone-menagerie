import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deliverRoomFacts } from '../../services/platform/room-consumer.ts';

const options = { legacyOrigin: 'http://authority.invalid', internalToken: 'isolated-test-internal-token' };
const fact = (id, sequence, inputSeq = '1', sessionId = 'saved-game') => ({ factId: id, kind: 'round_changed',
  payload: { sequence, sessionId, kind: 'round_changed', data: {} }, evidenceRefs: { inputSeq } });
function fixture(overrides = {}) {
  const state = { locked: true, row: { id: 'delivery-1', body: { captureId: 'capture', runId: 'run', factIds: ['a', 'b'] } },
    principal: { room_id: 'room', device_room_id: 'room', account_id: 'trusted-account', player_id: 'trusted-seat',
      game_session_id: 'saved-game', run_capture_id: 'capture', revoked_at: null },
    facts: [fact('b', 2), fact('a', 1)], acknowledged: [], retries: new Map(), now: 0,
    queries: [], sent: [], commitFailure: false, ...overrides };
  const store = { async tx(operation) {
    const pending = [], retries = new Map([...state.retries].map(([id, retry]) => [id, { ...retry }]));
    const db = { async query(sql, params = []) {
      state.queries.push({ sql, params });
      if (sql.includes('pg_try_advisory_xact_lock')) return { rows: [{ locked: state.locked }] };
      if (sql.includes('FROM platform_outbox')) {
        const eligible = state.row && !state.acknowledged.includes(state.row.id)
          && (!retries.has(state.row.id) || retries.get(state.row.id).nextAttemptAt <= state.now);
        return { rows: eligible ? [state.row] : [] };
      }
      if (sql.includes('FROM platform_captures')) {
        assert.deepEqual(params, ['capture', 'run']);
        return { rows: state.principal ? [state.principal] : [] };
      }
      if (sql.startsWith('SELECT body FROM platform_facts')) return { rows: state.facts.map(body => ({ body })) };
      if (sql.startsWith('INSERT INTO platform_live_test_deliveries')) { pending.push(params[0]); return { rows: [] }; }
      if (sql.startsWith('INSERT INTO platform_room_delivery_retries')) {
        const attempts = (retries.get(params[0])?.attempts ?? 0) + 1;
        retries.set(params[0], { attempts, nextAttemptAt: state.now + Math.min(300000, 5000 * 2 ** (attempts - 1)),
          lastStatus: params[1], lastCode: params[2] }); return { rows: [] };
      }
      if (sql.startsWith('DELETE FROM platform_room_delivery_retries')) { retries.delete(params[0]); return { rows: [] }; }
      throw new Error('Unexpected query: ' + sql);
    } };
    const result = await operation(db);
    if (state.commitFailure) throw new Error('PG commit failed');
    state.acknowledged.push(...pending); state.retries = retries; return result;
  } };
  const fetchImpl = async (url, init) => { state.sent.push({ url: String(url), ...init }); return new Response('{}', { status: 200 }); };
  return { state, store, deliver: (extra = {}) => deliverRoomFacts(store, { ...options, fetchImpl, ...extra }) };
}

test('room consumer derives every identity from capture/device authority and posts the saved semantic game', async () => {
  const { state, deliver } = fixture();
  state.row.body.accountId = 'forged-account'; state.row.body.playerId = 'forged-seat'; state.row.body.roomId = 'forged-room';
  state.row.body.gameSessionId = 'forged-game';
  assert.equal(await deliver(), true);
  const request = state.sent[0], body = JSON.parse(request.body);
  assert.equal(request.url, 'http://authority.invalid/internal/platform/v1/room-facts');
  assert.equal(request.headers['x-platform-internal-token'], options.internalToken);
  assert.equal(request.method, 'POST'); assert.ok(request.signal instanceof AbortSignal);
  assert.equal(body.accountId, 'trusted-account'); assert.equal(body.playerId, 'trusted-seat'); assert.equal(body.roomId, 'room');
  assert.equal(body.gameSessionId, 'saved-game'); assert.deepEqual(body.facts.map(item => item.factId), ['a', 'b']);
  assert.deepEqual(state.acknowledged, ['delivery-1']);
  assert.ok(state.queries.find(query => query.sql.includes('d.account_id') && query.sql.includes('c.game_session_id')));
  assert.ok(state.queries.find(query => query.sql.includes('JOIN platform_parser_runs')));
});

test('lock contention and an empty outbox return without fetching or acknowledging', async () => {
  for (const overrides of [{ locked: false }, { row: null }]) {
    const { state, deliver } = fixture(overrides);
    assert.equal(await deliver(), false); assert.deepEqual(state.sent, []); assert.deepEqual(state.acknowledged, []);
  }
});

test('revoked collectors and empty fact commits are acknowledged without room effects', async () => {
  for (const change of ['revoked', 'empty']) {
    const { state, deliver } = fixture();
    if (change === 'revoked') state.principal.revoked_at = '2026-10-20T01:00:00Z';
    else state.row.body.factIds = [];
    assert.equal(await deliver(), true); assert.deepEqual(state.sent, []); assert.deepEqual(state.acknowledged, ['delivery-1']);
    assert.equal(state.queries.some(query => query.sql.startsWith('SELECT body FROM platform_facts')), false);
  }
});

test('authority rejections and network failures commit backoff without acknowledging or blocking the scheduler', async () => {
  for (const [fetchImpl, status, code] of [
    [async () => new Response(JSON.stringify({ code: 'active_player_membership_required', error: 'private detail' }), { status: 403 }),
      403, 'active_player_membership_required'],
    [async () => { throw new Error('connection interrupted with private detail'); }, null, 'room_authority_unavailable']]) {
    const { state, deliver } = fixture();
    assert.equal(await deliver({ fetchImpl }), true);
    assert.deepEqual(state.acknowledged, []);
    assert.deepEqual(state.retries.get('delivery-1'), { attempts: 1, nextAttemptAt: 5000, lastStatus: status, lastCode: code });
    assert.equal(await deliver(), false);
    state.now = 5000;
    assert.equal(await deliver(), true); assert.deepEqual(state.acknowledged, ['delivery-1']);
    assert.equal(state.retries.size, 0);
  }
});

test('backoff doubles to a bounded delay, records only machine codes and rolls back on PG commit failure', async () => {
  const { state, deliver } = fixture({ commitFailure: true });
  const rejected = { fetchImpl: async () => new Response('private response text', { status: 503 }) };
  await assert.rejects(deliver(rejected), /PG commit failed/);
  assert.equal(state.retries.size, 0); assert.deepEqual(state.acknowledged, []);
  state.commitFailure = false;
  for (let attempt = 1; attempt <= 9; attempt++) {
    assert.equal(await deliver(rejected), true);
    const retry = state.retries.get('delivery-1');
    assert.equal(retry.attempts, attempt);
    assert.equal(retry.nextAttemptAt - state.now, Math.min(300000, 5000 * 2 ** (attempt - 1)));
    assert.equal(retry.lastCode, 'room_authority_rejected'); assert.equal(retry.lastStatus, 503);
    state.now = retry.nextAttemptAt;
  }
});

test('malformed, oversized and unreadable authority errors keep a bounded fallback code', async () => {
  const errors = [JSON.stringify({ code: 'unsafe code with private detail' }), JSON.stringify({ code: 'x'.repeat(81) }),
    JSON.stringify({ code: 'UnknownPrivateName' }), JSON.stringify({ error: { code: 'zsession_PrivateBearer' } }),
    JSON.stringify({ code: 'looks_valid', detail: 'x'.repeat(4096) }), 'not json'];
  for (const body of errors) {
    const { state, deliver } = fixture();
    assert.equal(await deliver({ fetchImpl: async () => new Response(body, { status: 403 }) }), true);
    assert.equal(state.retries.get('delivery-1').lastCode, 'room_authority_rejected');
    assert.deepEqual(state.acknowledged, []);
  }
  const { state, deliver } = fixture();
  const unreadable = new ReadableStream({ start(controller) { controller.error(new Error('private stream failure')); } });
  assert.equal(await deliver({ fetchImpl: async () => new Response(unreadable, { status: 503 }) }), true);
  assert.equal(state.retries.get('delivery-1').lastCode, 'room_authority_rejected');
});

test('website error messages and structured authority errors record their safe machine codes', async () => {
  for (const body of [{ error: 'active_player_membership_required' }, { error: { code: 'formal_handshake_required' } }]) {
    const { state, deliver } = fixture();
    assert.equal(await deliver({ fetchImpl: async () => new Response(JSON.stringify(body), { status: 403 }) }), true);
    assert.equal(state.retries.get('delivery-1').lastCode, typeof body.error === 'string' ? body.error : body.error.code);
    assert.deepEqual(state.acknowledged, []);
  }
});

test('a PG commit failure after acceptance retries an identical envelope despite changed presence', async () => {
  const { state, deliver } = fixture({ commitFailure: true });
  await assert.rejects(deliver(), /PG commit failed/);
  assert.equal(state.sent.length, 1); assert.deepEqual(state.acknowledged, []);
  state.commitFailure = false; state.principal.game_session_id = 'restored-current-game';
  assert.equal(await deliver(), true);
  assert.equal(state.sent[1].body, state.sent[0].body);
  assert.deepEqual(state.acknowledged, ['delivery-1']);
  assert.equal(await deliver(), false); assert.equal(state.sent.length, 2);
});

test('missing capture/run authority or missing committed facts persist retry without acknowledging data loss', async () => {
  const cases = [state => { state.principal = null; },
    state => { state.principal.device_room_id = 'foreign-room'; },
    state => { state.principal.run_capture_id = 'foreign-capture'; },
    state => { state.principal.account_id = null; },
    state => { state.facts = state.facts.slice(0, 1); }];
  for (const mutate of cases) {
    const { state, deliver } = fixture(); mutate(state);
    assert.equal(await deliver(), true);
    assert.ok(['room_capture_authority_mismatch', 'committed_room_facts_missing'].includes(state.retries.get('delivery-1').lastCode));
    assert.deepEqual(state.acknowledged, []); assert.deepEqual(state.sent, []);
  }
});

test('large input sequence numbers sort exactly and tie order is deterministic', async () => {
  const { state, deliver } = fixture();
  state.row.body.factIds = ['a', 'b', 'c'];
  state.facts = [fact('c', 1, '9007199254740995'), fact('b', 2, '9007199254740993'), fact('a', 1, '9007199254740993')];
  await deliver(); assert.deepEqual(JSON.parse(state.sent[0].body).facts.map(item => item.factId), ['a', 'b', 'c']);
});

test('malformed committed evidence order defers the capture without escaping the scheduler', async () => {
  const { state, deliver } = fixture();
  state.facts[0].evidenceRefs.inputSeq = 'not-a-decimal';
  assert.equal(await deliver(), true);
  assert.equal(state.retries.get('delivery-1').lastCode, 'invalid_committed_room_fact_order');
  assert.deepEqual(state.acknowledged, []); assert.deepEqual(state.sent, []);
});

test('capture game session is a compatible fallback for older semantic envelopes', async () => {
  const { state, deliver } = fixture();
  state.facts.forEach(fact => { delete fact.payload.sessionId; });
  await deliver(); assert.equal(JSON.parse(state.sent[0].body).gameSessionId, 'saved-game');
});

test('outbox shape failures remain pending instead of producing forged or incomplete deliveries', async () => {
  for (const mutate of [state => { delete state.row.body.captureId; }, state => { state.row.body.factIds = ['a', null]; }]) {
    const { state, deliver } = fixture(); mutate(state);
    assert.equal(await deliver(), true);
    assert.equal(state.retries.get('delivery-1').lastCode, 'invalid_room_fact_outbox');
    assert.deepEqual(state.acknowledged, []); assert.deepEqual(state.sent, []);
  }
});

test('the installed schema contains the authority and presence columns used by room delivery', async () => {
  const schema = await readFile(new URL('../../services/ingest/platform-schema.sql', import.meta.url), 'utf8');
  assert.match(schema, /account_id text NOT NULL/);
  assert.match(schema, /ALTER TABLE platform_captures ADD COLUMN IF NOT EXISTS game_session_id text/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS platform_live_test_deliveries/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS platform_room_delivery_retries/);
});
