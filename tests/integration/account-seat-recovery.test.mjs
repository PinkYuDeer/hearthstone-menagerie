import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';

const NAME = 'VMABAW#5959';
const PASSWORD = 'Seat-Recovery-QA!2026';

async function fixture(t, names = ['vmabaw#5959']) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-seat-recovery-'));
  const dataFile = join(directory, 'rooms.json');
  const server = await createServer({ dataFile, mengConfig: null, presenceGraceMs: 3600000 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  async function request(path, { cookie, token, body } = {}) {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json(), cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const user = await request('/api/auth/register', { body: { name: NAME, password: PASSWORD, inviteCode: invite.code } });
  assert.equal(user.status, 201);
  const session = await request('/api/session', { cookie: user.cookie, body: { role: 'player' } });
  assert.equal(session.status, 201);
  const engine = server.tournamentEngine;
  const judge = engine.createSession({ name: '恢复裁判#1234', role: 'judge' });
  const roomId = engine.createRoom(judge.token, { title: '旧席位大小写恢复', settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: room().revision });
  const actors = [];
  for (let index = 0; index < 8; index++) {
    if (names[index]) act(judge, 'set_seat', { seat: index + 1, name: names[index] });
    else {
      const actor = engine.createSession({ name: `恢复选手${index + 1}#1234`, role: 'player' });
      actors[index] = actor;
      act(actor, 'join', { seat: index + 1 });
    }
  }
  const sourceIndex = names.length;
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(room().players.map((player, index) => [player.id, index === sourceIndex ? 16 : [2, 3, 4, 5, 6, 11, 20, 21][index]]));
  const armor = Object.fromEntries(room().players.map((player, index) => [player.id, index < names.length ? 12 : 0]));
  act(actors[sourceIndex], 'request_skill', { payload: { armorBased: true, initialArmorByPlayer: armor } });
  const requestId = room().current.skills.at(-1).id;
  act(judge, 'acknowledge_skill', { requestId });
  const headers = { cookie: user.cookie, token: session.data.token };
  const path = `/api/rooms/${roomId}`;
  const read = () => request(path, headers);
  const rejoin = revision => request(`${path}/actions`, { ...headers, body: { type: 'rejoin', revision: revision ?? room().revision } });
  const skill = data => data.room.current.skills.find(value => value.id === requestId);
  return { server, origin, dataFile, request, user, session, room, roomId, path, headers, read, rejoin, skill, requestId };
}

test('authenticated rejoin repairs one unbound ASCII-case legacy seat and restores its notification over HTTP and SSE', async t => {
  const h = await fixture(t);
  const originalId = h.room().players[0].id;
  assert.equal(h.skill((await h.read()).data).collaboration, undefined, 'reads never authorize by matching a name');
  const result = await h.rejoin();
  assert.equal(result.status, 200);
  assert.equal(result.data.room.players[0].id, originalId);
  assert.equal(result.data.room.players[0].name, NAME);
  assert.equal(h.room().players[0].sessionToken, h.session.data.token);
  assert.deepEqual(h.skill(result.data).collaboration.playerIds, [originalId]);

  const events = await fetch(h.origin + `${h.path}/events?token=${encodeURIComponent(h.session.data.token)}`, { headers: { Cookie: h.user.cookie } });
  assert.equal(events.status, 200);
  const reader = events.body.getReader();
  try {
    let text = '';
    while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
    const data = JSON.parse(text.match(/^data: (.+)$/m)[1]);
    assert.deepEqual(h.skill(data).collaboration.playerIds, [originalId]);
  } finally { await reader.cancel(); }

  const receipt = await h.request(`${h.path}/actions`, { ...h.headers, body: { type: 'acknowledge_skill_collaboration', requestId: h.requestId, revision: h.room().revision } });
  assert.equal(receipt.status, 200);
  assert.deepEqual(h.skill(receipt.data).collaboration.acknowledgedPlayerIds, [originalId]);
  const db = new DatabaseSync(`${h.dataFile}.sqlite`, { readOnly: true });
  try {
    const saved = JSON.parse(db.prepare('SELECT state FROM rooms WHERE id = ?').get(h.roomId).state);
    assert.equal(saved.players[0].name, NAME);
    assert.equal(saved.players[0].sessionToken, h.session.data.token);
  } finally { db.close(); }
});

test('a seat associated with another case-variant account cannot be claimed', async t => {
  const h = await fixture(t);
  const issued = await h.request('/api/account/invites', { cookie: h.user.cookie, body: {} });
  const alternate = await h.request('/api/auth/register', { body: { name: 'vmabaw#5959', password: PASSWORD, inviteCode: issued.data.invite.code } });
  assert.equal(alternate.status, 201);
  const result = await h.rejoin();
  assert.equal(result.status, 200);
  assert.equal(h.room().players[0].name, 'vmabaw#5959');
  assert.equal(h.room().players[0].sessionToken, null);
  assert.equal(h.skill(result.data).collaboration, undefined);
});

test('any other registered ASCII-case variant prevents recovery of a third spelling', async t => {
  const h = await fixture(t);
  const issued = await h.request('/api/account/invites', { cookie: h.user.cookie, body: {} });
  const alternate = await h.request('/api/auth/register', { body: { name: 'vMabAw#5959', password: PASSWORD, inviteCode: issued.data.invite.code } });
  assert.equal(alternate.status, 201);
  const result = await h.rejoin();
  assert.equal(result.status, 200);
  assert.equal(h.room().players[0].name, 'vmabaw#5959');
  assert.equal(h.skill(result.data).collaboration, undefined);
});

test('multiple matching legacy seats stay ambiguous and unclaimed', async t => {
  const h = await fixture(t, ['vmabaw#5959', 'VmAbAw#5959']);
  const result = await h.rejoin();
  assert.equal(result.status, 200);
  assert.deepEqual(h.room().players.slice(0, 2).map(player => player.name), ['vmabaw#5959', 'VmAbAw#5959']);
  assert.ok(h.room().players.slice(0, 2).every(player => player.sessionToken === null));
  assert.equal(h.skill(result.data).collaboration, undefined);
});

test('exact-name rejoin retains priority over differently cased seats', async t => {
  const h = await fixture(t, [NAME, 'vmabaw#5959']);
  const exactId = h.room().players[0].id;
  const result = await h.rejoin();
  assert.equal(result.status, 200);
  assert.equal(h.room().players[0].sessionToken, h.session.data.token);
  assert.equal(h.room().players[1].name, 'vmabaw#5959');
  assert.equal(h.room().players[1].sessionToken, null);
  assert.deepEqual(h.skill(result.data).collaboration.playerIds, [exactId]);
});

test('recovery never restores a kicked or departed seat', async t => {
  const h = await fixture(t);
  for (const membership of ['kicked', 'left']) {
    h.room().players[0].membership = membership;
    h.room().players[0].seat = null;
    const result = await h.rejoin();
    assert.equal(result.status, 200);
    assert.equal(h.room().players[0].name, 'vmabaw#5959');
    assert.equal(h.room().players[0].membership, membership);
    assert.equal(h.room().players[0].sessionToken, null);
    assert.equal(h.skill(result.data).collaboration, undefined);
  }
});

test('a stale rejoin rolls back the name correction together with the room transaction', async t => {
  const h = await fixture(t);
  const before = structuredClone(h.room());
  const failed = await h.rejoin(before.revision - 1);
  assert.equal(failed.status, 409);
  assert.deepEqual(h.room(), before);
  assert.equal(h.skill((await h.read()).data).collaboration, undefined);
  assert.equal((await h.rejoin()).status, 200);
  assert.equal(h.room().players[0].name, NAME);
});
