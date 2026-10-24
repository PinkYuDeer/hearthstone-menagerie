import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { PASSIVE_ROLE_IDS } from '../lib/skills.mjs';

function fixture(roleId, options = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, autoConfirmScoreSkills: false,
    randomInt: () => 0, ...options });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `声明选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(actors[0].token, { title: '正式声明接收' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (index, type, payload = {}) => engine.action(id, actors[index].token, { type, ...payload, revision: room().revision });
  actors.forEach((_, index) => act(index, 'join', { seat: index + 1 }));
  room().phase = [1, 8, 9, 10, ...PASSIVE_ROLE_IDS].includes(roleId) ? 'playing' : [6, 28].includes(roleId) ? 'postgame' : 'pregame';
  room().current.picks = Object.fromEntries(room().players.map((player, index) => [player.id, index ? 3 : roleId]));
  room().players.forEach((player, index) => { player.number = index + 1; });
  if (roleId === 7) room().current.picks[room().players[1].id] = 17;
  if ([6, 28].includes(roleId)) room().current.rankings = room().players.map(player => player.id);
  const ids = room().players.map(player => player.id);
  const payload = () => {
    if (roleId === 1) return { gameRound: 10 };
    if ([3, 4, 6, 12, 18, 19, 25].includes(roleId)) return { targetId: ids[1] };
    if (roleId === 7) return { mode: 'copy', targetId: ids[1] };
    if ([8, 9, 10].includes(roleId)) return { gameRound: 2, effectiveRound: 3 };
    if (roleId === 13) return { gameRound: 7, targetRank: 2 };
    if (roleId === 14) return { predictions: ids.map((playerId, index) => ({ playerId, rank: index + 1 })) };
    if (roleId === 16) return { armorBased: true, awaitingArmor: true };
    if (roleId === 17) return { targetIds: ids.slice(1, 4) };
    if (roleId === 22) return { gameRounds: [2, 4, 6], tribes: ['野兽'] };
    if (roleId === 23) return { gameRound: 6 };
    return {};
  };
  return { engine, actors, id, ids, act, payload, get room() { return room(); } };
}

for (let roleId = 1; roleId <= 28; roleId++) test(`automatic room accepts role ${roleId} via its native declaration or passive route`, () => {
  const g = fixture(roleId), beforeSessions = structuredClone(g.engine.sessions);
  // Any ordinary action invokes the unchanged passive-entry mechanism.
  g.act(0, 'rename', { name: g.actors[0].name });
  if (!PASSIVE_ROLE_IDS.includes(roleId) && roleId !== 15) g.act(0, 'request_skill', { payload: g.payload() });
  const request = g.room.current.skills.find(item => item.playerId === g.ids[0]);
  assert.ok(request, `role ${roleId} has its actual entry`);
  const result = g.engine.acceptFormalDeclarations(g.id);
  assert.deepEqual(result.waiting, []);
  const accepted = g.room.current.skills.find(item => item.id === request.id);
  assert.equal(accepted.status, 'approved');
  assert.equal(g.room.current.god.borrowedRoleId, null);
  assert.deepEqual(g.engine.sessions, beforeSessions);
  assert.deepEqual(g.room.judges, []);
  if ([8, 9, 15].includes(roleId)) {
    assert.equal(accepted.collaboration.mode, 'two_step');
    assert.equal(accepted.collaboration.completedAt, null);
    assert.notEqual(accepted.executionConfirmed, true);
    assert.ok(accepted.collaboration.playerIds.some(id => !accepted.collaboration.acknowledgedPlayerIds.includes(id)));
  }
  if (roleId === 16) {
    assert.equal(accepted.payload.awaitingArmor, true);
    assert.equal(accepted.executionStatus, 'awaiting_armor');
    assert.equal(accepted.collaboration, undefined);
  }
  const snapshot = g.engine.serialize();
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.id), { actions: [], waiting: [] });
  assert.deepEqual(g.engine.serialize(), snapshot);
});

test('hawk predeclaration is accepted without premature notification and actual armor creates only outstanding collaboration', () => {
  const g = fixture(16); g.act(0, 'request_skill', { payload: g.payload() });
  const requestId = g.room.current.skills.at(-1).id;
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.id).waiting, []);
  assert.equal(g.room.current.skills.find(r => r.id === requestId).collaboration, undefined);
  g.room.phase = 'playing';
  const armor = Object.fromEntries(g.ids.map((id, index) => [id, index]));
  g.act(0, 'declare_hawk_armor', { requestId, payload: { initialArmorByPlayer: armor } });
  const accepted = g.engine.acceptFormalDeclarations(g.id);
  assert.deepEqual(accepted.waiting, []);
  const request = g.room.current.skills.find(r => r.id === requestId);
  assert.equal(request.status, 'approved');
  assert.deepEqual(request.payload.initialArmorByPlayer, armor);
  assert.deepEqual(request.collaboration.playerIds, g.ids.slice(1));
  assert.equal(request.collaboration.completedAt, null);
  assert.notEqual(request.executionConfirmed, true);
});

test('acceptance does not waive requested evidence or allow forged HTTP authority', () => {
  const g = fixture(8); g.act(0, 'request_skill', { payload: g.payload() });
  const requestId = g.room.current.skills.at(-1).id;
  g.room.current.skills.at(-1).evidenceRequired = true;
  g.engine.acceptFormalDeclarations(g.id);
  const request = g.room.current.skills.find(r => r.id === requestId);
  assert.equal(request.evidenceRequired, true);
  assert.equal(request.collaboration.requireEvidence, true);
  assert.equal(request.collaboration.completedAt, null);
  for (const type of ['resolve_skill', 'acknowledge_skill', 'notify_skill']) {
    assert.throws(() => g.engine.action(g.id, g.actors[0].token, { type, requestId, approved: true,
      internal: true, automaticReferee: true, role: 'system', revision: g.room.revision }, Symbol('formal declaration authority')), error => error.status === 403);
  }
});

test('approved parrot copy may submit its real wolf declaration, and scheduler accepts both without target notification', () => {
  const g = fixture(7); g.act(0, 'request_skill', { payload: g.payload() });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.id).waiting, []);
  g.act(0, 'request_skill', { payload: { mode: 'use', targetIds: g.ids.slice(2, 5) } });
  const requestId = g.room.current.skills.at(-1).id;
  const result = g.engine.advanceFormalRoom(g.id);
  assert.ok(result.actions.includes('resolve_skill'));
  const request = g.room.current.skills.find(r => r.id === requestId);
  assert.equal(request.status, 'approved');
  assert.equal(request.collaboration, undefined);
  assert.deepEqual(request.payload.targetIds, g.ids.slice(2, 5));
});

test('ordinary rooms leave pending declarations for their real judge', () => {
  const ordinary = new TournamentEngine({}, { autoConfirmScoreSkills: false });
  const judge = ordinary.createSession({ name: '原裁判', role: 'judge' });
  const id = ordinary.createRoom(judge.token, { title: '旧规则房间' }).id;
  const room = ordinary.getPrivateRoom(id);
  room.phase = 'pregame';
  room.current.skills.push({ id: 'real-judge-only', roleId: 3, playerId: 'real', status: 'pending', payload: { targetId: 'other' } });
  const before = ordinary.serialize();
  assert.deepEqual(ordinary.acceptFormalDeclarations(id), { actions: [], waiting: [] });
  assert.deepEqual(ordinary.serialize(), before);
});
