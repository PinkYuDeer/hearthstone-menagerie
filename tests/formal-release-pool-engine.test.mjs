import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TournamentEngine, ANIMAL_REFRESH_REVEAL_MS } from '../lib/tournament.mjs';
import { validateSkillRequest } from '../lib/skills.mjs';
import { FORMAL_RELEASE_ANIMAL_ROLE_IDS, allowedAnimalRoleIds } from '../lib/formal-release-pool.mjs';

// Keep a real restricted fixture after the current release expands to all roles:
// otherwise the disabled-role checks below would silently run zero assertions.
const releasePool = [2,3,4,5,6,11,12,14,17,18,19,21,23,25,28];
const disabled = Array.from({ length: 28 }, (_, i) => i + 1).filter(roleId => !releasePool.includes(roleId));
const releaseOptions = { allowedAnimalRoleIds: releasePool };

function fixture(options = releaseOptions) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, ...options });
  const judge = engine.createSession({ name: 'ReleaseJudge#1000', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `Release${i + 1}#100${i + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '正式发布角色池回归', plannedRounds: 3 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, payload = {}, actor = judge) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, i) => act('join', { seat: i + 1 }, actor));
  const ids = room().players.map(player => player.id);
  const rejectPool = (type, payload = {}, actor = judge) => {
    const before = engine.serialize();
    assert.throws(() => act(type, payload, actor), error => error.status === 409 && /发布池/.test(error.message));
    assert.deepEqual(engine.serialize(), before, 'disabled-role submissions must not mutate the room');
  };
  return { engine, judge, actors, id, ids, act, rejectPool, get room() { return room(); } };
}

function laterDraft(g) {
  g.room.roundNumber = 2;
  g.room.phase = 'ban';
  Object.assign(g.room.current, { draftWorkflowVersion: 3, picks: {}, bans: {}, banConfirmed: {},
    pickOrder: g.ids.toReversed(), banOrder: g.ids.toReversed().slice(0, 3),
    draftTurnId: g.ids[7], lockedPickIds: [], pickReady: {} });
}

const assertReleasePicks = g => {
  const roles = Object.values(g.room.current.picks);
  assert.equal(roles.length, 8);
  assert.equal(new Set(roles).size, 8);
  assert.ok(roles.every(roleId => releasePool.includes(roleId)));
};

test('current release enables all twenty-eight roles for new rooms and preserves saved fifteen-role rooms', () => {
  assert.equal(disabled.length,13);
  const old = fixture(), saved = old.engine.serialize();
  const engine = new TournamentEngine(saved,{allowedAnimalRoleIds:FORMAL_RELEASE_ANIMAL_ROLE_IDS});
  assert.deepEqual(engine.getPrivateRoom(old.id).settings.allowedAnimalRoleIds,releasePool);
  const next = engine.createRoom(old.judge.token,{title:'0.1.16 全动物新房'});
  assert.deepEqual(next.settings.allowedAnimalRoleIds,Array.from({length:28},(_,i)=>i+1));
  const restored = new TournamentEngine({}, {allowedAnimalRoleIds:FORMAL_RELEASE_ANIMAL_ROLE_IDS});
  restored.restore(saved);
  assert.deepEqual(restored.getPrivateRoom(old.id).settings.allowedAnimalRoleIds,releasePool);
});

test('configured engine puts an independent release pool on every new room', () => {
  const configured = [...releasePool], g = fixture({ allowedAnimalRoleIds: configured });
  assert.deepEqual(g.room.settings.allowedAnimalRoleIds, releasePool);
  configured.pop();
  assert.deepEqual(g.room.settings.allowedAnimalRoleIds, releasePool);
  const second = g.engine.createRoom(g.judge.token, { title: '另一个正式房间',
    settings: { allowedAnimalRoleIds: Array.from({ length: 28 }, (_, i) => i + 1) } });
  assert.deepEqual(second.settings.allowedAnimalRoleIds, releasePool);
  g.room.settings.allowedAnimalRoleIds.pop();
  assert.deepEqual(g.engine.getPrivateRoom(second.id).settings.allowedAnimalRoleIds, releasePool);
});

test('constructor and restore preserve an existing room pool and apply the release policy only to unconfigured and new rooms', () => {
  const legacy = fixture({}), saved = legacy.engine.serialize();
  assert.equal(saved.rooms[legacy.id].settings.allowedAnimalRoleIds, undefined);
  const agreedPool=Array.from({ length: 28 }, (_, i) => i + 1);
  saved.rooms[legacy.id].settings.allowedAnimalRoleIds = agreedPool;
  const loaded = new TournamentEngine(saved, releaseOptions);
  assert.deepEqual(loaded.getPrivateRoom(legacy.id).settings.allowedAnimalRoleIds, agreedPool);
  const restored = new TournamentEngine({}, releaseOptions);
  restored.restore(saved);
  assert.deepEqual(restored.getPrivateRoom(legacy.id).settings.allowedAnimalRoleIds, agreedPool);
  const persisted = restored.serialize();
  assert.deepEqual(persisted.rooms[legacy.id].settings.allowedAnimalRoleIds, agreedPool);
  assert.equal(saved.rooms[legacy.id].settings.allowedAnimalRoleIds.length, 28, 'restore must not rewrite its caller-owned snapshot');
  const reloaded = new TournamentEngine(persisted);
  assert.deepEqual(allowedAnimalRoleIds(reloaded.getPrivateRoom(legacy.id)), agreedPool);
  delete saved.rooms[legacy.id].settings.allowedAnimalRoleIds;
  restored.restore(saved);
  assert.deepEqual(restored.getPrivateRoom(legacy.id).settings.allowedAnimalRoleIds,releasePool);
});

test('repeated real engine draws stay in the release pool for varied server random choices', () => {
  let step = 0;
  const g = fixture({ ...releaseOptions, randomInt: max => (step++ * 7 + 3) % max });
  const seen = new Set();
  for (let attempt = 0; attempt < 40; attempt++) {
    g.act('draw');
    assertReleasePicks(g);
    for (const roleId of Object.values(g.room.current.picks)) {
      assert.notEqual(roleId, 14, 'first-round exclusion still applies inside the release pool');
      seen.add(roleId);
    }
  }
  assert.ok(seen.size > 8, 'draw regression exercises more than one fixed eight-role assignment');
});

test('every player can refresh twice without receiving a disabled or already-held role', () => {
  let step = 0;
  const g = fixture({ ...releaseOptions, refreshAnimalEnabled: true, refreshCoinBalance: () => 10,
    randomInt: max => step++ % max });
  g.act('draw');
  g.room.current.animalRefreshOpensAt = new Date(Date.now() - 1).toISOString();
  for (let i = 0; i < 8; i++) for (let refresh = 0; refresh < 2; refresh++) {
    const before = g.room.current.picks[g.ids[i]];
    g.act('refresh_animal', { expectedRoleId: before, operationId: `release-refresh-${i}-${refresh}` }, g.actors[i]);
    assertReleasePicks(g);
    assert.notEqual(g.room.current.picks[g.ids[i]], before);
    assert.notEqual(g.room.current.picks[g.ids[i]], 14);
    for (const receipt of g.room.current.animalRefreshes) receipt.createdAt = new Date(Date.now() - ANIMAL_REFRESH_REVEAL_MS - 1).toISOString();
  }
  assert.equal(g.room.current.animalRefreshes.length, 16);
  assert.ok(g.room.current.animalRefreshes.every(receipt => releasePool.includes(receipt.fromRoleId) && releasePool.includes(receipt.toRoleId)));
});

test('later draft rejects every disabled pick and ban atomically before accepting an allowed choice', () => {
  const g = fixture(); laterDraft(g);
  for (const roleId of disabled) {
    g.rejectPool('stage_draft', { roleId, roles: [releasePool[0]], confirmed: true }, g.actors[7]);
    g.rejectPool('stage_draft', { roleId: releasePool[1], roles: [roleId], confirmed: true }, g.actors[7]);
  }
  g.act('stage_draft', { roleId: releasePool[1], roles: [releasePool[0]], confirmed: true }, g.actors[7]);
  assert.equal(g.room.current.picks[g.ids[7]], releasePool[1]);
  assert.deepEqual(g.room.current.bans[g.ids[7]], [releasePool[0]]);
});

test('legacy ban and crowd pick actions also reject disabled animals', () => {
  const legacy = fixture({ ...releaseOptions, draftWorkflowVersion: 2 });
  legacy.room.phase = 'ban'; legacy.room.roundNumber = 2;
  legacy.room.current.pickOrder = legacy.ids.toReversed();
  legacy.room.current.banOrder = [legacy.ids[7], legacy.ids[6]];
  for (const roleId of disabled) legacy.rejectPool('ban', { playerId: legacy.ids[7], roles: [roleId] });
  const crowd = fixture(); laterDraft(crowd);
  crowd.room.phase = 'pick'; crowd.room.current.draftTurnId = null;
  for (const roleId of disabled) crowd.rejectPool('pick', { roleId }, crowd.actors[0]);
  crowd.act('pick', { roleId: releasePool[0] }, crowd.actors[0]);
  assert.equal(crowd.room.current.picks[crowd.ids[0]], releasePool[0]);
});

test('release pool completes six bans including Skunk, eight distinct picks and an unused God role', () => {
  const g = fixture(); laterDraft(g);
  const banned = [12, ...releasePool.filter(roleId => roleId !== 12).slice(0, 5)];
  const remaining = releasePool.filter(roleId => !banned.includes(roleId));
  const selected = remaining.slice(0, 8), godCandidates = remaining.slice(8);
  const stages = [[7, selected[0], banned.slice(0, 1)], [6, selected[1], banned.slice(1, 3)], [5, selected[2], banned.slice(3, 6)]];
  for (const [i, roleId, roles] of stages) g.act('stage_draft', { roleId, roles, confirmed: true }, g.actors[i]);
  assert.equal(g.room.phase, 'pick');
  assert.deepEqual(Object.values(g.room.current.bans).flat(), banned);
  for (let i = 0; i < 5; i++) g.act('pick', { roleId: selected[i + 3] }, g.actors[i]);
  assertReleasePicks(g);
  assert.deepEqual(new Set(Object.values(g.room.current.picks)), new Set(selected));
  assert.equal(new Set([...Object.values(g.room.current.picks), ...Object.values(g.room.current.bans).flat()]).size, 14);
  assert.ok(godCandidates.length >= 1, 'six bans including Skunk plus eight picks must leave an unused God role');
  assert.ok(!godCandidates.includes(12));
  g.room.phase = 'pregame';
  g.act('choose_god_role', { roleId: godCandidates[0] });
  assert.equal(g.room.current.god.borrowedRoleId, godCandidates[0]);
});

test('engine rejects pools too small for six bans, eight players and one unused God ability', () => {
  assert.ok(releasePool.length >= 15);
  for (const allowedAnimalRoleIds of [releasePool.slice(0, 14), [...releasePool.slice(0, 14), releasePool[0]]])
    assert.throws(() => new TournamentEngine({}, { allowedAnimalRoleIds }), error => error.status === 400);
});

test('God role selection and skill validation reject disabled animals even in old state', () => {
  const g = fixture(); g.act('draw');
  for (const roleId of disabled) g.rejectPool('choose_god_role', { roleId });
  const allowed = releasePool.find(roleId => !Object.values(g.room.current.picks).includes(roleId));
  g.act('choose_god_role', { roleId: allowed });
  assert.equal(g.room.current.god.borrowedRoleId, allowed);
  for (const roleId of disabled) {
    const old = structuredClone(g.room);
    old.phase = 'pregame'; old.current.god.borrowedRoleId = roleId;
    assert.throws(() => validateSkillRequest(old, { actorType: 'god', ownerId: old.god.id,
      playerId: null, roleId, payload: {} }), error => error.status === 409 && /发布池/.test(error.message));
    old.current.picks[g.ids[0]] = roleId;
    assert.throws(() => validateSkillRequest(old, { playerId: g.ids[0], roleId, payload: {} }),
      error => error.status === 409 && /发布池/.test(error.message));
  }
});

test('unconfigured ordinary rooms retain all twenty-eight animals and accept roles outside the release subset', () => {
  const g = fixture({});
  assert.equal(g.room.settings.allowedAnimalRoleIds, undefined);
  assert.equal(allowedAnimalRoleIds(g.room).length, 28);
  g.act('draw');
  g.act('choose_god_role', { roleId: 1 });
  assert.equal(g.room.current.god.borrowedRoleId, 1);
  laterDraft(g); g.room.phase = 'pick'; g.room.current.draftTurnId = null;
  g.act('pick', { roleId: 8 }, g.actors[0]);
  g.room.phase = 'playing';
  const request = validateSkillRequest(g.room, { playerId: g.ids[0], roleId: 8, payload: { gameRound: 2, effectiveRound: 3 } });
  assert.equal(request.roleId, 8);
  assert.equal(request.payload.effectiveRound, 3);
});

test('formal runner injects the release pool through server engineOptions into the real engine', () => {
  const runner = readFileSync(new URL('../tools/formal-beta/run.mjs', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(runner, /import\s*\{\s*FORMAL_RELEASE_ANIMAL_ROLE_IDS\s*\}\s*from\s*['"]\.\.\/\.\.\/lib\/formal-release-pool\.mjs['"]/);
  assert.match(runner, /engineOptions\s*:\s*\{\s*allowedAnimalRoleIds\s*:\s*FORMAL_RELEASE_ANIMAL_ROLE_IDS\s*\}/);
  assert.match(server, /new TournamentEngine\(savedState,\s*\{\s*\.\.\.options\.engineOptions/);
});
