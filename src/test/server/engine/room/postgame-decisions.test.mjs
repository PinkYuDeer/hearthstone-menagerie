import test from 'node:test';
import assert from 'node:assert/strict';
import { POSTGAME_DECISION_COMMANDS } from '#server/engine/room/commands/postgame-decisions.mjs';
import { room, setup, physicalFact, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { bindExecutionPenalty } from '#server/engine/rules/kernel/execution-penalties.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';

const commandSet = POSTGAME_DECISION_COMMANDS;
const init = (input = room({ phase: 'postgame' }), options = {}) => setup(commandSet, options, input);
const raw = f => f.engine.getPrivateRoom('room');
const snapshot = f => f.engine.serialize();
function earlyRoom() {
  const input = room(); input.workflowVersion = 2; input.formalCompanion = { enabled: true, version: 2, roomRound: 1, gameUuid: 'early-game' };
  input.current.god.borrowedRoleId = legacyIdFor('bear'); input.current.physicalRankings = [...ids];
  input.current.eliminationRounds = Object.fromEntries(ids.slice(1).map(id => [id, 6]));
  const scope = { roomId: input.id, roomRound: 1, attemptId: null, gameUuid: 'early-game' };
  input.current.ingestSettlementLedger = { scope, ownership: {
    placements: Object.fromEntries(ids.map((id, index) => [id, { authority: 'human', value: index + 1 }])),
    slots: Object.fromEntries(ids.map((id, index) => [index + 1, { authority: 'human', value: id }])),
    eliminations: Object.fromEntries(ids.slice(1).map(id => [id, { authority: 'human', value: 6 }])) } };
  return input;
}
function pandaRoom(withUse = false) {
  const input = room({ phase: 'postgame' }); input.workflowVersion = 2;
  input.current.picks.A = legacyIdFor('panda'); input.current.physicalRankings = [...ids];
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  if (withUse) input.current.skills.push({ id: 'actual-panda-use', playerId: 'A', roleId: legacyIdFor('panda'),
    kind: 'use', status: 'approved', payload: {}, resolvedAt: at, createdAt: at });
  return input;
}
function submitted(f) {
  f.act('submit_settlement_fact', { operationId: 'postgame-supplement-operation-01',
    fact: { type: 'health_loss', subjectId: 'A', targetId: 'B', gameRound: 10, value: 7, note: 'actual observed damage' } }, 'player-A');
  return raw(f).current.settlementFacts[0];
}

test('early end is a separate exact-candidate human decision with scope and append-only withdrawal history', () => {
  const f = init(earlyRoom()), candidate = raw(f).current.earlyGameEndConfirmation, calls = f.calls.length;
  assert.ok(candidate);
  f.act('review_early_game_end', { decision: 'confirm', gameRound: candidate.gameRound, evidenceDigest: candidate.evidenceDigest,
    confirmedComplete: true, note: 'verified all eight physical outcomes' });
  assert.equal(f.calls.length - calls, 1); assert.equal(raw(f).current.manualEarlyGameEnd.decision, 'confirm');
  assert.equal(raw(f).current.manualEarlyGameEnd.reviewedAt, at); assert.equal(raw(f).current.manualEarlyGameEnd.reviewedBy.id, 'J');
  assert.equal(raw(f).current.manualEarlyGameEnd.scope.gameUuid, 'early-game');
  const latest = raw(f).current.earlyGameEndConfirmation;
  f.act('review_early_game_end', { decision: 'withdraw', gameRound: latest.gameRound, evidenceDigest: latest.evidenceDigest, note: 'recheck actual end' });
  assert.deepEqual(raw(f).current.manualEarlyGameEndHistory.map(row => row.decision), ['confirm', 'withdraw']);
});

test('early end cannot be guessed from incomplete declarations, wrong digest, or an unconfirmed boolean', () => {
  const f = init(earlyRoom()), candidate = raw(f).current.earlyGameEndConfirmation, before = snapshot(f);
  assert.throws(() => f.act('review_early_game_end', { decision: 'confirm', gameRound: candidate.gameRound,
    evidenceDigest: 'a'.repeat(64), confirmedComplete: true }), { status: 409 });
  assert.throws(() => f.act('review_early_game_end', { decision: 'confirm', gameRound: candidate.gameRound,
    evidenceDigest: candidate.evidenceDigest }), { status: 400 });
  assert.throws(() => f.act('review_early_game_end', { decision: 'confirm', gameRound: candidate.gameRound,
    evidenceDigest: candidate.evidenceDigest, confirmedComplete: true }, 'player-A'), { status: 403 });
  assert.deepEqual(snapshot(f), before);
});

test('passive panda adjudication records a real grant-bound human ruling without manufacturing a use and changes the existing rule result', () => {
  const f = init(pandaRoom()), prior = raw(f).current.skillResults.find(row => row.playerId === 'B').skillDelta;
  assert.equal(prior, 1);
  f.act('adjudicate_panda', { playerId: 'A', payload: { overrides: [{ playerId: 'B', delta: -1, reason: 'earlier actual elimination' }],
    simultaneousPlayerIds: ['C'] }, note: 'physical timing ruling' });
  assert.deepEqual(raw(f).current.skills, []);
  const ruling = raw(f).current.manualRuleHistory[0];
  assert.equal(ruling.kind, 'panda_adjudication'); assert.equal(ruling.instanceId, 'native:A:panda'); assert.equal(ruling.actor.id, 'J');
  assert.equal(raw(f).current.skillResults.find(row => row.playerId === 'B').skillDelta, -1);
  assert.equal(raw(f).current.skillResults.find(row => row.playerId === 'C').skillDelta, 0);
});

test('real panda use keeps source/payload history; clearing an explicit ruling uses empty input arrays rather than a derived status', () => {
  const f = init(pandaRoom(true));
  f.act('adjudicate_panda', { requestId: 'actual-panda-use', payload: { overrides: [{ playerId: 'B', delta: 0 }], simultaneousPlayerIds: ['C'] } });
  f.act('adjudicate_panda', { requestId: 'actual-panda-use', payload: { overrides: [], simultaneousPlayerIds: [] } });
  const use = raw(f).current.skills[0];
  assert.deepEqual(use.payload.overrides, []); assert.equal(use.status, 'approved'); assert.equal(use.executionConfirmed, undefined);
  assert.equal(use.judgeUpdates.length, 2); assert.equal(raw(f).current.manualRuleHistory.length, 2);
});

test('panda rejects a foreign source, self-score changes, duplicate recipients, and non-judge rulings atomically', () => {
  const f = init(pandaRoom()), before = snapshot(f);
  for (const payload of [{ playerId: 'B', payload: { overrides: [] } }, { playerId: 'A', payload: { overrides: [{ playerId: 'A', delta: -1 }] } },
    { playerId: 'A', payload: { simultaneousPlayerIds: ['B', 'B'] } }]) assert.throws(() => f.act('adjudicate_panda', payload));
  assert.throws(() => f.act('adjudicate_panda', { playerId: 'A', payload: { overrides: [] } }, 'player-A'), { status: 403 });
  assert.deepEqual(snapshot(f), before);
});

test('settlement supplement retains authentic player submitter, injected identity/time, judge review and all original versions', () => {
  const f = init(), fact = submitted(f), calls = f.calls.length;
  assert.equal(fact.submitter.playerId, 'A'); assert.equal(fact.createdAt, at); assert.equal(fact.status, 'pending');
  assert.equal(fact.history[0].id.startsWith('server-event-'), true);
  f.act('review_settlement_fact', { factId: fact.id, version: 1, approved: true, note: 'verified exact observation', operationId: 'postgame-review-operation-0001' });
  assert.equal(f.calls.length - calls, 1); assert.equal(raw(f).current.settlementFacts[0].status, 'approved');
  assert.equal(raw(f).current.settlementFacts[0].review.actor.role, 'judge');
  f.act('revise_settlement_fact', { factId: fact.id, version: 2, fact: { ...fact.fact, value: 9 }, operationId: 'postgame-revise-operation-0001' }, 'player-A');
  f.act('withdraw_settlement_fact', { factId: fact.id, version: 3, note: 'withdraw wrong occurrence', operationId: 'postgame-withdraw-operation-01' }, 'player-A');
  const saved = raw(f).current.settlementFacts[0];
  assert.deepEqual(saved.history.map(row => row.version), [1, 2, 3, 4]);
  assert.deepEqual(saved.history.map(row => row.fact.value), [7, 7, 9, 9]); assert.equal(saved.status, 'withdrawn');
});

test('supplement replay skips derivation; stale versions, ownership forgery and wrong phase roll back every record', () => {
  const f = init(), fact = submitted(f), before = snapshot(f), calls = f.calls.length;
  submitted(f); assert.deepEqual(snapshot(f), before); assert.equal(f.calls.length, calls);
  assert.throws(() => f.act('revise_settlement_fact', { factId: fact.id, version: 99, fact: fact.fact, operationId: 'postgame-stale-operation-0001' }, 'player-A'), { status: 409 });
  assert.throws(() => f.act('withdraw_settlement_fact', { factId: fact.id, version: 1, note: 'forged owner', operationId: 'postgame-forged-operation-0001' }, 'player-B'), { status: 403 });
  assert.deepEqual(snapshot(f), before);
  const playing = init(room()); assert.throws(() => submitted(playing), { status: 409 });
});

test('execution penalty review binds real judge decision to the exact current obligation and never emits an execution receipt', () => {
  const input = room({ cat: true, phase: 'postgame' }), first = init(input), current = raw(first);
  const record = bindExecutionPenalty({ id: 'actual-penalty', playerId: 'B', gameRound: 2, requirement: 'do_not_upgrade_tavern',
    delta: -3, active: true, source: 'judge', sourceRequestIds: ['cat-use'],
    scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null } }, current.current.obligations, RULE_SET.constraints);
  input.current.formalExecutionPenalties = [structuredClone(record)];
  const f = init(input), before = raw(f).current.obligations;
  f.act('review_formal_execution_penalty', { penaltyId: record.id, active: false, note: 'real resource exception', version: 1 });
  const reviewed = raw(f).current.formalExecutionPenalties[0];
  assert.equal(reviewed.active, false); assert.equal(reviewed.obligationReview.actorRole, 'judge'); assert.equal(reviewed.obligationReview.actorId, 'J');
  assert.equal(reviewed.obligationReview.sources[0].digest, record.obligationBindings[0].digest);
  assert.deepEqual(raw(f).current.obligations, before);
});

test('unbound legacy penalties and foreign scopes cannot be silently rebound during review', () => {
  const input = room({ cat: true, phase: 'postgame' }); input.current.formalExecutionPenalties = [{ id: 'unbound', playerId: 'B', gameRound: 2,
    requirement: 'do_not_upgrade_tavern', delta: -3, active: true, sourceRequestIds: ['cat-use'] }];
  const f = init(input), before = snapshot(f);
  assert.throws(() => f.act('review_formal_execution_penalty', { penaltyId: 'unbound', active: true, note: 'cannot fake binding' }), { status: 409 });
  assert.deepEqual(snapshot(f), before);
});
