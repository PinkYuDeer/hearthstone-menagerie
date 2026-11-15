import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { POSTGAME_DECISION_COMMANDS } from '#server/engine/room/commands/postgame-decisions.mjs';
import { PLAYING_FACT_COMMANDS } from '#server/engine/room/commands/playing-facts.mjs';
import { INGEST_COMMANDS } from '#server/engine/room/commands/ingest.mjs';
import { room, setup, physicalFact, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { bindExecutionPenalty } from '#server/engine/rules/kernel/execution-penalties.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';

const commandSet = POSTGAME_DECISION_COMMANDS;
const init = (input = room({ phase: 'postgame' }), options = {}) => setup(commandSet, options, input);
const raw = f => f.engine.getPrivateRoom('room');
const snapshot = f => f.engine.serialize();
function earlyRoom() {
  const input = room(); input.current.records.observations.scope = { roomId: input.id, roomRound: 1, attemptId: null, gameUuid: 'early-game' };
  input.current.records.draft.godAnimalKey = 'bear'; input.current.records.facts.physicalPlacements = [...ids];
  input.current.records.facts.eliminationRounds = Object.fromEntries(ids.slice(1).map(id => [id, 6]));
  const scope = { roomId: input.id, roomRound: 1, attemptId: null, gameUuid: 'early-game' };
  input.current.records.facts.settlementOwnership = { scope,
    placements: Object.fromEntries(ids.map((id, index) => [id, { authority: 'human', value: index + 1 }])),
    slots: Object.fromEntries(ids.map((id, index) => [index + 1, { authority: 'human', value: id }])),
    eliminations: Object.fromEntries(ids.slice(1).map(id => [id, { authority: 'human', value: 6 }])) };
  return input;
}
function pandaRoom(withUse = false) {
  const input = room({ phase: 'postgame' });
  input.current.records.draft.picks.A = 'panda'; input.current.records.facts.physicalPlacements = [...ids];
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  if (withUse) input.current.records.decisions.declarationReviews.push({ id: 'actual-panda-use', status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at, abilityRef: { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'panda' } });
  return input;
}
function submitted(f) {
  f.act('submit_settlement_fact', { operationId: 'postgame-supplement-operation-01',
    fact: { type: 'health_loss', subjectId: 'A', targetId: 'B', gameRound: 10, value: 7, note: 'actual observed damage' } }, 'player-A');
  return f.engine.getRoom('room', 'judge').current.settlementFacts[0];
}

test('early end is a separate exact-candidate human decision with scope and append-only withdrawal history', () => {
  const f = init(earlyRoom()), candidate = raw(f).current.earlyGameEndConfirmation, calls = f.calls.length;
  assert.ok(candidate);
  f.act('review_early_game_end', { decision: 'confirm', gameRound: candidate.gameRound, evidenceDigest: candidate.evidenceDigest,
    confirmedComplete: true, note: 'verified all eight physical outcomes' });
  assert.equal(f.calls.length - calls, 1); assert.equal(raw(f).current.records.decisions.earlyEndDecision.decision, 'confirm');
  assert.equal(raw(f).current.records.decisions.earlyEndDecision.reviewedAt, at); assert.equal(raw(f).current.records.decisions.earlyEndDecision.reviewedBy.id, 'J');
  assert.equal(raw(f).current.records.decisions.earlyEndDecision.scope.gameUuid, 'early-game');
  const latest = raw(f).current.earlyGameEndConfirmation;
  f.act('review_early_game_end', { decision: 'withdraw', gameRound: latest.gameRound, evidenceDigest: latest.evidenceDigest, note: 'recheck actual end' });
  assert.deepEqual(raw(f).current.records.decisions.earlyEndHistory.map(row => row.decision), ['confirm', 'withdraw']);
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
  assert.deepEqual(raw(f).current.records.decisions.declarationReviews, []);
  const ruling = raw(f).current.records.decisions.ruleHistory[0];
  assert.equal(ruling.kind, 'panda_adjudication'); assert.equal(ruling.instanceId, 'native:A:panda'); assert.equal(ruling.actor.id, 'J');
  assert.equal(raw(f).current.skillResults.find(row => row.playerId === 'B').skillDelta, -1);
  assert.equal(raw(f).current.skillResults.find(row => row.playerId === 'C').skillDelta, 0);
});

test('real panda use keeps source/payload history; clearing an explicit ruling uses empty input arrays rather than a derived status', () => {
  const f = init(pandaRoom(true));
  f.act('adjudicate_panda', { requestId: 'actual-panda-use', payload: { overrides: [{ playerId: 'B', delta: 0 }], simultaneousPlayerIds: ['C'] } });
  f.act('adjudicate_panda', { requestId: 'actual-panda-use', payload: { overrides: [], simultaneousPlayerIds: [] } });
  const use = raw(f).current.records.decisions.declarationReviews[0];
  assert.deepEqual(use.payload.overrides, []); assert.equal(use.status, 'approved'); assert.equal(use.executionConfirmed, undefined);
  assert.equal(use.judgeUpdates.length, 2); assert.equal(raw(f).current.records.decisions.ruleHistory.length, 2);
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
  assert.equal(f.calls.length - calls, 1); assert.equal(raw(f).current.records.decisions.reportReviews.settlementClaims[0].status, 'approved');
  assert.equal(raw(f).current.records.decisions.reportReviews.settlementClaims[0].review.actor.role, 'judge');
  f.act('revise_settlement_fact', { factId: fact.id, version: 2, fact: { ...fact.fact, value: 9 }, operationId: 'postgame-revise-operation-0001' }, 'player-A');
  f.act('withdraw_settlement_fact', { factId: fact.id, version: 3, note: 'withdraw wrong occurrence', operationId: 'postgame-withdraw-operation-01' }, 'player-A');
  const saved = f.engine.getRoom('room', 'judge').current.settlementFacts[0];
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
  const observationRepository = createObservationRepository();
  authorAutomaticField(input, 'formalExecutionPenalties', [structuredClone(record)], record.scope, observationRepository);
  const f = init(input, { observationRepository }), before = raw(f).current.obligations;
  f.act('review_formal_execution_penalty', { penaltyId: record.id, active: false, note: 'real resource exception', version: 1 });
  const reviewed = raw(f).current.records.decisions.executionPenaltyReviews[0];
  assert.equal(reviewed.active, false); assert.equal(reviewed.obligationReview.actorRole, 'judge'); assert.equal(reviewed.obligationReview.actorId, 'J');
  assert.equal(reviewed.obligationReview.sources[0].digest, record.obligationBindings[0].digest);
  assert.deepEqual(raw(f).current.obligations, before);
});

test('unbound legacy penalties and foreign scopes cannot be silently rebound during review', () => {
  const input = room({ cat: true, phase: 'postgame' }), observationRepository = createObservationRepository();
  authorAutomaticField(input, 'formalExecutionPenalties', [{ id: 'unbound', playerId: 'B', gameRound: 2,
    requirement: 'do_not_upgrade_tavern', delta: -3, active: true, sourceRequestIds: ['cat-use'] }], { roomId: input.id, roomRound: 1, attemptId: null, gameUuid: null }, observationRepository);
  const f = init(input, { observationRepository }), before = snapshot(f);
  assert.throws(() => f.act('review_formal_execution_penalty', { penaltyId: 'unbound', active: true, note: 'cannot fake binding' }), { status: 409 });
  assert.deepEqual(snapshot(f), before);
});

// Both replacements below use only public judge commands over synthetic room
// inputs: no sealed companion snapshot, no fabricated ingest evidence.
const manualCommands = [...POSTGAME_DECISION_COMMANDS, ...PLAYING_FACT_COMMANDS, ...INGEST_COMMANDS];
const manual = (input, options = {}) => setup(manualCommands, options, input);
function rabbitRoom() {
  const input = room({ phase: 'playing' });
  input.current.records.draft.picks.A = 'rabbit';
  input.current.records.declarations.uses.push(submittedUse({ id: 'rabbit-use', playerId: 'A', animalKey: 'rabbit', kind: 'use', payload: { gameRound: 1, effectiveRound: 2 }, submittedAt: at }));
  input.current.records.decisions.declarationReviews.push({ id: 'rabbit-use', status: 'approved', reviewAuthority: 'human', judgeUpdates: [] });
  return input;
}
function foxRoom() {
  const input = room({ phase: 'playing' });
  input.current.records.draft.picks.A = 'fox';
  input.current.records.declarations.uses.push(submittedUse({ id: 'fox-use', playerId: 'A', animalKey: 'fox', kind: 'use', payload: { gameRound: 1, effectiveRound: 2 }, submittedAt: at }));
  input.current.records.decisions.declarationReviews.push({ id: 'fox-use', status: 'approved', reviewAuthority: 'human', judgeUpdates: [] });
  return input;
}
function affordabilityFixture() {
  const f = manual(rabbitRoom());
  f.act('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 12 },
    operationId: 'postgame-affordability-terminal-01' });
  f.act('record_rule_fact', { kind: 'tavern.upgrade', key: { playerId: 'B', gameRound: 2 },
    value: { upgraded: false, fromTier: 2, toTier: 2, explicitEvent: false }, operationId: 'postgame-affordability-upgrade-01' });
  f.act('record_formal_upgrade_affordability', { requestId: 'rabbit-use', playerId: 'B', gameRound: 2,
    assessment: { upgradeCost: 10, availableCoins: 1, boardMinionCount: 1, handMinionCount: 1,
      coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0, canUpgrade: false },
    acceptedCannotUpgrade: true, note: '完整资源观测' });
  return f;
}
const activeUpgradePenalty = f => raw(f).current.ruleProjection.executionPenalties.filter(row =>
  row.playerId === 'B' && row.requirement === 'upgrade_tavern' && row.active);

test('review_formal_upgrade_affordability revises the current tavern.affordability rule fact and the same derivation reflects the new penalty', () => {
  const f = affordabilityFixture();
  const before = raw(f).current.records.facts.entries.find(row => row.kind === 'tavern.affordability');
  assert.equal(before.value.exceptionAccepted, true); assert.equal(before.version, 1);
  assert.deepEqual(activeUpgradePenalty(f), []);
  f.act('review_formal_upgrade_affordability', { requestId: 'rabbit-use', playerId: 'B', gameRound: 2,
    acceptedCannotUpgrade: false, note: '裁判确认应当升本', operationId: 'postgame-affordability-review-01' });
  const saved = raw(f).current.records.facts.entries.find(row => row.kind === 'tavern.affordability');
  assert.equal(saved.value.exceptionAccepted, false); assert.equal(saved.version, 2);
  assert.deepEqual(saved.history.map(row => row.value.exceptionAccepted), [true, false]);
  const review = raw(f).current.records.decisions.ruleHistory.at(-1);
  assert.equal(review.kind, 'upgrade_affordability_review'); assert.equal(review.acceptedCannotUpgrade, false);
  assert.equal(review.factId, saved.id);
  assert.equal(activeUpgradePenalty(f).length, 1); assert.equal(activeUpgradePenalty(f)[0].delta, -3);
});

test('review_formal_upgrade_affordability rejects forged reviewers, missing facts, wrong rounds and an unstated decision without record changes', () => {
  const f = affordabilityFixture(), before = snapshot(f), calls = f.calls.length;
  assert.throws(() => f.act('review_formal_upgrade_affordability', { requestId: 'rabbit-use', playerId: 'B', gameRound: 2,
    acceptedCannotUpgrade: false, note: 'forged reviewer' }, 'player-A'), { status: 403 });
  assert.throws(() => f.act('review_formal_upgrade_affordability', { requestId: 'rabbit-use', playerId: 'C', gameRound: 2,
    acceptedCannotUpgrade: false, note: 'no rule fact' }), { status: 409 });
  assert.throws(() => f.act('review_formal_upgrade_affordability', { requestId: 'rabbit-use', playerId: 'B', gameRound: 3,
    acceptedCannotUpgrade: false, note: 'wrong effect round' }), { status: 409 });
  assert.throws(() => f.act('review_formal_upgrade_affordability', { requestId: 'rabbit-use', playerId: 'B', gameRound: 2,
    note: 'missing decision' }), { status: 400 });
  assert.deepEqual(snapshot(f), before); assert.equal(f.calls.length, calls);
});

test('the old execution-evidence review decision is expressed by a judge-recorded physical fact and the derived catalog penalty in a manual-only room', () => {
  const f = manual(foxRoom());
  f.act('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 12 },
    operationId: 'postgame-execution-terminal-01' });
  f.act('bind_formal_fox_opponent', { requestId: 'fox-use', targetId: 'B', gameRound: 2, source: 'manual' });
  f.act('record_rule_fact', { kind: 'board.minionCount', key: { playerId: 'B', gameRound: 2 },
    value: { count: 7, cannotPlay: false }, operationId: 'postgame-execution-board-01' });
  assert.equal(raw(f).current.ruleProjection.executionStates['fox-use'].executionStatus, 'violation');
  const [penalty] = raw(f).current.ruleProjection.executionPenalties.filter(row => row.playerId === 'B'
    && row.requirement === 'maximum_six_minions' && row.active);
  assert.ok(penalty); assert.equal(penalty.delta, -3);
  assert.deepEqual(raw(f).current.formalExecutionEvidence ?? [], []);
  const calls = f.calls.length;
  f.act('review_formal_execution_penalty', { penaltyId: penalty.id, active: false, note: '真实裁判复核撤销' });
  assert.equal(raw(f).current.ruleProjection.executionPenalties.some(row => row.playerId === 'B'
    && row.requirement === 'maximum_six_minions' && row.active), false);
  assert.ok(f.calls.length > calls);
});

test('the old target-conflict confirmation is expressed by the authoritative target command in a manual-only room', () => {
  const input = room({ phase: 'playing' });
  input.current.records.draft.picks.A = 'viper';
  input.current.records.declarations.uses.push(submittedUse({ id: 'viper-use', playerId: 'A', animalKey: 'viper', kind: 'use', payload: { gameRound: 3, targetRank: 2 }, submittedAt: at }));
  input.current.records.decisions.declarationReviews.push({ id: 'viper-use', status: 'approved', reviewAuthority: 'human', payload: {}, judgeUpdates: [] });
  const f = manual(input), calls = f.calls.length;
  f.act('confirm_viper_target', { requestId: 'viper-use', payload: { targetId: 'B' } });
  const saved = raw(f).current.records.decisions.declarationReviews.find(row => row.id === 'viper-use');
  assert.equal(saved.payload.targetId, 'B');
  assert.equal(saved.judgeUpdates.at(-1).kind, 'viper_target_confirmation');
  assert.equal(saved.judgeUpdates.at(-1).payload.targetId, 'B');
  assert.ok(f.calls.length > calls);
});
