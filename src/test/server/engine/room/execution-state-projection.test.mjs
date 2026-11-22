import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { projectSkillNotices } from '#server/engine/room/projections/notice-projection.mjs';
import { projectExecutionStates } from '#server/engine/room/projections/execution-state-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';
import { opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';
import { tier } from '#test/server/support/ingest-cases/ingest-upgrade.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { PLAYING_EXECUTION_COMMANDS } from '#server/engine/room/commands/playing-execution.mjs';
import { stored, withStored } from '#test/server/support/room-builder.mjs';

// Projection/kernel boundary over production-authored declarations and facts.
// Exact kernel receipts below exercise the projector, not delivery/authentication lifecycle.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const at = '2026-11-08T12:00:00.000Z';
const builders = new WeakMap();
function room(animal = 'cat', payload = { gameRound: 3, effectiveRound: 4 }, picks = {}) {
  const builder = scenario({ id: 'execution-projection', ruleSet: productionRuleSet(), at }).players(ids).pick('A', animal);
  for (const [playerId, key] of Object.entries(picks)) builder.pick(playerId, key);
  if (animal !== 'pangolin') builder.declare('A', payload);
  const judged = builder.clone({ judges: [{ id: 'judge' }] }), value = judged.input;
  stored(value).players.forEach((player, index) => { player.seat = index + 1; });
  builders.set(value, judged);
  return value;
}
function fact(value, kind, key, data) {
  const id = 'fact:' + (stored(value).facts.entries?.length ?? 0);
  applyProductionFact(value, { type: 'record_rule_fact', operationId: 'execution-projection-record-' + id.replace(':', '-'),
    kind, key, value: data }, { isJudge: true, name: 'judge' }, { now: () => at, id: () => id });
  return id;
}
function revise(value, id, data) {
  const row = stored(value).facts.entries.find(entry => entry.id === id);
  applyProductionFact(value, { type: 'revise_rule_fact', operationId: 'execution-projection-revise-' + id.replace(':', '-') + '-' + row.version,
    factId: row.id, version: row.version, key: row.key, value: data, note: 'correct physical observation' },
  { isJudge: true, name: 'judge' }, { now: () => at, id: () => id });
}
function evidence(value, captures) {
  // Raw source observations -> fixed server seal -> production admission. No accepted pool or verdict is authored here.
  const snapshot = opponentFactSnapshot({ stored: () => stored(value) }, { captures });
  let sequence = 0;
  const observationSources = builders.get(value).observationRepository.begin();
  const accepted = acceptIngestSnapshot(value, snapshot, { at, observationSources, id: () => 'projection-admission-' + ++sequence });
  assert.equal(accepted.changed, true);
  for (const [path, item] of Object.entries(accepted.patch)) {
    const keys = path.split('.'); let target = value;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = structuredClone(item);
  }
  value.observationInputs = resolvedObservationRoom(value, observationSources).observationInputs;
  observationSources.commit();
  return snapshot;
}
function requireEvidence(value) {
  const command = PLAYING_EXECUTION_COMMANDS.find(row => row.type === 'require_skill_evidence');
  const input = withStored(value, {});
  stored(input).live.ruleProjection = { executionStates: states(value) };
  const payload = { type: command.type, requestId: 'use:A', requireEvidence: true }, ctx = { actor: { role: 'judge', id: 'judge' } };
  command.validate(input, payload, ctx);
  for (const [path, item] of Object.entries(command.write(input, payload, ctx).patch)) {
    const keys = path.split('.'); let target = value;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = structuredClone(item);
  }
}
const derive = (value, options) => deriveScores(productionRuleSet(), value, options);
const states = (value, options) => projectExecutionStates(value, derive(value, options));
const clock = (value, gameRound) => fact(value, 'game.clock', {}, { gameRound, phase: 'recruit' });
function receipts(value, kinds, root = 'use:A', options) {
  let recorded = derive(value, options).obligationState;
  for (const row of Object.values(recorded).filter(row => row.useId === root && kinds.includes(row.kind))) {
    const actors = row.receiptRole === 'audience' ? row.audience : [row.receiptRole === 'judge' ? 'judge' : 'server'];
    for (const actorId of actors) recorded = recordObligationReceipt(recorded, { id: `${row.key}:${actorId}`,
      key: row.key, digest: row.digest, generation: row.generation, kind: row.kind, actorId,
      actorRole: row.receiptRole === 'audience' ? 'player' : row.receiptRole, at,
      ...(row.kind === 'evidence' ? { actorId: 'judge', actorRole: 'judge',
        evidence: { replyId: 'proof', evidenceRevision: row.content.evidenceRevision, attachmentRefs: ['attachment'] } } : {}) });
  }
  stored(value).live.obligations = recorded;
}

test('execution projection: a new definition classifies its own unresolved kind without a central animal table', () => {
  const definition = { key: 'pending-probe', present: {}, records: {
    pendingState(need) { return need.query.kind === 'probe.selection' ? 'target' : null; },
  } };
  const instance = { instanceId: 'native:A:pending-probe', animalKey: definition.key, definition,
    state: 'active', origin: 'native', owner: 'A', subject: 'A', grantWindow: { from: 1 } };
  const use = { id: 'probe-use', payload: {}, withdrawal: { active: false } };
  const derivation = { instances: [instance], activations: [], effects: [], terminal: { state: 'unknown' },
    links: { links: [{ use, review: { status: 'approved' }, identity: { instanceId: instance.instanceId, useId: use.id } }],
      abilityReferences: [] },
    needs: [{ key: 'probe-use:selection', state: 'unknown', query: { kind: 'probe.selection', key: { useId: use.id } } }] };
  const state = projectExecutionStates({}, derivation, { notices: [] })[use.id];
  assert.equal(state.awaitingTarget, true);
  assert.equal(state.awaitingArmor, false);
  assert.equal(state.executionStatus, 'awaiting_target');
});

test('04执行投影：定义通知不等于投递，旧完成flag不能伪造任何收条', () => {
  const value = room();
  stored(value).live.skills = [{ id: stored(value).declarations.uses[0].id, executionConfirmed: true, executionStatus: 'confirmed',
    collaboration: { completedAt: at, playerIds: ids, completedPlayerIds: ids } }];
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
  const value = room(), options = { mechanical: true };
  for (const playerId of ids) fact(value, 'tavern.upgrade', { playerId, gameRound: 4 },
    { upgraded: playerId === 'B', fromTier: 2, toTier: playerId === 'B' ? 3 : 2, explicitEvent: false });
  receipts(value, ['notify'], 'use:A', options);
  const state = states(value, options)['use:A'];
  assert.equal(state.executionStatus, 'violation');
  assert.equal(state.executionConfirmed, false);
});

test('04执行投影：已投递但待截图的真实义务不被执行完成掩盖', () => {
  const value = room(); requireEvidence(value);
  receipts(value, ['notify', 'acknowledge', 'confirmExecution']);
  assert.equal(states(value)['use:A'].executionStatus, 'pending_evidence');
  receipts(value, ['evidence']);
  assert.equal(states(value)['use:A'].executionStatus, 'confirmed');
});

test('04执行投影：机械执行原测量冲突为conflict，缺测量仅pending_evidence', () => {
  const value = room(), options = { mechanical: true };
  receipts(value, ['notify'], 'use:A', options);
  assert.equal(states(value, options)['use:A'].executionStatus, 'pending_evidence');
  const snapshot = evidence(value, [2, 3].map(currentTier => ({ next: false, actual: false,
    events: [tier(1, 3, 2), tier(2, 4, currentTier)] })));
  const observed = derive(value, options).facts.get('tavern.upgrade', { playerId: 'A', gameRound: 4 });
  assert.equal(observed.source, 'automatic');
  assert.ok(observed.refs.every(ref => ref.evidenceRefs.some(proof => proof.snapshotDigest === snapshot.digest)));
  const d = derive(value, options);
  assert.ok(d.executionGroups.some(row => row.observations.some(observation => observation.state === 'conflict')));
  assert.equal(projectExecutionStates(value, d)['use:A'].executionStatus, 'conflict');
});

test('04执行投影：已闭合狐狸窗口无伪造closedAt，旧notify收条不变', () => {
  const value = room('fox', { gameRound: 3, effectiveRound: 4 });
  fact(value, 'opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', corpse: false });
  clock(value, 5);
  const state = states(value)['use:A'];
  assert.equal(state.windowClosed, true);
  assert.equal(state.executionStatus, 'window_closed');
  assert.equal(Object.hasOwn(state.foxWindow, 'closedAt'), false);
});

test('04执行投影：目标真实更正退休旧投递，重新通知而非继承完成', () => {
  const value = room('fox', { gameRound: 3, effectiveRound: 4 });
  const observed = fact(value, 'opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', corpse: false });
  receipts(value, ['notify', 'acknowledge']);
  assert.equal(states(value)['use:A'].executionStatus, 'confirmed');
  revise(value, observed, { opponentId: 'C', corpse: false });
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
  evidence(value, [ids, [...ids].reverse()].map(order => ({ next: false, actual: false,
    frames: [{ seq: 1, kind: 'player_snapshot', gameRound: 11, phase: 'recruit', observedAt: at,
      payload: { boundary: 'round_start', quality: 'observed_partial', players: order.map((playerId, index) => ({
        playerId: ids.indexOf(playerId) + 1, placement: index + 1, health: 30 })) } }] })));
  assert.equal(derive(value).facts.get('board.recruitStart', { gameRound: 11 }).source, 'automatic');
  state = states(value)['use:A'];
  assert.equal(state.executionStatus, 'conflict');
  assert.equal(state.lionTargetState, 'conflict');
});

test('04执行投影：完整真实狮子榜给原目标，反弹给实际target，不回填旧lion字段', () => {
  const value = room('lion', { gameRound: 10 }, { C: 'skunk' });
  builders.get(value).declare('C', { targetId: 'H' });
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

test('04执行投影：God未绑定合法赛前声明来自instance，真实终局早于共生窗口只投影ineffective', () => {
  // An unbound first-game Cat cannot be requested: during requires binding; pre is outside Cat's declaration stages.
  for (const [stage, message] of [['during', /请先确认本局共生对象/], ['pre', /当前阶段不能发动本动物技能/]]) {
    const rejected = scenario({ id: 'unbound-cat', matchRound: 1, ruleSet: productionRuleSet(), at }).players(ids).god('cat');
    assert.throws(() => rejected.request('god', { gameRound: 3, effectiveRound: 4 }, { stage }), message);
  }
  const builder = scenario({ id: 'unbound-god', matchRound: 1, ruleSet: productionRuleSet(), at }).players(ids).god('skunk')
    .request('god', { targetId: 'B' }, { stage: 'pre' });
  const value = builder.input;
  let state = states(value)['use:god'];
  assert.equal(state.awaitingBinding, true);
  assert.equal(state.effectStatus, 'awaiting_binding');
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  state = states(value)['use:god'];
  assert.equal(state.effectStatus, 'ineffective');
  assert.equal(state.executionStatus, 'ineffective');
});

test('04执行投影：免疫无须执行，不伪造通知/执行回执', () => {
  const value = room('fox', { gameRound: 3, effectiveRound: 4 }, { B: 'bear' });
  fact(value, 'opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', corpse: false });
  const state = states(value)['use:A'];
  assert.equal(state.immune, true);
  assert.equal(state.executionStatus, 'immune');
  assert.equal(Object.values(derive(value).obligationState).filter(row => row.useId === 'use:A' && row.kind === 'notify').length, 0);
});

test('04执行投影：兔窗读同次人工clock，unknown/active/expired保持记录不变', () => {
  const value = room('rabbit');
  assert.equal(states(value)['use:A'].receiptWindow.state, 'unknown');
  const observed = clock(value, 3);
  assert.equal(states(value)['use:A'].receiptWindow.state, 'active');
  revise(value, observed, { gameRound: 5, phase: 'recruit' });
  assert.equal(states(value)['use:A'].receiptWindow.state, 'expired');
});

test('04执行投影：无skills穿山甲grant通知使用instance根，狐狸预告不证明实际对位且只读旧derivation', () => {
  const passive = room('pangolin');
  const d = derive(passive), notices = projectSkillNotices(passive, d, { isJudge: true });
  assert.equal(notices[0].requestId, 'native:A:pangolin');
  assert.equal(projectExecutionStates(passive, d)['native:A:pangolin'].executionStatus, 'awaiting_notification');
  assert.equal(stored(passive).receipts.declarationReceipts.length, 0);
  const value = room('fox', { gameRound: 3, effectiveRound: 4 });
  const forecast = fact(value, 'opponent.next', { playerId: 'A', gameRound: 4 }, { opponentId: 'B', corpse: false });
  const before = derive(value);
  revise(value, forecast, { opponentId: 'C', corpse: false });
  const preview = projectSkillNotices(value, before, { isJudge: true })[0];
  assert.deepEqual(preview.targetIds, ['B']);
  assert.equal(preview.awaitingActualOpponent, true);
  assert.equal(projectExecutionStates(value, before)['use:A'].executionStatus, 'awaiting_target');
});
