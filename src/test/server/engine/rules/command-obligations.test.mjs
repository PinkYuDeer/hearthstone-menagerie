import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, runPipeline } from '#server/engine/rules/index.mjs';
import { recordCurrentCommandObligations } from '#server/engine/rules/adapters/command-obligations.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Pure authenticated transaction boundary: the scenario authors rules, while
// before/after command event records below isolate the adapter (not gameplay).
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], at = '2026-11-06T16:45:00.000Z';
const judge = { role: 'judge', id: 'J', name: 'Judge' };
const player = playerId => ({ role: 'player', id: playerId, playerId });
function fixture({ origin = 'native', animal = 'cat', evidence = false, mechanical = false, round = null, reflection = false,
  evidenceRevision = 0, lionTarget = 'G' } = {}) {
  const s = scenario({ matchRound: origin === 'symbiosis' ? 1 : 2 }).players(ids);
  s.pick('A', origin === 'copy' ? 'parrot' : animal);
  if (origin === 'copy') s.pick('B', animal).copy('A', 'B', { status: 'approved' });
  if (origin === 'symbiosis') s.god(animal, { bind: 'A' });
  const actor = origin === 'symbiosis' ? 'god' : 'A';
  const effectiveRound = round ?? (animal === 'lion' ? 11 : origin === 'symbiosis' ? 9 : 2);
  s.declare(actor, { gameRound: effectiveRound - 1, effectiveRound }, { status: 'approved' });
  if (animal === 'lion') s.fact('board.recruitStart', { gameRound: effectiveRound }, { gameRound: effectiveRound,
    players: ids.map((playerId, index) => ({ playerId, place: index + 1,
      health: ids.indexOf(playerId) > ids.indexOf(lionTarget) ? 0 : 30 })) });
  if (reflection) s.pick('C', 'skunk').declare('C', { targetId: 'D' }, { status: 'approved' });
  const input = s.build(RULE_SET), room = structuredClone(s.productRoom()); room.judges = [{ id: 'J', name: 'Judge' }];
  const use = room.current.skills.find(row => row.kind === 'use'), useId = use.id;
  use.evidenceRequired = evidence; use.evidenceRevision = evidenceRevision;
  const run = (current, recorded = current.current.obligations ?? {}) => runPipeline({ ...input, recordedObligations: recorded,
    scoreInputs: { ...input.scoreInputs, executionInputs: input.scoreInputs.executionInputs.map(row => ({ ...row,
      requireEvidence: evidence, mechanical, evidenceRevision, judgeIds: ['J'],
      notificationConfirmations: current.current.notificationConfirmations ?? [] })) } });
  const derive = current => ({ ...run(current), instances: input.instances });
  return { room, useId, run, derive, use: current => current.current.skills.find(row => row.id === useId) };
}
const get = (state, kind, audience = 'D') => Object.values(state).find(row => row.kind === kind
  && row.audience.includes(audience) && row.slot.startsWith('execution:'));
const act = (f, beforeRoom, room, type, actor = judge, extra = {}, id = type) => recordCurrentCommandObligations({ beforeRoom,
  beforeDerivation: f.derive(beforeRoom), room, derivation: f.derive(room), action: { type, requestId: f.useId, ...extra }, actor, at, id });
function delivered(f) {
  const before = structuredClone(f.room), room = structuredClone(f.room);
  f.use(room).collaboration = { playerIds: ids, deliveryId: 'delivery-event', notifiedAt: at, acknowledgements: [], completions: [] };
  return { before, room };
}
function save(room, result) {
  room.current.obligations = structuredClone(result.obligations);
  room.current.notificationConfirmations = structuredClone(result.notificationConfirmations);
  if (result.executionConfirmations) room.current.executionConfirmations = structuredClone(result.executionConfirmations);
  for (const binding of result.evidenceBindings) {
    const use = room.current.skills.find(row => row.id === binding.requestId);
    use.replies.find(row => row.id === binding.replyId).obligationBindings = structuredClone(binding.obligationBindings);
  }
}

for (const origin of ['native', 'copy', 'symbiosis'])
  test(`command ${origin}: a new real delivery writes system notify only; old flags never import personal/execution receipts`, () => {
    const f = fixture({ origin }), { before, room } = delivered(f), originals = structuredClone([before, room]);
    f.use(room).collaboration.acknowledgements = [{ playerId: 'D', acknowledgedAt: 'old' }];
    f.use(room).collaboration.completions = [{ playerId: 'D', completedAt: 'old', completedBy: judge }];
    const result = act(f, before, room, 'resolve_skill');
    assert.equal(get(result.obligations, 'notify').state, 'completed');
    assert.equal(get(result.obligations, 'acknowledge').state, 'open');
    assert.equal(get(result.obligations, 'confirmExecution').state, 'open');
    assert.equal(get(result.obligations, 'notify').receipts[0].actorRole, 'system');
    assert.deepEqual(before, originals[0]);
    assert.throws(() => result.evidenceBindings.push({}), TypeError);
  });

test('command unrelated correction: old collaboration ack/complete flags → reconciliation only', () => {
  const f = fixture(), { room } = delivered(f);
  f.use(room).collaboration.acknowledgements = [{ playerId: 'D', acknowledgedAt: 'old' }];
  const result = act(f, structuredClone(room), room, 'record_rule_fact');
  assert.equal(get(result.obligations, 'notify').state, 'open');
  assert.equal(get(result.obligations, 'acknowledge').receipts.length, 0);
});

test('command personal acknowledgement: only the actual newly acknowledging actor gets one receipt; replay is idempotent', () => {
  const f = fixture(), { room } = delivered(f), before = structuredClone(room);
  f.use(room).collaboration.acknowledgements.push({ playerId: 'D', acknowledgedAt: at });
  let result = act(f, before, room, 'acknowledge_skill_collaboration', player('D'));
  assert.deepEqual(get(result.obligations, 'acknowledge').receipts.map(row => row.actorId), ['D']);
  assert.equal(get(result.obligations, 'acknowledge', 'C').receipts.length, 0);
  save(room, result);
  result = act(f, before, room, 'acknowledge_skill_collaboration', player('D'));
  assert.equal(get(result.obligations, 'acknowledge').receipts.length, 1);
  assert.throws(() => act(f, before, room, 'acknowledge_skill_collaboration', player('D'), { playerId: 'C' }), TypeError);
  assert.throws(() => act(f, before, room, 'acknowledge_skill_collaboration', { role: 'player', id: 'D', playerId: 'missing' }), TypeError);
});

for (const actor of [player('A'), judge])
  test(`command all-informed by ${actor.role}: canonical confirmation completes notification without personal or judge execution receipts`, () => {
    const f = fixture(), { room } = delivered(f), before = structuredClone(room);
    f.use(room).collaboration.judgeNotificationConfirmation = { confirmedAt: at, confirmedBy: actor };
    const result = act(f, before, room, 'confirm_skill_notification', actor, { allPlayersInformed: true });
    assert.equal(result.notificationConfirmations.length, ids.length);
    assert.equal(Object.values(result.obligations).flatMap(row => row.receipts).length, 0);
    save(room, result);
    const derived = f.run(room), ack = get(derived.obligationState, 'acknowledge');
    assert.equal(ack.state, 'completed'); assert.equal(ack.receipts.length, 0);
    assert.equal(get(derived.obligationState, 'confirmExecution').state, 'completed');
    assert.equal(get(derived.obligationState, 'confirmExecution').receipts.length, 0);
    assert.deepEqual(act(f, before, room, 'confirm_skill_notification', actor, { allPlayersInformed: true }).notificationConfirmations,
      result.notificationConfirmations);
  });

test('command all-informed: wrong owner/judge, missing explicit boolean, stale or preexisting confirmation → rejected', () => {
  const f = fixture(), { room } = delivered(f), before = structuredClone(room);
  f.use(room).collaboration.judgeNotificationConfirmation = { confirmedAt: at, confirmedBy: judge };
  assert.throws(() => act(f, before, room, 'confirm_skill_notification', player('C'), { allPlayersInformed: true }), TypeError);
  assert.throws(() => act(f, before, room, 'confirm_skill_notification', { role: 'judge', id: 'other' }, { allPlayersInformed: true }), TypeError);
  assert.throws(() => act(f, before, room, 'confirm_skill_notification', judge), TypeError);
  assert.throws(() => act(f, room, room, 'confirm_skill_notification', judge, { allPlayersInformed: true }), RangeError);
  assert.throws(() => act(f, before, room, 'confirm_skill_notification', judge, { allPlayersInformed: true,
    obligationBindings: [{ key: 'stale', digest: 'wrong', generation: 1 }] }), RangeError);
});

test('command mechanical all-informed → ack completed but actual judge execution remains separately required', () => {
  const f = fixture({ mechanical: true }), { room } = delivered(f), before = structuredClone(room);
  f.use(room).collaboration.judgeNotificationConfirmation = { confirmedAt: at, confirmedBy: judge };
  let result = act(f, before, room, 'confirm_skill_notification', judge, { allPlayersInformed: true }); save(room, result);
  assert.equal(get(f.run(room).obligationState, 'confirmExecution').state, 'open');
  const beforeComplete = structuredClone(room);
  f.use(room).collaboration.completions.push(...ids.map(playerId => ({ playerId, completionId: `completion:${playerId}`, completedAt: at, completedBy: judge })));
  result = act(f, beforeComplete, room, 'complete_skill_collaboration');
  assert.equal(get(result.obligations, 'confirmExecution').state, 'completed');
  assert.equal(get(result.obligations, 'confirmExecution').receipts[0].actorRole, 'judge');
});

test('command reply: only newly attached screenshots bind to current instruction; empty screenshot and wrong actor are rejected', () => {
  const f = fixture({ evidence: true }), { room } = delivered(f), before = structuredClone(room);
  f.use(room).replies = [{ id: 'shot', playerId: 'D', role: 'player', createdAt: at, evidenceRevision: 0, attachments: ['attachment'] }];
  const result = act(f, before, room, 'reply_skill', player('D'));
  assert.equal(result.evidenceBindings.length, 1);
  assert.equal(get(result.obligations, 'evidence').state, 'completed');
  assert.equal(get(result.obligations, 'confirmExecution').state, 'open');
  assert.equal(f.use(room).replies[0].obligationBindings, undefined);
  assert.throws(() => act(f, before, room, 'reply_skill', player('C')), TypeError);
  f.use(room).replies[0].attachments = [];
  assert.throws(() => act(f, before, room, 'reply_skill', player('D')), TypeError);
});

test('command note-only reply is not screenshot evidence; an explicit empty screenshot binding is rejected', () => {
  const f = fixture({ evidence: true }), { room } = delivered(f), before = structuredClone(room);
  f.use(room).replies = [{ id: 'note', playerId: 'D', role: 'player', createdAt: at, evidenceRevision: 0, note: 'Please review', attachments: [] }];
  const result = act(f, before, room, 'reply_skill', player('D'));
  assert.deepEqual(result.evidenceBindings, []); assert.equal(get(result.obligations, 'evidence').state, 'open');
  const evidence = get(result.obligations, 'evidence');
  assert.throws(() => act(f, before, room, 'reply_skill', player('D'), { obligationBindings: [
    { key: evidence.key, digest: evidence.digest, generation: evidence.generation }] }), TypeError);
});

test('command lion all-informed → no two-step execution receipt; only a new real judge completion closes execution', () => {
  const f = fixture({ animal: 'lion' }), { room } = delivered(f);
  f.use(room).collaboration.playerIds = ['G'];
  const before = structuredClone(room);
  f.use(room).collaboration.judgeNotificationConfirmation = { confirmedAt: at, confirmedBy: judge };
  let result = act(f, before, room, 'confirm_skill_notification', judge, { allPlayersInformed: true }); save(room, result);
  const first = f.run(room); assert.equal(get(first.obligationState, 'acknowledge', 'G').state, 'completed');
  assert.equal(get(first.obligationState, 'confirmExecution', 'G').state, 'open');
  const beforeComplete = structuredClone(room);
  f.use(room).collaboration.completions = [{ playerId: 'G', completionId: 'completion:G', completedAt: at, completedBy: judge }];
  result = act(f, beforeComplete, room, 'complete_skill_collaboration');
  assert.equal(get(result.obligations, 'confirmExecution', 'G').state, 'completed');
  assert.throws(() => act(f, beforeComplete, room, 'complete_skill_collaboration', player('G')), TypeError);
});

for (const variant of [{ round: 3 }, { reflection: true }, { evidenceRevision: 1 }])
  test(`command semantic change ${JSON.stringify(variant)} → old before-instruction cannot receive a new receipt`, () => {
    const old = fixture(), next = fixture(variant), before = delivered(old).room, room = delivered(next).room;
    next.use(room).collaboration.acknowledgements.push({ playerId: 'D', acknowledgedAt: at });
    assert.throws(() => recordCurrentCommandObligations({ beforeRoom: before, beforeDerivation: old.derive(before), room,
      derivation: next.derive(room), action: { type: 'acknowledge_skill_collaboration', requestId: next.useId }, actor: player('D'), at, id: 'changed' }), RangeError);
  });

test('command changed lion target → old acknowledgement cannot move to a newly resolved target', () => {
  const old = fixture({ animal: 'lion' }), next = fixture({ animal: 'lion', lionTarget: 'F' });
  const before = delivered(old).room, room = delivered(next).room;
  next.use(room).collaboration.acknowledgements.push({ playerId: 'F', acknowledgedAt: at });
  assert.throws(() => recordCurrentCommandObligations({ beforeRoom: before, beforeDerivation: old.derive(before), room,
    derivation: next.derive(room), action: { type: 'acknowledge_skill_collaboration', requestId: next.useId }, actor: player('F'), at, id: 'target-changed' }), RangeError);
});

test('command generation history: content changes invalidate canonical confirmations and keep superseded state', () => {
  const f = fixture(), { room } = delivered(f), before = structuredClone(room);
  f.use(room).collaboration.judgeNotificationConfirmation = { confirmedAt: at, confirmedBy: judge };
  const result = act(f, before, room, 'confirm_skill_notification', judge, { allPlayersInformed: true }); save(room, result);
  const completed = f.run(room); room.current.obligations = structuredClone(completed.obligationState);
  const newer = fixture({ round: 3 }), changed = delivered(newer).room;
  changed.current.obligations = room.current.obligations; changed.current.notificationConfirmations = room.current.notificationConfirmations;
  const derived = newer.run(changed), row = get(derived.obligationState, 'acknowledge'), previous = get(completed.obligationState, 'acknowledge');
  assert.equal(row.state, 'open'); assert.equal(row.generation, previous.generation + 1);
  assert.equal(row.history.at(-1).state, 'superseded'); assert.equal(row.history.at(-1).previousState, 'completed');
});

test('command delivery: wrong audience and unrelated timestamp noise never create system receipts', () => {
  const f = fixture(), { before, room } = delivered(f);
  f.use(room).collaboration.playerIds = ['A'];
  assert.equal(get(act(f, before, room, 'resolve_skill').obligations, 'notify').state, 'open');
  f.use(room).collaboration.playerIds = ids;
  const old = structuredClone(room); f.use(room).collaboration.notifiedAt = 'later';
  assert.equal(get(act(f, old, room, 'reply_skill', player('A')).obligations, 'notify').state, 'open');
});

test('command delivery identity: same-time new delivery is recorded, timestamp-only noise and missing event ID are not', () => {
  const f = fixture(), { before, room } = delivered(f);
  const initial = act(f, before, room, 'notify_skill'); save(room, initial);
  const old = structuredClone(room); f.use(room).collaboration.deliveryId = 'redispatch';
  const result = act(f, old, room, 'notify_skill', judge, {}, 'redispatch-operation');
  assert.equal(get(result.obligations, 'notify').receipts.length, 2);
  assert.equal(get(result.obligations, 'notify').receipts.at(-1).sourceDeliveryId, 'redispatch');
  const withoutId = delivered(f); delete f.use(withoutId.room).collaboration.deliveryId;
  assert.equal(get(act(f, withoutId.before, withoutId.room, 'notify_skill').obligations, 'notify').state, 'open');
});

test('command evidence: judge proxy screenshot binds only named actual recipients; replay is detached and idempotent', () => {
  const f = fixture({ evidence: true }), { room } = delivered(f), before = structuredClone(room);
  f.use(room).replies = [{ id: 'proxy', role: 'judge', playerId: null, evidenceForIds: ['D', 'E'],
    evidenceRevision: 0, createdAt: at, attachments: [{ id: 'shot' }] }];
  const result = act(f, before, room, 'reply_skill');
  assert.equal(result.evidenceBindings[0].obligationBindings.length, 2);
  assert.equal(get(result.obligations, 'evidence', 'D').state, 'completed');
  assert.equal(get(result.obligations, 'evidence', 'E').state, 'completed');
  assert.equal(get(result.obligations, 'evidence', 'C').state, 'open');
  save(room, result);
  assert.deepEqual(act(f, before, room, 'reply_skill').obligations, result.obligations);
  const empty = structuredClone(room); f.use(empty).replies[0].attachments = [''];
  assert.throws(() => act(f, before, empty, 'reply_skill'), TypeError);
});

test('command withdrawal: old completed receipt retires and cannot be imported by an unrelated later command', () => {
  const f = fixture(), { room } = delivered(f), before = structuredClone(room);
  f.use(room).collaboration.acknowledgements.push({ playerId: 'D', acknowledgedAt: at });
  const result = act(f, before, room, 'acknowledge_skill_collaboration', player('D')); save(room, result);
  const old = structuredClone(room), wanted = f.derive(room);
  const removed = { ...wanted, obligations: wanted.obligations.filter(row => row.useId !== f.useId) };
  const next = recordCurrentCommandObligations({ beforeRoom: old, room, derivation: removed,
    action: { type: 'withdraw_skill' }, actor: judge, at, id: 'withdraw' });
  const receipt = get(result.obligations, 'acknowledge');
  assert.equal(next.obligations[receipt.key].state, 'withdrawn');
  assert.equal(next.obligations[receipt.key].history.at(-1).previousState, 'completed');
});

for (const origin of ['copy', 'symbiosis'])
  test(`command all-informed ${origin}: current rightful actor completes notification without synthesizing recipients`, () => {
    const f = fixture({ origin }), { room } = delivered(f), before = structuredClone(room);
    const actor = origin === 'symbiosis' ? judge : player('A');
    f.use(room).collaboration.judgeNotificationConfirmation = { confirmedAt: at, confirmedBy: actor };
    const result = act(f, before, room, 'confirm_skill_notification', actor, { allPlayersInformed: true }); save(room, result);
    assert.equal(get(f.run(room).obligationState, 'acknowledge').state, 'completed');
    assert.equal(get(f.run(room).obligationState, 'acknowledge').receipts.length, 0);
    if (origin === 'symbiosis') assert.throws(() => act(f, before, room, 'confirm_skill_notification', player('A'),
      { allPlayersInformed: true }), TypeError);
  });

test('command pending/closed note reply → ordinary text remains valid but supplies no evidence', () => {
  for (const state of ['pending', 'closed']) {
    const f = fixture({ evidence: true }), { room } = delivered(f);
    if (state === 'pending') f.use(room).status = 'pending';
    else f.use(room).collaboration.closedAt = at;
    const before = structuredClone(room);
    f.use(room).replies = [{ id: 'text', playerId: 'D', role: 'player', createdAt: at, evidenceRevision: 0, note: 'Review', attachments: [] }];
    const result = act(f, before, room, 'reply_skill', player('D'));
    assert.deepEqual(result.evidenceBindings, []);
    assert.equal(Object.values(result.obligations).filter(row => row.kind === 'evidence').every(row => row.state !== 'completed'), true);
  }
});

test('command identity and scope: token mismatch, system target actions, missing actor and cross-round reject', () => {
  const f = fixture(), { room } = delivered(f), before = structuredClone(room);
  f.use(room).collaboration.acknowledgements.push({ playerId: 'D', acknowledgedAt: at });
  assert.throws(() => act(f, before, room, 'acknowledge_skill_collaboration', { ...player('D'), token: 'foreign' }), TypeError);
  assert.throws(() => act(f, before, room, 'acknowledge_skill_collaboration', { role: 'system', id: 'system' }), TypeError);
  assert.throws(() => act(f, before, room, 'acknowledge_skill_collaboration', { role: 'judge' }), TypeError);
  const other = structuredClone(before); other.roundNumber++;
  assert.throws(() => act(f, other, room, 'record_rule_fact'), RangeError);
});

function splitGoshawk({ terminal = 20, terminalState = 'known', evidenceRevision = 0, reflection = true,
  requireEvidence = false } = {}) {
  const s = scenario({ matchRound: 1 }).players(ids).pick('A', 'goshawk').rankings(ids)
    .declare('A', {}, { status: 'approved' })
    .fact('armor.initial', {}, { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 });
  if (terminal != null || terminalState !== 'known')
    s.fact('game.terminal', { kind: 'rules' }, terminalState === 'known' ? terminal : null, { state: terminalState });
  if (reflection) s.god('skunk', { bind: 'H', fromRound: 9 }).declare('god', { targetId: 'D' }, { status: 'approved' });
  const input = s.build(RULE_SET), room = structuredClone(s.productRoom()); room.judges = [{ id: 'J', name: 'Judge' }];
  room.current.skills.find(row => row.id === 'use:A').evidenceRevision = evidenceRevision;
  room.current.skills.find(row => row.id === 'use:A').collaboration = { mode: 'two_step', playerIds: ['A', 'D'],
    deliveryId: 'split-delivery', notifiedAt: at, acknowledgements: [], completions: [] };
  const run = current => runPipeline({ ...input, recordedObligations: current.current.obligations ?? {},
    scoreInputs: { ...input.scoreInputs, executionInputs: input.scoreInputs.executionInputs.map(row => ({ ...row, evidenceRevision, requireEvidence,
      notificationConfirmations: current.current.notificationConfirmations ?? [], judgeIds: ['J'] })) } });
  return { room, useId: 'use:A', run, derive: current => ({ ...run(current), instances: input.instances }),
    use: current => current.current.skills.find(row => row.id === 'use:A') };
}
const splitWork = result => Object.values(result.obligations ?? result.obligationState).find(row => row.kind === 'confirmExecution'
  && row.useId === 'use:A' && row.content.originalRecipient === 'D');
function judgeComplete(f, room, playerId, operationId = `complete:${playerId ?? 'all'}`) {
  const before = structuredClone(room), current = f.use(room).collaboration.completions;
  for (const recipient of playerId == null ? ['A', 'D'] : [playerId]) if (!current.some(row => row.playerId === recipient))
    current.push({ playerId: recipient, completionId: `${operationId}:${recipient}`, completedAt: at, completedBy: judge });
  return { before, result: act(f, before, room, 'complete_skill_collaboration', judge,
    playerId == null ? {} : { playerId }, operationId) };
}

for (const order of [['D', 'A'], ['A', 'D']])
  test(`S02-COMMAND-1 split goshawk ${order.join('→')}: partial judge event stays open; full canonical audience completes once`, () => {
    const f = splitGoshawk(), room = f.room, initial = f.run(room), row = splitWork(initial);
    assert.deepEqual(row.audience, ['A', 'D']);
    assert.deepEqual([...new Set(row.content.instructions.filter(item => item.gameRound < 9).map(item => item.playerId))], ['D']);
    assert.deepEqual([...new Set(row.content.instructions.filter(item => item.gameRound >= 9).map(item => item.playerId))], ['A']);
    let step = judgeComplete(f, room, order[0]);
    assert.equal(splitWork(step.result).state, 'open'); assert.deepEqual(splitWork(step.result).receipts, []);
    assert.deepEqual(step.result.executionConfirmations[0].playerIds, [order[0]]); save(room, step.result);
    assert.equal(f.run(structuredClone(room)).effects.some(row => row.nonScoreReflection), false);
    step = judgeComplete(f, room, order[1]);
    assert.equal(splitWork(step.result).state, 'completed'); assert.equal(splitWork(step.result).receipts.length, 1);
    assert.equal(step.result.executionConfirmations.length, 2); save(room, step.result);
    const done = f.run(structuredClone(room));
    assert.equal(done.effects.filter(row => row.nonScoreReflection).length, 1);
    const repeat = judgeComplete(f, room, order[1], 'repeat-new-operation');
    assert.equal(splitWork(repeat.result).receipts.length, 1); assert.equal(repeat.result.executionConfirmations.length, 2);
  });

test('S02-COMMAND-1 split goshawk: one real whole-audience judge action can complete every affected recipient', () => {
  const f = splitGoshawk(), step = judgeComplete(f, f.room);
  assert.equal(splitWork(step.result).state, 'completed');
  assert.deepEqual(step.result.executionConfirmations[0].playerIds, ['A', 'D']);
  assert.equal(splitWork(step.result).receipts.length, 1);
});

test('S02-COMMAND-1 split goshawk: old unrecorded completion flags never fill missing canonical progress', () => {
  const f = splitGoshawk(), room = f.room;
  f.use(room).collaboration.completions.push({ playerId: 'D', completedAt: 'old', completedBy: judge });
  const step = judgeComplete(f, room, 'A');
  assert.equal(splitWork(step.result).state, 'open');
  assert.deepEqual(step.result.executionConfirmations.flatMap(row => row.playerIds), ['A']);
});

test('S02-COMMAND-1 split goshawk: same operation replay retains one partial event and cannot retarget it', () => {
  const f = splitGoshawk(), room = f.room, step = judgeComplete(f, room, 'D', 'same-command');
  save(room, step.result);
  const replay = act(f, step.before, room, 'complete_skill_collaboration', judge, { playerId: 'D' }, 'same-command');
  assert.deepEqual(replay.executionConfirmations, step.result.executionConfirmations);
  const nextBefore = structuredClone(room);
  f.use(room).collaboration.completions.push({ playerId: 'A', completionId: 'completion:A', completedAt: at, completedBy: judge });
  assert.throws(() => act(f, nextBefore, room, 'complete_skill_collaboration', judge, { playerId: 'A' }, 'same-command'), RangeError);
});

for (const change of [{ terminal: 22 }, { evidenceRevision: 1 }, { reflection: false }])
  test(`S02-COMMAND-1 progress retirement ${JSON.stringify(change)} → previous partial is superseded and cannot revive`, () => {
    const f = splitGoshawk(), oldRoom = f.room, first = judgeComplete(f, oldRoom, 'D'); save(oldRoom, first.result);
    const changed = splitGoshawk(change), room = changed.room;
    room.current.obligations = structuredClone(first.result.obligations);
    room.current.executionConfirmations = structuredClone(first.result.executionConfirmations);
    const result = act(changed, structuredClone(room), room, 'record_rule_fact', judge, {}, 'correction');
    const event = result.executionConfirmations[0];
    const retiredState = change.reflection === false ? 'withdrawn' : 'superseded';
    assert.equal(event.state, retiredState); assert.equal(event.retiredBy, 'correction'); assert.equal(event.retiredAt, at);
    assert.equal(event.playerIds[0], 'D'); save(room, result);
    const returned = splitGoshawk(), restored = returned.room;
    restored.current.obligations = structuredClone(result.obligations);
    restored.current.executionConfirmations = structuredClone(result.executionConfirmations);
    const current = act(returned, structuredClone(restored), restored, 'record_rule_fact', judge, {}, 'revert-content');
    assert.equal(current.executionConfirmations[0].state, retiredState);
    assert.equal(splitWork(current).state, 'open');
    assert.ok(splitWork(current).generation > first.result.executionConfirmations[0].generation);
  });

test('S02-COMMAND-1 progress withdrawal → original event is retired, retained and never reused by reinstated work', () => {
  const f = splitGoshawk(), room = f.room, first = judgeComplete(f, room, 'D'); save(room, first.result);
  const removed = { ...f.derive(room), obligations: [] };
  const result = recordCurrentCommandObligations({ beforeRoom: structuredClone(room), room, derivation: removed,
    action: { type: 'withdraw_skill' }, actor: judge, at, id: 'withdraw-split' });
  assert.equal(result.executionConfirmations[0].state, 'withdrawn');
  assert.equal(result.executionConfirmations[0].retiredBy, 'withdraw-split');
  save(room, result);
  const reinstated = act(f, structuredClone(room), room, 'record_rule_fact');
  assert.equal(splitWork(reinstated).state, 'open'); assert.equal(reinstated.executionConfirmations[0].state, 'withdrawn');
});

test('S02-COMMAND-1 split aggregate never replaces a required screenshot obligation', () => {
  const f = fixture({ evidence: true, mechanical: true }), room = delivered(f).room;
  const before = structuredClone(room);
  f.use(room).collaboration.completions = ids.map(playerId => ({ playerId, completionId: `completion:${playerId}`, completedAt: at, completedBy: judge }));
  const result = act(f, before, room, 'complete_skill_collaboration');
  assert.equal(get(result.obligations, 'confirmExecution').state, 'completed');
  assert.equal(get(result.obligations, 'evidence').state, 'open');
  save(room, result);
  const derived = f.run(room);
  assert.ok(get(derived.obligationState, 'evidence').blocks.includes('postgame->settlement'));
  assert.equal(derived.effects.some(row => row.nonScoreReflection), false);
});

test('S02-COMMAND-1 full aggregate: evidence revision retires all progress and the completed receipt; restoring old content cannot revive it', () => {
  const f = splitGoshawk(), room = f.room, first = judgeComplete(f, room); save(room, first.result);
  const old = splitWork(first.result);
  const revised = splitGoshawk({ evidenceRevision: 1 }), changed = revised.room;
  changed.current.obligations = structuredClone(first.result.obligations);
  changed.current.executionConfirmations = structuredClone(first.result.executionConfirmations);
  const correction = act(revised, structuredClone(changed), changed, 'record_rule_fact', judge, {}, 'new-evidence-revision');
  assert.equal(correction.executionConfirmations[0].state, 'superseded');
  assert.equal(splitWork(correction).state, 'open'); assert.deepEqual(splitWork(correction).receipts, []);
  assert.equal(splitWork(correction).history.at(-1).receipts[0].id, old.receipts[0].id);
  const restored = splitGoshawk(), restoredRoom = restored.room;
  restoredRoom.current.obligations = structuredClone(correction.obligations);
  restoredRoom.current.executionConfirmations = structuredClone(correction.executionConfirmations);
  const result = act(restored, structuredClone(restoredRoom), restoredRoom, 'record_rule_fact', judge, {}, 'restore-evidence-revision');
  assert.equal(splitWork(result).state, 'open'); assert.ok(splitWork(result).generation > old.generation);
  assert.deepEqual(splitWork(result).receipts, []); assert.equal(result.executionConfirmations[0].state, 'superseded');
});

test('S02-COMMAND-1 progress preserves detached source event; changing operation actor/time is not an idempotent replay', () => {
  const f = splitGoshawk(), room = f.room, first = judgeComplete(f, room, 'D', 'event-identity'); save(room, first.result);
  const before = structuredClone(room), original = structuredClone(room.current.executionConfirmations);
  room.judges.push({ id: 'J2', name: 'OtherJudge' }); before.judges.push({ id: 'J2', name: 'OtherJudge' });
  assert.throws(() => act(f, before, room, 'complete_skill_collaboration', { role: 'judge', id: 'J2', name: 'OtherJudge' },
    { playerId: 'D' }, 'event-identity'), RangeError);
  assert.deepEqual(room.current.executionConfirmations, original);
});

for (const terminalState of ['unknown', 'conflict'])
  test(`until-game-end ${terminalState}: early judge event is audit-only; terminal20 needs a new completionId`, () => {
    const f = splitGoshawk({ terminal: null, terminalState }), room = f.room;
    const early = judgeComplete(f, room); save(room, early.result);
    assert.equal(splitWork(early.result).state, 'open'); assert.deepEqual(splitWork(early.result).receipts, []);
    assert.equal(early.result.executionConfirmations[0].executionRange.state, terminalState);
    assert.equal(f.run(room).effects.some(row => row.nonScoreReflection), false);
    const closed = splitGoshawk(), closedRoom = closed.room;
    closedRoom.current.obligations = structuredClone(early.result.obligations);
    closedRoom.current.executionConfirmations = structuredClone(early.result.executionConfirmations);
    closed.use(closedRoom).collaboration.completions = structuredClone(f.use(room).collaboration.completions);
    const reconcile = act(closed, structuredClone(closedRoom), closedRoom, 'record_rule_fact', judge, {}, 'first-terminal'); save(closedRoom, reconcile);
    assert.equal(reconcile.executionConfirmations[0].state, 'superseded'); assert.equal(splitWork(reconcile).state, 'open');
    const noNewEvent = act(closed, structuredClone(closedRoom), closedRoom, 'complete_skill_collaboration', judge, {}, 'old-flags');
    assert.equal(splitWork(noNewEvent).state, 'open'); assert.equal(noNewEvent.executionConfirmations.length, 1);
    const before = structuredClone(closedRoom);
    closed.use(closedRoom).collaboration.completions = ['A', 'D'].map(playerId => ({ playerId, completionId: `terminal-proof:${playerId}`,
      completedAt: at, completedBy: judge }));
    const confirmed = act(closed, before, closedRoom, 'complete_skill_collaboration', judge, {}, 'terminal-proof');
    assert.equal(splitWork(confirmed).state, 'completed'); assert.equal(splitWork(confirmed).receipts.length, 1);
    assert.equal(confirmed.executionConfirmations.at(-1).executionRange.throughRound, 20);
  });

test('until-game-end notification correction: first terminal and later terminal20→22→20 retain notify/ack but execution/evidence retire', () => {
  const initial = splitGoshawk({ reflection: false, requireEvidence: true }), room = initial.room;
  const beforeDelivery = structuredClone(room); delete initial.use(beforeDelivery).collaboration;
  let result = act(initial, beforeDelivery, room, 'notify_skill'); save(room, result);
  let before = structuredClone(room); initial.use(room).collaboration.acknowledgements = [{ playerId: 'D', acknowledgedAt: at }];
  result = act(initial, before, room, 'acknowledge_skill_collaboration', player('D')); save(room, result);
  before = structuredClone(room);
  initial.use(room).replies = [{ id: 'finite-shot', playerId: 'D', role: 'player', attachments: ['shot'], createdAt: at, evidenceRevision: 0 }];
  result = act(initial, before, room, 'reply_skill', player('D')); save(room, result);
  const oldEvidence = get(result.obligations, 'evidence'), oldAck = get(result.obligations, 'acknowledge');
  assert.equal(oldEvidence.state, 'completed');
  let previous = result;
  for (const terminal of [22, 20, null]) {
    const next = splitGoshawk({ terminal, reflection: false, requireEvidence: true });
    next.room.current.obligations = structuredClone(previous.obligations);
    next.room.current.executionConfirmations = structuredClone(previous.executionConfirmations);
    const changed = act(next, structuredClone(next.room), next.room, 'record_rule_fact', judge, {}, `terminal:${terminal}`);
    const ack = get(changed.obligations, 'acknowledge'), evidence = get(changed.obligations, 'evidence');
    assert.equal(ack.digest, oldAck.digest); assert.equal(ack.state, 'completed');
    assert.equal(evidence.state, 'open'); assert.deepEqual(evidence.receipts, []);
    assert.ok(evidence.generation > oldEvidence.generation);
    previous = changed;
  }
});

test('S02-COMMAND-1 split judge event: wrong audience, player role or stale binding cannot complete any execution', () => {
  const f = splitGoshawk(), room = f.room, before = structuredClone(room);
  f.use(room).collaboration.completions.push({ playerId: 'A', completionId: 'completion:A', completedAt: at, completedBy: judge });
  assert.throws(() => act(f, before, room, 'complete_skill_collaboration', judge, { playerId: 'C' }), TypeError);
  assert.throws(() => act(f, before, room, 'complete_skill_collaboration', player('A'), { playerId: 'A' }), TypeError);
  const row = splitWork(f.derive(room));
  assert.throws(() => act(f, before, room, 'complete_skill_collaboration', judge, { playerId: 'A',
    obligationBindings: [{ key: row.key, digest: 'old', generation: 1 }] }), RangeError);
});
