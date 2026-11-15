import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, readRoomScoreInputs, lionScope } from '#server/engine/rules/index.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import lion from '#server/engine/rules/animals/lion.mjs';
import fox from '#server/engine/rules/animals/fox.mjs';
import { createAnimalContext } from '#server/engine/rules/kernel/context.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Stage04 table B: pure persisted-input boundary. The actual animal resolver
// consumes physical facts; old target bindings cannot become a second authority.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function room(animalKey, gameRound) {
  const s = scenario({ ruleSet: RULE_SET }).players(ids);
  for (const id of ids) s.pick(id, id === 'A' ? animalKey : 'elephant');
  s.declare('A', { gameRound, effectiveRound: gameRound + 1 }, { status: 'approved' });
  const value = structuredClone(s.productRoom());
  value.current.skills = [{ id: value.current.records.declarations.uses[0].id, payload: {} }]; // Explicit obsolete binding input under test, never S.
  return observationInputRoom(value, { scope: { roomId: value.id, roomRound: value.roundNumber, attemptId: null, gameUuid: null } });
}
function resolve(value, definition) {
  const derived = derive(RULE_SET, value), scoreInputs = readRoomScoreInputs(value, derived);
  const instance = derived.instances.find(row => row.animalKey === definition.key);
  const use = derived.records.declarations.find(row => row.instanceId === instance.instanceId);
  const activation = { instance, use, window: instance.grantWindow };
  const context = createAnimalContext({ ...derived, definition, activation, scoreInputs });
  assert.equal(scoreInputs.resolutions.some(row => ['lionTarget', 'foxTarget'].includes(row.kind)), false);
  return definition.resolve(activation, context);
}
const players = () => ids.map((playerId, index) => ({ playerId, place: index + 1, health: playerId === 'H' ? 0 : 30 }));
function observeBoard(value) {
  const row = { kind: 'board.recruitStart', key: { gameRound: 11 }, state: 'known', source: 'ingest_auto',
    value: { players: players() }, refs: [{ kind: 'board.recruitStart', source: 'ingest_auto',
      identity: { eventId: 'next-recruit-board' }, key: { gameRound: 11 } }] };
  value.observationInputs.factPool = { scope: lionScope(value), facts: [row] };
  return row;
}
const noLionTarget = value => {
  const result = resolve(value, lion);
  assert.equal(result.state, 'need');
  assert.equal(result.needs[0].query.kind, 'lion.board');
  assert.deepEqual(result.needs[0].query.key, { requestId: value.current.skills[0].id, gameRound: 11 });
  assert.equal(result.value, undefined);
  return result;
};

test('lion/stage04: physical next-recruit board → last living target, never cached target or final placement', () => {
  const value = room('lion', 10), use = value.current.skills[0];
  noLionTarget(value);
  observeBoard(value);
  use.payload.targetId = 'H'; use.effectStatus = 'ineffective'; use.lionTargetState = 'conflict';
  value.current.rankings = [...ids].reverse();
  const before = structuredClone(value), result = resolve(value, lion);
  assert.equal(result.state, 'bound');
  assert.equal(result.value.targetId, 'G');
  assert.equal(result.value.refs[0].identity.eventId, 'next-recruit-board');
  assert.deepEqual(value, before);
});

for (const field of ['roomId', 'roomRound', 'attemptId', 'gameUuid'])
  test(`lion/stage04: stale physical source ${field} → target remains unknown without payload fallback`, () => {
    const value = room('lion', 10); observeBoard(value);
    value.observationInputs.factPool.scope[field] = field === 'roomRound' ? 99 : 'other';
    value.current.skills[0].payload.targetId = 'H';
    assert.equal(noLionTarget(value).needs[0].state, 'unknown');
  });

for (const invalid of ['withdrawn', 'round', 'target', 'duplicatePlace', 'conflict', 'missingBoard'])
  test(`lion/stage04: ${invalid} physical board → no legacy binding or payload fallback`, () => {
    const value = room('lion', 10), use = value.current.skills[0];
    const record = { id: 'manual-board', kind: 'board.recruitStart', key: { gameRound: 11 },
      value: { players: players() }, status: 'accepted', version: 1, scope: lionScope(value) };
    value.current.records.facts.entries = [record];
    use.payload.targetId = 'H'; use.lionTargetId = 'G'; use.lionTargetState = 'bound';
    if (invalid === 'withdrawn') record.status = 'withdrawn';
    if (invalid === 'round') record.key.gameRound = 12;
    if (invalid === 'target') record.value.players[0].playerId = 'unknown';
    if (invalid === 'duplicatePlace') record.value.players[1].place = 1;
    if (invalid === 'conflict') {
      const other = structuredClone(record); other.id = 'conflicting-board';
      [other.value.players[5].place, other.value.players[6].place] = [7, 6];
      value.current.records.facts.entries.push(other);
    }
    if (invalid === 'missingBoard') value.current.records.facts.entries = [];
    const result = noLionTarget(value);
    assert.equal(result.needs[0].state, ['target', 'duplicatePlace', 'conflict'].includes(invalid) ? 'conflict' : 'unknown');
  });

test('fox/stage04: actual opponent and physical clock → current target/window; stale binding caches never suspend facts', () => {
  const value = room('fox', 1), use = value.current.skills[0], scope = lionScope(value);
  use.payload.targetId = 'H';
  assert.equal(resolve(value, fox).state, 'need');
  value.current.records.facts.entries = [{ id: 'actual', kind: 'opponent.actual', key: { playerId: 'A', gameRound: 2 },
    value: { opponentId: 'D', ghost: false }, status: 'accepted', version: 1, scope }];
  assert.equal(resolve(value, fox).value.targetId, 'D');
  use.foxWindow = { closedAt: 'old' }; use.ingestFoxSuspended = true; use.ingestFoxManualTarget = true;
  assert.equal(resolve(value, fox).value.closed, false);
  value.current.records.facts.entries.push({ id: 'clock', kind: 'game.clock', key: {}, value: { gameRound: 3, phase: 'recruit' },
    status: 'accepted', version: 1, scope });
  const result = resolve(value, fox);
  assert.equal(result.state, 'bound'); assert.equal(result.value.targetId, 'D'); assert.equal(result.value.closed, true);
  assert.deepEqual(result.value.refs.filter(ref => ref.kind === 'opponent.actual').map(ref => ref.identity),
    [{ factId: 'actual', version: 1 }]);
  value.current.records.facts.entries[0].value.ghost = true;
  assert.equal(resolve(value, fox).state, 'notApplicable');
  value.current.records.facts.entries[0].status = 'withdrawn';
  assert.equal(resolve(value, fox).state, 'need');
});
