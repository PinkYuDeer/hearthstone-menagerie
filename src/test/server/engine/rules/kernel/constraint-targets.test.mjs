import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { contentHash } from '#server/protocol/documents.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive } from '#server/engine/rules/index.mjs';
import { roomScope as lionScope } from '#server/engine/rules/facts/support/common.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import lion from '#server/engine/rules/animals/lion.mjs';
import fox from '#server/engine/rules/animals/fox.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { createAnimalContext } from '#server/engine/rules/kernel/context.mjs';
import { gameContext } from '#server/engine/rules/kernel/game-context.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

// Stage04 table B: pure persisted-input boundary. The actual animal resolver
// consumes physical facts; old target bindings cannot become a second authority.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function room(animalKey, gameRound) {
  const s = scenario({ ruleSet: productionRuleSet() }).players(ids);
  for (const id of ids) s.pick(id, id === 'A' ? animalKey : 'elephant');
  s.declare('A', { gameRound, effectiveRound: gameRound + 1 }, { status: 'approved' });
  const value = structuredClone(s.productRoom());
  stored(value).live.skills = [{ id: stored(value).declarations.uses[0].id, payload: {} }]; // Explicit obsolete binding input under test, never S.
  return observationInputRoom(value, { scope: { roomId: value.id, roomRound: stored(value).game, attemptId: null, gameUuid: null } });
}
function resolve(value, definition) {
  const derived = derive(productionRuleSet(), value);
  const runtime = prepareAnimalRuntime({ ...derived, constraints: productionRuleSet().constraints });
  const activation = runtime.activations.find(row => row.instance.animalKey === definition.key);
  const context = runtime.contextFor(activation);
  assert.equal(Object.hasOwn(context, 'resolutions'), false);
  return definition.resolve(activation, context);
}
const players = () => ids.map((playerId, index) => ({ playerId, place: index + 1, health: playerId === 'H' ? 0 : 30 }));
function observeBoard(value) {
  const scope = lionScope(value), key = { gameRound: 11 }, data = { players: players() };
  const proof = { kind: 'board.recruitStart', source: 'ingest_auto',
    identity: { eventId: 'next-recruit-board' }, key };
  const original = { kind: 'direct_companion', payload: { scope, raw: data, evidence: proof } };
  const reference = { kind: original.kind, documentHash: contentHash(original) };
  const resolveOriginal = source => source.kind === reference.kind && source.documentHash === reference.documentHash ? original : null;
  // This is an explicitly compiled module input, not a persisted modern-admission or end-to-end fixture.
  const compiled = compileSourceInputs({ scope, owner: { kind: 'admission', id: 'next-recruit-board', document: reference },
    originals: [reference], inputs: [{ kind: 'physical-measurement', origin: { source: reference, path: ['payload', 'raw'] },
      authority: 'automatic', sourceState: { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' },
      coordinates: { gameRound: 11 }, binding: {}, reference: { identity: {}, key,
        evidenceRefs: [{ source: reference, path: ['payload', 'evidence'] }] }, missing: [],
      data: { factKind: 'board.recruitStart', key, value: data } }] }, { resolve: resolveOriginal });
  value.observationInputs = { ...value.observationInputs, scope: structuredClone(scope), sourceInputs: compiled.payload.inputs,
    admittedSnapshotAdmissions: value.observationInputs.admittedSnapshotAdmissions,
    resolveSourceValue(pointer) {
      let source = resolveOriginal(pointer.source);
      for (const part of pointer.path) {
        assert.ok(source && Object.hasOwn(source, part)); source = source[part];
      }
      return source;
    } };
}
const noLionTarget = (value, result = resolve(value, lion)) => {
  assert.equal(result.state, 'need');
  assert.equal(result.needs[0].query.kind, 'lion.board');
  assert.deepEqual(result.needs[0].query.key, { requestId: stored(value).live.skills[0].id, gameRound: 11 });
  assert.equal(result.value, undefined);
  return result;
};

test('lion/stage04: physical next-recruit board → last living target, never cached target or final placement', () => {
  const value = room('lion', 10), use = stored(value).live.skills[0];
  noLionTarget(value);
  observeBoard(value);
  use.payload.targetId = 'H'; use.effectStatus = 'ineffective'; use.lionTargetState = 'conflict';
  stored(value).live.rankings = [...ids].reverse();
  const before = structuredClone(value), result = resolve(value, lion);
  assert.equal(result.state, 'bound');
  assert.equal(result.value.targetId, 'G');
  assert.equal(result.value.refs[0].identity.eventId, 'next-recruit-board');
  assert.deepEqual(value, before);
});

for (const field of ['roomId', 'roomRound', 'attemptId', 'gameUuid'])
  test(`lion/stage04: stale physical source ${field} → target remains unknown without payload fallback`, () => {
    const value = room('lion', 10); observeBoard(value);
    const derived = derive(productionRuleSet(), value), runtime = prepareAnimalRuntime({ ...derived, constraints: productionRuleSet().constraints });
    const activation = runtime.activations.find(row => row.instance.animalKey === lion.key);
    const boundary = value.observationInputs, resolveSourceValue = boundary.resolveSourceValue;
    // Keep the selected input and proof closure intact; change only its persisted room coordinates.
    if (field === 'roomId') value.id = 'other';
    else if (field === 'roomRound') setStored(value, 'game', 99);
    else stored(value).observations.scope = { ...stored(value).observations.scope, [field]: 'other' };
    stored(value).live.skills[0].payload.targetId = 'H';
    const facts = createRoomFacts(value, { catalog: productionRuleSet().facts });
    const context = createAnimalContext({ definition: lion, activation, facts, instances: derived.instances,
      records: derived.records, links: derived.links, game: gameContext(value, { facts, mechanical: derived.game.mechanical }) });
    assert.equal(value.observationInputs, boundary);
    assert.equal(value.observationInputs.resolveSourceValue, resolveSourceValue);
    assert.equal(Object.getOwnPropertyDescriptor(value, 'observationInputs').enumerable, false);
    assert.equal(facts.get('board.recruitStart', { gameRound: 11 }).state, 'unknown');
    assert.equal(Object.hasOwn(context, 'resolutions'), false);
    assert.equal(noLionTarget(value, lion.resolve(activation, context)).needs[0].state, 'unknown');
  });

for (const invalid of ['withdrawn', 'round', 'target', 'duplicatePlace', 'conflict', 'missingBoard'])
  test(`lion/stage04: ${invalid} physical board → no legacy binding or payload fallback`, () => {
    const value = room('lion', 10), use = stored(value).live.skills[0];
    const record = { id: 'manual-board', kind: 'board.recruitStart', key: { gameRound: 11 },
      value: { players: players() }, status: 'accepted', version: 1, scope: lionScope(value) };
    stored(value).facts.entries = [record];
    use.payload.targetId = 'H'; use.lionTargetId = 'G'; use.lionTargetState = 'bound';
    if (invalid === 'withdrawn') record.status = 'withdrawn';
    if (invalid === 'round') record.key.gameRound = 12;
    if (invalid === 'target') record.value.players[0].playerId = 'unknown';
    if (invalid === 'duplicatePlace') record.value.players[1].place = 1;
    if (invalid === 'conflict') {
      const other = structuredClone(record); other.id = 'conflicting-board';
      [other.value.players[5].place, other.value.players[6].place] = [7, 6];
      stored(value).facts.entries.push(other);
    }
    if (invalid === 'missingBoard') stored(value).facts.entries = [];
    const result = noLionTarget(value);
    assert.equal(result.needs[0].state, ['target', 'duplicatePlace', 'conflict'].includes(invalid) ? 'conflict' : 'unknown');
  });

test('fox/stage04: actual opponent and physical clock → current target/window; stale binding caches never suspend facts', () => {
  const value = room('fox', 1), use = stored(value).live.skills[0], scope = lionScope(value);
  use.payload.targetId = 'H';
  assert.equal(resolve(value, fox).state, 'need');
  stored(value).facts.entries = [{ id: 'actual', kind: 'opponent.actual', key: { playerId: 'A', gameRound: 2 },
    value: { opponentId: 'D', corpse: false }, status: 'accepted', version: 1, scope }];
  assert.equal(resolve(value, fox).value.targetId, 'D');
  use.foxWindow = { closedAt: 'old' }; use.ingestFoxSuspended = true; use.ingestFoxManualTarget = true;
  assert.equal(resolve(value, fox).value.closed, false);
  stored(value).facts.entries.push({ id: 'clock', kind: 'game.clock', key: {}, value: { gameRound: 3, phase: 'recruit' },
    status: 'accepted', version: 1, scope });
  const result = resolve(value, fox);
  assert.equal(result.state, 'bound'); assert.equal(result.value.targetId, 'D'); assert.equal(result.value.closed, true);
  assert.deepEqual(result.value.refs.filter(ref => ref.kind === 'opponent.actual').map(ref => ref.identity),
    [{ factId: 'actual', version: 1 }]);
  stored(value).facts.entries[0].value.corpse = true;
  assert.equal(resolve(value, fox).state, 'notApplicable');
  stored(value).facts.entries[0].status = 'withdrawn';
  assert.equal(resolve(value, fox).state, 'need');
});
