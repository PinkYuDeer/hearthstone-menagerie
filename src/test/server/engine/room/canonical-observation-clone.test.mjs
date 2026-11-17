import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';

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
  const room = buildRoom({ id: 'clone-room', players: ['p0'] });
  Object.defineProperty(room, 'observationInputs', { value: boundary, enumerable: false });
  const before = JSON.stringify(room), copy = cloneObservationRoom(room);
  assert.notStrictEqual(copy, room);
  assert.strictEqual(copy.observationInputs, boundary);
  assert.strictEqual(copy.observationInputs.resolveSourceValue, resolver);
  assert.strictEqual(copy.observationInputs.selectedSnapshotAdmission, admission);
  assert.strictEqual(copy.observationInputs.resolveSourceValue({ path: ['payload', 'value'] }), raw.payload.value);
  assert.equal(Object.getOwnPropertyDescriptor(copy, 'observationInputs').enumerable, false);
  assert.equal(JSON.stringify(copy), before);
  stored(copy).facts.entries.push({ kind: 'manual-only' });
  stored(copy).players[0].id = 'later-edit';
  assert.deepEqual(stored(room).facts.entries, []);
  assert.equal(stored(room).players[0].id, 'p0');
  assert.equal(JSON.stringify(room), before);
});

test('no RAM boundary stays absent; an explicit null remains null and nonenumerable', () => {
  const room = buildRoom({ id: 'clone-room' });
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
  const room = buildRoom({ id: 'clone-room', extra: { observationInputs: boundary } });
  const copy = cloneObservationRoom(room);
  assert.strictEqual(copy.observationInputs, boundary);
  assert.throws(() => copy.observationInputs.resolveSourceValue({ path: ['absent'] }), /Unclosed source proof/);
  assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(copy)), 'observationInputs'), false);
});
