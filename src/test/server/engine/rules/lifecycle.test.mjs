import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, deriveScores, canAdvance, canDraft, evaluateLifecycleAction, projectPreparation,
  recordDeclarationWaivers, createRoomFacts } from '#server/engine/rules/index.mjs';
import { migrateLegacyObligations } from '#scripts/dev/rules/legacy-obligations.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { sourceScenario, secondRound, declare, rank } from '#test/server/support/room.mjs';

// Rule derivation and persisted records read the canonical room, not the
// redacted public DTO that the scenario getter exposes.
const raw = s => s.engine.getPrivateRoom(s.room.id);

const derive = (s, state = null) => deriveScores(RULE_SET, state
  ? { ...raw(s), current: { ...raw(s).current, obligations: state.obligationState ?? state.obligations ?? state,
    declarationWaivers: state.declarationWaivers ?? Object.fromEntries((state.records?.decisions ?? [])
      .filter(row => row.kind === 'declarationWaiver').map(row => [row.transaction.id, row.transaction])) } } : raw(s));
const progressFields = ['participants', 'requiredCount', 'submittedCount', 'confirmedCount', 'waitingIds', 'pendingCount'];
const compareProgress = (actual, expected) => {
  for (const key of progressFields) assert.deepEqual(actual[key], expected[key], key);
};

for (const enabled of [false, true]) test(`lifecycle G12/G13: confirmation ${enabled} → current list permits start; stale list follows confirmation policy`, () => {
  const s = sourceScenario('deer', 'native', enabled ? { pregameConfirmationVersion: 1 } : {}), first = derive(s);
  const preparation = projectPreparation(raw(s), first, 'pre');
  compareProgress(preparation, pregamePreparation(raw(s)));
  const stale = preparation.waitingIds;
  const allowed = evaluateLifecycleAction(raw(s), first, 'start_game', { skipPregamePlayerIds: stale });
  assert.equal(allowed.ok, true); assert.equal(allowed.to, 'playing');
  declare(s, { targetId: s.id(2) });
  const changed = derive(s), current = projectPreparation(raw(s), changed, 'pre');
  compareProgress(current, pregamePreparation(raw(s)));
  const invalid = evaluateLifecycleAction(raw(s), changed, 'start_game', { skipPregamePlayerIds: stale });
  assert.equal(invalid.ok, !enabled);
  if (enabled) assert.ok(invalid.blockers.some(row => row.category === 'declaration'));
  const payload = { skipPregamePlayerIds: current.waitingIds };
  const before = JSON.stringify(raw(s));
  const state = recordDeclarationWaivers(raw(s), changed, 'pregame', 'playing', payload,
    { id: 'start', at: 'command-time', actorRole: 'judge' });
  assert.equal(JSON.stringify(raw(s)), before);
  s.act('start_game', payload);
  assert.equal(raw(s).phase, 'playing'); assert.ok(Object.keys(state).length);
});

// 2026-11-08 约定：合法赛前声明经服务端校验后自动接受，不再产生“待审声明”。
// 保留本用例的公开流程：声明自动通过、派生准备项全部完成、开局门禁只认当前名单。
test('lifecycle G12: legal goshawk declaration auto-accepted → no pending review work blocks start', () => {
  const s = sourceScenario('goshawk', 'native');
  s.act('request_skill', { payload: {} }, s.players[0]);
  const q = raw(s).current.skills.find(row => row.playerId === s.id(0)); assert.equal(q.status, 'approved');
  const projection = derive(s), preparation = projectPreparation(raw(s), projection, 'pre');
  compareProgress(preparation, pregamePreparation(raw(s)));
  const review = Object.values(projection.obligationState).filter(row => row.kind === 'review'
    && row.content?.purpose === 'declaration' && row.content.ownerId === s.id(0));
  assert.ok(review.every(row => row.state === 'completed'));
  const gate = evaluateLifecycleAction(raw(s), projection, 'start_game', { skipPregamePlayerIds: preparation.waitingIds });
  assert.equal(gate.ok, true); assert.equal(gate.blockers.some(row => row.category === 'review'), false);
});

for (const enabled of [false, true]) test(`lifecycle G14/G15: postgame confirmation ${enabled} → real review and current waiver permit settlement and commit`, () => {
  const s = sourceScenario('spider', 'native', enabled ? { postgameConfirmationVersion: 1 } : {}), q = declare(s, { targetId: s.id(3) });
  s.act('start_game');
  const missing = evaluateLifecycleAction(raw(s), derive(s), 'finish_game');
  assert.equal(missing.ok, false); assert.ok(missing.blockers.some(row => row.code === 'rankings'));
  rank(s);
  const finish = evaluateLifecycleAction(raw(s), derive(s), 'finish_game');
  assert.equal(finish.ok, true); assert.equal(finish.to, 'postgame');
  s.act('finish_game');
  // R1.5：旧技能局后审核不等于物理选手的完整击杀范围；核对绑定当前事实摘要，
  // 因此物理事实必须先登记，再提交/审核局后核对。
  s.act('record_rule_fact', { kind: 'kill.coverage',
    key: { playerId: s.id(3), metric: 'kills', fromRound: 1,
      throughRound: createRoomFacts(raw(s)).get('game.terminal', { kind: 'rules' }).value },
    value: { closed: true, complete: true, noTrigger: true }, operationId: 'lifecycle-physical-coverage' });
  assert.equal(evaluateLifecycleAction(raw(s), derive(s), 'prepare_settlement').ok, false);
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true }, s.players[0]);
  const pending = evaluateLifecycleAction(raw(s), derive(s), 'prepare_settlement');
  assert.equal(pending.ok, false); assert.ok(pending.blockers.some(row => row.category === 'postgameCheck'));
  s.act('resolve_postgame_combat_check', { skillRequestId: q.id, approved: true });
  const approved = derive(s), preparation = projectPreparation(raw(s), approved, 'post', { isJudge: true });
  // 新层公开 DTO current.postgamePreparation 由同一 kernel 投影产生；旧 postgame.mjs
  // 只服务旧引擎，阶段08删除，不再作为新层对照。
  compareProgress(preparation, s.room.current.postgamePreparation);
  const payload = { skipPostgamePlayerIds: preparation.waitingIds };
  assert.equal(evaluateLifecycleAction(raw(s), approved, 'prepare_settlement', payload).ok, true);
  // Pure shadow transaction output is handed to the next derivation; the real
  // engine remains on the old authority until release stage5a.
  const state = recordDeclarationWaivers(raw(s), approved, 'postgame', 'settlement', payload,
    { id: 'prepare', at: 'command-time', actorRole: 'judge' });
  s.act('prepare_settlement', payload);
  assert.equal(evaluateLifecycleAction(raw(s), derive(s, state), 'confirm_settlement').ok, true);
  const back = evaluateLifecycleAction(raw(s), derive(s, state), 'back_to_results');
  assert.equal(back.ok, true); assert.equal(back.to, 'postgame');
  s.act('back_to_results');
  assert.equal(raw(s).phase, back.to);
});

test('lifecycle early finish G24: existing confirmed archive → abandon current game; overtime and stale phase remain guarded', () => {
  const s = sourceScenario('deer', 'native');
  const before = JSON.stringify(raw(s).rounds), initial = derive(s);
  assert.equal(evaluateLifecycleAction(raw(s), initial, 'finish_match').ok, true);
  assert.equal(evaluateLifecycleAction(raw(s), initial, 'add_overtime').ok, false);
  assert.equal(canAdvance(raw(s), initial, 'playing', 'settlement').ok, false);
  s.act('finish_match');
  assert.equal(JSON.stringify(raw(s).rounds), before);
  assert.equal(evaluateLifecycleAction(raw(s), derive(s), 'add_overtime').ok, true);
});

test('preparation privacy: public progress → no private postgame request details; judge sees own review controls', () => {
  const s = sourceScenario('spider', 'native'); declare(s, { targetId: s.id(3) });
  s.act('start_game'); rank(s); s.act('finish_game');
  const projection = derive(s), safe = projectPreparation(raw(s), projection, 'post');
  assert.deepEqual(safe.combatChecks, []); assert.deepEqual(safe.pandaReviews, []);
  assert.ok(projectPreparation(raw(s), projection, 'post', { isJudge: true }).combatChecks.length);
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
  const q = raw(s).current.skills.find(row => row.playerId === s.id(0) && row.actorType !== 'god');
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: true }, s.players[0]);
  const pending = projectPreparation(raw(s), derive(s), 'post');
  assert.equal(pending.combatPendingCount, 0);
  assert.equal(projectPreparation(raw(s), derive(s), 'post', { isJudge: true }).combatPendingCount, 1);
});

test('declaration waiver: empty first scope is recorded → command ID cannot later approve a different missing list', () => {
  const s = secondRound(['deer', 'elephant', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog'],
    'turtle', { pregameConfirmationVersion: 1 });
  const q = declare(s, { targetId: s.id(1) }), first = derive(s);
  const tx = { id: 'empty-start-command', at: 'old-time', actorRole: 'judge' };
  const state = recordDeclarationWaivers(raw(s), first, 'pregame', 'playing', { skipPregamePlayerIds: [] }, tx);
  s.act('withdraw_skill', { requestId: q.id }, s.players[0]);
  assert.throws(() => recordDeclarationWaivers(raw(s), derive(s, state), 'pregame', 'playing',
    { skipPregamePlayerIds: [s.id(0)] }, tx), /replay conflicts/);
});

test('rabbit G11: genuine judge execution without digital acknowledgements → finish allowed, acknowledgement records stay absent', () => {
  const s = sourceScenario('rabbit', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  // The judge must really deliver the instruction before recording its execution.
  s.act('notify_skill', { requestId: q.id });
  s.act('complete_skill_collaboration', { requestId: q.id }); rank(s);
  const initial = derive(s), d = derive(s, migrateLegacyObligations(raw(s), initial.obligations));
  const ack = Object.values(d.obligationState).filter(row => row.useId === q.id && row.kind === 'acknowledge');
  assert.ok(ack.some(row => row.state === 'open'));
  assert.equal(evaluateLifecycleAction(raw(s), d, 'finish_game').ok, true);
});

test('rabbit optional receipts: absent digital acknowledgements → progression allowed; mechanical execution and screenshots still block', () => {
  const s = sourceScenario('rabbit', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 }); rank(s);
  const first = derive(s), d = derive(s, migrateLegacyObligations(raw(s), first.obligations));
  assert.ok(Object.values(d.obligationState).some(row => row.useId === q.id && row.kind === 'acknowledge'
    && row.state === 'open'));
  assert.equal(evaluateLifecycleAction(raw(s), d, 'finish_game').ok, true);
  // Storage-boundary variants express independent requirements, not fabricated receipts.
  for (const extra of ['evidence', 'mechanical']) {
    const room = structuredClone(raw(s));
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
  const state = recordDeclarationWaivers(raw(s), first, 'pregame', 'playing', payload, tx);
  assert.deepEqual(recordDeclarationWaivers(raw(s), first, 'pregame', 'playing', payload, tx), state);
  assert.deepEqual(recordDeclarationWaivers(raw(s), derive(s, state), 'pregame', 'playing', payload, tx), state);
  const q = declare(s, { targetId: s.id(1) }), declared = derive(s, state);
  s.act('withdraw_skill', { requestId: q.id }, s.players[0]);
  const withdrawn = derive(s, declared);
  assert.throws(() => recordDeclarationWaivers(raw(s), withdrawn, 'pregame', 'playing', payload, tx), /replay conflicts/);
  const fresh = recordDeclarationWaivers(raw(s), withdrawn, 'pregame', 'playing', payload,
    { ...tx, id: 'new-start-command', at: 'fresh-time' });
  assert.ok(Object.values(fresh.obligations).some(row => row.receipts.some(receipt => receipt.at === 'fresh-time')));
});

test('G14/G24 pending supplemental fact → preparation allowed, archive confirmation and overtime blocked until review', () => {
  const s = sourceScenario('deer', 'native'); s.act('start_game'); rank(s); s.act('finish_game');
  s.act('submit_settlement_fact', { operationId: 'pending-fact-operation-0001',
    fact: { type: 'health_loss', subjectId: s.id(0), targetId: s.id(1), gameRound: 10, value: 3 } }, s.players[0]);
  assert.equal(evaluateLifecycleAction(raw(s), derive(s), 'prepare_settlement').ok, true);
  s.act('prepare_settlement');
  for (const action of ['confirm_settlement', 'add_overtime']) {
    const gate = evaluateLifecycleAction(raw(s), derive(s), action);
    assert.equal(gate.ok, false); assert.ok(gate.blockers.some(row => row.category === 'review'));
    assert.throws(() => s.act(action), { status: 409 });
  }
  const fact = raw(s).current.settlementFacts[0];
  s.act('review_settlement_fact', { operationId: 'review-fact-operation-0001', factId: fact.id, version: fact.version,
    approved: true, note: 'confirmed controlled test fact' });
  assert.equal(evaluateLifecycleAction(raw(s), derive(s), 'confirm_settlement').ok, true);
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
