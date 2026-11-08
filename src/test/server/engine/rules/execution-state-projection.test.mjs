import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { projectSkillNotices } from '#server/engine/rules/adapters/notice-projection.mjs';
import { projectExecutionStates } from '#server/engine/rules/adapters/execution-state-projection.mjs';

// Pure projection/kernel boundary: synthetic canonical records go through the real
// deriveScores pipeline. No mocked Effects, needs or obligation completion outcomes.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const at = '2026-11-08T12:00:00.000Z';
function room(animal = 'cat', payload = { gameRound: 3, effectiveRound: 4 }) {
  return { id: 'execution-projection', roundNumber: 2, phase: 'playing', workflowVersion: 2,
    players: ids.map(id => ({ id, name: id, seat: ids.indexOf(id) + 1 })), judges: [{ id: 'judge' }],
    baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { rulesVersion: '1013',
      picks: { A: legacyIdFor(animal) }, physicalRankings: [], god: {}, ruleFacts: [],
      skills: [{ id: 'use:A', playerId: 'A', roleId: legacyIdFor(animal), kind: 'use',
        status: 'approved', payload, createdAt: at }], combatEvents: [], battleReports: [] } };
}
function fact(value, kind, key, data) {
  value.current.ruleFacts.push({ id: `fact:${value.current.ruleFacts.length}`, kind, key, value: data, status: 'accepted', version: 1,
    scope: { roomId: value.id, roomRound: value.roundNumber, attemptId: null, gameUuid: null } });
}
const derive = value => deriveScores(RULE_SET, value);
const states = value => projectExecutionStates(value, derive(value));
const clock = (value, gameRound) => fact(value, 'game.clock', {}, { gameRound, phase: 'recruit' });
function receipts(value, kinds, root = 'use:A') {
  let recorded = derive(value).obligationState;
  for (const row of Object.values(recorded).filter(row => row.useId === root && kinds.includes(row.kind))) {
    const actors = row.receiptRole === 'audience' ? row.audience : [row.receiptRole === 'judge' ? 'judge' : 'server'];
    for (const actorId of actors) recorded = recordObligationReceipt(recorded, { id: `${row.key}:${actorId}`,
      key: row.key, digest: row.digest, generation: row.generation, kind: row.kind, actorId,
      actorRole: row.receiptRole === 'audience' ? 'player' : row.receiptRole, at,
      ...(row.kind === 'evidence' ? { actorId: 'judge', actorRole: 'judge',
        evidence: { replyId: 'proof', evidenceRevision: row.content.evidenceRevision, attachmentRefs: ['attachment'] } } : {}) });
  }
  value.current.obligations = recorded;
}

test('04执行投影：定义通知不等于投递，旧完成flag不能伪造任何收条', () => {
  const value = room();
  Object.assign(value.current.skills[0], { executionConfirmed: true, executionStatus: 'confirmed',
    collaboration: { completedAt: at, playerIds: ids, completedPlayerIds: ids } });
  const before = structuredClone(value), state = states(value)['use:A'];
  assert.equal(state.executionStatus, 'awaiting_notification');
  assert.equal(state.executionConfirmed, false);
  assert.deepEqual([state.ownerId, state.origin, state.subjectId, state.instanceId], ['A', 'native', 'A', 'native:A:cat']);
  assert.deepEqual(value, before);
});

test('04执行投影：真实投递后等待知晓，不把投递当执行', () => {
  const value = room(); receipts(value, ['notify']);
  const state = states(value)['use:A'];
  assert.equal(state.executionStatus, 'awaiting_execution');
  assert.equal(state.awaitingAcknowledgement, true);
  assert.equal(state.executionConfirmed, false);
});

test('04执行投影：真实通知及个人知晓收条闭合通知型义务', () => {
  const value = room(); receipts(value, ['notify', 'acknowledge']);
  assert.equal(states(value)['use:A'].executionStatus, 'confirmed');
  assert.equal(states(value)['use:A'].executionConfirmed, true);
});

test('04执行投影：真实违规测量闭合机械执行，保留violation而非confirmed', () => {
  const value = room(); value.formalCompanion = { enabled: true };
  for (const playerId of ids) fact(value, 'tavern.upgrade', { playerId, gameRound: 4 },
    { upgraded: playerId === 'B', fromTier: 2, toTier: playerId === 'B' ? 3 : 2, explicitEvent: false });
  receipts(value, ['notify']);
  const state = states(value)['use:A'];
  assert.equal(state.executionStatus, 'violation');
  assert.equal(state.executionConfirmed, false);
});

test('04执行投影：已投递但待截图的真实义务不被执行完成掩盖', () => {
  const value = room(); value.current.skills[0].evidenceRequired = true;
  receipts(value, ['notify', 'acknowledge', 'confirmExecution']);
  assert.equal(states(value)['use:A'].executionStatus, 'pending_evidence');
  receipts(value, ['evidence']);
  assert.equal(states(value)['use:A'].executionStatus, 'confirmed');
});

test('04执行投影：机械执行原测量冲突为conflict，缺测量仅pending_evidence', () => {
  const value = room(); value.formalCompanion = { enabled: true };
  receipts(value, ['notify']);
  assert.equal(states(value)['use:A'].executionStatus, 'pending_evidence');
  fact(value, 'tavern.upgrade', { playerId: 'B', gameRound: 4 },
    { upgraded: false, fromTier: 2, toTier: 2, explicitEvent: false });
  fact(value, 'tavern.upgrade', { playerId: 'B', gameRound: 4 },
    { upgraded: true, fromTier: 2, toTier: 3, explicitEvent: false });
  const d = derive(value);
  assert.ok(d.executionGroups.some(row => row.observations.some(observation => observation.state === 'conflict')));
  assert.equal(projectExecutionStates(value, d)['use:A'].executionStatus, 'conflict');
});

test('04执行投影：已闭合狐狸窗口无伪造closedAt，旧notify收条不变', () => {
  const value = room('fox', { gameRound: 3, effectiveRound: 4 });
  fact(value, 'opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', ghost: false });
  clock(value, 5);
  const state = states(value)['use:A'];
  assert.equal(state.windowClosed, true);
  assert.equal(state.executionStatus, 'window_closed');
  assert.equal(Object.hasOwn(state.foxWindow, 'closedAt'), false);
});

test('04执行投影：目标真实更正退休旧投递，重新通知而非继承完成', () => {
  const value = room('fox', { gameRound: 3, effectiveRound: 4 });
  fact(value, 'opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', ghost: false });
  receipts(value, ['notify', 'acknowledge']);
  assert.equal(states(value)['use:A'].executionStatus, 'confirmed');
  value.current.ruleFacts[0].value.opponentId = 'C';
  const before = structuredClone(value), state = states(value)['use:A'];
  assert.deepEqual(state.targetIds, ['C']);
  assert.equal(state.executionStatus, 'awaiting_notification');
  assert.equal(state.executionConfirmed, false);
  assert.deepEqual(value, before);
});

test('04执行投影：目标缺证与冲突分别来自同次needs，不借旧目标状态', () => {
  const value = room('lion', { gameRound: 10 });
  let state = states(value)['use:A'];
  assert.equal(state.executionStatus, 'awaiting_target');
  assert.equal(state.lionTargetState, 'awaiting_board');
  fact(value, 'board.recruitStart', { gameRound: 11 }, { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) });
  fact(value, 'board.recruitStart', { gameRound: 11 }, { players: [...ids].reverse().map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) });
  state = states(value)['use:A'];
  assert.equal(state.executionStatus, 'conflict');
  assert.equal(state.lionTargetState, 'conflict');
});

test('04执行投影：完整真实狮子榜给原目标，反弹给实际target，不回填旧lion字段', () => {
  const value = room('lion', { gameRound: 10 });
  value.current.picks.C = legacyIdFor('skunk');
  value.current.skills.push({ id: 'use:C', playerId: 'C', roleId: legacyIdFor('skunk'), kind: 'use', status: 'approved', payload: { targetId: 'H' } });
  fact(value, 'board.recruitStart', { gameRound: 11 }, { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) });
  const state = states(value)['use:A'];
  assert.equal(state.lionTargetState, 'bound');
  assert.equal(state.lionTargetId, 'H');
  assert.deepEqual(state.targetIds, ['A']);
});

test('04执行投影：苍鹰初甲缺失awaiting_armor，实际完整初甲后没有目标no_effect', () => {
  const value = room('goshawk', {});
  assert.equal(states(value)['use:A'].executionStatus, 'awaiting_armor');
  fact(value, 'armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 0])) });
  assert.equal(states(value)['use:A'].executionStatus, 'no_effect');
});

test('04执行投影：God未绑定来自instance，真实终局早于共生窗口只投影ineffective', () => {
  const value = room('cat'); value.roundNumber = 1;
  value.god = { id: 'god' }; value.current.god = { borrowedRoleId: legacyIdFor('cat') };
  value.current.skills[0] = { ...value.current.skills[0], id: 'use:god', actorType: 'god', ownerId: 'god', playerId: null };
  let state = states(value)['use:god'];
  assert.equal(state.awaitingBinding, true);
  assert.equal(state.effectStatus, 'awaiting_binding');
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  state = states(value)['use:god'];
  assert.equal(state.effectStatus, 'ineffective');
  assert.equal(state.executionStatus, 'ineffective');
});

test('04执行投影：免疫无须执行，不伪造通知/执行回执', () => {
  const value = room('fox', { gameRound: 3, effectiveRound: 4 }); value.current.picks.B = legacyIdFor('bear');
  fact(value, 'opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', ghost: false });
  const state = states(value)['use:A'];
  assert.equal(state.immune, true);
  assert.equal(state.executionStatus, 'immune');
  assert.equal(Object.values(derive(value).obligationState).filter(row => row.useId === 'use:A' && row.kind === 'notify').length, 0);
});

test('04执行投影：兔窗读同次人工clock，unknown/active/expired保持记录不变', () => {
  const value = room('rabbit');
  assert.equal(states(value)['use:A'].receiptWindow.state, 'unknown');
  clock(value, 3);
  assert.equal(states(value)['use:A'].receiptWindow.state, 'active');
  value.current.ruleFacts[0].value.gameRound = 5;
  assert.equal(states(value)['use:A'].receiptWindow.state, 'expired');
});

test('04执行投影：无skills穿山甲grant通知使用instance根，狐狸预告不证明实际对位且只读旧derivation', () => {
  const passive = room('pangolin'); passive.current.skills = [];
  const d = derive(passive), notices = projectSkillNotices(passive, d, { isJudge: true });
  assert.equal(notices[0].requestId, 'native:A:pangolin');
  assert.equal(projectExecutionStates(passive, d)['native:A:pangolin'].executionStatus, 'awaiting_notification');
  assert.equal(passive.current.skills.length, 0);
  const value = room('fox', { gameRound: 3, effectiveRound: 4 });
  fact(value, 'opponent.next', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', ghost: false });
  const before = derive(value);
  fact(value, 'opponent.next', { playerId: 'A', gameRound: 4 }, { opponentId: 'C', ghost: false });
  const preview = projectSkillNotices(value, before, { isJudge: true })[0];
  assert.deepEqual(preview.targetIds, ['B']);
  assert.equal(preview.awaitingActualOpponent, true);
  assert.equal(projectExecutionStates(value, before)['use:A'].executionStatus, 'awaiting_target');
});
