import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createFormalCompanion } from '../lib/formal-companion.mjs';
import { createFormalAutomation } from '../lib/formal-automation.mjs';
import { TournamentEngine } from '../lib/tournament.mjs';
import { runtimeSkillEffect } from '../lib/skills.mjs';

const account = n => ({ id: `account-${n}`, name: `审查选手${n}#100${n}` });
const fact = (n, sequence, kind, data) => ({ factId: `game-${n}:${sequence}`, kind,
  payload: { kind, sequence, sessionId: `game-${n}`, gameRound: 2, phase: 'combat', historical: false, data } });
const deathEvidence = (n, rank) => [
  fact(n, 1, 'game_started', { gameUuid: 'shared-review-game' }),
  fact(n, 2, 'player_registered', { playerId: n, account: { hi: '10000', lo: String(20000 + n) } }),
  fact(n, 3, 'identity_observed', { account: { hi: '10000', lo: String(20000 + n) }, battleTag: account(n).name }),
  fact(n, 4, 'player_snapshot', { boundary: 'initial', players: Array.from({ length: 8 }, (_, i) => ({
    playerId: i + 1, name: account(i + 1).name, health: 30, placement: i + 1,
    account: { hi: '10000', lo: String(20001 + i) },
  })) }),
  fact(n, 5, 'round_changed', { turn: 4, round: 2, phase: 'combat' }),
  fact(n, 6, 'player_changed', { playerId: 3, after: { health: 0 } }),
  fact(n, 7, 'player_outcome', { playerId: 3, placement: rank, finalPlacement: rank, eliminated: true,
    placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }),
];

test('new contradictory base evidence reopens the exact group review and invalidates settlement approval', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const room = { id: 'formal-review', phase: 'playing', roundNumber: 1, revision: 1,
    current: { picks: {}, skills: [], rankings: Array(8).fill(null), combatEvents: [], battleReports: [],
      damageReports: [], postgameCombatChecks: [], eliminationRounds: {}, god: {} },
    players: Array.from({ length: 8 }, (_, i) => ({ id: `player-${i + 1}`, name: account(i + 1).name,
      seat: i + 1, membership: 'active', sessionToken: `seat-${i + 1}` })) };
  const engine = { rooms: { [room.id]: room }, getPrivateRoom: () => room, getRoom: () => ({ id: room.id, revision: room.revision }),
    session(token) { return { token, role: 'player', name: room.players.find(p => p.sessionToken === token)?.name }; },
    applyCompanionAction(_id, action) {
      if (action.type === 'rank') room.current.rankings[action.rank - 1] = action.playerId;
      if (action.type === 'set_elimination_round') room.current.eliminationRounds[action.playerId] = action.gameRound;
      room.revision++;
    } };
  const transaction = async (_id, operation, committed, options = {}) => {
    const result = operation(); options.persistExtra?.(result); committed?.(result); return result;
  };
  let automation;
  const bridge = createFormalCompanion({ engine, db, transaction, applyEffects: input => automation.run(input) });
  automation = createFormalAutomation({ engine, db, projections: id => bridge.projections(id) });
  const input = () => ({ roomId: room.id, state: { projections: bridge.projections(room.id) } });
  const ingest = (n, rank) => bridge.ingest({ deliveryId: `delivery-${n}`, roomId: room.id,
    accountId: account(n).id, playerId: `player-${n}`, captureId: `capture-${n}`, runId: `run-${n}`, facts: deathEvidence(n, rank) });
  for (const n of [1, 2, 3]) await bridge.handshake(account(n), { gameSessionId: `game-${n}`, gameUuid: 'shared-review-game' });
  await ingest(1, 8); await ingest(2, 7);
  room.phase = 'postgame';
  room.current.rankings = ['player-1', 'player-2', 'player-4', 'player-5', 'player-6', 'player-7', 'player-8', 'player-3'];
  const viewer = { playerId: 'player-1' };
  const issueKey = automation.visible(room.id, viewer).issues[0].key;
  for (const player of room.players) automation.conflict(input(), { playerId: player.id }, { issueKey, confirmed: true }).persistExtra();
  for (const player of room.players) automation.confirm(input(), { playerId: player.id }).persistExtra();
  assert.doesNotThrow(() => automation.guard(room));
  await ingest(3, 6);
  const state = automation.visible(room.id, viewer);
  assert.equal(state.reviewRequired, true, 'a third rank claim must require a new group review');
  assert.equal(state.review.confirmedPlayerIds.length, 0, 'the previous settlement approval cannot cover new contradictory evidence');
  assert.throws(() => automation.guard(room), error => error.status === 409);
});

test('a no-capture Panda can submit no timing correction and eight reviews enter the next round without a ninth judge', () => {
  let automation;
  const engine = new TournamentEngine({}, { formalSettlementGuard: room => automation.guard(room) });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `熊猫审查${i}`, role: 'player' }));
  const id = engine.createRoom(actors[0].token, { title: '熊猫独立复检', plannedRounds: 2 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (i, type, payload = {}) => engine.action(id, actors[i].token, { type, ...payload, revision: room().revision });
  actors.forEach((_, i) => act(i, 'join', { seat: i + 1 }));
  room().phase = 'playing';
  const ids = room().players.map(player => player.id);
  room().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, i ? 5 : 20]));
  act(0, 'rename', { name: actors[0].name });
  const db = new DatabaseSync(':memory:');
  try {
    automation = createFormalAutomation({ engine, db });
    const input = () => ({ roomId: id, state: { projections: [] } });
    for (let i = 7; i >= 1; i--) engine.applyCompanionAction(id, { type: 'rank', playerId: ids[i], rank: i + 1 });
    automation.run(input()).persistExtra();
    assert.equal(room().phase, 'postgame');
    const pending = automation.visible(id, { playerId: ids[0] }).requirements.find(item => item.kind === 'timing_review');
    automation.complete(input(), { playerId: ids[0] }, { complete: true, requirementKey: pending.key,
      reportType: 'panda_timing', values: { simultaneousPlayerIds: [], overrides: [] } }).persistExtra();
    for (const playerId of ids) automation.confirm(input(), { playerId }).persistExtra();
    assert.equal(room().roundNumber, 2);
    assert.equal(room().rounds.length, 1);
    assert.equal(room().judges.length, 0);
    assert.equal(room().god.automatic, true);
    assert.deepEqual(automation.visible(id, { playerId: ids[0] }).review.confirmedPlayerIds, []);
  } finally { db.close(); }
});

function lionReview(t) {
  let automation;
  const engine = new TournamentEngine({}, { formalSettlementGuard: room => automation.guard(room) });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `狮子复检${i}`, role: 'player' }));
  const id = engine.createRoom(actors[0].token, { title: '狮子独立复检', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (i, type, payload = {}) => engine.action(id, actors[i].token, { type, ...payload, revision: room().revision });
  actors.forEach((_, i) => act(i, 'join', { seat: i + 1 }));
  room().phase = 'playing';
  const ids = room().players.map(player => player.id);
  room().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, i ? 5 : 1]));
  act(0, 'request_skill', { payload: { gameRound: 10 } });
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let projections = [];
  engine.formalGameProjections = () => projections;
  automation = createFormalAutomation({ engine, db, projections: () => projections });
  const input = () => ({ roomId: id, state: { projections } });
  const view = i => automation.visible(id, { playerId: ids[i] });
  const complete = (i, requirement, reportType, values) => {
    assert.ok(requirement, `player ${i + 1} needs ${reportType}`);
    automation.complete(input(), { playerId: ids[i] }, { complete: true,
      requirementKey: requirement.key, reportType, values }).persistExtra();
  };
  automation.run(input()).persistExtra();
  const run = () => automation.run(input()).persistExtra();
  const recruit = () => {
    projections = [{ roomId: id, roundNumber: room().roundNumber, ownerPlayerId: ids[7],
      boundSessionId: 'lion-review-stream', localGamePlayerId: 8, identity: { status: 'verified' },
      bindings: Object.fromEntries(ids.map((playerId, i) => [i + 1, playerId])), _journal: [{
        factId: 'lion-review-recruit', kind: 'player_snapshot', payload: { kind: 'player_snapshot',
          sequence: 1, sessionId: 'lion-review-stream', gameRound: 11, phase: 'recruit', historical: false,
          data: { round: 11, boundary: 'round_start', players: ids.map((_, i) => ({ playerId: i + 1,
            placement: i + 1, health: 30 })) } },
      }] }];
    run();
  };
  // A trusted actual elimination in the effect round plus the explicit
  // elimination timing fact; neither ranks the room nor completes the decree.
  const death = (playerIndex = 7, gameRound = 11) => {
    projections[0]._journal.push({ factId: `lion-review-death-${playerIndex}`, kind: 'player_outcome',
      payload: { kind: 'player_outcome', sequence: projections[0]._journal.length + 1, sessionId: 'lion-review-stream',
        gameRound, phase: 'combat', historical: false,
        data: { playerId: playerIndex + 1, eliminated: true, playState: 'LOST', finalPlacement: playerIndex + 1 } } });
    engine.applyCompanionAction(id, { type: 'set_elimination_round', playerId: ids[playerIndex], gameRound });
    run();
  };
  const execute = (playerIndex = 7) => {
    act(playerIndex, 'acknowledge_skill_collaboration', { requestId: room().current.skills.find(item => item.playerId === ids[0]).id });
    engine.applyCompanionAction(id, { type: 'complete_skill_collaboration', requestId: room().current.skills.find(item => item.playerId === ids[0]).id });
    run();
  };
  const finish = () => {
    for (let i = 7; i >= 1; i--) {
      const requirement = view(i).requirements.find(item => item.kind === 'final_placements' && item.shared && item.manualPlayerIds.includes(ids[i]));
      if (requirement) complete(i, requirement, 'final_placements', { playerId: ids[i], rank: i + 1 });
      else assert.equal(room().current.rankings[i], ids[i]);
    }
    run();
    assert.equal(room().phase, 'postgame');
    for (let i = 1; i < 8; i++) {
      const requirement = view(i).requirements.find(item => item.kind === 'elimination_timing');
      if (requirement) complete(i, requirement, 'elimination_round', { playerId: ids[i], gameRound: 20 - i });
    }
  };
  return { engine, automation, id, ids, room, input, view, complete, recruit, death, execute, finish, run,
    get request() { return room().current.skills.find(item => item.playerId === ids[0]); } };
}

test('Lion ignores the living recruit-start ranking and audits the last actual elimination before eight real reviews', t => {
  const g = lionReview(t);
  assert.equal(runtimeSkillEffect(g.room(), g.request).awaitingTarget, true);
  g.recruit();
  assert.equal(runtimeSkillEffect(g.room(), g.request).awaitingTarget, true, 'a living recruit-start ranking never selects the target');
  assert.equal(g.request.collaboration, undefined);
  g.death();
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request).targetIds, [g.ids[7]]);
  const record = g.room().current.formalLionTargets[11].byRequestId[g.request.id];
  assert.equal(record.selection, 'last_actual_elimination');
  assert.equal(record.source, 'companion');
  assert.deepEqual(g.room().current.rankings, Array(8).fill(null));
  assert.deepEqual(g.room().current.combatEvents, []);
  assert.notEqual(g.request.executionConfirmed, true);
  assert.equal(g.room().current.formalExecutionPenalties?.length ?? 0, 0, 'no combat-start surrender judgment remains');
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[7]]);
  assert.equal(g.request.collaboration.completedAt, null);
  g.execute();
  assert.ok(g.request.collaboration.completedAt);
  g.finish();
  for (let i = 0; i < 8; i++) assert.deepEqual(g.view(i).requirements, []);
  for (const playerId of g.ids) g.automation.confirm(g.input(), { playerId }).persistExtra();
  assert.equal(g.room().phase, 'finished');
  assert.equal(g.room().rounds.length, 1);
  assert.equal(g.room().judges.length, 0);
});

test('old no-elimination Lion claims are rejected and a corrected real death timing requires eight fresh reviews', t => {
  const g = lionReview(t);
  g.recruit(); g.death(); g.execute(); g.finish();
  const before=g.engine.serialize();
  assert.throws(()=>g.engine.applyCompanionAction(g.id,{type:'record_formal_lion_target',requestId:g.request.id,
    gameRound:11,noElimination:true}),/不能以无人淘汰/);
  assert.deepEqual(g.engine.serialize(),before);
  for (const playerId of g.ids.slice(0, 7)) g.automation.confirm(g.input(), { playerId }).persistExtra();
  assert.equal(g.view(0).review.confirmedPlayerIds.length, 7);
  g.engine.applyCompanionAction(g.id, { type: 'set_elimination_round', playerId: g.ids[7], gameRound: 12 });
  g.automation.run(g.input()).persistExtra();
  assert.notDeepEqual(runtimeSkillEffect(g.room(), g.request).targetIds, [g.ids[7]],
    'a corrected death outside the effect round no longer makes that player the decree target');
  assert.deepEqual(g.view(0).review.confirmedPlayerIds, []);
  assert.throws(() => g.automation.guard(g.room()), error => error.status === 409);
});
