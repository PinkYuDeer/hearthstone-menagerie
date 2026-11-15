import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, runPipeline, reconcileObligations } from '#server/engine/rules/index.mjs';
import { recordCurrentCommandObligations } from '#server/engine/rules/adapters/command-obligations.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { createProductionFacts } from '#test/server/engine/rules/kit/production-facts.mjs';

// Pure authenticated transaction boundary. Fixtures author rule inputs; actual
// delivery/ack/execution/evidence events are explicit, never collaboration diffs.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], at = '2026-11-06T16:45:00.000Z';
const judge = { role: 'judge', id: 'J', name: 'Judge' }, system = { role: 'system', id: 'system' };
const player = playerId => ({ role: 'player', id: playerId, playerId, token: `token:${playerId}` });
function fixture({ origin = 'native', animal = 'cat', evidence = false, mechanical = false, round = null,
  reflection = false, evidenceRevision = 0, lionTarget = 'G', split = false, terminal = 20,
  terminalState = 'known', requireEvidence = evidence } = {}) {
  const s = scenario({ matchRound: split || origin === 'symbiosis' ? 1 : 2, ruleSet: RULE_SET }).players(ids);
  s.pick('A', origin === 'copy' ? 'parrot' : animal);
  if (origin === 'copy') s.pick('B', animal).request('A', { mode: 'copy', targetId: 'B' }, { id: 'copy:A', stage: 'pre' });
  if (origin === 'symbiosis') s.god(animal, { bind: 'A' });
  const effectiveRound = round ?? (animal === 'lion' ? 11 : origin === 'symbiosis' ? 9 : 2);
  s.request(origin === 'symbiosis' ? 'god' : 'A', { mode: 'use',
    ...(animal === 'goshawk' ? {} : { gameRound: effectiveRound - 1, effectiveRound }) },
    { stage: animal === 'goshawk' ? 'pre' : 'during' });
  if (animal === 'lion') s.record('board.recruitStart', { gameRound: effectiveRound }, {
    players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: index > ids.indexOf(lionTarget) ? 0 : 30 })) });
  if (split) {
    s.rankings(ids).record('armor.initial', {}, { initialArmorByPlayer: { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 } });
    if (terminal != null || terminalState === 'conflict')
      s.record('game.terminal', { kind: 'rules' }, { gameRound: terminal ?? 20 });
    if (reflection) s.god('skunk', { bind: 'H', fromRound: 9 }).request('god', { targetId: 'D' }, { stage: 'pre' });
  } else if (reflection) s.pick('C', 'skunk').request('C', { targetId: 'D' }, { stage: 'pre' });
  const built = s.build(RULE_SET);
  // Deliberately corrupt a detached old ledger only for the legacy-reader guard.
  // A judge command cannot submit gameRound 0; no legal scenario authors a conflict outcome.
  const sourceRoom = structuredClone(s.productRoom());
  if (terminalState === 'conflict') {
    assert.throws(() => s.clone().revise(s.activeFactRecords('game.terminal')[0].id, { kind: 'rules' }, { gameRound: 0 }));
    sourceRoom.current.records.facts.entries.find(row => row.kind === 'game.terminal').value.gameRound = 0;
  }
  const input = { ...built, room: sourceRoom, facts: createProductionFacts(sourceRoom) };
  const room = structuredClone(sourceRoom); room.judges = [{ id: 'J', name: 'Judge' }];
  room.players.forEach(row => { row.sessionToken = `token:${row.id}`; });
  const declaration = declarationUses(room).find(row => row.kind === 'use'), useId = declaration.id;
  const use = declarationReview(room, declaration);
  use.evidenceRequired = requireEvidence; use.evidenceRevision = evidenceRevision;
  const receipt = room.current.records.receipts.declarationReceipts.find(row => row.id === useId);
  if (receipt) receipt.replies = [];
  else room.current.records.receipts.declarationReceipts.push({ id: useId, replies: [] });
  const run = current => runPipeline({ ...input, recordedObligations: current.current.obligations ?? {},
    scoreInputs: { ...input.scoreInputs, executionInputs: input.scoreInputs.executionInputs.map(row => ({ ...row,
      requireEvidence, mechanical, evidenceRevision, judgeIds: current.judges.map(judge => judge.id),
      notificationConfirmations: current.current.records.receipts.notificationConfirmations ?? [] })) } });
  room.current.obligations = structuredClone(run(room).obligationState);
  return { room, useId, run, use: current => current.current.records.receipts.declarationReceipts.find(row => row.id === useId) };
}
const get = (state, kind, audience = 'D') => Object.values(state).find(row => row.kind === kind
  && row.audience.includes(audience) && row.slot.startsWith('execution:'));
const rows = (f, room, kind) => Object.values(room.current.obligations).filter(row => row.useId === f.useId
  && row.kind === kind && ['open', 'completed'].includes(row.state) && row.slot.startsWith('execution:'));
const binding = (room, row) => ({ key: row.key, digest: row.digest, generation: row.generation, useId: row.useId,
  instanceId: row.instanceId, scope: roomScope(room), audience: [...row.audience],
  ...(row.content.executionRange ? { executionRange: structuredClone(row.content.executionRange) } : {}) });
const events = (f, room, kind, extra = {}) => rows(f, room, kind === 'notificationConfirmation' ? 'acknowledge' : kind)
  .map(row => ({ kind, ...binding(room, row), ...extra }));
const record = (room, input, actor = judge, id = 'command', time = at) => recordCurrentCommandObligations({ room, events: input, actor, at: time, id });
function save(room, result) {
  room.current.obligations = structuredClone(result.obligations);
  room.current.records.receipts.notificationConfirmations = structuredClone(result.notificationConfirmations);
  room.current.records.receipts.executionConfirmations = structuredClone(result.executionConfirmations);
}
function informed(f, room, actor = judge, id = 'informed') {
  return record(room, events(f, room, 'notificationConfirmation', { allPlayersInformed: true }), actor, id);
}
function complete(f, room, playerId = null, id = `complete:${playerId ?? 'all'}`) {
  const input = rows(f, room, 'confirmExecution').filter(row => playerId == null || row.audience.includes(playerId))
    .map(row => ({ kind: 'confirmExecution', ...binding(room, row), playerIds: playerId == null ? [...row.audience] : [playerId] }));
  if (!input.length) throw new TypeError('Execution recipient does not match current instruction');
  return record(room, input, judge, id);
}
function reconcile(f, room, id, wanted = null) {
  room.current.obligations = structuredClone(wanted == null ? f.run(room).obligationState
    : reconcileObligations(wanted, room.current.obligations));
  return record(room, [], judge, id);
}
function reply(f, room, item, actor, _id = 'reply') {
  const selected = rows(f, room, 'evidence').filter(row => row.audience.every(playerId => actor.role === 'judge'
    ? item.evidenceForIds?.includes(playerId) : playerId === actor.playerId));
  item.actorId = actor.id;
  item.obligationBindings = selected.map(row => binding(room, row));
  f.use(room).replies = [item];
  return selected.map(row => ({ kind: 'evidence', ...binding(room, row), replyId: item.id }));
}

for (const origin of ['native', 'copy', 'symbiosis'])
  test(`command ${origin}: a new real delivery writes system notify only; old flags never import personal/execution receipts`, () => {
    const f = fixture({ origin }), room = f.room;
    f.use(room).collaboration = { acknowledgements: [{ playerId: 'D', acknowledgedAt: 'old' }],
      completions: [{ playerId: 'D', completedAt: 'old', completedBy: judge }] };
    const before = structuredClone(room), result = record(room, events(f, room, 'notify'), system, 'delivery');
    assert.equal(get(result.obligations, 'notify').state, 'completed');
    assert.equal(get(result.obligations, 'acknowledge').state, 'open');
    assert.equal(get(result.obligations, 'confirmExecution').state, 'open');
    assert.equal(get(result.obligations, 'notify').receipts[0].actorRole, 'system');
    assert.deepEqual(room, before); assert.throws(() => result.evidenceBindings.push({}), TypeError);
  });

test('command unrelated correction: old collaboration ack/complete flags → reconciliation only', () => {
  const f = fixture(), room = f.room; room.current.skills = [{ id: f.useId, collaboration: { acknowledgedPlayerIds: ids, completedAt: at } }];
  const result = reconcile(f, room, 'correction');
  assert.equal(get(result.obligations, 'notify').state, 'open'); assert.equal(get(result.obligations, 'acknowledge').receipts.length, 0);
});

test('command personal acknowledgement: only the actual newly acknowledging actor gets one receipt; replay is idempotent', () => {
  const f = fixture(), room = f.room, event = events(f, room, 'acknowledge').find(row => row.audience.includes('D'));
  let result = record(room, [event], player('D'), 'ack');
  assert.deepEqual(get(result.obligations, 'acknowledge').receipts.map(row => row.actorId), ['D']);
  assert.equal(get(result.obligations, 'acknowledge', 'C').receipts.length, 0); save(room, result);
  result = record(room, [event], player('D'), 'ack'); assert.equal(get(result.obligations, 'acknowledge').receipts.length, 1);
  assert.throws(() => record(room, [event], player('C'), 'wrong'), TypeError);
  assert.throws(() => record(room, [event], { role: 'player', id: 'D', playerId: 'missing', token: 'token:D' }), TypeError);
});

for (const actor of [player('A'), judge])
  test(`command all-informed by ${actor.role}: canonical confirmation completes notification without personal or judge execution receipts`, () => {
    const f = fixture(), room = f.room, result = informed(f, room, actor);
    assert.equal(result.notificationConfirmations.length, ids.length);
    assert.equal(Object.values(result.obligations).flatMap(row => row.receipts).length, 0); save(room, result);
    const derived = f.run(room), ack = get(derived.obligationState, 'acknowledge');
    assert.equal(ack.state, 'completed'); assert.equal(ack.receipts.length, 0);
    assert.equal(get(derived.obligationState, 'confirmExecution').state, 'completed');
    assert.equal(get(derived.obligationState, 'confirmExecution').receipts.length, 0);
    assert.deepEqual(informed(f, room, actor).notificationConfirmations, result.notificationConfirmations);
  });

test('command all-informed: wrong owner/judge, missing explicit boolean, stale or preexisting confirmation → rejected', () => {
  const f = fixture(), room = f.room;
  assert.throws(() => informed(f, room, player('C')), TypeError);
  assert.throws(() => informed(f, room, { role: 'judge', id: 'other' }), TypeError);
  assert.throws(() => record(room, events(f, room, 'notificationConfirmation')), TypeError);
  const result = informed(f, room); save(room, result);
  assert.throws(() => record(room, events(f, room, 'notificationConfirmation', { allPlayersInformed: true }), judge, 'informed', 'changed'), RangeError);
  const stale = events(f, room, 'notificationConfirmation', { allPlayersInformed: true }); stale[0].digest = 'stale';
  assert.throws(() => record(room, stale), RangeError);
});

test('command mechanical all-informed → ack completed but actual judge execution remains separately required', () => {
  const f = fixture({ mechanical: true }), room = f.room;
  save(room, informed(f, room)); room.current.obligations = structuredClone(f.run(room).obligationState);
  assert.equal(get(room.current.obligations, 'confirmExecution').state, 'open');
  const result = complete(f, room);
  assert.equal(get(result.obligations, 'confirmExecution').state, 'completed');
  assert.equal(get(result.obligations, 'confirmExecution').receipts[0].actorRole, 'judge');
});

test('command reply: only newly attached screenshots bind to current instruction; empty screenshot and wrong actor are rejected', () => {
  const f = fixture({ evidence: true }), room = f.room;
  const input = reply(f, room, { id: 'shot', playerId: 'D', role: 'player', createdAt: at, evidenceRevision: 0, attachments: ['attachment'] }, player('D'));
  const before = structuredClone(room), result = record(room, input, player('D'));
  assert.equal(result.evidenceBindings.length, 1); assert.equal(get(result.obligations, 'evidence').state, 'completed');
  assert.equal(get(result.obligations, 'confirmExecution').state, 'open'); assert.deepEqual(room, before);
  assert.throws(() => record(room, input, player('C')), TypeError);
  f.use(room).replies[0].attachments = []; assert.throws(() => record(room, input, player('D')), TypeError);
});

test('command note-only reply is not screenshot evidence; an explicit empty screenshot binding is rejected', () => {
  const f = fixture({ evidence: true }), room = f.room;
  f.use(room).replies = [{ id: 'note', playerId: 'D', role: 'player', note: 'Review', attachments: [] }];
  const result = record(room, [], player('D'));
  assert.deepEqual(result.evidenceBindings, []); assert.equal(get(result.obligations, 'evidence').state, 'open');
  const input = reply(f, room, { id: 'note', role: 'player', playerId: 'D', createdAt: at, evidenceRevision: 0, attachments: [] }, player('D'));
  assert.throws(() => record(room, input, player('D')), TypeError);
});

test('command lion all-informed → no two-step execution receipt; only a new real judge completion closes execution', () => {
  const f = fixture({ animal: 'lion' }), room = f.room;
  save(room, informed(f, room)); room.current.obligations = structuredClone(f.run(room).obligationState);
  assert.equal(get(room.current.obligations, 'acknowledge', 'G').state, 'completed');
  assert.equal(get(room.current.obligations, 'confirmExecution', 'G').state, 'open');
  const result = complete(f, room, 'G'); assert.equal(get(result.obligations, 'confirmExecution', 'G').state, 'completed');
  assert.throws(() => record(room, events(f, room, 'confirmExecution', { playerIds: ['G'] }), player('G')), TypeError);
});

for (const variant of [{ round: 3 }, { reflection: true }, { evidenceRevision: 1 }])
  test(`command semantic change ${JSON.stringify(variant)} → old instruction cannot receive a new receipt`, () => {
    const old = fixture(), next = fixture(variant), event = events(old, old.room, 'acknowledge').find(row => row.audience.includes('D'));
    assert.throws(() => record(next.room, [event], player('D')), RangeError);
  });

test('command changed lion target → old acknowledgement cannot move to a newly resolved target', () => {
  const old = fixture({ animal: 'lion' }), next = fixture({ animal: 'lion', lionTarget: 'F' });
  assert.throws(() => record(next.room, events(old, old.room, 'acknowledge'), player('F')), RangeError);
});

test('command generation history: content changes invalidate canonical confirmations and keep superseded state', () => {
  const f = fixture(), room = f.room; save(room, informed(f, room));
  const completed = f.run(room); room.current.obligations = structuredClone(completed.obligationState);
  const newer = fixture({ round: 3 }), changed = newer.room;
  changed.current.obligations = room.current.obligations; changed.current.records.receipts.notificationConfirmations = room.current.records.receipts.notificationConfirmations;
  const derived = newer.run(changed), row = get(derived.obligationState, 'acknowledge'), previous = get(completed.obligationState, 'acknowledge');
  assert.equal(row.state, 'open'); assert.equal(row.generation, previous.generation + 1);
  assert.equal(row.history.at(-1).state, 'superseded'); assert.equal(row.history.at(-1).previousState, 'completed');
});

test('command delivery: wrong audience and unrelated timestamp noise never create system receipts', () => {
  const f = fixture(), room = f.room, input = events(f, room, 'notify'); input[0].audience = ['outsider'];
  assert.throws(() => record(room, input, system), RangeError);
  room.current.skills = [{ id: f.useId, collaboration: { notifiedAt: 'later', playerIds: ids } }];
  const result = record(room, [], player('A')); assert.equal(get(result.obligations, 'notify').state, 'open');
});

test('command delivery identity: same-time new delivery is recorded, timestamp-only noise and missing event ID are not', () => {
  const f = fixture(), room = f.room; save(room, record(room, events(f, room, 'notify'), system, 'delivery'));
  const result = record(room, events(f, room, 'notify'), system, 'redispatch');
  assert.equal(get(result.obligations, 'notify').receipts.length, 2);
  assert.equal(get(result.obligations, 'notify').receipts.at(-1).sourceDeliveryId, 'redispatch');
  const empty = fixture(); assert.equal(get(record(empty.room, [], system).obligations, 'notify').state, 'open');
  assert.throws(() => record(empty.room, events(empty, empty.room, 'notify'), system, ''), TypeError);
});

test('command evidence: judge proxy screenshot binds only named actual recipients; replay is detached and idempotent', () => {
  const f = fixture({ evidence: true }), room = f.room;
  const input = reply(f, room, { id: 'proxy', role: 'judge', evidenceForIds: ['D', 'E'], evidenceRevision: 0,
    createdAt: at, attachments: [{ id: 'shot' }] }, judge);
  const result = record(room, input);
  assert.equal(result.evidenceBindings[0].obligationBindings.length, 2);
  assert.equal(get(result.obligations, 'evidence', 'D').state, 'completed');
  assert.equal(get(result.obligations, 'evidence', 'E').state, 'completed');
  assert.equal(get(result.obligations, 'evidence', 'C').state, 'open'); save(room, result);
  assert.deepEqual(record(room, input).obligations, result.obligations);
  f.use(room).replies[0].attachments = ['']; assert.throws(() => record(room, input), TypeError);
});

test('command withdrawal: old completed receipt retires and cannot be imported by an unrelated later command', () => {
  const f = fixture(), room = f.room;
  const event = events(f, room, 'acknowledge').find(row => row.audience.includes('D'));
  const result = record(room, [event], player('D')); save(room, result);
  const next = reconcile(f, room, 'withdraw', []), receipt = get(result.obligations, 'acknowledge');
  assert.equal(next.obligations[receipt.key].state, 'withdrawn');
  assert.equal(next.obligations[receipt.key].history.at(-1).previousState, 'completed');
});

for (const origin of ['copy', 'symbiosis'])
  test(`command all-informed ${origin}: current rightful actor completes notification without synthesizing recipients`, () => {
    const f = fixture({ origin }), room = f.room, actor = origin === 'symbiosis' ? judge : player('A');
    save(room, informed(f, room, actor));
    assert.equal(get(f.run(room).obligationState, 'acknowledge').state, 'completed');
    assert.equal(get(f.run(room).obligationState, 'acknowledge').receipts.length, 0);
    if (origin === 'symbiosis') assert.throws(() => informed(f, room, player('A')), TypeError);
  });

test('command closed note reply → ordinary text remains valid but supplies no evidence', () => {
  const f = fixture({ evidence: true }), room = f.room;
  room.current.obligations = structuredClone(reconcileObligations([], room.current.obligations));
  f.use(room).replies = [{ id: 'text', playerId: 'D', role: 'player', note: 'Review', attachments: [] }];
  const result = record(room, [], player('D'));
  assert.deepEqual(result.evidenceBindings, []);
  assert.equal(Object.values(result.obligations).filter(row => row.kind === 'evidence').every(row => row.state !== 'completed'), true);
});

test('command identity and scope: token mismatch, system target actions, missing actor and cross-round reject', () => {
  const f = fixture(), room = f.room, event = events(f, room, 'acknowledge').find(row => row.audience.includes('D'));
  assert.throws(() => record(room, [event], { ...player('D'), token: 'foreign' }), TypeError);
  assert.throws(() => record(room, [event], system), TypeError);
  assert.throws(() => record(room, [event], { role: 'judge' }), TypeError);
  event.scope.roomRound++; assert.throws(() => record(room, [event], player('D')), RangeError);
});

const splitGoshawk = (options = {}) => fixture({ split: true, animal: 'goshawk', reflection: true, ...options });
const splitWork = result => Object.values(result.obligations ?? result.obligationState).find(row => row.kind === 'confirmExecution'
  && row.useId === 'use:A' && row.content.originalRecipient === 'D');
for (const order of [['D', 'A'], ['A', 'D']])
  test(`S02-COMMAND-1 split goshawk ${order.join('→')}: partial judge event stays open; full canonical audience completes once`, () => {
    const f = splitGoshawk(), room = f.room, row = splitWork(f.run(room));
    assert.deepEqual(row.audience, ['A', 'D']);
    assert.deepEqual([...new Set(row.content.instructions.filter(item => item.gameRound < 9).map(item => item.playerId))], ['D']);
    assert.deepEqual([...new Set(row.content.instructions.filter(item => item.gameRound >= 9).map(item => item.playerId))], ['A']);
    let result = complete(f, room, order[0]);
    assert.equal(splitWork(result).state, 'open'); assert.deepEqual(splitWork(result).receipts, []);
    assert.deepEqual(result.executionConfirmations[0].playerIds, [order[0]]); save(room, result);
    assert.equal(f.run(room).effects.some(row => row.nonScoreReflection), false);
    result = complete(f, room, order[1]);
    assert.equal(splitWork(result).state, 'completed'); assert.equal(splitWork(result).receipts.length, 1);
    assert.equal(result.executionConfirmations.length, 2); save(room, result);
    assert.equal(f.run(room).effects.filter(row => row.nonScoreReflection).length, 1);
    const repeat = complete(f, room, order[1], 'repeat-new-operation');
    assert.equal(splitWork(repeat).receipts.length, 1); assert.equal(repeat.executionConfirmations.length, 2);
  });

test('S02-COMMAND-1 split goshawk: one real whole-audience judge action can complete every affected recipient', () => {
  const f = splitGoshawk(), result = complete(f, f.room);
  assert.equal(splitWork(result).state, 'completed'); assert.deepEqual(result.executionConfirmations[0].playerIds, ['A', 'D']);
  assert.equal(splitWork(result).receipts.length, 1);
});

test('S02-COMMAND-1 split goshawk: old unrecorded completion flags never fill missing canonical progress', () => {
  const f = splitGoshawk(), room = f.room;
  f.use(room).collaboration = { completions: [{ playerId: 'D', completedAt: 'old', completedBy: judge }] };
  const result = complete(f, room, 'A'); assert.equal(splitWork(result).state, 'open');
  assert.deepEqual(result.executionConfirmations.flatMap(row => row.playerIds), ['A']);
});

test('S02-COMMAND-1 split goshawk: same operation replay retains one partial event and cannot retarget it', () => {
  const f = splitGoshawk(), room = f.room, result = complete(f, room, 'D', 'same-command'); save(room, result);
  assert.deepEqual(complete(f, room, 'D', 'same-command').executionConfirmations, result.executionConfirmations);
  assert.throws(() => complete(f, room, 'A', 'same-command'), RangeError);
});

for (const change of [{ terminal: 22 }, { evidenceRevision: 1 }, { reflection: false }])
  test(`S02-COMMAND-1 progress retirement ${JSON.stringify(change)} → previous partial is superseded and cannot revive`, () => {
    const f = splitGoshawk(), first = complete(f, f.room, 'D');
    const changed = splitGoshawk(change), room = changed.room;
    room.current.obligations = structuredClone(first.obligations); room.current.records.receipts.executionConfirmations = structuredClone(first.executionConfirmations);
    const result = reconcile(changed, room, 'correction'), event = result.executionConfirmations[0];
    const retired = change.reflection === false ? 'withdrawn' : 'superseded';
    assert.equal(event.state, retired); assert.equal(event.retiredBy, 'correction'); assert.equal(event.retiredAt, at);
    assert.equal(event.playerIds[0], 'D');
    const returned = splitGoshawk(), restored = returned.room;
    restored.current.obligations = structuredClone(result.obligations); restored.current.records.receipts.executionConfirmations = structuredClone(result.executionConfirmations);
    const current = reconcile(returned, restored, 'revert-content');
    assert.equal(current.executionConfirmations[0].state, retired); assert.equal(splitWork(current).state, 'open');
    assert.ok(splitWork(current).generation > first.executionConfirmations[0].generation);
  });

test('S02-COMMAND-1 progress withdrawal → original event is retired, retained and never reused by reinstated work', () => {
  const f = splitGoshawk(), room = f.room, first = complete(f, room, 'D'); save(room, first);
  const result = reconcile(f, room, 'withdraw-split', []);
  assert.equal(result.executionConfirmations[0].state, 'withdrawn'); assert.equal(result.executionConfirmations[0].retiredBy, 'withdraw-split'); save(room, result);
  const reinstated = reconcile(f, room, 'reinstate');
  assert.equal(splitWork(reinstated).state, 'open'); assert.equal(reinstated.executionConfirmations[0].state, 'withdrawn');
});

test('S02-COMMAND-1 split aggregate never replaces a required screenshot obligation', () => {
  const f = fixture({ evidence: true, mechanical: true }), room = f.room, result = complete(f, room);
  assert.equal(get(result.obligations, 'confirmExecution').state, 'completed'); assert.equal(get(result.obligations, 'evidence').state, 'open');
  save(room, result); const derived = f.run(room);
  assert.ok(get(derived.obligationState, 'evidence').blocks.includes('postgame->settlement'));
  assert.equal(derived.effects.some(row => row.nonScoreReflection), false);
});

test('S02-COMMAND-1 full aggregate: evidence revision retires all progress and the completed receipt; restoring old content cannot revive it', () => {
  const f = splitGoshawk(), first = complete(f, f.room), old = splitWork(first);
  const revised = splitGoshawk({ evidenceRevision: 1 }), changed = revised.room;
  changed.current.obligations = structuredClone(first.obligations); changed.current.records.receipts.executionConfirmations = structuredClone(first.executionConfirmations);
  const correction = reconcile(revised, changed, 'new-evidence-revision');
  assert.equal(correction.executionConfirmations[0].state, 'superseded'); assert.equal(splitWork(correction).state, 'open');
  assert.deepEqual(splitWork(correction).receipts, []); assert.equal(splitWork(correction).history.at(-1).receipts[0].id, old.receipts[0].id);
  const restored = splitGoshawk(); restored.room.current.obligations = structuredClone(correction.obligations);
  restored.room.current.records.receipts.executionConfirmations = structuredClone(correction.executionConfirmations);
  const result = reconcile(restored, restored.room, 'restore-evidence-revision');
  assert.equal(splitWork(result).state, 'open'); assert.ok(splitWork(result).generation > old.generation);
  assert.deepEqual(splitWork(result).receipts, []); assert.equal(result.executionConfirmations[0].state, 'superseded');
});

test('S02-COMMAND-1 progress preserves detached source event; changing operation actor/time is not an idempotent replay', () => {
  const f = splitGoshawk(), room = f.room, first = complete(f, room, 'D', 'event-identity'); save(room, first);
  room.judges.push({ id: 'J2', name: 'OtherJudge' }); const original = structuredClone(room.current.records.receipts.executionConfirmations);
  const input = rows(f, room, 'confirmExecution').filter(row => row.audience.includes('D'))
    .map(row => ({ kind: 'confirmExecution', ...binding(room, row), playerIds: ['D'] }));
  assert.throws(() => record(room, input, { role: 'judge', id: 'J2' }, 'event-identity'), RangeError);
  assert.throws(() => record(room, input, judge, 'event-identity', 'changed-time'), RangeError);
  assert.deepEqual(room.current.records.receipts.executionConfirmations, original);
});

for (const terminalState of ['unknown', 'conflict'])
  test(`until-game-end ${terminalState}: early judge event is audit-only; terminal20 needs a new explicit event`, () => {
    const f = splitGoshawk({ terminal: null, terminalState }), room = f.room, early = complete(f, room); save(room, early);
    assert.equal(splitWork(early).state, 'open'); assert.deepEqual(splitWork(early).receipts, []);
    assert.equal(early.executionConfirmations[0].executionRange.state, terminalState);
    assert.equal(f.run(room).effects.some(row => row.nonScoreReflection), false);
    const closed = splitGoshawk(); closed.room.current.obligations = structuredClone(early.obligations);
    closed.room.current.records.receipts.executionConfirmations = structuredClone(early.executionConfirmations);
    const reconciled = reconcile(closed, closed.room, 'first-terminal'); save(closed.room, reconciled);
    assert.equal(reconciled.executionConfirmations[0].state, 'superseded'); assert.equal(splitWork(reconciled).state, 'open');
    const noEvent = record(closed.room, [], judge, 'old-flags');
    assert.equal(splitWork(noEvent).state, 'open'); assert.equal(noEvent.executionConfirmations.length, 1);
    const confirmed = complete(closed, closed.room, null, 'terminal-proof');
    assert.equal(splitWork(confirmed).state, 'completed'); assert.equal(splitWork(confirmed).receipts.length, 1);
    assert.equal(confirmed.executionConfirmations.at(-1).executionRange.throughRound, 20);
  });

test('until-game-end notification correction: first terminal and later terminal20→22→20 retain notify/ack but execution/evidence retire', () => {
  const initial = splitGoshawk({ reflection: false, requireEvidence: true }), room = initial.room;
  save(room, record(room, events(initial, room, 'notify'), system, 'delivery'));
  const ackEvent = events(initial, room, 'acknowledge').filter(row => row.audience.includes('D'));
  save(room, record(room, ackEvent, player('D'), 'ack'));
  const input = reply(initial, room, { id: 'finite-shot', playerId: 'D', role: 'player', attachments: ['shot'],
    createdAt: at, evidenceRevision: 0 }, player('D'));
  let previous = record(room, input, player('D'), 'screenshot');
  const oldEvidence = get(previous.obligations, 'evidence'), oldAck = get(previous.obligations, 'acknowledge');
  assert.equal(oldEvidence.state, 'completed');
  for (const terminal of [22, 20, null]) {
    const next = splitGoshawk({ terminal, reflection: false, requireEvidence: true });
    next.room.current.obligations = structuredClone(previous.obligations); next.room.current.records.receipts.executionConfirmations = structuredClone(previous.executionConfirmations);
    const changed = reconcile(next, next.room, `terminal:${terminal}`), ack = get(changed.obligations, 'acknowledge'), evidence = get(changed.obligations, 'evidence');
    assert.equal(ack.digest, oldAck.digest); assert.equal(ack.state, 'completed');
    assert.equal(evidence.state, 'open'); assert.deepEqual(evidence.receipts, []); assert.ok(evidence.generation > oldEvidence.generation);
    previous = changed;
  }
});

test('S02-COMMAND-1 split judge event: wrong audience, player role or stale binding cannot complete any execution', () => {
  const f = splitGoshawk(), room = f.room;
  assert.throws(() => complete(f, room, 'C'), TypeError);
  const input = events(f, room, 'confirmExecution', { playerIds: ['A'] });
  assert.throws(() => record(room, input, player('A')), TypeError);
  input[0].digest = 'old'; assert.throws(() => record(room, input), RangeError);
});
