import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createOracleGate, OracleGateError, ORACLE_ACTIONS } from '../../lib/oracle-gate.mjs';

const SECRET = 'cap-secret-for-isolated-tests', HASH_SECRET = 'persistent-oracle-hash-secret-for-tests-123456789';
const okResponse = () => ({ ok: true, redirected: false, json: async () => ({ success: true }) });
function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let time = 1_800_000_000_000;
  const calls = [];
  let fetch = options.fetchImpl || (async (...args) => { calls.push(args); return okResponse(); });
  const config = { db, enabled: true, capOrigin: 'http://cap:3000', siteKey: 'test-site', secret: SECRET, hashingSecret: HASH_SECRET, now: () => time, ...options, fetchImpl: (...args) => fetch(...args) };
  const gate = createOracleGate(config);
  return { db, gate, calls, config, advance: ms => { time += ms; }, setFetch: value => { fetch = value; } };
}
function browser(gate, defaults = {}) {
  let cookie = '';
  const client = {
    request(overrides = {}) {
      return { method: 'POST', url: '/api/auth/register', socket: { remoteAddress: '203.0.113.17', encrypted: false, ...(defaults.socket || {}), ...(overrides.socket || {}) },
        ...(defaults.account ? { account: defaults.account } : {}), ...overrides,
        headers: { 'user-agent': 'Oracle unit browser', ...(cookie ? { cookie } : {}), ...(defaults.headers || {}), ...(overrides.headers || {}) } };
    },
    response(existing) {
      const headers = new Map(existing ? [['set-cookie', existing]] : []);
      return { headers, getHeader: key => headers.get(key.toLowerCase()), setHeader(key, value) {
        headers.set(key.toLowerCase(), value);
        if (key.toLowerCase() === 'set-cookie') {
          const oracle = (Array.isArray(value) ? value : [value]).find(value => value.startsWith('oracle_session='));
          if (oracle) cookie = oracle.split(';')[0];
        }
      } };
    },
    async protect(action, payload = {}, overrides = {}) {
      const request = client.request({ url: `/api/auth/${action}`, ...overrides }), response = client.response();
      const result = await gate.protect(request, response, { action, payload });
      return { result, request, response };
    },
    async challenge(action = 'register', payload = {}, overrides = {}) {
      const request = client.request({ url: `/api/auth/${action}`, ...overrides }), response = client.response();
      let caught;
      try { await gate.protect(request, response, { action, payload }); } catch (error) { caught = error; }
      assert.ok(caught instanceof OracleGateError);
      assert.equal(caught.status, 428);
      assert.equal(caught.code, 'ORACLE_REQUIRED');
      return { ...caught.oracle, request, response };
    },
    solve(challenge, token = `cap-token-${challenge.challengeId}`, choiceId, overrides = {}) {
      return gate.verify(client.request({ url: '/api/oracle-gate/verify', ...overrides }), { challengeId: challenge.challengeId, capToken: token, choiceId });
    },
    get cookie() { return cookie; }
  };
  return client;
}
const code = expected => error => error instanceof OracleGateError && error.code === expected;
const correctChoice = challenge => challenge.interaction.choices.find(choice => challenge.interaction.prompt.includes(`「${choice.label}」`)).id;
async function levelTwo(f, client, payload = { name: 'member' }) {
  const { request } = await client.challenge('login', payload);
  for (let count = 0; count < 6; count++) await f.gate.recordOutcome(request, { action: 'login', payload, success: false });
  return client.challenge('login', payload);
}

test('explicit disabled mode creates no tables; incomplete enabled mode fails startup', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const disabled = createOracleGate({ db, enabled: false });
  assert.deepEqual(await disabled.protect({}, {}, {}), { allowed: true, level: 0 });
  assert.deepEqual(disabled.statistics(), { enabled: false });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name LIKE 'oracle_gate_%'").get().n, 0);
  await assert.rejects(disabled.verify({}, {}), code('ORACLE_DISABLED'));
  for (const overrides of [{ db: null }, { siteKey: '' }, { secret: 'short' }, { hashingSecret: 'short' }, { hashingSecret: HASH_SECRET, secret: HASH_SECRET }, { capOrigin: 'https://user:pass@cap:3000/' }, { capOrigin: 'file:///tmp/cap' }, { capOrigin: 'http://cap:3000/path' }, { capOrigin: 'http://cap:3000/?url=http://evil' }, { enabled: 'false' }, { trustedProxy: ['0.0.0.0/0'] }]) {
    assert.throws(() => createOracleGate({ db, enabled: true, capOrigin: 'http://cap:3000', siteKey: 'test', secret: SECRET, hashingSecret: HASH_SECRET, ...overrides }));
  }
  assert.equal(createOracleGate({ db, enabled: true, capOrigin: 'https://cap.internal', siteKey: 'test', secret: SECRET, hashingSecret: HASH_SECRET }).enabled, true);
});

test('authenticated ordinary writes remain L0 without contacting Cap', async t => {
  const f = fixture(t), member = browser(f.gate, { account: { id: 'account-42' } });
  for (const action of ORACLE_ACTIONS.filter(action => !['register', 'login', 'recover'].includes(action))) {
    assert.equal((await member.protect(action, { example: true })).result.level, 0);
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.gate.statistics().activeChallenges, 0);
});

test('each login needs a fresh Cap pass bound to the exact one-time operation', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'member', password: 'secret' };
  const challenge = await client.challenge('login', payload);
  assert.equal(challenge.level, 1);
  assert.equal(challenge.interaction, undefined);
  assert.equal(f.calls.length, 0);
  const proof = await client.solve(challenge);
  assert.equal(proof.action, 'login');
  assert.equal(proof.level, 1);
  assert.equal(f.calls.length, 1);
  const withoutPass = await client.challenge('login', payload);
  assert.notEqual(withoutPass.challengeId, challenge.challengeId, 'a verified proof must be explicitly presented');
  for (const [action, body, overrides] of [
    ['recover', payload, {}], ['login', { ...payload, password: 'changed' }, {}],
    ['login', { ...payload, name: 'other-member' }, {}], ['login', payload, { method: 'PUT' }],
    ['login', payload, { url: '/api/auth/login?other=1' }]
  ]) {
    await assert.rejects(client.protect(action, body, { ...overrides, headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
  }
  assert.deepEqual((await client.protect('login', payload, { headers: { 'x-oracle-pass': proof.token } })).result, { allowed: true, level: 1 });
  await assert.rejects(client.protect('login', payload, { headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
  const next = await client.challenge('login', payload);
  assert.notEqual(next.challengeId, challenge.challengeId);
  const freshProof = await client.solve(next);
  assert.notEqual(freshProof.token, proof.token);
  assert.equal((await client.protect('login', payload, { headers: { 'x-oracle-pass': freshProof.token } })).result.level, 1);
  assert.equal(f.calls.length, 2);
});

test('failed or replayed Cap verification never authorizes login', async t => {
  const f = fixture(t, { fetchImpl: async () => ({ ok: true, json: async () => ({ success: false }) }) });
  const client = browser(f.gate), payload = { name: 'member', password: 'secret' }, challenge = await client.challenge('login', payload);
  await assert.rejects(client.solve(challenge, 'failed-login-cap'), code('ORACLE_INVALID_PROOF'));
  await assert.rejects(client.protect('login', payload, { headers: { 'x-oracle-pass': 'failed-login-cap' } }), code('ORACLE_INVALID_PASS'));
  const fresh = await client.challenge('login', payload);
  assert.notEqual(fresh.challengeId, challenge.challengeId);
  await assert.rejects(client.solve(fresh, 'failed-login-cap'), code('ORACLE_REPLAYED'));
  assert.equal(f.gate.statistics().activePasses, 0);
  f.setFetch(async () => okResponse());
  const proof = await client.solve(fresh, 'fresh-login-cap');
  assert.equal((await client.protect('login', payload, { headers: { 'x-oracle-pass': proof.token } })).result.allowed, true);
});

test('asset access is read-only and never allocates a session for missing, malformed or idle cookies', async t => {
  const f = fixture(t), client = browser(f.gate, { account: { id: 'member' } });
  let changes = f.db.prepare('SELECT total_changes() AS n').get().n;
  for (const cookie of ['', 'oracle_session=invalid', `oracle_session=${'a'.repeat(43)}`, `oracle_session=${'a'.repeat(43)}; oracle_session=${'b'.repeat(43)}`]) {
    assert.throws(() => f.gate.requireAssetAccess(client.request({ headers: { cookie } })), error => error.status === 401 && error.code === 'ORACLE_SESSION_REQUIRED');
  }
  assert.equal(f.db.prepare('SELECT total_changes() AS n').get().n, changes);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_sessions').get().n, 0);
  await client.protect('discussion.write');
  changes = f.db.prepare('SELECT total_changes() AS n').get().n;
  assert.throws(() => f.gate.requireAssetAccess(client.request()), error => error.status === 403 && error.code === 'ORACLE_CHALLENGE_REQUIRED');
  assert.equal(f.db.prepare('SELECT total_changes() AS n').get().n, changes);
});

test('asset access requires the current challenge subject including account, IP and user agent', async t => {
  const f = fixture(t), client = browser(f.gate, { account: { id: 'member' } }); await client.challenge();
  const changes = f.db.prepare('SELECT total_changes() AS n').get().n;
  assert.deepEqual(f.gate.requireAssetAccess(client.request()), { allowed: true });
  for (const overrides of [{ socket: { remoteAddress: '198.51.100.29' } }, { headers: { 'user-agent': 'different-browser' } }, { account: { id: 'different-account' } }, { account: undefined }]) {
    assert.throws(() => f.gate.requireAssetAccess(client.request(overrides)), code('ORACLE_CHALLENGE_REQUIRED'));
  }
  assert.equal(f.db.prepare('SELECT total_changes() AS n').get().n, changes);
  f.advance(120_000);
  assert.throws(() => f.gate.requireAssetAccess(client.request()), code('ORACLE_CHALLENGE_REQUIRED'));
  assert.equal(f.db.prepare('SELECT total_changes() AS n').get().n, changes, 'even expired reads do not run cleanup');
  f.advance(24 * 60 * 60_000);
  assert.throws(() => f.gate.requireAssetAccess(client.request()), code('ORACLE_SESSION_REQUIRED'));
});

test('assets remain accessible while verification is pending or verified, then close after pass use or expiry', async t => {
  let release;
  const f = fixture(t, { fetchImpl: async () => new Promise(resolve => { release = () => resolve(okResponse()); }) });
  const client = browser(f.gate), payload = { name: 'member' }, challenge = await client.challenge('register', payload);
  assert.deepEqual(f.gate.requireAssetAccess(client.request()), { allowed: true });
  const pending = client.solve(challenge);
  assert.deepEqual(f.gate.requireAssetAccess(client.request()), { allowed: true });
  release(); const proof = await pending;
  assert.deepEqual(f.gate.requireAssetAccess(client.request()), { allowed: true });
  await client.protect('register', payload, { headers: { 'x-oracle-pass': proof.token } });
  assert.throws(() => f.gate.requireAssetAccess(client.request()), code('ORACLE_CHALLENGE_REQUIRED'));
  f.setFetch(async () => okResponse());
  const fresh = await client.challenge('recover', payload); f.advance(119_999); await client.solve(fresh);
  f.advance(1);
  assert.deepEqual(f.gate.requireAssetAccess(client.request()), { allowed: true }, 'verified challenge follows its still-valid pass lifetime');
  f.advance(119_999);
  assert.throws(() => f.gate.requireAssetAccess(client.request()), code('ORACLE_CHALLENGE_REQUIRED'));
});

test('registration/login/recovery always require L1 and create strict, server-generated cookies', async t => {
  const f = fixture(t), client = browser(f.gate, { account: { id: 'member' } });
  const initial = client.request({ headers: { cookie: 'oracle_session=attacker-chosen' } }), response = client.response('other_cookie=kept; Path=/');
  await assert.rejects(f.gate.protect(initial, response, { action: 'register', payload: {} }), code('ORACLE_REQUIRED'));
  const cookies = response.getHeader('Set-Cookie');
  assert.equal(cookies.length, 2);
  assert.equal(cookies[0], 'other_cookie=kept; Path=/');
  assert.match(cookies[1], /^oracle_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=86400$/);
  for (const action of ['register', 'login', 'recover']) {
    const challenge = await client.challenge(action);
    assert.equal(challenge.level, 1);
    assert.equal(challenge.action, action);
    assert.equal(challenge.cap.apiEndpoint, '/api/oracle-gate/cap/');
    assert.equal(challenge.cap.widgetUrl, '/oracle-assets/widget.js');
    assert.equal(challenge.interaction, undefined);
  }
});

test('a challenge can be verified in the original request context after minting its cookie', async t => {
  const f = fixture(t), client = browser(f.gate), challenge = await client.challenge();
  const pass = await f.gate.verify(challenge.request, { challengeId: challenge.challengeId, capToken: 'original-request-token' });
  assert.match(pass.token, /^[A-Za-z0-9_-]{43}$/);
});

test('fixed Cap siteverify contract and canonical payload permit the exact one-time retry', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { password: 'do-not-store', name: 'test', nested: { z: 2, a: 1 } };
  const challenge = await client.challenge('register', payload), proof = await client.solve(challenge);
  assert.equal(f.calls.length, 1);
  const [url, options] = f.calls[0];
  assert.equal(url, 'http://cap:3000/test-site/siteverify');
  assert.equal(options.method, 'POST'); assert.equal(options.redirect, 'error');
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(options.body), { secret: SECRET, response: `cap-token-${challenge.challengeId}` });
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(Object.keys(proof).sort(), ['action', 'expiresAt', 'level', 'token']);
  const retry = await client.protect('register', { nested: { a: 1, z: 2 }, name: 'test', password: 'do-not-store' }, { headers: { 'X-Oracle-Pass': proof.token, 'x-unrelated-header': 'not bound' } });
  assert.deepEqual(retry.result, { allowed: true, level: 1 });
  await assert.rejects(client.protect('register', payload, { headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
});

test('pass binding rejects changed action, method, path, payload, browser, account, IP and user agent', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'test', password: 'secret', invite: 'invitation' };
  const challenge = await client.challenge('register', payload), proof = await client.solve(challenge);
  for (const [action, body, overrides] of [
    ['recover', payload, {}], ['register', { ...payload, invite: 'changed' }, {}], ['register', { ...payload, password: 'changed' }, {}],
    ['register', payload, { method: 'PUT' }], ['register', payload, { url: '/api/auth/register?other=1' }],
    ['register', payload, { account: { id: 'different-member' } }],
    ['register', payload, { socket: { remoteAddress: '203.0.113.99' } }],
    ['register', payload, { headers: { 'user-agent': 'different browser' } }]
  ]) {
    await assert.rejects(client.protect(action, body, { ...overrides, headers: { ...(overrides.headers || {}), 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
  }
  const other = browser(f.gate);
  await assert.rejects(other.protect('register', payload, { headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
  assert.equal((await client.protect('register', payload, { headers: { 'x-oracle-pass': proof.token } })).result.allowed, true);
});

test('parallel retries consume a pass atomically only once', async t => {
  const f = fixture(t), client = browser(f.gate), challenge = await client.challenge(), proof = await client.solve(challenge);
  const results = await Promise.allSettled([1, 2].map(() => client.protect('register', {}, { headers: { 'x-oracle-pass': proof.token } })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'ORACLE_INVALID_PASS');
  assert.equal(f.gate.statistics().activePasses, 0);
});

test('parallel verifications lock before awaiting Cap and issue at most one pass', async t => {
  let release, calls = 0;
  const f = fixture(t, { fetchImpl: async () => { calls++; return new Promise(resolve => { release = () => resolve(okResponse()); }); } });
  const client = browser(f.gate), challenge = await client.challenge();
  const first = client.solve(challenge, 'parallel-token');
  await assert.rejects(client.solve(challenge, 'another-token'), code('ORACLE_CHALLENGE_USED'));
  assert.equal(calls, 1);
  release(); const proof = await first;
  assert.ok(proof.token);
  await assert.rejects(client.solve(challenge, 'third-token'), code('ORACLE_CHALLENGE_USED'));
  assert.equal(f.gate.statistics().activePasses, 1);
});

test('one Cap token cannot verify concurrent distinct challenges', async t => {
  let release, calls = 0;
  const f = fixture(t, { fetchImpl: async () => { calls++; return new Promise(resolve => { release = () => resolve(okResponse()); }); } });
  const client = browser(f.gate), a = await client.challenge('register', { name: 'a' }), b = await client.challenge('register', { name: 'b' });
  const first = client.solve(a, 'replayed-cap-token');
  await assert.rejects(client.solve(b, 'replayed-cap-token'), code('ORACLE_REPLAYED'));
  release(); await first;
  assert.equal(calls, 1);
});

test('Cap service failure fails closed, unlocks its own challenge, and consumes the attempted token', async t => {
  const f = fixture(t, { fetchImpl: async () => { throw new Error('unavailable secret detail'); } }), client = browser(f.gate), challenge = await client.challenge();
  await assert.rejects(client.solve(challenge, 'failed-service-token'), error => error.status === 503 && error.code === 'ORACLE_UNAVAILABLE' && !error.message.includes('secret detail'));
  assert.equal(f.db.prepare('SELECT state,lock_id FROM oracle_gate_challenges').get().state, 'pending');
  assert.equal(f.db.prepare('SELECT state,lock_id FROM oracle_gate_challenges').get().lock_id, null);
  await assert.rejects(client.solve(challenge, 'failed-service-token'), code('ORACLE_REPLAYED'));
  f.setFetch(async () => okResponse());
  assert.ok((await client.solve(challenge, 'new-service-token')).token);
});

test('Cap timeout remains bounded even when fetch ignores cancellation', async t => {
  const f = fixture(t, { fetchImpl: async () => new Promise(() => {}), verifyTimeoutMs: 20 }), client = browser(f.gate), challenge = await client.challenge();
  const started = Date.now();
  await assert.rejects(client.solve(challenge), code('ORACLE_UNAVAILABLE'));
  assert.ok(Date.now() - started < 1000);
  assert.equal(f.gate.statistics().activePasses, 0);
});

test('only strict success true is accepted, and malformed/unavailable responses fail closed', async t => {
  const f = fixture(t), client = browser(f.gate);
  for (const success of [false, 'true', 1, null]) {
    f.setFetch(async () => ({ ok: true, json: async () => ({ success }) }));
    const challenge = await client.challenge('register', { variant: success });
    await assert.rejects(client.solve(challenge), code('ORACLE_INVALID_PROOF'));
  }
  for (const response of [{ ok: false, json: async () => ({ success: true }) }, { ok: true, redirected: true, json: async () => ({ success: true }) }, { ok: true, text: async () => 'not-json' }]) {
    f.setFetch(async () => response);
    const challenge = await client.challenge('recover', { response: String(response.redirected) + String(response.ok) });
    await assert.rejects(client.solve(challenge, `bad-response-${Math.random()}`), code('ORACLE_UNAVAILABLE'));
  }
  assert.equal(f.gate.statistics().activePasses, 0);
});

test('Cap response streams are bounded before JSON parsing', async t => {
  const f = fixture(t), client = browser(f.gate);
  f.setFetch(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
  assert.ok((await client.solve(await client.challenge('register', { size: 'small' }))).token);
  let stopped = false;
  f.setFetch(async () => ({ ok: true, body: (async function* () { try { for (let count = 0; count < 100; count++) yield Buffer.alloc(8192, 'x'); } finally { stopped = true; } })() }));
  await assert.rejects(client.solve(await client.challenge('register', { size: 'huge' })), code('ORACLE_UNAVAILABLE'));
  assert.equal(stopped, true);
});

test('expired challenges and passes cannot authorize a request', async t => {
  const f = fixture(t), client = browser(f.gate), expired = await client.challenge();
  f.advance(120_000);
  await assert.rejects(client.solve(expired), code('ORACLE_EXPIRED'));
  assert.equal(f.calls.length, 0);
  const challenge = await client.challenge('register', { retry: true }), proof = await client.solve(challenge);
  f.advance(120_000);
  await assert.rejects(client.protect('register', { retry: true }, { headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
});

test('a challenge expiring during siteverify cannot mint a pass', async t => {
  let release;
  const f = fixture(t, { fetchImpl: async () => new Promise(resolve => { release = () => resolve(okResponse()); }) }), client = browser(f.gate), challenge = await client.challenge();
  const pending = client.solve(challenge);
  f.advance(120_000); release();
  await assert.rejects(pending, code('ORACLE_EXPIRED'));
  assert.equal(f.gate.statistics().activePasses, 0);
});

test('failed authentication escalates L1→L2→L3 and cooldown expires to the L1 baseline', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'victim', password: 'wrong' };
  const { request, level } = await client.challenge('login', payload);
  assert.equal(level, 1);
  for (let count = 1; count <= 10; count++) {
    await f.gate.recordOutcome(request, { action: 'login', payload, success: false });
    if ([3, 6].includes(count)) assert.equal((await client.challenge('login', payload)).level, count === 3 ? 1 : 2);
  }
  await assert.rejects(client.protect('login', payload), error => error.status === 429 && error.code === 'ORACLE_COOLDOWN' && error.level === 3 && error.retryAfter === 600);
  f.advance(600_001);
  assert.equal((await client.challenge('login', payload)).level, 1);
});

test('L2 generates three distinct animal choices, retains its question, and requires both choice and Cap', async t => {
  const f = fixture(t), client = browser(f.gate), challenge = await levelTwo(f, client);
  assert.equal(challenge.level, 2); assert.equal(challenge.interaction.kind, 'animal-choice');
  assert.equal(challenge.interaction.choices.length, 3);
  assert.equal(new Set(challenge.interaction.choices.map(choice => choice.label)).size, 3);
  assert.equal(new Set(challenge.interaction.choices.map(choice => choice.id)).size, 3);
  for (const choice of challenge.interaction.choices) { assert.match(choice.id, /^[A-Za-z0-9_-]{43}$/); assert.ok(choice.emoji); }
  const same = await client.challenge('login', { name: 'member' });
  assert.equal(same.challengeId, challenge.challengeId); assert.deepEqual(same.interaction, challenge.interaction);
  assert.deepEqual(Object.keys(challenge.interaction).sort(), ['choices', 'kind', 'prompt']);
  assert.match(f.db.prepare('SELECT answer_hash FROM oracle_gate_challenges WHERE id=?').get(challenge.challengeId).answer_hash, /^[a-f0-9]{64}$/);
  await assert.rejects(client.solve(challenge, 'l2-token'), code('ORACLE_INTERACTION_REQUIRED'));
  await assert.rejects(f.gate.verify(client.request(), { challengeId: challenge.challengeId, capToken: 'l2-token', acknowledged: true }), code('ORACLE_INTERACTION_REQUIRED'));
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.gate.verify(client.request(), { challengeId: challenge.challengeId, choiceId: correctChoice(challenge) }), code('ORACLE_INVALID_CHALLENGE'));
  const proof = await client.solve(challenge, 'l2-token', correctChoice(challenge));
  assert.equal(proof.level, 2); assert.equal(f.calls.length, 1);
  assert.equal((await client.protect('login', { name: 'member' }, { headers: { 'x-oracle-pass': proof.token } })).result.level, 2);
  await assert.rejects(client.protect('login', { name: 'member' }, { headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
});

test('a wrong animal spends the only L2 attempt and resubmission generates fresh choice IDs', async t => {
  const f = fixture(t), client = browser(f.gate), challenge = await levelTwo(f, client);
  const wrong = challenge.interaction.choices.find(choice => choice.id !== correctChoice(challenge));
  await assert.rejects(client.solve(challenge, 'wrong-choice-cap', wrong.id), code('ORACLE_WRONG_CHOICE'));
  assert.equal(f.calls.length, 1); assert.equal(f.gate.statistics().activePasses, 0);
  assert.equal(f.db.prepare('SELECT state FROM oracle_gate_challenges WHERE id=?').get(challenge.challengeId).state, 'failed');
  await assert.rejects(client.solve(challenge, 'second-choice-cap', correctChoice(challenge)), code('ORACLE_CHALLENGE_USED'));
  assert.equal(f.calls.length, 1);
  const next = await client.challenge('login', { name: 'member' });
  assert.notEqual(next.challengeId, challenge.challengeId);
  assert.ok(next.interaction.choices.every(choice => !challenge.interaction.choices.some(old => old.id === choice.id)));
  assert.ok((await client.solve(next, 'fresh-choice-cap', correctChoice(next))).token);
});

test('parallel L2 clicks cannot change the first answer while Cap is pending', async t => {
  let release;
  const f = fixture(t, { fetchImpl: async () => new Promise(resolve => { release = () => resolve(okResponse()); }) });
  const client = browser(f.gate), challenge = await levelTwo(f, client), wrong = challenge.interaction.choices.find(choice => choice.id !== correctChoice(challenge));
  const first = client.solve(challenge, 'first-choice-cap', wrong.id);
  await assert.rejects(client.solve(challenge, 'second-choice-cap', correctChoice(challenge)), code('ORACLE_CHALLENGE_USED'));
  release(); await assert.rejects(first, code('ORACLE_WRONG_CHOICE'));
  assert.equal(f.gate.statistics().activePasses, 0);
});

test('L2 cannot reuse its opportunity after an invalid Cap response or service failure', async t => {
  for (const outage of [false, true]) {
    const f = fixture(t, { fetchImpl: async () => { if (outage) throw new Error('unavailable'); return { ok: true, json: async () => ({ success: false }) }; } });
    const client = browser(f.gate), challenge = await levelTwo(f, client);
    await assert.rejects(client.solve(challenge, 'failed-cap', correctChoice(challenge)), code(outage ? 'ORACLE_UNAVAILABLE' : 'ORACLE_INVALID_PROOF'));
    f.setFetch(async () => okResponse());
    await assert.rejects(client.solve(challenge, 'fresh-cap', correctChoice(challenge)), code('ORACLE_CHALLENGE_USED'));
    assert.equal(f.gate.statistics().activePasses, 0);
  }
});

test('a replayed Cap token also spends an L2 choice without checking another answer', async t => {
  const f = fixture(t), client = browser(f.gate);
  const first = await client.challenge('recover', { name: 'member' }); await client.solve(first, 'already-spent-cap');
  for (let index = 0; index < 6; index++) await f.gate.recordOutcome(first.request, { action: 'recover', payload: { name: 'member' }, success: false });
  const challenge = await client.challenge('login', { name: 'member' });
  await assert.rejects(client.solve(challenge, 'already-spent-cap', correctChoice(challenge)), code('ORACLE_REPLAYED'));
  await assert.rejects(client.solve(challenge, 'new-cap', correctChoice(challenge)), code('ORACLE_CHALLENGE_USED'));
  assert.equal(f.calls.length, 1);
});

test('existing databases migrate without accepting legacy acknowledgement-only L2 questions', async t => {
  const f = fixture(t), client = browser(f.gate), challenge = await levelTwo(f, client);
  f.db.exec('ALTER TABLE oracle_gate_challenges DROP COLUMN interaction_json; ALTER TABLE oracle_gate_challenges DROP COLUMN answer_hash');
  const restored = createOracleGate(f.config), sameBrowser = browser(restored, { headers: { cookie: client.cookie } });
  await assert.rejects(sameBrowser.solve(challenge, 'legacy-cap', correctChoice(challenge)), code('ORACLE_CHALLENGE_USED'));
  const fresh = await sameBrowser.challenge('login', { name: 'member' });
  assert.equal(fresh.interaction.kind, 'animal-choice');
  assert.notEqual(fresh.challengeId, challenge.challengeId);
});

test('a newly elevated risk cannot consume an older lower-level pass', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'member' };
  const challenge = await client.challenge('recover', payload), proof = await client.solve(challenge);
  for (let count = 0; count < 6; count++) await f.gate.recordOutcome(challenge.request, { action: 'recover', payload, success: false });
  await assert.rejects(client.protect('recover', payload, { headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_INVALID_PASS'));
});

test('a valid pass retry does not elevate its own request-burst risk at a threshold', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'member' };
  for (let index = 0; index < 7; index++) {
    const earlier = await client.challenge('login', payload), proof = await client.solve(earlier);
    assert.equal((await client.protect('login', payload, { headers: { 'x-oracle-pass': proof.token } })).result.level, 1);
  }
  const challenge = await client.challenge('login', payload);
  assert.equal(challenge.level, 1);
  const proof = await client.solve(challenge);
  // Other operations brought the browser to one request below the next level.
  const counters = f.db.prepare('SELECT counter_key FROM oracle_gate_counters WHERE count=8').all();
  assert.equal(counters.length, 2);
  for (const row of counters) f.db.prepare('UPDATE oracle_gate_counters SET count=15 WHERE counter_key=?').run(row.counter_key);
  assert.equal((await client.protect('login', payload, { headers: { 'x-oracle-pass': proof.token } })).result.level, 1);
  for (const row of counters) assert.equal(f.db.prepare('SELECT count FROM oracle_gate_counters WHERE counter_key=?').get(row.counter_key).count, 15);
  assert.equal((await client.challenge('login', payload)).level, 2);
});

test('new cooldown blocks an already verified pass before it can be consumed', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'member' };
  const challenge = await client.challenge('recover', payload), proof = await client.solve(challenge);
  for (let count = 0; count < 10; count++) await f.gate.recordOutcome(challenge.request, { action: 'recover', payload, success: false });
  await assert.rejects(client.protect('recover', payload, { headers: { 'x-oracle-pass': proof.token } }), code('ORACLE_COOLDOWN'));
  assert.equal(f.gate.statistics().activePasses, 1);
});

test('successful auth resets browser/target failures but preserves the L1 baseline and shared IP pressure', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'member' }, { request } = await client.challenge('login', payload);
  for (let count = 0; count < 8; count++) await f.gate.recordOutcome(request, { action: 'login', payload, success: false });
  assert.equal((await client.challenge('login', payload)).level, 2);
  const failureCounters = f.db.prepare('SELECT counter_key FROM oracle_gate_counters WHERE count=8').all();
  assert.equal(failureCounters.length, 3);
  // Authentication integration sets req.account before reporting its outcome.
  request.account = { id: 'newly-authenticated' };
  await f.gate.recordOutcome(request, { action: 'login', payload, success: true });
  assert.equal((await client.challenge('login', payload)).level, 1);
  const retained = failureCounters.map(({ counter_key }) => f.db.prepare('SELECT count FROM oracle_gate_counters WHERE counter_key=?').get(counter_key)).filter(Boolean);
  assert.deepEqual(retained.map(row => row.count), [8], 'the shared IP failure counter survives a successful login');
});

test('IP identity ignores spoofed forwarding unless the immediate peer is explicitly trusted', async t => {
  const f = fixture(t, { trustedProxy: ['127.0.0.1', '::1'] });
  const req = (remoteAddress, forwarded) => ({ socket: { remoteAddress }, headers: { 'x-forwarded-for': forwarded } });
  assert.equal(f.gate.clientIp(req('203.0.113.3', '198.51.100.9')), '203.0.113.3');
  assert.equal(f.gate.clientIp(req('::ffff:127.0.0.1', '198.51.100.9')), '198.51.100.9');
  for (const spoof of ['198.51.100.9, 198.51.100.10', 'garbage', ' 198.51.100.9', '198.51.100.9:80', '::1%eth0']) assert.equal(f.gate.clientIp(req('127.0.0.1', spoof)), '127.0.0.1');
  assert.equal(f.gate.clientIp(req('::1', '2001:0db8:0:0:0:0:0:1')), '2001:db8::1');
  assert.equal(f.gate.clientIp(req('invalid', '198.51.100.9')), null);
});

test('secure cookies trust TLS directly or an explicitly trusted single proxy protocol', async t => {
  const f = fixture(t, { trustedProxy: ['127.0.0.1'] });
  for (const [remoteAddress, encrypted, protocol, secure] of [['203.0.113.3', false, 'https', false], ['203.0.113.3', true, '', true], ['127.0.0.1', false, 'https', true], ['127.0.0.1', false, 'https,http', false]]) {
    const client = browser(f.gate, { socket: { remoteAddress, encrypted }, headers: { 'x-forwarded-proto': protocol } }), challenge = await client.challenge();
    assert.equal(challenge.response.getHeader('Set-Cookie').includes('; Secure'), secure);
  }
});

test('challenge and Cap proxy endpoint counters are bounded and persist across gate instances', async t => {
  const f = fixture(t), client = browser(f.gate);
  for (let count = 0; count < 12; count++) await client.challenge('register', { same: true });
  await assert.rejects(client.protect('register', { same: true }), code('ORACLE_RATE_LIMITED'));
  assert.equal(f.gate.statistics().activeChallenges, 1);
  const reloaded = createOracleGate(f.config);
  await assert.rejects(browser(reloaded, { headers: { cookie: client.cookie } }).protect('register', { same: true }), code('ORACLE_RATE_LIMITED'));
  const request = { socket: { remoteAddress: '192.0.2.25' }, headers: {} };
  for (let count = 0; count < 240; count++) f.gate.limitEndpoint(request, { kind: 'cap' });
  assert.throws(() => f.gate.limitEndpoint(request, { kind: 'cap' }), code('ORACLE_RATE_LIMITED'));
  f.advance(60_001);
  assert.doesNotThrow(() => reloaded.limitEndpoint(request, { kind: 'cap' }));
});

test('cookie-refusing login floods stop before allocating sessions or growing counters', async t => {
  const f = fixture(t), payload = { name: 'target', password: 'wrong' };
  for (let count = 0; count < 16; count++) await browser(f.gate).challenge('login', payload);
  const sessionCount = () => f.db.prepare('SELECT COUNT(*) AS count FROM oracle_gate_sessions').get().count;
  const counterCount = () => f.db.prepare('SELECT COUNT(*) AS count FROM oracle_gate_counters').get().count;
  const countersBefore = counterCount();
  assert.equal(sessionCount(), 16);
  for (let count = 0; count < 300; count++) {
    const request = browser(f.gate).request({ url: '/api/auth/login' }), response = browser(f.gate).response();
    await assert.rejects(f.gate.protect(request, response, { action: 'login', payload }), code('ORACLE_RATE_LIMITED'));
    assert.equal(response.getHeader('Set-Cookie'), undefined);
  }
  assert.equal(sessionCount(), 16);
  assert.equal(counterCount(), countersBefore);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM oracle_gate_session_admission').get().count, 1);
  assert.equal((await browser(f.gate, { socket: { remoteAddress: '198.51.100.29' } }).challenge('login', payload)).level, 1);
  assert.equal(sessionCount(), 17);
});

test('daily admission cap prevents slow cookie-refusing floods from filling the session pool', async t => {
  const f = fixture(t);
  for (let minute = 0; minute < 8; minute++) {
    for (let count = 0; count < 16; count++) await browser(f.gate).challenge('login', {});
    f.advance(60_001);
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM oracle_gate_sessions').get().count, 128);
  await assert.rejects(browser(f.gate).protect('login', {}), error => error.code === 'ORACLE_RATE_LIMITED' && error.retryAfter > 60);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM oracle_gate_sessions').get().count, 128);
  const restored = createOracleGate(f.config);
  await assert.rejects(browser(restored).protect('login', {}), code('ORACLE_RATE_LIMITED'));
  assert.equal((await browser(restored, { socket: { remoteAddress: '198.51.100.29' } }).challenge('login', {})).level, 1);
  f.advance(24 * 60 * 60_000);
  assert.equal((await browser(restored).challenge('login', {})).level, 1);
});

test('already cooled IPs cannot allocate a fresh session by dropping their cookie', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'target' }, { request } = await client.challenge('login', payload);
  for (let count = 0; count < 30; count++) await f.gate.recordOutcome(request, { action: 'login', payload, success: false });
  const rejected = client.request({ headers: { cookie: '' } }), response = client.response();
  await assert.rejects(f.gate.protect(rejected, response, { action: 'login', payload }), code('ORACLE_COOLDOWN'));
  assert.equal(response.getHeader('Set-Cookie'), undefined);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM oracle_gate_sessions').get().count, 1);
  assert.equal((await browser(f.gate, { socket: { remoteAddress: '198.51.100.29' } }).challenge('login', { name: 'other' })).level, 1);
});

test('over-limit IPs rotating user agents cannot allocate endpoint counters or exhaust business capacity', async t => {
  const f = fixture(t), request = { socket: { remoteAddress: '192.0.2.25' }, headers: {} };
  for (let count = 0; count < 1200; count++) {
    request.headers['user-agent'] = `first-ua-${count}`;
    f.gate.limitEndpoint(request, { kind: 'cap' });
  }
  const rowCount = () => f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_endpoint_rates').get().n;
  const before = rowCount();
  for (let count = 0; count < 1600; count++) {
    request.headers['user-agent'] = `denied-ua-${count}`;
    assert.throws(() => f.gate.limitEndpoint(request, { kind: 'cap' }), code('ORACLE_RATE_LIMITED'));
  }
  assert.equal(rowCount(), before);
  assert.equal(f.db.prepare('SELECT count FROM oracle_gate_endpoint_rates WHERE kind=? AND scope=?').get('cap', 'ip').count, 1201);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_counters').get().n, 0);
  const other = { socket: { remoteAddress: '198.51.100.29' }, headers: { 'user-agent': 'new valid browser' } };
  assert.doesNotThrow(() => f.gate.limitEndpoint(other, { kind: 'cap' }));
  assert.equal((await browser(f.gate, { socket: other.socket }).challenge('login', {})).level, 1);
});

test('endpoint counter schema bounds all IP and browser cardinalities independently of traffic volume', t => {
  const f = fixture(t), insert = f.db.prepare('INSERT INTO oracle_gate_endpoint_rates(kind,scope,bucket,count,expires_at) VALUES(?,?,?,?,?)');
  // Even a fully occupied namespace keeps all existing buckets usable, and
  // arbitrary remote addresses cannot consume the general counter pool.
  f.db.exec('BEGIN');
  for (const kind of ['challenge', 'verify', 'cap']) for (const scope of ['ip', 'browser']) for (let bucket = 0; bucket < 4096; bucket++) insert.run(kind, scope, bucket, 0, 1_800_000_060_000);
  f.db.exec('COMMIT');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_endpoint_rates').get().n, 3 * 2 * 4096);
  assert.throws(() => insert.run('cap', 'ip', 4096, 1, 1_800_000_060_000));
  assert.throws(() => insert.run('other', 'ip', 0, 1, 1_800_000_060_000));
  assert.throws(() => insert.run('cap', 'other', 0, 1, 1_800_000_060_000));
  for (let count = 0; count < 50; count++) f.gate.limitEndpoint({ socket: { remoteAddress: `198.51.100.${count + 1}` }, headers: { 'user-agent': `distinct-browser-${count}` } }, { kind: 'cap' });
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_endpoint_rates').get().n, 3 * 2 * 4096);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_counters').get().n, 0);
});

test('replay state and passes survive a gate recreation on the same SQLite store', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { example: 'persistent' }, challenge = await client.challenge('register', payload), proof = await client.solve(challenge, 'persistent-cap-token');
  const restored = createOracleGate(f.config), sameBrowser = browser(restored, { headers: { cookie: client.cookie } });
  const other = await sameBrowser.challenge('recover', {});
  await assert.rejects(sameBrowser.solve(other, 'persistent-cap-token'), code('ORACLE_REPLAYED'));
  assert.equal((await sameBrowser.protect('register', payload, { headers: { 'x-oracle-pass': proof.token } })).result.allowed, true);
});

test('SQLite rows and statistics contain no raw passwords, invites, IPs, names, user agents or tokens', async t => {
  const f = fixture(t), client = browser(f.gate), payload = { name: 'private-unique-name', password: 'private-unique-password', invite: 'private-unique-invite' };
  const challenge = await client.challenge('register', payload), proof = await client.solve(challenge, 'private-unique-cap-token');
  await f.gate.recordOutcome(challenge.request, { action: 'register', payload, success: false });
  const rows = f.db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'oracle_gate_%'").all().map(({ name }) => f.db.prepare(`SELECT * FROM ${name}`).all());
  const serialized = JSON.stringify({ rows, stats: f.gate.statistics() });
  for (const value of [...Object.values(payload), '203.0.113.17', 'Oracle unit browser', 'private-unique-cap-token', SECRET, HASH_SECRET, proof.token, client.cookie.split('=')[1]]) assert.ok(!serialized.includes(value), value);
  f.advance(24 * 60 * 60_000 + 120_001); f.gate.cleanup();
  for (const table of ['oracle_gate_sessions', 'oracle_gate_session_admission', 'oracle_gate_endpoint_rates', 'oracle_gate_challenges', 'oracle_gate_counters', 'oracle_gate_risk', 'oracle_gate_cap_replay', 'oracle_gate_events']) assert.equal(f.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
});

test('unsafe payloads and unknown actions are rejected without partial challenge writes', async t => {
  const f = fixture(t), client = browser(f.gate), cyclic = {}; cyclic.self = cyclic;
  for (const payload of [cyclic, { unsupported: 1n }, { missing: undefined }]) await assert.rejects(client.protect('register', payload), code('ORACLE_INVALID_PAYLOAD'));
  await assert.rejects(client.protect('register', { huge: 'x'.repeat(256 * 1024) }), error => error.status === 413);
  await assert.rejects(client.protect('made-up-action', {}), TypeError);
  assert.equal(f.gate.statistics().activeChallenges, 0);
});
