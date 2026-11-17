import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveExecutionObligations } from '#server/engine/rules/kernel/execution-obligations.mjs';
import { defineConstraint } from '#server/engine/rules/constraints/define.mjs';
import { constraint } from '#server/engine/rules/kernel/effects.mjs';
import { defineObligation, reconcileObligations, recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { archivedExecutionConfirmed, recordedObligations } from '#server/engine/rules/adapters/recorded-obligations.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

// Pure instruction identity boundary: explicit constraint and reflection-layer
// inputs isolate semantic hashing from room command creation and display text.
const scope = { roomId: 'source-identity', roomRound: 1, attemptId: null, gameUuid: null };
function instructions(selectedAnimalKey, change = source => source) {
  const owner = { instance: { instanceId: 'native:A:cat', animalKey: 'cat', owner: 'A', subject: 'A', origin: 'native',
    definition: { uses: ['execution.confirmed'], execution: { mode: 'notification' } } },
    use: { id: 'cat-use' } };
  const effect = constraint(owner, 'operation', 'B', 'synthetic.mustUpgrade', { round: 2 });
  const source = change({ instanceId: 'native:C:skunk', animalKey: 'skunk', origin: 'native', ownerId: 'C',
    subjectId: 'C', useId: 'skunk-use', grantUseId: null, legacyRequestId: 'skunk-use',
    ...(selectedAnimalKey == null ? {} : { selectedAnimalKey }) });
  const reflected = { ...effect, notificationWindow: { fromRound: 2, throughRound: 2 },
    reflectionLayers: [{ key: 'layer', nonScoreReward: 0.5, selfReflection: false, source }] };
  const definition = defineConstraint({ rule: 'synthetic.mustUpgrade', onReflect: { inverse: 'synthetic.mustUpgrade' },
    compliance: { fact: 'execution.confirmed', check: () => 'unknown' }, exceptions: [], params: {},
    penalty: { requirement: 'synthetic_upgrade', delta: -1 }, notice: 'must upgrade' });
  return { effect: reflected, wanted: deriveExecutionObligations({ effects: [reflected], activations: [owner],
    constraints: [definition], contextFor: () => ({ scope, facts: { get: () => ({ state: 'unknown', value: null, refs: [] }) } }),
    records: { receipts: {} }, game: { mechanical: true, binding: null, judgeIds: ['judge'] } }).obligations };
}

function receipt(row) {
  return recordObligationReceipt(reconcileObligations([row]), { id: 'receipt', key: row.key, digest: row.digest,
    generation: 1, kind: row.kind, actorId: 'judge', actorRole: 'judge', at: '2026-11-14T12:00:00Z' });
}

test('resolved layer source identity owns notify/ack/execution digest; selected display identity never invalidates receipts', () => {
  const previous = instructions(), selected = instructions('skunk'), alternate = instructions('parrot');
  assert.ok(previous.wanted.some(row => row.kind === 'confirmExecution'));
  assert.ok(previous.wanted.some(row => row.kind === 'acknowledge'));
  for (const old of previous.wanted) {
    for (const next of [selected, alternate]) {
      const row = next.wanted.find(item => item.key === old.key);
      assert.equal(row.digest, old.digest);
      assert.equal(Object.hasOwn(row.content.instructions[0].layers[0].source, 'selectedAnimalKey'), false);
    }
    if (old.kind !== 'confirmExecution') continue;
    const done = receipt(old), current = reconcileObligations(selected.wanted, done)[old.key];
    assert.equal(current.generation, 1); assert.equal(current.state, 'completed'); assert.equal(current.receipts.length, 1);
  }
  assert.equal(selected.effect.reflectionLayers[0].source.selectedAnimalKey, 'skunk');
  assert.equal(alternate.effect.reflectionLayers[0].source.selectedAnimalKey, 'parrot');
});

test('real reflection owner/use/grant/origin changes still change the digest and retire old receipt', () => {
  const first = instructions('skunk').wanted.find(row => row.kind === 'confirmExecution'), done = receipt(first);
  for (const [field, value] of [['subjectId', 'D'], ['ownerId', 'D'], ['useId', 'another-use'], ['grantUseId', 'grant'], ['origin', 'copy']]) {
    const next = instructions('skunk', source => ({ ...source, [field]: value })).wanted;
    const row = next.find(item => item.key === first.key), state = reconcileObligations(next, done)[first.key];
    assert.notEqual(row.digest, first.digest, field); assert.equal(state.generation, 2, field);
    assert.equal(state.state, 'open', field); assert.deepEqual(state.receipts, [], field);
  }
});

test('shared ledger replay verifies definitions and generations; cached resolutions and foreign-scope receipts never become proof', () => {
  const row = instructions('skunk').wanted.find(item => item.kind === 'confirmExecution'), done = receipt(row)[row.key];
  const record = { generation: 1, receipts: done.receipts, history: [{ kind: 'defined', generation: 1, scope,
    definition: row }] }, map = { [row.key]: record }, before = structuredClone(map);
  assert.equal(recordedObligations(map, scope)[row.key].state, 'completed'); assert.deepEqual(map, before);
  const foreign = recordedObligations(map, { ...scope, roomRound: 2 })[row.key];
  assert.equal(foreign.state, 'withdrawn'); assert.deepEqual(foreign.receipts, []);
  const stale = structuredClone(map); stale[row.key].generation = 2;
  assert.throws(() => recordedObligations(stale, scope), /generation/);
  const tampered = structuredClone(map); tampered[row.key].history[0].definition.content.mechanical = false;
  assert.throws(() => recordedObligations(tampered, scope), /digest/);
  const cached = structuredClone(map); cached[row.key].receipts = [];
  cached[row.key].history[0].definition.resolved = true; cached[row.key].history[0].definition.resolution = { kind: 'cached' };
  assert.equal(recordedObligations(cached, scope)[row.key].state, 'open');
});


test('archived execution outlet authenticates the exact Q root, every audience and full receipt binding, never J or RAM flags', () => {
  const original = instructions('skunk').wanted.find(row => row.kind === 'confirmExecution');
  const row = defineObligation({ useId: original.useId, instanceId: original.instanceId, kind: original.kind,
    slot: original.slot, content: original.content, audience: ['B', 'C'], receiptRole: 'judge' });
  const at = '2026-11-14T12:00:00Z';
  const confirmation = { id: 'bound-receipt', kind: row.kind, key: row.key, digest: row.digest, generation: 1,
    useId: row.useId, instanceId: row.instanceId, scope, audience: row.audience,
    ...(row.content.executionRange ? { executionRange: row.content.executionRange } : {}),
    actorRole: 'judge', actorId: 'judge', at };
  const completed = recordObligationReceipt(reconcileObligations([row]), confirmation)[row.key];
  const room = buildRoom({ id: scope.roomId, game: scope.roomRound, judges: [{ id: 'judge' }],
    live: { confirmedAt: at }, receipts: { executionConfirmations: [], obligations: {
      [row.key]: { generation: 1, receipts: completed.receipts,
        history: [{ kind: 'defined', generation: 1, scope, definition: row }] },
    } }, decisions: { declarationReviews: [{ id: row.useId, status: 'approved', executionConfirmed: true }] } });
  const request = { id: row.useId }, before = structuredClone(room);
  assert.equal(archivedExecutionConfirmed(room, request), true);
  assert.deepEqual(room, before);
  assert.equal(archivedExecutionConfirmed(room, { id: 'different-root' }), false);
  for (const [field, value] of [['key', 'other-key'], ['digest', 'other-digest'], ['generation', 2],
    ['useId', 'other-root'], ['instanceId', 'other-instance'], ['scope', { ...scope, attemptId: 'other' }],
    ['audience', ['B']], ['actorId', 'not-a-judge'], ['actorRole', 'player']]) {
    const changed = structuredClone(room);
    stored(changed).receipts.obligations[row.key].receipts[0][field] = value;
    assert.equal(archivedExecutionConfirmed(changed, request), false, field);
  }
  const partial = structuredClone(room);
  stored(partial).receipts.obligations[row.key].receipts = [];
  stored(partial).receipts.executionConfirmations = [{ ...confirmation, id: 'partial-audience',
    kind: 'executionConfirmation', source: 'complete_skill_collaboration', state: 'active',
    actor: { id: 'judge', role: 'judge' }, playerIds: ['B'] }];
  assert.equal(archivedExecutionConfirmed(partial, request), false);
  stored(partial).receipts.executionConfirmations[0].playerIds = ['B', 'C'];
  assert.equal(archivedExecutionConfirmed(partial, request), true);
  const unproven = structuredClone(room);
  stored(unproven).receipts.obligations[row.key].receipts = [];
  stored(unproven).live.obligations = { [row.key]: { ...completed, state: 'completed', resolved: true } };
  assert.equal(archivedExecutionConfirmed(unproven, request), false);
  const foreign = structuredClone(room); setStored(foreign, 'game', stored(foreign).game + 1);
  assert.equal(archivedExecutionConfirmed(foreign, request), false);
  const live = structuredClone(room); delete stored(live).live.confirmedAt;
  assert.throws(() => archivedExecutionConfirmed(live, request), /confirmed archive rounds only/);
});
