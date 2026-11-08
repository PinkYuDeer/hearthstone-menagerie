import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, deriveScores, canAdvance, canDraft, evaluateLifecycleAction, projectPreparation,
  recordDeclarationWaivers, createRoomFacts } from '#server/engine/rules/index.mjs';
import { migrateLegacyObligations } from '#scripts/dev/rules/legacy-obligations.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';
import { sourceScenario, secondRound, declare, rank } from '#test/server/support/room.mjs';

const derive = (s, state = null) => deriveScores(RULE_SET, state
  ? { ...s.room, current: { ...s.room.current, obligations: state.obligationState ?? state.obligations ?? state,
    declarationWaivers: state.declarationWaivers ?? Object.fromEntries((state.records?.decisions ?? [])
      .filter(row => row.kind === 'declarationWaiver').map(row => [row.transaction.id, row.transaction])) } } : s.room);
const progressFields = ['participants', 'requiredCount', 'submittedCount', 'confirmedCount', 'waitingIds', 'pendingCount'];
const compareProgress = (actual, expected) => {
  for (const key of progressFields) assert.deepEqual(actual[key], expected[key], key);
};

for (const enabled of [false, true]) test(`lifecycle G12/G13: confirmation ${enabled} → current list permits start; stale list follows confirmation policy`, () => {
  const s = sourceScenario('deer', 'native', enabled ? { pregameConfirmationVersion: 1 } : {}), first = derive(s);
  const preparation = projectPreparation(s.room, first, 'pre');
  compareProgress(preparation, pregamePreparation(s.room));
  const stale = preparation.waitingIds;
  const allowed = evaluateLifecycleAction(s.room, first, 'start_game', { skipPregamePlayerIds: stale });
  assert.equal(allowed.ok, true); assert.equal(allowed.to, 'playing');
  declare(s, { targetId: s.id(2) });
  const changed = derive(s), current = projectPreparation(s.room, changed, 'pre');
  compareProgress(current, pregamePreparation(s.room));
  const invalid = evaluateLifecycleAction(s.room, changed, 'start_game', { skipPregamePlayerIds: stale });
  assert.equal(invalid.ok, !enabled);
  if (enabled) assert.ok(invalid.blockers.some(row => row.category === 'declaration'));
  const payload = { skipPregamePlayerIds: current.waitingIds };
  const before = JSON.stringify(s.room);
  const state = recordDeclarationWaivers(s.room, changed, 'pregame', 'playing', payload,
    { id: 'start', at: 'command-time', actorRole: 'judge' });
  assert.equal(JSON.stringify(s.room), before);
  s.act('start_game', payload);
  assert.equal(s.room.phase, 'playing'); assert.ok(Object.keys(state).length);
});

test('lifecycle G12: actual pending goshawk declaration → public review blocker cannot be waived', () => {
  const s = sourceScenario('goshawk', 'native');
  s.act('request_skill', { payload: {} }, s.players[0]);
  const q = s.room.current.skills.find(row => row.playerId === s.id(0)); assert.equal(q.status, 'pending');
  const projection = derive(s), preparation = projectPreparation(s.room, projection, 'pre');
  compareProgress(preparation, pregamePreparation(s.room));
  const gate = evaluateLifecycleAction(s.room, projection, 'start_game', { skipPregamePlayerIds: preparation.waitingIds });
  assert.equal(gate.ok, false); assert.ok(gate.blockers.some(row => row.category === 'review'));
  assert.equal(gate.blockers.some(row => Object.hasOwn(row, 'content') || Object.hasOwn(row, 'query')), false);
});

for (const enabled of [false, true]) test(`lifecycle G14/G15: postgame confirmation ${enabled} → real review and current waiver permit settlement and commit`, () => {
  const s = sourceScenario('spider', 'native', enabled ? { postgameConfirmationVersion: 1 } : {}), q = declare(s, { targetId: s.id(3) });
  s.act('start_game');
  const missing = evaluateLifecycleAction(s.room, derive(s), 'finish_game');
  assert.equal(missing.ok, false); assert.ok(missing.blockers.some(row => row.code === 'rankings'));
  rank(s);
  const finish = evaluateLifecycleAction(s.room, derive(s), 'finish_game');
  assert.equal(finish.ok, true); assert.equal(finish.to, 'postgame');
  s.act('finish_game');
  assert.equal(evaluateLifecycleAction(s.room, derive(s), 'prepare_settlement').ok, false);
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true }, s.players[0]);
  const pending = evaluateLifecycleAction(s.room, derive(s), 'prepare_settlement');
  assert.equal(pending.ok, false); assert.ok(pending.blockers.some(row => row.category === 'postgameCheck'));
  s.act('resolve_postgame_combat_check', { skillRequestId: q.id, approved: true });
  // R1.5：旧技能局后审核不等于物理选手的完整击杀范围。
  s.act('record_rule_fact', { kind: 'kill.coverage',
    key: { playerId: s.id(3), metric: 'kills', fromRound: 1,
      throughRound: createRoomFacts(s.room).get('game.terminal', { kind: 'rules' }).value },
    value: { closed: true, complete: true, noTrigger: true }, operationId: 'lifecycle-physical-coverage' });
  const approved = derive(s), preparation = projectPreparation(s.room, approved, 'post', { isJudge: true });
  compareProgress(preparation, postgamePreparation(s.room));
  const payload = { skipPostgamePlayerIds: preparation.waitingIds };
  assert.equal(evaluateLifecycleAction(s.room, approved, 'prepare_settlement', payload).ok, true);
  // Pure shadow transaction output is handed to the next derivation; the real
  // engine remains on the old authority until release stage5a.
  const state = recordDeclarationWaivers(s.room, approved, 'postgame', 'settlement', payload,
    { id: 'prepare', at: 'command-time', actorRole: 'judge' });
  s.act('prepare_settlement', payload);
  assert.equal(evaluateLifecycleAction(s.room, derive(s, state), 'confirm_settlement').ok, true);
  const back = evaluateLifecycleAction(s.room, derive(s, state), 'back_to_results');
  assert.equal(back.ok, true); assert.equal(back.to, 'postgame');
  s.act('back_to_results');
  assert.equal(s.room.phase, back.to);
});

test('lifecycle early finish G24: existing confirmed archive → abandon current game; overtime and stale phase remain guarded', () => {
  const s = sourceScenario('deer', 'native');
  const before = JSON.stringify(s.room.rounds), initial = derive(s);
  assert.equal(evaluateLifecycleAction(s.room, initial, 'finish_match').ok, true);
  assert.equal(evaluateLifecycleAction(s.room, initial, 'add_overtime').ok, false);
  assert.equal(canAdvance(s.room, initial, 'playing', 'settlement').ok, false);
  s.act('finish_match');
  assert.equal(JSON.stringify(s.room.rounds), before);
  assert.equal(evaluateLifecycleAction(s.room, derive(s), 'add_overtime').ok, true);
});

test('preparation privacy: public progress → no private postgame request details; judge sees own review controls', () => {
  const s = sourceScenario('spider', 'native'); declare(s, { targetId: s.id(3) });
  s.act('start_game'); rank(s); s.act('finish_game');
  const projection = derive(s), safe = projectPreparation(s.room, projection, 'post');
  assert.deepEqual(safe.combatChecks, []); assert.deepEqual(safe.pandaReviews, []);
  assert.ok(projectPreparation(s.room, projection, 'post', { isJudge: true }).combatChecks.length);
  assert.equal(JSON.stringify(safe).includes('targetId'), false);
  assert.equal(JSON.stringify(safe).includes('animalKey'), false);
  const god = sourceScenario('panda', 'god'); god.act('start_game'); rank(god); god.act('finish_game');
  const godProjection = derive(god), hidden = projectPreparation(god.room, godProjection, 'post');
  assert.deepEqual(hidden.pandaReviews, []);
  assert.equal(hidden.pandaReviewCount, 0);
  assert.ok(projectPreparation(god.room, godProjection, 'post', { isJudge: true }).pandaReviewCount > 0);
  const rooster = sourceScenario('rooster', 'god'); rooster.act('start_game');
  rank(rooster, [0, 1, 2, 3, 4, 5, 6, 7]); rooster.act('finish_game');
  const roosterProjection = derive(rooster), armor = projectPreparation(rooster.room, roosterProjection, 'post');
  assert.deepEqual(armor.armorChecks, []); assert.equal(armor.armorReady, false);
  const q = s.room.current.skills.find(row => row.playerId === s.id(0) && row.actorType !== 'god');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true }, s.players[0]);
  const pending = projectPreparation(s.room, derive(s), 'post');
  assert.equal(pending.combatPendingCount, 0);
  assert.equal(projectPreparation(s.room, derive(s), 'post', { isJudge: true }).combatPendingCount, 1);
});

test('declaration waiver: empty first scope is recorded → command ID cannot later approve a different missing list', () => {
  const s = secondRound(['deer', 'elephant', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog'],
    'turtle', { pregameConfirmationVersion: 1 });
  const q = declare(s, { targetId: s.id(1) }), first = derive(s);
  const tx = { id: 'empty-start-command', at: 'old-time', actorRole: 'judge' };
  const state = recordDeclarationWaivers(s.room, first, 'pregame', 'playing', { skipPregamePlayerIds: [] }, tx);
  s.act('withdraw_skill', { requestId: q.id }, s.players[0]);
  assert.throws(() => recordDeclarationWaivers(s.room, derive(s, state), 'pregame', 'playing',
    { skipPregamePlayerIds: [s.id(0)] }, tx), /replay conflicts/);
});

test('rabbit G11: genuine judge execution without digital acknowledgements → finish allowed, acknowledgement records stay absent', () => {
  const s = sourceScenario('rabbit', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  s.act('complete_skill_collaboration', { requestId: q.id }); rank(s);
  const initial = derive(s), d = derive(s, migrateLegacyObligations(s.room, initial.obligations));
  const ack = Object.values(d.obligationState).filter(row => row.useId === q.id && row.kind === 'acknowledge');
  assert.ok(ack.some(row => row.state === 'open'));
  assert.equal(evaluateLifecycleAction(s.room, d, 'finish_game').ok, true);
});

test('rabbit optional receipts: absent digital acknowledgements → progression allowed; mechanical execution and screenshots still block', () => {
  const s = sourceScenario('rabbit', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 }); rank(s);
  const first = derive(s), d = derive(s, migrateLegacyObligations(s.room, first.obligations));
  assert.ok(Object.values(d.obligationState).some(row => row.useId === q.id && row.kind === 'acknowledge'
    && row.state === 'open'));
  assert.equal(evaluateLifecycleAction(s.room, d, 'finish_game').ok, true);
  // Storage-boundary variants express independent requirements, not fabricated receipts.
  for (const extra of ['evidence', 'mechanical']) {
    const room = structuredClone(s.room);
    if (extra === 'evidence') room.current.skills.find(row => row.id === q.id).evidenceRequired = true;
    else room.formalCompanion = { enabled: true };
    const blocked = evaluateLifecycleAction(room, deriveScores(RULE_SET, room), 'finish_game');
    assert.equal(blocked.ok, false, extra);
    assert.ok(blocked.blockers.some(row => row.code === (extra === 'evidence' ? 'evidence' : 'confirmExecution')));
  }
});

test('declaration waiver: same command replays unchanged; declaration then withdrawal cannot reuse its old approval', () => {
  const s = secondRound(['deer', 'elephant', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog'],
    'turtle', { pregameConfirmationVersion: 1 });
  const first = derive(s), payload = { skipPregamePlayerIds: [s.id(0)] };
  const tx = { id: 'start-command', at: 'original-time', actorRole: 'judge' };
  const state = recordDeclarationWaivers(s.room, first, 'pregame', 'playing', payload, tx);
  assert.deepEqual(recordDeclarationWaivers(s.room, first, 'pregame', 'playing', payload, tx), state);
  assert.deepEqual(recordDeclarationWaivers(s.room, derive(s, state), 'pregame', 'playing', payload, tx), state);
  const q = declare(s, { targetId: s.id(1) }), declared = derive(s, state);
  s.act('withdraw_skill', { requestId: q.id }, s.players[0]);
  const withdrawn = derive(s, declared);
  assert.throws(() => recordDeclarationWaivers(s.room, withdrawn, 'pregame', 'playing', payload, tx), /replay conflicts/);
  const fresh = recordDeclarationWaivers(s.room, withdrawn, 'pregame', 'playing', payload,
    { ...tx, id: 'new-start-command', at: 'fresh-time' });
  assert.ok(Object.values(fresh.obligations).some(row => row.receipts.some(receipt => receipt.at === 'fresh-time')));
});

test('G14/G24 pending supplemental fact → preparation allowed, archive confirmation and overtime blocked until review', () => {
  const s = sourceScenario('deer', 'native'); s.act('start_game'); rank(s); s.act('finish_game');
  s.act('submit_settlement_fact', { operationId: 'pending-fact-operation-0001',
    fact: { type: 'health_loss', subjectId: s.id(0), targetId: s.id(1), gameRound: 10, value: 3 } }, s.players[0]);
  assert.equal(evaluateLifecycleAction(s.room, derive(s), 'prepare_settlement').ok, true);
  s.act('prepare_settlement');
  for (const action of ['confirm_settlement', 'add_overtime']) {
    const gate = evaluateLifecycleAction(s.room, derive(s), action);
    assert.equal(gate.ok, false); assert.ok(gate.blockers.some(row => row.category === 'review'));
    assert.throws(() => s.act(action), { status: 409 });
  }
  const fact = s.room.current.settlementFacts[0];
  s.act('review_settlement_fact', { operationId: 'review-fact-operation-0001', factId: fact.id, version: fact.version,
    approved: true, note: 'confirmed controlled test fact' });
  assert.equal(evaluateLifecycleAction(s.room, derive(s), 'confirm_settlement').ok, true);
});

test('lifecycle roster gate: draft actions need eight active unique seats until the roster locks', () => {
  const player = (seat, membership = 'active') => ({ id: `p${seat}`, seat, membership });
  const room = (players, extra = {}) => ({ players, rounds: [], workflowVersion: 2, phase: 'lobby', ...extra });
  const eight = Array.from({ length: 8 }, (_, index) => player(index + 1));
  assert.equal(canDraft(room(eight)).ok, true);
  assert.equal(canDraft(room(eight.slice(0, 7))).ok, false);
  assert.equal(canDraft(room([...eight.slice(0, 7), player(1)])).ok, false);
  assert.equal(canDraft(room([...eight.slice(0, 7), player(8, 'left')])).ok, false);
  assert.ok(canDraft(room(eight.slice(0, 7))).blockers.some(row => row.category === 'invariant'));
  const locked = { players: [player(1, 'left'), ...eight.slice(1)], rounds: [{ number: 1 }], workflowVersion: 2, phase: 'playing' };
  assert.equal(canDraft(locked).ok, true);
});
