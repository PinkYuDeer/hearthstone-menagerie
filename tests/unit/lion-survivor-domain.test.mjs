import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';
import { CURRENT_LION_SELECTION, evaluateLionSurvivorBoard, lionPendingTargets } from '../../lib/lion-rule.mjs';

function fixture() {
  const engine = new TournamentEngine({}, { autoConfirmScoreSkills: false });
  const judge = engine.createSession({ name: '狮子领域裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `狮子领域选手${index}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '狮子指定轮存活末位' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, revision: room().revision, ...payload });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [1, 3, 4, 6, 8, 9, 17, 18][index]]));
  const request = () => room().current.skills.find(item => item.playerId === ids[0] && item.kind !== 'copy');
  const declare = () => {
    act(actors[0], 'request_skill', { payload: { gameRound: 10 } });
    act(judge, 'acknowledge_skill', { requestId: request().id });
    return request();
  };
  const board = (targetId = ids[6]) => ids.filter(playerId => playerId !== targetId).concat(targetId)
    .map((playerId, index) => ({ playerId, place: index + 1, health: 20 }));
  const bind = (players = board()) => act(judge, 'record_lion_survivor_board', { requestId: request().id,
    gameRound: 11, players, confirmed: true, note: '核对第11轮招募开始的完整真实榜' });
  return { engine, judge, actors, id, ids, room, act, request, declare, board, bind };
}

test('new declaration freezes the server strategy, accepts activation first and never uses a death as its target', () => {
  const g = fixture(); const request = g.declare();
  assert.equal(request.lionSelection, CURRENT_LION_SELECTION);
  assert.equal(request.status, 'approved');
  assert.equal(request.collaboration, undefined);
  assert.equal(runtimeSkillEffect(g.room(), request).awaitingTarget, true);
  g.act(g.judge, 'record_combat', { killerId: g.ids[2], victimId: g.ids[7], gameRound: 11, lethal: true });
  assert.equal(runtimeSkillEffect(g.room(), g.request()).awaitingTarget, true);
  assert.equal(lionPendingTargets(g.room()).length, 1);
  const proof = g.board(); proof.find(row => row.playerId === g.ids[7]).health = -5;
  g.bind(proof);
  assert.equal(g.request().lionTargetId, g.ids[6]);
  assert.equal(g.request().collaboration.completedAt, null);
  assert.deepEqual(g.request().collaboration.acknowledgedPlayerIds, []);
  assert.match(g.request().collaboration.prompt, /招募开始.*仍存活/);
  assert.equal(g.room().current.combatEvents.length, 1, 'binding never adds a fabricated kill');
  assert.equal(lionPendingTargets(g.room()).length, 0);
});

test('public new declarations cannot select targets or server strategy through either envelope', () => {
  for (const data of [{ targetId: 'self' }, { selection: CURRENT_LION_SELECTION }, { lionSelection: CURRENT_LION_SELECTION },
    { source: 'companion' }, { policy: 'last_actual_elimination' }]) {
    const g = fixture(), before = g.engine.serialize();
    assert.throws(() => g.act(g.actors[0], 'request_skill', { payload: { gameRound: 10, ...data } }), error => error.status === 400);
    assert.deepEqual(g.engine.serialize(), before);
  }
  for (const field of ['lionSelection', 'selection', 'policy', 'source']) {
    const g = fixture(), before = g.engine.serialize();
    assert.throws(() => g.act(g.actors[0], 'request_skill', { payload: { gameRound: 10 }, [field]: CURRENT_LION_SELECTION }), error => error.status === 400);
    assert.deepEqual(g.engine.serialize(), before);
  }
});

test('only the judge can submit a complete eight-player fixed-round board and wrong facts are atomic failures', () => {
  const g = fixture(); g.declare();
  const before = g.engine.serialize();
  assert.throws(() => g.act(g.actors[0], 'record_lion_survivor_board', { requestId: g.request().id,
    gameRound: 11, players: g.board(), confirmed: true, note: '自证不可' }), error => error.status === 403);
  assert.deepEqual(g.engine.serialize(), before);
  const cases = [g.board().slice(0, 7), g.board().map(row => ({ ...row, place: 8 })),
    g.board().map((row, index) => ({ ...row, health: index ? row.health : null })),
    g.board().map((row, index) => ({ ...row, playerId: index ? row.playerId : 'outside' }))];
  for (const players of cases) {
    assert.throws(() => g.bind(players), error => error.status === 400);
    assert.deepEqual(g.engine.serialize(), before);
  }
  const rows = g.board(); rows[0].health = 0; rows[1].health = -20;
  const evaluated = evaluateLionSurvivorBoard({ room: g.room(), gameRound: 11, players: rows });
  assert.equal(evaluated.targetId, g.ids[6]);
  assert.equal(evaluateLionSurvivorBoard({ room: g.room(), gameRound: 11, players: [...rows].reverse() }).boardDigest, evaluated.boardDigest);
});

test('the actual round-start last survivor may be the lion itself and binding does not complete execution', () => {
  const g = fixture(); g.declare(); g.bind(g.board(g.ids[0]));
  const request = g.request();
  assert.equal(runtimeSkillEffect(g.room(), request).originalTargetId, g.ids[0]);
  assert.notEqual(request.executionConfirmed, true);
  assert.equal(request.executionEliminationId, undefined);
  assert.equal(g.room().current.eliminationRounds[g.ids[0]], undefined);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: request.id });
  assert.equal(g.request().collaboration.completedAt, null);
  g.act(g.judge, 'complete_skill_collaboration', { requestId: request.id });
  assert.equal(g.request().executionConfirmed, true);
});

test('changed manual board creates fresh recipients and receipts while retaining serializable execution history', () => {
  const g = fixture(); g.declare(); g.bind(g.board(g.ids[6]));
  g.act(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.request().id });
  g.act(g.judge, 'complete_skill_collaboration', { requestId: g.request().id });
  const physicalBefore = structuredClone(g.room().current.eliminationRounds);
  g.bind(g.board(g.ids[5]));
  assert.deepEqual(g.request().collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.request().collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.request().collaboration.completedAt, null);
  assert.notEqual(g.request().executionConfirmed, true);
  assert.equal(g.request().lionExecutionHistory.at(-1).executionConfirmed, true);
  assert.deepEqual(g.room().current.eliminationRounds, physicalBefore);
  const snapshot = g.engine.serialize();
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot, 'all persisted metadata round-trips through JSON without undefined fields');
  const restored = new TournamentEngine(snapshot);
  assert.equal(restored.getPrivateRoom(g.id).current.skills.find(item => item.id === g.request().id).lionTargetId, g.ids[5]);
});

test('same-value human board keeps its ownership and does not discard actual receipts', () => {
  const g = fixture(); g.declare(); g.bind();
  g.act(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.request().id });
  const old = structuredClone(g.request().collaboration);
  g.bind();
  assert.deepEqual(g.request().collaboration, old);
  assert.equal(g.room().current.formalLionTargets[11].byRequestId[g.request().id].authority, 'human');
});

test('new current requests cannot be revised into historical direct targets or a different rule strategy', () => {
  const g = fixture(); g.declare();
  for (const data of [{ targetId: g.ids[5] }, { lionSelection: 'last_actual_elimination' }, { selection: 'last_actual_elimination' }]) {
    const before = g.engine.serialize();
    assert.throws(() => g.act(g.judge, 'revise_skill', { requestId: g.request().id, payload: data }), error => [400, 409].includes(error.status));
    assert.deepEqual(g.engine.serialize(), before);
  }
});

test('a saved unmarked declaration retains historical last-elimination semantics after restore without acquiring a new marker', () => {
  const g = fixture();
  const legacy = { id: 'saved-old-lion', playerId: g.ids[0], roleId: 1, kind: 'use', status: 'approved',
    payload: { gameRound: 10, effectiveRound: 11 }, targetIds: [], summary: '已存旧裁决', replies: [] };
  g.room().current.skills.push(legacy);
  g.room().current.combatEvents.push({ id: 'real-a', killerId: g.ids[2], victimId: g.ids[4], gameRound: 11, lethal: true },
    { id: 'real-b', killerId: g.ids[3], victimId: g.ids[6], gameRound: 11, lethal: true });
  // Legacy v2 rooms intentionally need their historical manual target record, rather than arrival-order inference.
  if (g.room().formalCompanion?.version === 2) g.room().current.formalLionTargets = { 11: { byRequestId: { [legacy.id]: {
    requestId: legacy.id, source: 'manual', selection: 'last_actual_elimination', gameRound: 11, targetId: g.ids[6] } } } };
  const restored = new TournamentEngine(g.engine.serialize());
  const room = restored.getPrivateRoom(g.id), request = room.current.skills.find(item => item.id === legacy.id);
  assert.equal(request.lionSelection, undefined);
  assert.equal(runtimeSkillEffect(room, request).originalTargetId, g.ids[6]);
  assert.equal(lionPendingTargets(room).length, 0);
});

test('pending new target blocks completion and known earlier terminal closes only the impossible future boundary', () => {
  const g = fixture(); g.declare();
  assert.throws(() => g.act(g.judge, 'finish_game'), error => error.status === 409 && /狮子/.test(error.message));
  g.room().current.rankings = [...g.ids];
  g.room().current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 10]));
  // An ordinary manual room's complete known result can prove the game ended before the effect.
  // In ingest-v2 rooms the accepted private proof owns this conclusion instead.
  g.act(g.judge, 'finish_game');
  assert.equal(g.request().lionTargetState, 'not_applicable');
  assert.equal(lionPendingTargets(g.room()).length, 0);
});
