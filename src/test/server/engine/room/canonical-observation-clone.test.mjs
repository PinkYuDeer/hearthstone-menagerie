import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';

test('command clone retains the exact selected RAM boundary and closed source resolver without persisting either', () => {
  const raw = { payload: { value: { playerId: 'p0', gameRound: 4 } } };
  const resolver = pointer => {
    let target = raw;
    for (const key of pointer.path) {
      if (!target || !Object.hasOwn(target, key)) throw new TypeError('Unclosed original');
      target = target[key];
    }
    return target;
  };
  const admission = { players: [{ id: 'p0', accountId: 'original-account' }] };
  const boundary = Object.freeze({ sourceInputs: Object.freeze([]), selectedSnapshotAdmission: admission,
    resolveSourceValue: resolver, diagnostics: Object.freeze([]) });
  const room = { id: 'clone-room', players: [{ id: 'p0' }], current: { records: { facts: { entries: [] } } } };
  Object.defineProperty(room, 'observationInputs', { value: boundary, enumerable: false });
  const before = JSON.stringify(room), copy = cloneObservationRoom(room);
  assert.notStrictEqual(copy, room);
  assert.strictEqual(copy.observationInputs, boundary);
  assert.strictEqual(copy.observationInputs.resolveSourceValue, resolver);
  assert.strictEqual(copy.observationInputs.selectedSnapshotAdmission, admission);
  assert.strictEqual(copy.observationInputs.resolveSourceValue({ path: ['payload', 'value'] }), raw.payload.value);
  assert.equal(Object.getOwnPropertyDescriptor(copy, 'observationInputs').enumerable, false);
  assert.equal(JSON.stringify(copy), before);
  copy.current.records.facts.entries.push({ kind: 'manual-only' });
  copy.players[0].id = 'later-edit';
  assert.deepEqual(room.current.records.facts.entries, []);
  assert.equal(room.players[0].id, 'p0');
  assert.equal(JSON.stringify(room), before);
});

test('no RAM boundary stays absent; an explicit null remains null and nonenumerable', () => {
  const room = { id: 'clone-room', current: { records: {} } };
  const copy = cloneObservationRoom(room);
  assert.equal(Object.hasOwn(copy, 'observationInputs'), false);
  Object.defineProperty(room, 'observationInputs', { value: null, enumerable: false });
  const withNull = cloneObservationRoom(room);
  assert.equal(Object.hasOwn(withNull, 'observationInputs'), true);
  assert.equal(withNull.observationInputs, null);
  assert.equal(JSON.stringify(withNull), JSON.stringify(room));
});

test('an unclosed original proof stays rejected across cloning rather than being reconstructed', () => {
  const boundary = { resolveSourceValue() { throw new TypeError('Unclosed source proof'); } };
  const room = { id: 'clone-room', observationInputs: boundary, current: { records: {} } };
  const copy = cloneObservationRoom(room);
  assert.strictEqual(copy.observationInputs, boundary);
  assert.throws(() => copy.observationInputs.resolveSourceValue({ path: ['absent'] }), /Unclosed source proof/);
  assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(copy)), 'observationInputs'), false);
});
