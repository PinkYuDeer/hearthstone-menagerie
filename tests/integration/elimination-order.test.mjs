import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';

function setup() {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '出局裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `出局选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '出局顺序独立测试', plannedRounds: 3 });
  for (const [index, actor] of actors.entries()) room = engine.action(room.id, actor.token, { type: 'join', seat: index + 1, revision: room.revision });
  engine.getPrivateRoom(room.id).phase = 'playing';
  const id = room.id, ids = room.players.map(player => player.id);
  const action = (type, payload = {}, actor = judge) => engine.action(id, actor.token, { type, revision: engine.getRoom(id).revision, ...payload });
  const record = playerId => action('record_elimination', { playerId });
  const current = () => engine.getRoom(id).current;
  return { engine, judge, actors, id, ids, action, record, current };
}

function unchanged(h, operation, status = 409) {
  const before = h.engine.serialize();
  assert.throws(operation, error => error.status === status);
  assert.deepEqual(h.engine.serialize(), before, 'a rejected operation is atomic');
}

test('seven atomic eliminations fill eighth through second and infer the sole winner immediately', () => {
  const h = setup();
  for (let index = 0; index < 7; index++) {
    const room = h.record(h.ids[index]);
    assert.equal(room.current.rankings[7 - index], h.ids[index]);
    if (index < 6) assert.equal(room.current.rankings[0], null);
  }
  assert.deepEqual(h.current().rankings, [h.ids[7], ...h.ids.slice(0, 7).reverse()]);
  assert.equal(h.current().autoWinnerId, h.ids[7]);
  assert.deepEqual(h.current().eliminationRounds, {}, 'the shortcut never invents game-round timing');
  unchanged(h, () => h.record(h.ids[7]));
  unchanged(h, () => h.record(h.ids[0]));
});

test('a manual first place remains intact when filling or undoing the other placements', () => {
  const h = setup();
  h.action('rank', { rank: 1, playerId: h.ids[7] });
  h.ids.slice(0, 7).forEach(h.record);
  assert.equal(h.current().autoWinnerId, null);
  h.action('undo_elimination', { playerId: h.ids[2] });
  assert.equal(h.current().rankings[0], h.ids[7]);
  assert.equal(h.current().rankings[1], null);
  unchanged(h, () => h.action('undo_elimination', { playerId: h.ids[7] }));
});

test('undo reopens an inferred first place and compresses later exits without changing their order', () => {
  const h = setup();
  h.ids.slice(0, 7).forEach(h.record);
  h.action('undo_elimination', { playerId: h.ids[1] });
  assert.deepEqual(h.current().rankings, [null, null, h.ids[6], h.ids[5], h.ids[4], h.ids[3], h.ids[2], h.ids[0]]);
  assert.equal(h.current().autoWinnerId, null);
  h.record(h.ids[1]);
  assert.equal(h.current().rankings[1], h.ids[1]);
  assert.equal(h.current().rankings[0], h.ids[7]);
  assert.equal(h.current().autoWinnerId, h.ids[7]);
});

test('undo removes only that explicit elimination round and leaves genuine combat evidence untouched', () => {
  const h = setup();
  h.ids.slice(0, 3).forEach(h.record);
  h.action('set_elimination_round', { playerId: h.ids[0], gameRound: 10 });
  h.action('set_elimination_round', { playerId: h.ids[1], gameRound: 11 });
  h.action('record_combat', { killerId: h.ids[2], victimId: h.ids[0], gameRound: 10 });
  const combat = h.current().combatEvents;
  h.action('undo_elimination', { playerId: h.ids[0] });
  assert.equal(h.current().eliminationRounds[h.ids[0]], undefined);
  assert.equal(h.current().eliminationRounds[h.ids[1]], 11);
  assert.deepEqual(h.current().combatEvents, combat);
});

test('moving an exit shifts intervening players in both directions and retains the winner and timing', () => {
  const h = setup();
  h.ids.slice(0, 7).forEach(h.record);
  h.action('set_elimination_round', { playerId: h.ids[0], gameRound: 10 });
  h.action('move_elimination', { playerId: h.ids[0], rank: 5 });
  assert.deepEqual(h.current().rankings.slice(4), [h.ids[0], h.ids[3], h.ids[2], h.ids[1]]);
  h.action('move_elimination', { playerId: h.ids[0], rank: 7 });
  assert.deepEqual(h.current().rankings.slice(4), [h.ids[3], h.ids[2], h.ids[0], h.ids[1]]);
  assert.equal(h.current().rankings[0], h.ids[7]);
  assert.equal(h.current().autoWinnerId, h.ids[7]);
  assert.equal(h.current().eliminationRounds[h.ids[0]], 10);
});

test('movement is restricted to the number of exits already registered, with no partial changes', () => {
  const h = setup();
  h.ids.slice(0, 3).forEach(h.record);
  for (const rank of [1, 2, 5, 9, 7.5, '7', null]) unchanged(h, () => h.action('move_elimination', { playerId: h.ids[0], rank }), 400);
  h.action('move_elimination', { playerId: h.ids[0], rank: 6 });
  assert.deepEqual(h.current().rankings, [null, null, null, null, null, h.ids[0], h.ids[2], h.ids[1]]);
  unchanged(h, () => h.action('move_elimination', { playerId: h.ids[3], rank: 8 }));
});

test('manual gaps remain intact on quick registration and compact only when the exit order is edited', () => {
  const h = setup();
  h.action('rank', { rank: 8, playerId: h.ids[0] });
  h.action('rank', { rank: 5, playerId: h.ids[1] });
  h.record(h.ids[2]);
  assert.deepEqual(h.current().rankings, [null, null, null, null, h.ids[1], null, h.ids[2], h.ids[0]]);
  h.action('move_elimination', { playerId: h.ids[1], rank: 8 });
  assert.deepEqual(h.current().rankings, [null, null, null, null, null, h.ids[2], h.ids[0], h.ids[1]]);
});

test('manual dropdowns infer first place when all lower positions fill and retract it if any lower place clears', () => {
  const h = setup();
  for (let rank = 8; rank >= 2; rank--) h.action('rank', { rank, playerId: h.ids[8 - rank] });
  assert.equal(h.current().rankings[0], h.ids[7]);
  h.action('rank', { rank: 6, playerId: null });
  assert.equal(h.current().rankings[0], null);
  assert.equal(h.current().autoWinnerId, null);
  h.action('rank', { rank: 6, playerId: h.ids[2] });
  assert.equal(h.current().rankings[0], h.ids[7]);
  h.action('rank', { rank: 2, playerId: h.ids[7] });
  assert.equal(h.current().rankings[0], h.ids[6], 'correcting the automatic survivor into an exit updates the inferred winner');
});

test('explicitly confirming an inferred winner converts it into a manual choice that undo respects', () => {
  const h = setup();
  h.ids.slice(0, 7).forEach(h.record);
  h.action('rank', { rank: 1, playerId: h.ids[7] });
  assert.equal(h.current().autoWinnerId, null);
  h.action('undo_elimination', { playerId: h.ids[6] });
  assert.equal(h.current().rankings[0], h.ids[7]);
});

test('invalid manual corrections cannot partially remove the automatic winner', () => {
  const h = setup();
  h.ids.slice(0, 7).forEach(h.record);
  unchanged(h, () => h.action('rank', { rank: 2, playerId: h.ids[0] }));
  assert.equal(h.current().autoWinnerId, h.ids[7]);
});

test('active players and joined auxiliary judges retain rank-equivalent permissions; outsiders cannot mutate', () => {
  const h = setup();
  h.action('record_elimination', { playerId: h.ids[1] }, h.actors[0]);
  const helper = h.engine.createSession({ name: '辅助裁判', role: 'judge' });
  unchanged(h, () => h.action('undo_elimination', { playerId: h.ids[1] }, helper), 403);
  h.action('join_judge', {}, helper);
  h.action('record_elimination', { playerId: h.ids[2] }, helper);
  h.action('move_elimination', { playerId: h.ids[2], rank: 8 }, helper);
  h.action('undo_elimination', { playerId: h.ids[2] }, h.actors[0]);
  const outsider = h.engine.createSession({ name: '旁观选手', role: 'player' });
  for (const [type, payload] of [['record_elimination', { playerId: h.ids[3] }], ['undo_elimination', { playerId: h.ids[1] }], ['move_elimination', { playerId: h.ids[1], rank: 8 }]]) {
    unchanged(h, () => h.action(type, payload, outsider), 403);
  }
});

test('departed participants cannot use shortcuts and arbitrary targets are rejected atomically', () => {
  const h = setup();
  h.action('leave', {}, h.actors[0]);
  unchanged(h, () => h.action('record_elimination', { playerId: h.ids[1] }, h.actors[0]), 403);
  for (const playerId of [undefined, null, 'not-a-player', h.engine.getRoom(h.id).god.id]) {
    unchanged(h, () => h.record(playerId), 400);
  }
});

test('all shortcut actions stop outside the ongoing-game phase, including postgame', () => {
  const h = setup(); h.record(h.ids[0]);
  for (const phase of ['lobby', 'ban', 'draw', 'pick', 'pregame', 'postgame', 'settlement', 'finished']) {
    h.engine.getPrivateRoom(h.id).phase = phase;
    for (const [type, payload] of [['record_elimination', { playerId: h.ids[1] }], ['undo_elimination', { playerId: h.ids[0] }], ['move_elimination', { playerId: h.ids[0], rank: 8 }]]) unchanged(h, () => h.action(type, payload));
  }
});

test('competing same-revision registrations cannot overwrite an exit, and stale edits are rejected', async () => {
  const h = setup(); const revision = h.engine.getRoom(h.id).revision;
  const results = await Promise.allSettled(h.ids.slice(0, 2).map(playerId => Promise.resolve().then(() => h.action('record_elimination', { playerId, revision }))));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
  assert.equal(h.current().rankings.filter(Boolean).length, 1);
  h.record(h.ids[2]);
  for (const type of ['undo_elimination', 'move_elimination']) unchanged(h, () => h.action(type, { playerId: h.ids[0], rank: 8, revision }));
});

test('serialization preserves automatic-winner ownership and timing, while legacy first place remains manual', () => {
  const h = setup(); h.ids.slice(0, 7).forEach(h.record);
  h.action('set_elimination_round', { playerId: h.ids[0], gameRound: 10 });
  const snapshot = h.engine.serialize();
  const restored = new TournamentEngine(snapshot);
  assert.equal(restored.getRoom(h.id).current.autoWinnerId, h.ids[7]);
  const next = restored.action(h.id, h.judge.token, { type: 'undo_elimination', playerId: h.ids[0], revision: restored.getRoom(h.id).revision });
  assert.equal(next.current.rankings[0], null);
  assert.equal(next.current.eliminationRounds[h.ids[0]], undefined);
  delete snapshot.rooms[h.id].current.autoWinnerId;
  const legacy = new TournamentEngine(snapshot);
  const old = legacy.action(h.id, h.judge.token, { type: 'undo_elimination', playerId: h.ids[0], revision: legacy.getRoom(h.id).revision });
  assert.equal(old.current.rankings[0], h.ids[7]);
  assert.equal(old.current.autoWinnerId, null);
});

test('real HTTP concurrent registration, SSE exit order and automatic winner survive save and restart', async t => {
  const h = setup(), root = resolve(tmpdir());
  prepareHttpBattleTags(h.engine, [h.judge, ...h.actors]);
  const directory = await mkdtemp(join(root, 'zoo-elimination-order-'));
  assert.equal(dirname(directory), root);
  const dataFile = join(directory, 'rooms.json');
  await writeFile(dataFile, JSON.stringify(h.engine.serialize()), 'utf8');
  let server, base, revision = h.engine.getRoom(h.id).revision;
  const controller = new AbortController();
  async function start() {
    server = await createServer({ authEnabled: false, dataFile, persistenceMode: 'legacy', presenceGraceMs: 1000000 });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    if (!server) return;
    const active = server; server = null;
    active.closeEventStreams(); active.closeAllConnections();
    await new Promise(resolveClose => active.close(resolveClose));
  }
  t.after(async () => {
    controller.abort(); await stop();
    // The test-created absolute directory was checked against the temporary
    // root before cleanup; it never points at the real tournament data.
    assert.equal(dirname(directory), root);
    assert.ok(directory.startsWith(join(root, 'zoo-elimination-order-')));
    await rm(directory, { recursive: true, force: true });
  });
  await start();
  async function action(type, payload = {}, actor = h.judge, expectedStatus = 200) {
    const response = await fetch(`${base}/api/rooms/${h.id}/actions`, {
      method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, revision, ...payload }),
    });
    const result = await response.json(); assert.equal(response.status, expectedStatus, JSON.stringify(result));
    if (result.room) revision = result.room.revision;
    return result.room;
  }
  async function read() {
    const response = await fetch(`${base}/api/rooms/${h.id}`, { headers: { Authorization: `Bearer ${h.judge.token}` } });
    assert.equal(response.status, 200); const value = await response.json(); revision = value.room.revision; return value.room;
  }
  const sse = await fetch(`${base}/api/rooms/${h.id}/events?token=${h.actors[0].token}`, { signal: controller.signal });
  const reader = sse.body.getReader(), decoder = new TextDecoder(); let pending = '';
  async function roomAt(minRevision) {
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      while (true) {
        const split = pending.indexOf('\n\n');
        if (split >= 0) {
          const event = pending.slice(0, split); pending = pending.slice(split + 2);
          const data = event.split('\n').find(line => line.startsWith('data: '));
          if (data) { const room = JSON.parse(data.slice(6)).room; if (room?.revision >= minRevision) return room; }
        } else {
          const chunk = await reader.read(); assert.equal(chunk.done, false);
          pending += decoder.decode(chunk.value, { stream: true });
        }
      }
    } finally { clearTimeout(timeout); }
  }
  const originalRevision = revision;
  const competing = await Promise.all(h.ids.slice(0, 2).map(playerId => fetch(`${base}/api/rooms/${h.id}/actions`, {
    method: 'POST', headers: { Authorization: `Bearer ${h.judge.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'record_elimination', playerId, revision: originalRevision }),
  })));
  assert.deepEqual(competing.map(response => response.status).sort(), [200, 409]);
  await Promise.all(competing.map(response => response.json()));
  let room = await read(); assert.equal(room.current.rankings.filter(Boolean).length, 1);
  for (const playerId of h.ids.slice(0, 7)) if (!room.current.rankings.includes(playerId)) room = await action('record_elimination', { playerId }, h.actors[1]);
  const broadcast = await roomAt(revision);
  assert.deepEqual(broadcast.current.rankings, room.current.rankings);
  assert.equal(broadcast.current.rankings[0], h.ids[7]);
  assert.equal(broadcast.current.autoWinnerId, h.ids[7]);
  room = await action('move_elimination', { playerId: h.ids[0], rank: 2 });
  assert.equal((await roomAt(revision)).current.rankings[1], h.ids[0]);
  assert.equal(room.current.rankings[0], h.ids[7]);
  controller.abort(); await stop(); await start();
  room = await read(); assert.equal(room.current.autoWinnerId, h.ids[7]);
  room = await action('undo_elimination', { playerId: h.ids[0] });
  assert.equal(room.current.rankings[0], null); assert.equal(room.current.rankings[1], null);
  await stop(); await start();
  room = await read(); assert.equal(room.current.autoWinnerId, null);
  room = await action('record_elimination', { playerId: h.ids[0] });
  assert.equal(room.current.rankings[0], h.ids[7]); assert.equal(room.current.autoWinnerId, h.ids[7]);
});
