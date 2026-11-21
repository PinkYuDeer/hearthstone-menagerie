import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, derive, runPipeline, recordObligationReceipt, deriveScores, reconcileObligations } from '#server/engine/rules/index.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { defineConstraint } from '#server/engine/rules/constraints/define.mjs';
import { deriveExecutionObligations, completedReflectionRewards } from '#server/engine/rules/kernel/execution-obligations.mjs';
import { constraint } from '#server/engine/rules/kernel/effects.mjs';
import { applyReflection, reflectionLayerLedger } from '#server/engine/rules/interactions/reflection.mjs';
import { whole } from '#server/engine/rules/shared/windows.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Authored rule-module setups use production declaration/fact commands and real
// readers; the public test below additionally drives the room through deriveScores.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
// Persisted records behind the redacted public DTO.
const raw = s => s.stored().room;
function base(animal = 'cat', matchRound = 2) {
  const s = scenario({ matchRound, ruleSet: productionRuleSet() }).players(ids);
  [animal, 'bear', 'skunk', 'turtle', 'parrot', 'monkey', 'weasel', 'deer']
    .forEach((key, index) => s.pick(ids[index], key));
  return s.rankings(ids).record('game.terminal', { kind: 'rules' }, { gameRound: 12 });
}
// Keep authored production records behind the real canonical derive entry, not the retired score-input adapter.
function pipelineInput(s, { mechanical = false, notificationConfirmations = [], evidence = null, evidenceRevision = 0 } = {}) {
  const room = structuredClone(s.persisted());
  stored(room).receipts.notificationConfirmations = notificationConfirmations;
  if (evidence != null) for (const review of stored(room).decisions.declarationReviews) {
    review.evidenceRequired = evidence; review.evidenceRevision = evidenceRevision;
  }
  const input = derive(productionRuleSet(), resolvedObservationRoom(room, s.observationRepository));
  return { ...input, ruleSet: productionRuleSet(), game: { ...input.game, mechanical } };
}
const run = (s, recordedObligations = {}, mechanical = false, notificationConfirmations = []) =>
  runPipeline({ ...pipelineInput(s, { mechanical, notificationConfirmations }), recordedObligations });
const work = (result, kind, originalRecipient) => result.obligations.find(row => row.useId === 'use:A'
  && row.kind === kind && row.content.originalRecipient === originalRecipient);
function receipt(result, row, actorId, actorRole) {
  const current = result.obligationState[row.key];
  return recordObligationReceipt(result.obligationState, { id: `${row.kind}:${actorId}`, key: row.key,
    digest: row.digest, generation: current.generation, kind: row.kind, actorId, actorRole, at: 'receipt-time' });
}
const rewards = result => result.effects.filter(row => row.nonScoreReflection);

test('cat execution: notification alone → no reward; actual acknowledgement → corresponding execution and one reward', () => {
  const s = base().request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' });
  const first = run(s), notify = work(first, 'notify', 'D');
  assert.deepEqual(rewards(first), []);
  const delivered = run(s, receipt(first, notify, 'delivery-system', 'system'));
  assert.deepEqual(rewards(delivered), []);
  const acknowledged = run(s, receipt(delivered, work(delivered, 'acknowledge', 'D'), 'D', 'player'));
  assert.equal(acknowledged.obligationState[work(acknowledged, 'confirmExecution', 'D').key].state, 'completed');
  assert.equal(rewards(acknowledged).length, 1); assert.equal(rewards(acknowledged)[0].recipient, 'C');
  assert.equal(rewards(acknowledged)[0].delta, productionRuleSet().animals.find(row => row.key === 'skunk').params.nonScoreReward);
  assert.ok(rewards(acknowledged)[0].tags.includes('derived'));
});

test('fox mechanical execution: acknowledgement → no reward; exact judge execution → reward; changed chain → old receipt unusable', () => {
  const s = base('fox').request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' })
    .record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost: false });
  const first = run(s, {}, true), ack = run(s, receipt(first, work(first, 'acknowledge', 'D'), 'A', 'player'), true);
  assert.deepEqual(rewards(ack), []);
  const complete = run(s, receipt(ack, work(ack, 'confirmExecution', 'D'), 'judge', 'judge'), true);
  assert.equal(rewards(complete).length, 1);
  const changed = s.clone().request('E', { mode: 'copy', targetId: 'C' }, { id: 'copy:E', stage: 'pre' })
    .request('E', { mode: 'use', targetId: 'D' }, { stage: 'pre' });
  const revised = run(changed, complete.obligationState, true);
  assert.deepEqual(rewards(revised), []);
  const current = work(revised, 'confirmExecution', 'D'), old = work(complete, 'confirmExecution', 'D');
  assert.notEqual(current.digest, old.digest);
  assert.throws(() => receipt(revised, old, 'judge', 'judge'), /stale/);
});

test('cat three-layer reflection: completed actual instruction → native/copy/God signed shares once, self-layer receives none', () => {
  const s = base('cat', 1).request('A', { gameRound: 8, effectiveRound: 9 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' }).request('E', { mode: 'copy', targetId: 'C' }, { id: 'copy:E', stage: 'pre' })
    .request('E', { mode: 'use', targetId: 'D' }, { stage: 'pre' }).god('skunk', { bind: 'H' })
    .request('god', { targetId: 'D' }, { stage: 'pre' });
  const first = run(s), complete = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  const reward = productionRuleSet().animals.find(row => row.key === 'skunk').params.nonScoreReward;
  assert.deepEqual(Object.fromEntries(rewards(complete).map(row => [row.source.origin, row.delta])),
    { native: reward, copy: -reward, symbiosis: reward });
  const self = base().request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'C' }, { stage: 'pre' });
  const selfFirst = run(self), selfDone = run(self, receipt(selfFirst, work(selfFirst, 'confirmExecution', 'C'), 'judge', 'judge'));
  assert.deepEqual(rewards(selfDone), []);
});

test('goshawk continuous restriction: unrelated round-nine boundary → same logical work and one reward', () => {
  const s = base('goshawk', 1).request('A', {}, { stage: 'pre' })
    .request('C', { targetId: 'D' }, { stage: 'pre' })
    .record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 } });
  const first = run(s), finished = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  assert.equal(rewards(finished).length, 1);
  const split = run(s.clone().god('bear', { bind: 'H' }), finished.obligationState);
  assert.equal(split.effects.filter(row => row.kind === 'constraint').length, 2);
  assert.equal(work(split, 'confirmExecution', 'D').digest, work(finished, 'confirmExecution', 'D').digest);
  assert.equal(rewards(split).length, 1);
});

test('qualified mechanical execution: closed actual fact → reward; withdrawal of proof → completion and reward disappear', () => {
  const s = base('cat').request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' });
  const proven = s.clone().record('tavern.upgrade', { playerId: 'D', gameRound: 2 },
    { upgraded: true, fromTier: null, toTier: null, explicitEvent: true }, { id: 'upgraded' });
  const complete = run(proven);
  assert.equal(rewards(complete).length, 1);
  // This ID is a real ledger fact: withdraw dispatches withdraw_rule_fact, not a skill mutation.
  const withdrawn = run(proven.clone().withdraw('upgraded'), complete.obligationState);
  assert.equal(withdrawn.obligationState[work(withdrawn, 'confirmExecution', 'D').key].state, 'open');
  assert.deepEqual(rewards(withdrawn), []);
});

test('pangolin two opening rounds → one logical execution and one non-score reflection share', () => {
  const s = base('pangolin').request('C', { targetId: 'D' }, { stage: 'pre' });
  const first = run(s), row = first.obligations.find(row => row.kind === 'acknowledge' && row.content.originalRecipient === 'D');
  const done = run(s, receipt(first, row, 'D', 'player'));
  assert.equal(done.effects.filter(row => row.kind === 'constraint' && row.recipient === 'D').length, 2);
  assert.equal(rewards(done).length, 1);
});

test('goshawk two original targets redirect to source → independent execution receipts and reward shares', () => {
  const s = base('goshawk').request('A', {}, { stage: 'pre' }).request('C', { targetId: 'D' }, { stage: 'pre' })
    .request('E', { mode: 'copy', targetId: 'C' }, { id: 'copy:E', stage: 'pre' })
    .request('E', { mode: 'use', targetId: 'G' }, { stage: 'pre' })
    .record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 9, H: 0 } });
  const first = run(s), one = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  assert.equal(rewards(one).length, 1); assert.equal(rewards(one)[0].recipient, 'C');
  assert.equal(one.obligationState[work(one, 'confirmExecution', 'G').key].state, 'open');
  const both = run(s, receipt(one, work(one, 'confirmExecution', 'G'), 'judge', 'judge'));
  assert.deepEqual(rewards(both).map(row => row.recipient).sort(), ['C', 'E']);
});

test('non-score reflection share is derived → a second protection on its recipient cannot reflect the share again', () => {
  const s = base().request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' }).request('E', { mode: 'copy', targetId: 'C' }, { id: 'copy:E', stage: 'pre' })
    .request('E', { mode: 'use', targetId: 'C' }, { stage: 'pre' });
  const first = run(s), done = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  assert.equal(rewards(done).length, 1); assert.equal(rewards(done)[0].recipient, 'C');
  assert.equal(rewards(done)[0].reflected, undefined); assert.ok(rewards(done)[0].delta > 0);
});

test('public native pregame request auto-accepted → derived declaration work completes without writing derived state to room', () => {
  // 2026-11-08 约定（K3）：合法赛前声明经服务端校验后自动接受，不再有 pending 审核。
  const s = sourceScenario('goshawk', 'native');
  s.act('request_skill', { payload: {} }, s.players[0]);
  const request = declarationUses(raw(s)).findLast(row => row.playerId === s.id(0)), before = structuredClone(raw(s));
  assert.equal(declarationReview(raw(s), request).status, 'approved');
  const first = deriveScores(productionRuleSet(), raw(s)), review = first.obligations.find(row => row.kind === 'review' && row.useId === request.id);
  assert.equal(first.obligationState[review.key].state, 'completed');
  assert.ok(review.blocks.includes('pregame->playing'));
  assert.deepEqual(raw(s), before);
  assert.deepEqual(s.stored().live.obligations, stored(before).live.obligations);
});

function informed(first, originalRecipient, actor = { role: 'player', id: 'A', playerId: 'A' }) {
  const row = work(first, 'acknowledge', originalRecipient), current = first.obligationState[row.key];
  return { id: `informed:${originalRecipient}`, kind: 'notificationConfirmation', useId: row.useId, instanceId: row.instanceId,
    actor, audience: row.audience, key: row.key, digest: row.digest, generation: current.generation,
    scope: { roomId: 'scenario', roomRound: 2, attemptId: null, gameUuid: null }, at: 'informed-time', allPlayersInformed: true };
}

test('G08 canonical all-informed: exact current owner declaration → notification work completes without fabricated personal receipts', () => {
  const s = base().request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const first = run(s), decision = informed(first, 'D'), next = run(s, first.obligationState, false, [decision]);
  const ack = next.obligationState[decision.key];
  assert.equal(ack.state, 'completed'); assert.deepEqual(ack.receipts, []);
  assert.equal(ack.resolution.kind, 'notificationConfirmation');
  assert.equal(next.obligationState[work(next, 'confirmExecution', 'D').key].state, 'completed');
});

for (const change of ['digest', 'generation', 'audience', 'scope', 'owner', 'role'])
  test(`G08 canonical all-informed ${change} mismatch → no completion`, () => {
    const s = base().request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
    const first = run(s), decision = informed(first, 'D');
    if (change === 'digest') decision.digest = 'wrong';
    if (change === 'generation') decision.generation++;
    if (change === 'audience') decision.audience = ['A'];
    if (change === 'scope') decision.scope.roomRound++;
    if (change === 'owner') decision.actor = { role: 'player', id: 'C', playerId: 'C' };
    if (change === 'role') decision.actor = { role: 'system', id: 'system' };
    const next = run(s, first.obligationState, false, [decision]);
    assert.equal(next.obligationState[decision.key].state, 'open');
  });

test('G08 canonical all-informed is not mechanical execution; unresolved execution blocks postgame settlement too', () => {
  const s = base().request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const first = run(s, {}, true), decision = informed(first, 'D'), next = run(s, first.obligationState, true, [decision]);
  assert.equal(next.obligationState[decision.key].state, 'completed');
  const execution = work(next, 'confirmExecution', 'D');
  assert.equal(next.obligationState[execution.key].state, 'open');
  assert.ok(execution.blocks.includes('postgame->settlement'));
});

test('G08 receipt-only rabbit → postgame execution is not made mandatory without mechanical or screenshot requirements', () => {
  const s = base('rabbit').request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const first = run(s);
  assert.deepEqual(work(first, 'confirmExecution', 'D').blocks, []);
});

function continuous({ terminal = null, reflected = false, evidence = false, evidenceRevision = 0 } = {}) {
  const s = scenario({ matchRound: 1, ruleSet: productionRuleSet() }).players(ids).pick('A', 'goshawk').rankings(ids)
    .request('A', {}, { stage: 'pre' })
    .record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 } });
  if (terminal != null) s.record('game.terminal', { kind: 'rules' }, { gameRound: terminal });
  if (reflected) s.god('skunk', { bind: 'H' }).request('god', { targetId: 'D' }, { stage: 'pre' });
  const evaluate = (state = {}, notificationConfirmations = []) => runPipeline({
    ...pipelineInput(s, { evidence, evidenceRevision, notificationConfirmations }), recordedObligations: state });
  return { s, evaluate };
}
for (const reflected of [false, true])
  test(`until-game-end notification reflected=${reflected}: unknown→20 keeps actual notify/ack receipts but retires unbounded execution`, () => {
    const open = continuous({ reflected }), first = open.evaluate(), notice = work(first, 'notify', 'D');
    let state = receipt(first, notice, 'system', 'system');
    let current = open.evaluate(state);
    for (const id of work(current, 'acknowledge', 'D').audience) {
      state = receipt(current, work(current, 'acknowledge', 'D'), id, 'player'); current = open.evaluate(state);
    }
    const ack = work(current, 'acknowledge', 'D'), execution = work(current, 'confirmExecution', 'D');
    assert.equal(execution.receiptRole, null);
    assert.throws(() => receipt(current, execution, 'judge', 'judge'), TypeError);
    const closed = continuous({ terminal: 20, reflected }).evaluate(state);
    assert.equal(work(closed, 'notify', 'D').digest, notice.digest);
    assert.equal(closed.obligationState[notice.key].state, 'completed');
    assert.equal(work(closed, 'acknowledge', 'D').digest, ack.digest);
    assert.equal(closed.obligationState[ack.key].state, 'completed');
    assert.notEqual(work(closed, 'confirmExecution', 'D').digest, execution.digest);
    assert.equal(closed.obligationState[work(closed, 'confirmExecution', 'D').key].state, 'open');
  });

test('until-game-end all-informed: first known terminal preserves the exact current notification decision without individual receipts', () => {
  const open = continuous(), first = open.evaluate(), row = work(first, 'acknowledge', 'D');
  const decision = { ...informed(first, 'D'), scope: { roomId: 'scenario', roomRound: 1, attemptId: null, gameUuid: null } };
  const confirmed = open.evaluate(first.obligationState, [decision]);
  const closed = continuous({ terminal: 20 }).evaluate(confirmed.obligationState, [decision]);
  assert.equal(work(closed, 'acknowledge', 'D').digest, row.digest);
  assert.equal(closed.obligationState[row.key].state, 'completed'); assert.deepEqual(closed.obligationState[row.key].receipts, []);
});

test('until-game-end early terminal: unrelated round-nine boundary does not change the same recipient notification', () => {
  const open = continuous().s.god('bear', { bind: 'H' });
  const first = run(open), notice = work(first, 'notify', 'D');
  const closed = continuous({ terminal: 8 }).s.god('bear', { bind: 'H' });
  assert.equal(work(run(closed), 'notify', 'D').digest, notice.digest);
});

test('until-game-end round9 reflection: first terminal8 removes the future recipient; terminal9 needs a real new audience acknowledgement', () => {
  const open = continuous({ reflected: true }), first = open.evaluate(), oldAck = work(first, 'acknowledge', 'D');
  let state = receipt(first, oldAck, 'D', 'player');
  const early = continuous({ terminal: 8, reflected: true }).evaluate(state), earlyAck = work(early, 'acknowledge', 'D');
  assert.deepEqual(earlyAck.audience, ['D']); assert.notEqual(earlyAck.key, oldAck.key);
  assert.equal(early.obligationState[earlyAck.key].state, 'open');
  assert.equal(rewards(early).length, 0);
  const boundary = continuous({ terminal: 9, reflected: true }).evaluate(early.obligationState), newAck = work(boundary, 'acknowledge', 'D');
  assert.deepEqual(newAck.audience, ['A', 'D']); assert.equal(boundary.obligationState[newAck.key].state, 'open');
  assert.deepEqual(boundary.obligationState[newAck.key].receipts, []);
  const onlyD = continuous({ terminal: 9, reflected: true }).evaluate(receipt(boundary, newAck, 'D', 'player'));
  assert.equal(onlyD.obligationState[newAck.key].state, 'open');
});

for (const change of ['reflection', 'evidenceRevision', 'evidencePolicy'])
  test(`until-game-end actual notification ${change} change → strict new digest instead of inherited receipt`, () => {
    const first = continuous().evaluate(), old = work(first, 'acknowledge', 'D'), recorded = receipt(first, old, 'D', 'player');
    const next = continuous({ reflected: change === 'reflection', evidenceRevision: change === 'evidenceRevision' ? 1 : 0,
      evidence: change === 'evidencePolicy' }).evaluate(recorded);
    const current = work(next, 'acknowledge', 'D');
    assert.notEqual(current.digest, old.digest); assert.equal(next.obligationState[current.key].state, 'open');
    assert.deepEqual(next.obligationState[current.key].receipts, []);
  });

test('until-game-end changed target or grant start → previous notification is not rebound to the new declaration', () => {
  const build = ({ target = 'D', fromRound = 9 } = {}) => {
    const s = scenario({ matchRound: 1, ruleSet: productionRuleSet() }).players(ids)
      .god('goshawk', { bind: 'A', fromRound }).request('god', {}, { stage: 'pre' })
      .record('armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, id === 'A' ? 2 : id === target ? 10 : 0])) });
    return recorded => run(s, recorded ?? {});
  };
  const initial = build()(), old = initial.obligations.find(row => row.kind === 'acknowledge');
  const recorded = receipt(initial, old, 'D', 'player');
  const changedTarget = build({ target: 'E' })(recorded), target = changedTarget.obligations.find(row => row.kind === 'acknowledge');
  assert.notEqual(target.key, old.key); assert.equal(changedTarget.obligationState[old.key].state, 'withdrawn');
  assert.equal(changedTarget.obligationState[target.key].state, 'open'); assert.deepEqual(changedTarget.obligationState[target.key].receipts, []);
  const changedStart = build({ fromRound: 10 })(recorded), start = changedStart.obligations.find(row => row.kind === 'acknowledge');
  assert.notEqual(start.digest, old.digest); assert.equal(changedStart.obligationState[start.key].state, 'open');
});

test('until-game-end complete current physical counts → finite execution completes without fabricating judge receipts', () => {
  const make = complete => {
    const s = continuous({ terminal: 3 }).s;
    for (const gameRound of complete ? [1, 2, 3] : [1, 2]) s.record('darkGift.count', { playerId: 'D', gameRound },
      { used: 0 }, { id: `count:${gameRound}` });
    return s;
  };
  const complete = run(make(true)), execution = work(complete, 'confirmExecution', 'D');
  assert.equal(complete.obligationState[execution.key].state, 'completed');
  assert.equal(execution.resolution.kind, 'compliance'); assert.deepEqual(complete.obligationState[execution.key].receipts, []);
  const incomplete = run(make(false), complete.obligationState);
  assert.equal(incomplete.obligationState[work(incomplete, 'confirmExecution', 'D').key].state, 'open');
});

test('until-game-end native/copy/symbiosis: first finite endpoint keeps each actual grant notification, never transfers ownership', () => {
  for (const origin of ['native', 'copy', 'symbiosis']) {
    const build = terminal => {
      const s = scenario({ matchRound: 1, ruleSet: productionRuleSet() }).players(ids);
      if (origin === 'native') s.pick('A', 'goshawk');
      if (origin === 'copy') s.pick('B', 'goshawk').pick('A', 'parrot')
        .request('A', { mode: 'copy', targetId: 'B' }, { id: 'copy:A', stage: 'pre' });
      if (origin === 'symbiosis') s.god('goshawk', { bind: 'A' });
      s.request(origin === 'symbiosis' ? 'god' : 'A', { ...(origin === 'copy' ? { mode: 'use' } : {}) }, { stage: 'pre' })
        .record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 } });
      if (terminal != null) s.record('game.terminal', { kind: 'rules' }, { gameRound: terminal });
      return s;
    };
    const initial = run(build(null)), ack = initial.obligations.find(row => row.kind === 'acknowledge'
      && row.instanceId.startsWith(`${origin}:`) && row.content.originalRecipient === 'D');
    const state = receipt(initial, ack, 'D', 'player'), closed = run(build(20), state);
    const current = closed.obligationState[ack.key];
    assert.equal(current.digest, ack.digest); assert.equal(current.state, 'completed');
    assert.equal(current.receipts[0].actorId, 'D'); assert.equal(current.instanceId, ack.instanceId);
  }
});

test('single-key reconciliation micro-optimization: unrelated full-map retirement does not change selected receipt/generation/history', () => {
  const s = base().request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' }), first = run(s);
  const ack = work(first, 'acknowledge', 'D'), state = receipt(first, ack, 'D', 'player');
  const changed = run(base().request('A', { gameRound: 2, effectiveRound: 3 }, { stage: 'during' }), state);
  const nextAck = work(changed, 'acknowledge', 'D'), nextState = receipt(changed, nextAck, 'D', 'player');
  for (const [row, recorded] of [[ack, state], [nextAck, nextState]]) {
    const full = reconcileObligations([row], recorded)[row.key];
    const sameKey = reconcileObligations([row], { [row.key]: recorded[row.key] })[row.key];
    assert.deepEqual(sameKey, full); assert.equal(full.receipts.length, 1);
    assert.equal(full.generation, recorded[row.key].generation); assert.deepEqual(full.history, recorded[row.key].history);
  }
  assert.equal(nextState[nextAck.key].history.length, 1);
});

// Pure constraint/reflection algorithm input, not an authored room or fact ledger.
function exemptExecution({ layerCount = 1, gameRound = 5, self = false, satisfied = false, noEffects = false } = {}) {
  const pair = (rule, inverse, exempt = false) => defineConstraint({ rule, exempt, onReflect: { inverse },
    compliance: { fact: 'execution.confirmed', check: value => value.confirmed ? 'satisfied' : 'unknown' },
    exceptions: [], params: {}, penalty: { requirement: 'synthetic_sleep', delta: -3 },
    notice: exempt ? '本回合免除操作要求' : '本回合不得操作' });
  const constraints = [pair('sleep.noPlay', 'sleep.playExempt'), pair('sleep.playExempt', 'sleep.noPlay', true),
    pair('sleep.noUpgrade', 'sleep.upgradeExempt'), pair('sleep.upgradeExempt', 'sleep.noUpgrade', true)];
  const owner = { instance: { instanceId: 'native:A:sleep', animalKey: 'synthetic', owner: 'A', subject: 'A', origin: 'native',
    definition: { uses: ['execution.confirmed', 'game.clock'], execution: { mode: 'mechanical' } } },
  use: { id: 'sleep-use' }, review: { id: 'sleep-use', status: 'approved' },
  source: { instanceId: 'native:A:sleep', animalKey: 'synthetic', origin: 'native', ownerId: 'A', subjectId: 'A',
    useId: 'sleep-use', grantUseId: null, legacyRequestId: 'sleep-use' }, window: whole() };
  const origins = ['native', 'copy', 'symbiosis'];
  const layers = reflectionLayerLedger(Array.from({ length: layerCount }, (_, index) => ({ key: `layer-${index}`,
    origin: origins[index], source: { instanceId: `reflection-${index}`, animalKey: 'synthetic', origin: origins[index],
      ownerId: `owner-${index}`, subjectId: self ? 'B' : `reflector-${index}` },
    subjectId: self ? 'B' : `reflector-${index}`, params: { nonScoreReward: 0.5 } })), 'B');
  const effects = noEffects ? [] : ['sleep.noPlay', 'sleep.noUpgrade'].map(rule => applyReflection(
    constraint(owner, rule, 'B', rule, { round: 5 }), layers, { constraints }).effect);
  let physicalReads = 0;
  const execution = deriveExecutionObligations({ effects, activations: [owner], constraints,
    records: { receipts: {} }, game: { mechanical: false, binding: null, judgeIds: [] },
    contextFor: () => ({ scope: { roomId: 'exempt', roomRound: 1 }, facts: { get(kind) {
      if (kind === 'game.clock') return gameRound == null ? { state: 'unknown', value: null, refs: [] }
        : { state: 'known', value: { gameRound, phase: 'recruit' }, refs: [] };
      physicalReads++;
      return satisfied ? { state: 'known', value: { confirmed: true }, refs: [] } : { state: 'unknown', value: null, refs: [] };
    } } }) });
  return { execution, layers, physicalReads, rewards: completedReflectionRewards(execution, layers) };
}

test('reflected explicit exemption: odd layer removes operation work, while two rules award one completed layer share', () => {
  const result = exemptExecution();
  assert.deepEqual(result.execution.obligations, []);
  assert.equal(result.physicalReads, 0);
  assert.equal(result.execution.groups.length, 1);
  assert.equal(result.execution.groups[0].completed, true);
  assert.equal(result.rewards.length, 1);
  assert.equal(result.rewards[0].delta, 0.5);
});

test('reflected explicit exemption: even restores real requirements; third native/copy/God layer preserves signed shares', () => {
  const waiting = exemptExecution({ layerCount: 2 });
  assert.ok(waiting.execution.obligations.some(row => row.kind === 'confirmExecution'));
  assert.deepEqual(waiting.rewards, []);
  const completed = exemptExecution({ layerCount: 2, satisfied: true });
  assert.deepEqual(completed.rewards.map(row => row.delta), [-0.5, 0.5]);
  const triple = exemptExecution({ layerCount: 3 });
  assert.deepEqual(triple.rewards.map(row => [row.layer.origin, row.delta]),
    [['native', 0.5], ['copy', -0.5], ['symbiosis', 0.5]]);
  assert.deepEqual(exemptExecution({ self: true }).rewards, []);
});

test('explicit exemption cannot pay a reflection share before real clock activation or without an effect', () => {
  for (const gameRound of [null, 4]) assert.deepEqual(exemptExecution({ gameRound }).rewards, []);
  assert.deepEqual(exemptExecution({ noEffects: true }).rewards, []);
});
