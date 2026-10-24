import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeAccountAuthority } from '../../lib/native-account-authority.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';

test('native account relay authenticates with the website cookie and never sends a password to account verification', async () => {
  const account = { id: 'real-account', name: '真实玩家#1234' }, proof = 'x'.repeat(43), calls = [];
  const authority = createNativeAccountAuthority('https://website.example', { fetch: async (url, options) => {
    calls.push({ path: url.pathname, options });
    return new Response(JSON.stringify({ account: { ...account, privateField: 'not-returned' } }), {
      status: 200, headers: url.pathname.endsWith('/login') ? { 'set-cookie': `zoo_account=${proof}; Path=/; HttpOnly; Max-Age=2592000; SameSite=Lax` } : {},
    });
  } });
  const login = await authority.login({ name: account.name, password: 'website-password' });
  assert.deepEqual(login.account, account); assert.equal(login.token, proof);
  assert.equal(JSON.parse(calls[0].options.body).password, 'website-password');
  assert.deepEqual(await authority.authenticate(proof), account);
  assert.equal(calls[1].options.headers.cookie, 'zoo_account=' + proof);
  assert.equal(calls[1].options.body, undefined);
  assert.equal(await authority.authenticate('malformed; cookie=anything'), null); assert.equal(calls.length, 2);
  await authority.logout(proof); assert.equal(calls[2].path, '/api/auth/logout');
  assert.equal(calls[2].options.body, '{}');
});

test('native relay rejects redirects, bad credentials and missing account service honestly', async () => {
  const offline = createNativeAccountAuthority('https://website.example', { fetch: async () => { throw new Error('request with secret details'); } });
  await assert.rejects(offline.login({ name: 'a', password: 'private-password' }), error => error.code === 'account_authority_unavailable' && !error.message.includes('private-password'));
  await assert.rejects(offline.authenticate('x'.repeat(43)), { code: 'account_authority_unavailable' });
  const invalid = createNativeAccountAuthority('https://website.example', { fetch: async () => new Response('private-password', { status: 401 }) });
  await assert.rejects(invalid.login({ name: 'a', password: 'private-password' }), { code: 'account_login_invalid' });
  assert.equal(await invalid.authenticate('x'.repeat(43)), null);
  const limited = createNativeAccountAuthority('https://website.example', { fetch: async () => new Response('{}', { status: 429 }) });
  await assert.rejects(limited.login({ name: 'a', password: 'p' }), { statusCode: 429 });
  assert.throws(() => createNativeAccountAuthority('https://name:password@website.example'), /Invalid/);
  assert.throws(() => createNativeAccountAuthority('http://website.example'), /Invalid/);
});

test('bridge native authority uses real external identity, leaves local pairing proof isolated, and resolves membership on the server', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const engine = new TournamentEngine(), account = { id: 'real-account', name: '真实玩家#1234' };
  const judge = engine.createSession({ name: '裁判#1000', role: 'judge' }), player = engine.createSession({ name: account.name, role: 'player' });
  let room = engine.createRoom(judge.token, { title: 'Native bridge test' });
  room = engine.action(room.id, player.token, { type: 'join', seat: 1, revision: room.revision });
  let valid = true;
  const secret = 'bridge-native-secret-'.repeat(2), proof = 'external-proof';
  const bridge = createPlatformBridge({ engine, accounts: { authenticate: () => null }, db, secret,
    nativeAccountAuthority: { async login(body) { assert.deepEqual(body, { name: account.name, password: 'website-password' }); return { account, token: proof, expiresAt: '2030-01-01T00:00:00Z' }; }, async authenticate(token) { return valid && token === proof ? account : null; } },
    transaction: () => {}, broadcast: () => {}, json: (response, status, payload) => Object.assign(response, { status, payload }), bodyJson: async request => request.body,
  });
  const call = async (action, body) => { const response = {}; await bridge({ method: 'POST', headers: { 'x-platform-internal-token': secret }, body }, response, new URL('http://local/internal/platform/v1/' + action)); return response; };
  const login = (await call('native-login', { name: account.name, password: 'website-password', accountId: 'forged' })).payload;
  assert.equal(login.accountId, account.id); assert.equal(login.nativeAccount, true); assert.equal(login.password, undefined);
  const identity = { accountProof: proof, accountId: account.id, nativeAccount: true };
  assert.deepEqual((await call('native-update-access', identity)).payload, { valid: true, accountId: account.id });
  await assert.rejects(call('native-update-access', { ...identity, nativeAccount: false }), { code: 'account_authorization_revoked' });
  const ready = (await call('native-handshake', { ...identity, roomId: 'forged-room' })).payload;
  assert.equal(ready.status, 'ready'); assert.equal(ready.roomId, room.id);
  await assert.rejects(call('validate', { ...identity, nativeAccount: false, roomId: room.id }), { code: 'account_authorization_revoked' });
  await assert.rejects(call('native-handshake', { ...identity, accountId: 'forged-account' }), { code: 'account_authorization_revoked' });
  let second = engine.createRoom(judge.token, { title: 'Ambiguous membership' });
  second = engine.action(second.id, player.token, { type: 'join', seat: 1, revision: second.revision });
  assert.equal((await call('native-handshake', identity)).payload.status, 'ambiguous_room');
  engine.rooms[room.id].liveTest = { retired: true }; engine.rooms[second.id].liveTest = { retired: true };
  assert.equal((await call('native-handshake', identity)).payload.status, 'waiting_room');
  valid = false;
  await assert.rejects(call('native-update-access', identity), { code: 'account_authorization_revoked' });
  await assert.rejects(call('native-handshake', identity), { code: 'account_authorization_revoked' });
});
