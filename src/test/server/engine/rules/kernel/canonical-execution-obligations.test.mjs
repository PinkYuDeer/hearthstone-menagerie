import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveExecutionObligations, completedReflectionRewards } from '#server/engine/rules/kernel/execution-obligations.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

const scope = { roomId: 'room', roomRound: 2, attemptId: null, gameUuid: null };
const unknown = { state: 'unknown', value: null, refs: [] };
function fixture({ origin = 'native', passive = false, alias = passive ? null : 'use-1',
  review = { id: alias, status: 'approved', evidenceRevision: 4, evidenceRequired: true },
  mechanical = true, mode = 'two_step', facet = {}, recipient = 'p2', fact = () => unknown } = {}) {
  const source = { instanceId: `${origin}:p1:owl`, animalKey: 'owl', origin, ownerId: 'p1', subjectId: 'p1',
    useId: passive ? null : 'use-1', grantUseId: origin === 'copy' ? 'copy-grant' : null, legacyRequestId: alias };
  const use = passive ? null : { id: 'use-1', animalKey: 'owl', playerId: 'p1', ownerId: 'p1', actorType: 'player',
    kind: 'use', payload: { gameRound: 3 }, revision: 2, withdrawal: { active: false } };
  const activation = { instance: { instanceId: source.instanceId, owner: 'p1', origin,
    definition: { execution: { mode, ...facet }, uses: [] } }, use, review,
    identity: { instanceId: source.instanceId, animalKey: 'owl' }, source,
    window: { from: 1, until: 15, rounds: null, boundaries: null } };
  const records = { draft: {}, declarations: { uses: use ? [use] : [], diceRolls: [] }, facts: {},
    decisions: { declarationReviews: review ? [review] : [] }, receipts: {}, observations: {} };
  return { effects: [{ key: 'effect-1', kind: 'constraint', source, recipient, rule: 'test.rule', round: 3 }],
    activations: [activation], records, game: { scope, mechanical, binding: null, judgeIds: ['judge-1'] },
    contextFor: () => ({ scope, facts: { get: fact } }),
    constraints: [{ rule: 'test.rule', exempt: false, onReflect: { redirect: 'source' },
      compliance: { fact: 'test.fact', check: value => value.satisfied ? 'satisfied' : 'violated' }, exceptions: [], params: {} }] };
}
const byKind = (result, kind) => result.obligations.find(row => row.kind === kind);
function receipt(row, actorId = 'judge-1', actorRole = 'judge', evidence) {
  return { id: `receipt:${row.kind}`, at: '2026-11-01', key: row.key, digest: row.digest, generation: row.generation,
    useId: row.useId, instanceId: row.instanceId, scope, audience: row.audience, kind: row.kind,
    actorId, actorRole, ...(evidence ? { evidence } : {}) };
}
function notification(input, result, patch = {}) {
  const ack = byKind(result, 'acknowledge');
  return { id: 'notice-1', at: '2026-11-01', kind: 'notificationConfirmation', allPlayersInformed: true,
    key: ack.key, digest: ack.digest, generation: result.obligationState[ack.key].generation,
    useId: ack.useId, instanceId: ack.instanceId, audience: ack.audience, scope,
    actor: { role: 'judge', id: 'judge-1' }, source: 'confirm_skill_notification', ...patch };
}

test('canonical J and game retain frozen pre-switch execution keys, contents and all four digests', () => {
  const input = fixture(), before = canonicalText(input), result = deriveExecutionObligations(input);
  const digests = { notify: '44a6f0312a6144918c0156bf82e7435921918594e412f12594c641ecc376ffe8',
    acknowledge: 'b9dac90588feb1e7c26540333b6e57afcd51de53c89b3441d313996e422ff60c',
    evidence: '5118903c83a12ceff7d0ff85e0bc6c4ffc9f216776943bde7b73d433dac9764a',
    confirmExecution: '7e57295b1bcba74eaec29302a181ec044340a98d9f2e7b4ac85ee578fcb715f7' };
  for (const row of result.obligations) {
    assert.equal(row.key, JSON.stringify(['use-1', row.kind, ['p2'], 'execution:"p2"']));
    assert.equal(row.digest, digests[row.kind]);
    assert.equal(result.obligationState[row.key].generation, 1);
    assert.deepEqual(row.content, { originalRecipient: 'p2', instructions: [{ playerId: 'p2', rule: 'test.rule', gameRound: 3, layers: [] }],
      evidenceRevision: 4, requireEvidence: true, mode: 'two_step', mechanical: true,
      ...(row.kind === 'evidence' ? { playerId: 'p2' } : {}) });
  }
  assert.equal(result.groups[0].key, '["use-1","p2"]');
  assert.equal(canonicalText(input), before);
});

test('use, copy grant, original passive alias and null source identities are never rewritten', () => {
  for (const options of [{}, { origin: 'copy' }, { passive: true, alias: 'historical-alias' }, { passive: true }]) {
    const input = fixture(options), original = structuredClone(input.effects[0].source);
    const result = deriveExecutionObligations(input), root = original.useId ?? original.legacyRequestId ?? original.instanceId;
    assert.equal(result.groups[0].useId, root);
    assert.deepEqual(result.groups[0].effects[0].source, original);
    assert.equal(result.groups[0].key, JSON.stringify([root, 'p2']));
    assert.equal(byKind(result, 'confirmExecution').useId, root);
    assert.equal(input.activations[0].use, options.passive ? null : input.records.declarations.uses[0]);
  }
  const input = fixture();
  input.effects[0].source = { ...input.effects[0].source, useId: 'not-this-use' };
  assert.deepEqual(deriveExecutionObligations(input).obligations, []);
});

test('J absence stays absent; mechanical and symbiosis binding come only from independent game', () => {
  const input = fixture({ passive: true, review: null, origin: 'symbiosis', mechanical: false });
  input.game.binding = { boundPlayerId: 'p2', bindingSource: 'judge', boundAtGameRound: 2, effectStartRound: 3,
    confirmedAlivePlayerIds: ['p1', 'p2'], rankingsAtBinding: ['p2', 'p1'] };
  const before = canonicalText(input), result = deriveExecutionObligations(input);
  assert.deepEqual(byKind(result, 'confirmExecution').content.godBinding,
    { boundPlayerId: 'p2', bindingSource: 'judge', boundAtGameRound: 2 });
  assert.equal(byKind(result, 'confirmExecution').content.evidenceRevision, 0);
  assert.equal(byKind(result, 'confirmExecution').content.requireEvidence, false);
  assert.equal(byKind(result, 'confirmExecution').content.mechanical, false);
  assert.equal(byKind(result, 'evidence'), undefined);
  assert.equal(canonicalText(input), before);
  const native = fixture();
  native.game.binding = input.game.binding;
  assert.equal(Object.hasOwn(byKind(deriveExecutionObligations(native), 'confirmExecution').content, 'godBinding'), false);
});

test('own declaration acknowledgement uses original S id and J status, never whole records as proof', () => {
  const input = fixture({ recipient: 'p1', mechanical: false, mode: 'notification', facet: { applicantAcknowledges: true },
    review: { id: 'use-1', status: 'approved', payload: { irrelevant: true } } });
  const result = deriveExecutionObligations(input), ack = byKind(result, 'acknowledge');
  assert.deepEqual(ack.resolution, { kind: 'ownDeclaration', useId: 'use-1' });
  assert.equal(result.groups[0].notification, true);
  input.activations[0].review.status = 'pending';
  assert.equal(byKind(deriveExecutionObligations(input), 'acknowledge').resolved, false);
  const passive = fixture({ recipient: 'p1', passive: true, alias: 'original-alias', mechanical: false,
    mode: 'notification', facet: { applicantAcknowledges: true }, review: { id: 'original-alias', status: 'approved' } });
  const passiveAck = byKind(deriveExecutionObligations(passive), 'acknowledge');
  assert.equal(passiveAck.resolved, false);
  assert.equal(passiveAck.resolution, null);
});

test('Q notification confirmation must match exact use/instance/key/digest/generation/audience/scope and authenticated judge', () => {
  const input = fixture({ mechanical: false, mode: 'notification', review: { id: 'use-1', status: 'approved' } });
  const initial = deriveExecutionObligations(input), valid = notification(input, initial);
  for (const patch of [{ useId: 'other' }, { instanceId: 'other' }, { key: 'other' }, { digest: 'other' },
    { generation: 2 }, { audience: ['p1'] }, { scope: { ...scope, roomRound: 1 } },
    { actor: { role: 'judge', id: 'outsider' } }, { actor: { role: 'player', id: 'p2', playerId: 'p2' } },
    { allPlayersInformed: false }, { id: '' }, { at: '' }]) {
    input.records.receipts.notificationConfirmations = [{ ...valid, ...patch }];
    assert.equal(byKind(deriveExecutionObligations(input), 'acknowledge').resolved, false, JSON.stringify(patch));
  }
  input.records.receipts.notificationConfirmations = [valid];
  const confirmed = deriveExecutionObligations(input), ack = byKind(confirmed, 'acknowledge');
  assert.deepEqual(ack.resolution, valid);
  assert.deepEqual(byKind(confirmed, 'confirmExecution').resolution, { kind: 'acknowledgement', key: ack.key, digest: ack.digest });
  assert.equal(confirmed.groups[0].completed, true);
  for (const actor of [{ role: 'player', id: 'p1', playerId: 'p1' }, { role: 'judge', id: 'judge-1' }]) {
    input.records.receipts.notificationConfirmations = [{ ...valid, actor }];
    assert.equal(byKind(deriveExecutionObligations(input), 'acknowledge').resolved, true);
  }
});

test('passive alias Q is exact and god holder cannot replace judge confirmation', () => {
  const input = fixture({ passive: true, alias: 'alias-id', origin: 'symbiosis', mechanical: false,
    mode: 'notification', review: { id: 'alias-id', status: 'approved' } });
  const initial = deriveExecutionObligations(input), valid = notification(input, initial);
  assert.equal(valid.useId, 'alias-id');
  input.records.receipts.notificationConfirmations = [{ ...valid, actor: { role: 'player', id: 'p1', playerId: 'p1' } }];
  assert.equal(byKind(deriveExecutionObligations(input), 'acknowledge').resolved, false);
  input.records.receipts.notificationConfirmations = [valid];
  assert.equal(byKind(deriveExecutionObligations(input), 'acknowledge').resolved, true);
});

test('J evidence revision invalidates exact generation receipts; audit-only J changes retain them', () => {
  const input = fixture(), initial = deriveExecutionObligations(input), execution = byKind(initial, 'confirmExecution');
  const state = initial.obligationState[execution.key];
  input.recorded = recordObligationReceipt(initial.obligationState, receipt(state));
  input.activations[0].review.judgeUpdates = [{ id: 'audit' }];
  const retained = deriveExecutionObligations(input);
  assert.equal(retained.obligationState[execution.key].generation, 1);
  assert.equal(retained.obligationState[execution.key].state, 'completed');
  input.activations[0].review.evidenceRevision++;
  const revised = deriveExecutionObligations(input), current = revised.obligationState[execution.key];
  assert.equal(current.generation, 2);
  assert.equal(current.state, 'open');
  assert.deepEqual(current.receipts, []);
  assert.equal(current.history[0].state, 'superseded');
  assert.throws(() => recordObligationReceipt(revised.obligationState, receipt(state)), /stale/);
  const evidence = byKind(revised, 'evidence'), evidenceState = revised.obligationState[evidence.key];
  assert.throws(() => recordObligationReceipt(revised.obligationState,
    receipt(evidenceState, 'p2', 'player', { replyId: 'reply', evidenceRevision: 4, attachmentRefs: ['attachment'] })), /cannot complete/);
});

test('strict compliance and judge witnesses retain priority over acknowledgement proof', () => {
  const observed = { state: 'known', value: { satisfied: true }, refs: [{ sourceId: 'original-fact' }] };
  const input = fixture({ fact: () => observed }), actual = deriveExecutionObligations(input);
  assert.deepEqual(byKind(actual, 'confirmExecution').resolution,
    { kind: 'compliance', observations: [{ state: 'satisfied', refs: observed.refs }] });
  input.activations[0].instance.definition.uses = ['execution.confirmed'];
  input.contextFor = () => ({ scope, facts: { get: kind => kind === 'execution.confirmed'
    ? { state: 'known', value: { confirmed: true }, refs: ['original-judge-proof'] } : unknown } });
  const manual = deriveExecutionObligations(input);
  assert.deepEqual(byKind(manual, 'confirmExecution').resolution, { kind: 'judge', observations:
    [{ state: 'known', value: { confirmed: true }, refs: ['original-judge-proof'] }] });
});

test('continuous unknown range has no receipt authority; finite range groups segments and invalidates proof on extension', () => {
  const input = fixture({ mechanical: false, mode: 'notification', review: { id: 'use-1', status: 'approved' } });
  const first = input.effects[0];
  first.executionRange = { kind: 'untilGameEnd', fromRound: 3, state: 'unknown', throughRound: null };
  first.notificationWindow = { fromRound: 3, throughRound: null };
  const pending = deriveExecutionObligations(input), execution = byKind(pending, 'confirmExecution');
  assert.equal(execution.receiptRole, null);
  input.records.receipts.notificationConfirmations = [notification(input, pending)];
  assert.equal(deriveExecutionObligations(input).groups[0].completed, false);
  first.executionRange = { ...first.executionRange, state: 'known', throughRound: 4 };
  first.notificationWindow = { fromRound: 3, throughRound: 4 };
  first.window = { fromRound: 3, throughRound: 4 };
  const finite = deriveExecutionObligations(input);
  input.records.receipts.notificationConfirmations = [notification(input, finite)];
  const completed = deriveExecutionObligations(input);
  assert.equal(completed.groups[0].completed, true);
  assert.deepEqual(byKind(completed, 'notify').content.instructions,
    [{ playerId: 'p2', rule: 'test.rule', fromRound: 3, throughRound: 4, layers: [] }]);
  input.recorded = completed.obligationState;
  first.executionRange = { ...first.executionRange, throughRound: 5 };
  first.window = { fromRound: 3, throughRound: 5 };
  first.notificationWindow = { fromRound: 3, throughRound: 5 };
  const extended = deriveExecutionObligations(input);
  assert.equal(extended.obligationState[execution.key].generation, 2);
  assert.equal(extended.groups[0].completed, false);
});

test('reflection chain retains exact source coordinates, groups one reward per layer and excludes presentation alias', () => {
  const input = fixture({ fact: () => ({ state: 'known', value: { satisfied: true }, refs: [] }),
    review: { id: 'use-1', status: 'approved' } });
  const layerSource = { instanceId: 'copy:p3:parrot', animalKey: 'parrot', selectedAnimalKey: 'chameleon',
    origin: 'copy', ownerId: 'p3', subjectId: 'p3', useId: 'reflection-use', grantUseId: 'reflection-grant', legacyRequestId: null };
  const layer = { key: 'layer-1', nonScoreReward: 1, selfReflection: false, source: layerSource };
  input.effects[0].reflected = true;
  input.effects[0].reflectionLayers = [layer];
  input.effects.push({ ...input.effects[0], key: 'effect-2', round: 4 });
  const result = deriveExecutionObligations(input);
  const { selectedAnimalKey: _selected, ...signedSource } = layerSource;
  assert.deepEqual(byKind(result, 'confirmExecution').content.instructions[0].layers[0].source, signedSource);
  assert.equal(result.groups.length, 1);
  assert.equal(completedReflectionRewards(result, [layer]).length, 1);
  layerSource.selectedAnimalKey = 'koala';
  assert.equal(byKind(deriveExecutionObligations(input), 'confirmExecution').digest, byKind(result, 'confirmExecution').digest);
  layerSource.grantUseId = 'different-grant';
  assert.notEqual(byKind(deriveExecutionObligations(input), 'confirmExecution').digest, byKind(result, 'confirmExecution').digest);
});

test('exempt constraints retain the known-clock gate without manufacturing obligations', () => {
  const input = fixture();
  input.constraints[0].exempt = true;
  input.contextFor = () => ({ scope, facts: { get: () => ({ state: 'known', value: { gameRound: 3 }, refs: [] }) } });
  const result = deriveExecutionObligations(input);
  assert.deepEqual(result.obligations, []);
  assert.equal(result.groups[0].completed, true);
  assert.equal(result.groups[0].noEffect, true);
  input.contextFor = () => ({ scope, facts: { get: () => unknown } });
  assert.equal(deriveExecutionObligations(input).groups[0].completed, false);
});
