import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';

function fixture(options = {}) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, ...options });
  const judge = engine.createSession({ name: '选禁裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选禁选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '顺序选禁', plannedRounds: 3 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, payload = {}, actor = judge) => engine.action(id, actor.token, { type, revision: room().revision, ...payload });
  const reject = (type, payload = {}, actor = judge, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => act(type, payload, actor), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'invalid draft submissions are atomic');
  };
  actors.forEach((actor, index) => act('join', { seat: index + 1 }, actor));
  const ids = room().players.map(player => player.id);
  const byId = id => actors[ids.indexOf(id)];
  const first = () => { act('draw'); act('advance'); act('start_game'); };
  const settle = () => {
    ids.forEach((playerId, index) => act('rank', { rank: index + 1, playerId }));
    act('finish_game');
    if (room().phase === 'postgame') act('prepare_settlement');
    act('confirm_settlement');
  };
  const later = () => { first(); settle(); };
  const completeStages = () => {
    act('stage_draft', { roleId: 21, roles: [1], confirmed: true }, byId(ids[7]));
    act('stage_draft', { roleId: 20, roles: [2, 3], confirmed: true }, byId(ids[6]));
    act('stage_draft', { roleId: 19, roles: [4, 5, 6], confirmed: true }, byId(ids[5]));
  };
  const ready = (playerId, payload = {}) => act('confirm_pick_animal', { draftRound: room().roundNumber, expectedRoleId: room().current.picks[playerId], ...payload }, byId(playerId));
  const completeCrowd = () => ids.slice(0, 5).forEach((playerId, index) => act('pick', { roleId: index + 7 }, byId(playerId)));
  return { engine, judge, actors, id, ids, byId, act, reject, first, settle, later, completeStages, completeCrowd, ready, get room() { return room(); } };
}

test('first game draws eight distinct eligible animals directly without any bans', () => {
  const g = fixture();
  assert.equal(g.room.current.draftWorkflowVersion, 3);
  g.reject('draw', {}, g.actors[0], 403);
  g.act('draw');
  assert.equal(g.room.phase, 'draw');
  assert.deepEqual(g.room.current.bans, {});
  assert.deepEqual(g.room.current.banOrder, []);
  assert.equal(Object.keys(g.room.current.picks).length, 8);
  assert.equal(new Set(Object.values(g.room.current.picks)).size, 8);
  assert.ok(Object.values(g.room.current.picks).every(role => role >= 2 && role <= ANIMAL_ROLE_COUNT && role !== 14));
  const g2 = fixture({ randomInt: () => 0 });
  g2.act('begin_ban');
  assert.equal(g2.room.phase, 'draw', 'old start button also starts the direct draw');
  assert.deepEqual(g2.room.current.bans, {});
  assert.equal(new Set(Object.values(g2.room.current.picks)).size, 8);
  assert.ok(Object.values(g2.room.current.picks).every(role => role !== 1 && role !== 14));
  g2.reject('ban', { roles: [1] }, g2.actors[0]);
  g.act('advance');
  assert.equal(g.room.phase, 'pregame');
});

test('later games lock eighth, seventh and sixth in that order with one, two and three bans', () => {
  const g = fixture(); g.later();
  assert.equal(g.room.phase, 'ban');
  assert.deepEqual(g.room.current.banOrder, [g.ids[7], g.ids[6], g.ids[5]]);
  assert.equal(g.room.current.draftTurnId, g.ids[7]);
  g.reject('stage_draft', { roleId: 20, roles: [2, 3], confirmed: true }, g.byId(g.ids[6]));
  g.reject('stage_draft', { roleId: 21, roles: [1], confirmed: true }, g.byId(g.ids[0]), 403);
  g.reject('advance');
  g.act('stage_draft', { roleId: 21, roles: [], confirmed: false }, g.byId(g.ids[7]));
  assert.equal(g.room.current.draftTurnId, g.ids[7]);
  assert.equal(g.room.current.banConfirmed[g.ids[7]], false);
  g.reject('stage_draft', { roleId: 21, roles: [], confirmed: true }, g.byId(g.ids[7]));
  g.act('stage_draft', { roleId: 18, roles: [1], confirmed: false }, g.byId(g.ids[7]));
  g.act('stageDraft', { roleId: 21, roles: [1], confirmed: true }, g.byId(g.ids[7]));
  assert.equal(g.room.current.draftTurnId, g.ids[6]);
  assert.deepEqual(g.room.current.lockedPickIds, [g.ids[7]]);
  g.reject('stage_draft', { roleId: 18, roles: [2], confirmed: true }, g.byId(g.ids[7]));
  g.act('stage_draft', { roleId: 20, roles: [2, 3], confirmed: true }, g.byId(g.ids[6]));
  assert.equal(g.room.current.draftTurnId, g.ids[5]);
  g.act('stage_draft', { roleId: 19, roles: [4, 5, 6], confirmed: true }, g.byId(g.ids[5]));
  assert.equal(g.room.phase, 'pick');
  assert.equal(g.room.current.draftTurnId, null);
  assert.deepEqual(g.room.current.lockedPickIds, [g.ids[7], g.ids[6], g.ids[5]]);
  assert.equal(Object.values(g.room.current.bans).flat().length, 6);
});

test('partial selection is editable; conflicting selections and bans never mutate the draft', () => {
  const g = fixture(); g.later();
  g.reject('stage_draft', { roleId: 21, roles: [21], confirmed: true }, g.byId(g.ids[7]));
  g.reject('stage_draft', { roleId: GOD_ROLE_ID, roles: [1], confirmed: true }, g.byId(g.ids[7]), 400);
  g.reject('stage_draft', { roleId: 21, roles: [1, 2], confirmed: false }, g.byId(g.ids[7]), 400);
  g.act('stage_draft', { roleId: 21, roles: [1], confirmed: false }, g.byId(g.ids[7]));
  g.act('stage_draft', { roleId: null, roles: [], confirmed: false }, g.byId(g.ids[7]));
  assert.equal(g.room.current.picks[g.ids[7]], undefined);
  assert.deepEqual(g.room.current.bans[g.ids[7]], []);
  g.act('stage_draft', { roleId: 21, roles: [1], confirmed: true }, g.byId(g.ids[7]));
  g.reject('stage_draft', { roleId: 21, roles: [2, 3], confirmed: true }, g.byId(g.ids[6]));
  g.reject('stage_draft', { roleId: 1, roles: [2, 3], confirmed: true }, g.byId(g.ids[6]));
  g.reject('stage_draft', { roleId: 20, roles: [21, 3], confirmed: true }, g.byId(g.ids[6]));
  g.reject('stage_draft', { roleId: 20, roles: [1, 3], confirmed: true }, g.byId(g.ids[6]));
  g.reject('stage_draft', { roleId: 20, roles: [3, 3], confirmed: true }, g.byId(g.ids[6]), 400);
});

test('remaining five choose concurrently with priority while staged animals remain protected', () => {
  const g = fixture(); g.later(); g.completeStages();
  g.reject('advance');
  g.reject('pick', { roleId: 21 }, g.byId(g.ids[0]));
  g.reject('pick', { roleId: 7 }, g.byId(g.ids[7]));
  g.reject('pick', { roleId: 1 }, g.byId(g.ids[0]));
  g.act('pick', { roleId: 7 }, g.byId(g.ids[0]));
  g.act('pick', { roleId: 7 }, g.byId(g.ids[4]));
  assert.equal(g.room.current.picks[g.ids[0]], undefined, 'a lower-ranked remaining player retains selection priority');
  g.reject('pick', { roleId: 7 }, g.byId(g.ids[0]));
  for (let index = 0; index < 4; index++) g.act('pick', { roleId: index + 8 }, g.byId(g.ids[index]));
  g.ids.slice(0, 5).forEach(playerId => g.ready(playerId));
  g.act('advance');
  assert.equal(g.room.phase, 'pregame');
  assert.equal(g.room.current.god.boundPlayerId, g.ids[7]);
  assert.equal(new Set(Object.values(g.room.current.picks)).size, 8);
  assert.deepEqual(g.room.current.lockedPickIds, [g.ids[7], g.ids[6], g.ids[5]]);
});

test('crowd readiness is self-owned, tied to the selected animal and reset on changes or priority displacement', () => {
  const g = fixture();g.later();g.completeStages();
  g.reject('confirm_pick_animal', { draftRound: 2, expectedRoleId: 7 }, g.byId(g.ids[0]));
  g.completeCrowd();
  g.reject('confirm_pick_animal', { playerId: g.ids[0], draftRound: 2, expectedRoleId: 7 }, g.judge, 403);
  g.reject('confirm_pick_animal', { playerId: g.ids[1], draftRound: 2, expectedRoleId: 8 }, g.byId(g.ids[0]), 403);
  g.reject('confirm_pick_animal', { draftRound: 2, expectedRoleId: 21 }, g.byId(g.ids[7]));
  g.reject('confirm_pick_animal', { draftRound: 1, expectedRoleId: 7 }, g.byId(g.ids[0]));
  g.reject('confirm_pick_animal', { draftRound: 2, expectedRoleId: 8 }, g.byId(g.ids[0]));
  g.ready(g.ids[0]);
  assert.equal(g.room.current.pickReady[g.ids[0]].roleId, 7);
  g.act('pick', { roleId: 7 }, g.byId(g.ids[0]));
  assert.ok(g.room.current.pickReady[g.ids[0]], 'an unchanged selection retains its readiness');
  g.act('pick', { roleId: 13 }, g.byId(g.ids[0]));
  assert.equal(g.room.current.pickReady[g.ids[0]], undefined);
  g.ready(g.ids[0]);g.ready(g.ids[4]);
  g.act('pick', { roleId: 13 }, g.byId(g.ids[4]));
  assert.equal(g.room.current.picks[g.ids[0]], undefined);
  assert.equal(g.room.current.pickReady[g.ids[0]], undefined);
  assert.equal(g.room.current.pickReady[g.ids[4]], undefined);
  g.ready(g.ids[4]);g.ready(g.ids[4], { ready: false });
  assert.equal(g.room.current.pickReady[g.ids[4]], undefined);
  g.ready(g.ids[4]);g.act('pick', { roleId: null }, g.byId(g.ids[4]));
  assert.equal(g.room.current.picks[g.ids[4]], undefined);
  assert.equal(g.room.current.pickReady[g.ids[4]], undefined);
});

test('only the five crowd selections require readiness and force confirms the current waiting list without skipping mandatory work', () => {
  const g = fixture();g.later();g.completeStages();
  const waiting = [...g.ids.slice(0, 5)];
  g.reject('advance', { skipPickReadyPlayerIds: waiting });
  g.completeCrowd();g.reject('advance');
  g.ready(g.ids[0]);
  g.reject('advance', { skipPickReadyPlayerIds: waiting });
  g.reject('advance', { skipPickReadyPlayerIds: waiting.slice(1, 4) });
  g.reject('advance', { skipPickReadyPlayerIds: [...waiting.slice(1), waiting[1]] });
  g.reject('advance', { skipPickReadyPlayerIds: waiting.slice(1) }, g.byId(g.ids[0]), 403);
  g.room.settings.godWorkflowVersion = 2;
  g.act('advance', { skipPickReadyPlayerIds: waiting.slice(1) });
  assert.equal(g.room.phase, 'pregame');
  assert.deepEqual(g.room.current.pickReadinessOverride.playerIds, waiting.slice(1));
  assert.equal(Object.keys(g.room.current.pickReady).length, 1, 'forcing never marks unready players ready');
  assert.throws(() => g.act('start_game'), /上帝/, 'God selection remains required before playing');
});

test('all five crowd players can proceed normally and readiness does not cross rounds or disappear on restore', () => {
  const g = fixture();g.later();g.completeStages();g.completeCrowd();
  g.ids.slice(0, 5).forEach(playerId => g.ready(playerId));
  const restored = new TournamentEngine(g.engine.serialize());
  assert.deepEqual(restored.getRoom(g.id).current.pickReady, g.room.current.pickReady);
  g.act('advance');assert.equal(g.room.phase, 'pregame');
  assert.equal(g.room.current.pickReadinessOverride, undefined);
  g.act('start_game');g.settle();
  assert.equal(g.room.roundNumber, 3);
  assert.equal(g.room.current.pickReady, undefined);
});

test('stale phase/round context cannot overwrite a later stage and confirmed drafts survive restoration', () => {
  const g = fixture(); g.later();
  const revision = g.room.revision;
  g.act('stage_draft', { roleId: 21, roles: [1], confirmed: true, draftRound: 2, draftPhase: 'ban', revision }, g.byId(g.ids[7]));
  g.reject('stage_draft', { roleId: 18, roles: [2], confirmed: false, draftRound: 2, draftPhase: 'ban', revision }, g.byId(g.ids[7]));
  g.act('stage_draft', { roleId: 20, roles: [2, 3], confirmed: true, draftRound: 2, draftPhase: 'ban', revision }, g.byId(g.ids[6]));
  g.reject('stage_draft', { roleId: 19, roles: [4, 5, 6], confirmed: true, draftRound: 1, draftPhase: 'ban' }, g.byId(g.ids[5]));
  const restored = new TournamentEngine(g.engine.serialize());
  const saved = restored.getRoom(g.id);
  assert.equal(saved.current.draftTurnId, g.ids[5]);
  assert.deepEqual(saved.current.lockedPickIds, [g.ids[7], g.ids[6]]);
  assert.deepEqual(saved.current.bans, g.room.current.bans);
});

test('a judge can assist the current staged player but cannot bypass the staged order', () => {
  const g = fixture(); g.later();
  g.reject('stage_draft', { playerId: g.ids[5], roleId: 19, roles: [4, 5, 6], confirmed: true });
  g.act('stage_draft', { playerId: g.ids[7], roleId: 21, roles: [1], confirmed: true });
  assert.equal(g.room.current.draftTurnId, g.ids[6]);
  g.act('stage_draft', { roleId: 20, roles: [2, 3], confirmed: true });
  assert.equal(g.room.current.draftTurnId, g.ids[5]);
});

for (const judgeActs of [false, true]) test(`a returning eighth-place player can choose in game two ${judgeActs ? 'with judge assistance' : 'using their own session'} despite stale turn metadata`, () => {
  for (const recovery of ['refresh', 'manual']) {
    for (const stale of [null, 'missing', 'other-player']) {
      const g = fixture(); g.later();
      const playerId = g.ids[7], actor = g.byId(playerId);
      const totals = structuredClone(g.room.totals), rounds = structuredClone(g.room.rounds);
      if (recovery === 'manual') g.act('leave', {}, actor);
      else g.engine.expirePlayer(g.id, playerId, actor.token);
      if (stale === 'missing') delete g.room.current.draftTurnId;
      else g.room.current.draftTurnId = stale === 'other-player' ? g.ids[0] : null;
      g.room.current.lockedPickIds = [playerId];
      const returning = g.engine.createSession({ name: actor.name, role: 'player' });
      g.act(recovery === 'manual' ? 'join' : 'rejoin', recovery === 'manual' ? { seat: 8 } : {}, returning);
      assert.equal(g.room.current.draftTurnId, playerId);
      assert.deepEqual(g.room.current.lockedPickIds, []);
      assert.equal(g.engine.ownedPlayer(g.room, returning).id, playerId);
      const acting = judgeActs ? g.judge : returning;
      g.act('stage_draft', { playerId, roleId: 21, roles: [], confirmed: false }, acting);
      g.act('stage_draft', { playerId, roleId: 21, roles: [1], confirmed: true }, acting);
      assert.equal(g.room.current.picks[playerId], 21);
      assert.equal(g.room.current.draftTurnId, g.ids[6]);
      assert.deepEqual(g.room.totals, totals);
      assert.deepEqual(g.room.rounds, rounds);
    }
  }
});

test('the judge can repair a stale complete draft and choose for an offline eighth-place player immediately', () => {
  const g = fixture(); g.later();
  g.engine.expirePlayer(g.id, g.ids[7], g.byId(g.ids[7]).token);
  g.room.current.draftTurnId = null;
  g.act('stage_draft', { playerId: g.ids[7], roleId: 21, roles: [1], confirmed: true });
  assert.equal(g.room.current.draftTurnId, g.ids[6]);
  assert.equal(g.room.current.picks[g.ids[7]], 21);
  assert.equal(g.room.players.find(player => player.id === g.ids[7]).connected, false);
});

test('an already running old workflow-two round finishes its old draft and uses the new rules next game', () => {
  const g = fixture({ draftWorkflowVersion: 2 });
  g.act('begin_ban');
  const saved = g.engine.serialize();
  delete saved.rooms[g.id].settings.draftWorkflowVersion;
  delete saved.rooms[g.id].current.draftWorkflowVersion;
  const engine = new TournamentEngine(saved, { randomInt: max => max - 1 });
  const act = (type, payload = {}) => engine.action(g.id, g.judge.token, { type, revision: engine.getPrivateRoom(g.id).revision, ...payload });
  let room = engine.getRoom(g.id);
  assert.equal(room.current.draftWorkflowVersion, 2);
  room.current.banOrder.forEach((playerId, index) => act('ban', { playerId, roles: [[1, 2, 3, 4, 5, 6, 7, 15][index]] }));
  act('advance'); act('advance'); act('start_game');
  g.ids.forEach((playerId, index) => act('rank', { rank: index + 1, playerId }));
  act('finish_game');
  if (engine.getPrivateRoom(g.id).phase === 'postgame') act('prepare_settlement');
  act('confirm_settlement');
  room = engine.getRoom(g.id);
  assert.equal(room.current.draftWorkflowVersion, 3);
  assert.deepEqual(room.current.banOrder, [g.ids[7], g.ids[6], g.ids[5]]);
  assert.equal(room.current.draftTurnId, g.ids[7]);
});

test('an old saved lobby adopts the direct first-game draw; explicit old-workflow fixtures stay old', () => {
  const g = fixture({ draftWorkflowVersion: 2 });
  const saved = g.engine.serialize();
  delete saved.rooms[g.id].settings.draftWorkflowVersion;
  delete saved.rooms[g.id].current.draftWorkflowVersion;
  const engine = new TournamentEngine(saved);
  assert.equal(engine.getRoom(g.id).current.draftWorkflowVersion, 3);
  const room = engine.action(g.id, g.judge.token, { type: 'draw', revision: engine.getRoom(g.id).revision });
  assert.equal(room.phase, 'draw');
  assert.deepEqual(room.current.bans, {});
  const explicit = fixture({ draftWorkflowVersion: 2 });
  explicit.act('begin_ban');
  assert.equal(explicit.room.phase, 'ban');
  assert.equal(explicit.room.current.banOrder.length, 8);
});

test('HTTP stage submissions expose the same locked selections and next turn to every seated player', async t => {
  const g = fixture(); g.later();
  prepareHttpBattleTags(g.engine, [g.judge, ...g.actors]);
  const directory = await mkdtemp(join(tmpdir(), 'zoo-sequential-draft-'));
  const dataFile = join(directory, 'rooms.json');
  await writeFile(dataFile, JSON.stringify(g.engine.serialize()));
  const server = await createServer({ authEnabled: false, dataFile, persistenceMode: 'legacy', presenceGraceMs: 3600000 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeEventStreams(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}/api/rooms/${g.id}`;
  const response = await fetch(`${url}/actions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${g.byId(g.ids[7]).token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'stage_draft', revision: g.room.revision, draftRound: 2, draftPhase: 'ban', roleId: 21, roles: [1], confirmed: true }),
  });
  const value = await response.json();
  assert.equal(response.status, 200, JSON.stringify(value));
  assert.equal(value.room.current.draftTurnId, g.ids[6]);
  assert.equal(value.room.current.picks[g.ids[7]], 21);
  assert.deepEqual(value.room.current.lockedPickIds, [g.ids[7]]);
  const peerResponse = await fetch(url, { headers: { Authorization: `Bearer ${g.actors[0].token}` } });
  const peer = await peerResponse.json();
  assert.equal(peerResponse.status, 200);
  assert.deepEqual(peer.room.current.bans[g.ids[7]], [1]);
  assert.equal(peer.room.current.banConfirmed[g.ids[7]], true);
  assert.equal(peer.room.current.draftTurnId, g.ids[6]);
  assert.equal(JSON.stringify(peer.room).includes(g.judge.token), false);
});
