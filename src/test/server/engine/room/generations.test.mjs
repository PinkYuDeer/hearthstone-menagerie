import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, command, room } from '#test/server/engine/room/support/fixture.mjs';

const currentWork = state => Object.values(state.current.obligations).find(row => row.kind === 'notify'
  && row.useId === 'cat-use' && row.state !== 'withdrawn');
const edit = command('edit', { recordPaths: ['current.records.declarations.uses', 'current.records.decisions.declarationReviews'], write: (before, payload) => ({ patch: {
  'current.records.declarations.uses': payload.remove ? [] : before.current.records.declarations.uses.map(use => ({ ...use,
    payload: { ...use.payload, gameRound: payload.round - 1, effectiveRound: payload.round } })),
  'current.records.decisions.declarationReviews': payload.remove ? [] : before.current.records.decisions.declarationReviews } }) });
const receipt = command('receipt', { recordPaths: [], receipts: true,
  authority: ['judge', 'capability:delivery'], write: (before, payload) => ({ receipts: [payload.binding] }) });
const binding = row => ({ key: row.key, digest: row.digest, generation: row.generation, kind: row.kind });

test('executor appends definition generations/history and real receipts, never changes old entries or revives a previous completion', () => {
  const capability = Symbol('delivery'), f = setup([edit, receipt], { capabilities: { delivery: capability } }, room({ cat: true }));
  let state = f.engine.getPrivateRoom('room'), row = currentWork(state), key = row.key;
  assert.equal(row.generation, 1); assert.equal(row.state, 'open');
  const generation1 = structuredClone(state.current.records.receipts.obligations[key].history);
  f.act('receipt', { binding: binding(row) }, null, capability);
  state = f.engine.getPrivateRoom('room'); row = currentWork(state);
  assert.equal(row.state, 'completed'); assert.equal(row.receipts[0].actorRole, 'system');
  assert.deepEqual(state.current.records.receipts.obligations[key].history, generation1);
  const oldReceipt = structuredClone(state.current.records.receipts.obligations[key].receipts);
  f.act('edit', { round: 3 });
  state = f.engine.getPrivateRoom('room'); row = currentWork(state);
  assert.equal(row.generation, 2); assert.equal(row.state, 'open'); assert.deepEqual(row.receipts, []);
  assert.deepEqual(state.current.records.receipts.obligations[key].history.slice(0, generation1.length), generation1);
  assert.deepEqual(state.current.records.receipts.obligations[key].receipts, oldReceipt);
  const frozenOld = structuredClone(state.current.records.receipts.obligations[key]);
  f.act('edit', { round: 2 });
  state = f.engine.getPrivateRoom('room'); row = currentWork(state);
  assert.equal(row.generation, 3); assert.equal(row.state, 'open');
  assert.deepEqual(state.current.records.receipts.obligations[key].history.slice(0, frozenOld.history.length), frozenOld.history);
  assert.deepEqual(state.current.records.receipts.obligations[key].receipts, oldReceipt);
  const before = f.engine.serialize();
  assert.throws(() => f.act('receipt', { binding: { ...binding(row), generation: 1 } }, null, capability), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  const current = structuredClone(state.current.records.receipts.obligations[key]);
  f.act('edit', { round: 2 });
  assert.deepEqual(f.engine.getPrivateRoom('room').current.records.receipts.obligations[key], current);
  assert.equal(f.calls.length, 4);
});
test('retirement and restoration allocate a fresh generation even when the former digest returns', () => {
  const restore = command('restore_use', { recordPaths: ['current.records.declarations.uses', 'current.records.decisions.declarationReviews'],
    write: () => {
      const current = room({ cat: true }).current;
      return { patch: { 'current.records.declarations.uses': current.records.declarations.uses, 'current.records.decisions.declarationReviews': current.records.decisions.declarationReviews } };
    } });
  const f = setup([edit, restore], {}, room({ cat: true }));
  const first = currentWork(f.engine.getPrivateRoom('room'));
  f.act('edit', { remove: true });
  let state = f.engine.getPrivateRoom('room');
  assert.equal(state.current.records.receipts.obligations[first.key].history.at(-1).kind, 'retired');
  const old = structuredClone(state.current.records.receipts.obligations[first.key]);
  f.act('restore_use'); state = f.engine.getPrivateRoom('room');
  const restored = currentWork(state);
  assert.equal(restored.digest, first.digest); assert.equal(restored.generation, 2);
  assert.equal(restored.state, 'open');
  assert.deepEqual(state.current.records.receipts.obligations[first.key].history.slice(0, old.history.length), old.history);
});
test('a two-derive phase advance allocates only the final semantic generation, not the intermediate result', () => {
  const phaseEdit = { ...edit, type: 'advance_edit', advance: () => 'postgame' };
  const f = setup([phaseEdit], {}, room({ cat: true }));
  const first = currentWork(f.engine.getPrivateRoom('room'));
  f.act('advance_edit', { round: 3 });
  const state = f.engine.getPrivateRoom('room'), final = currentWork(state);
  assert.equal(f.calls.length, 2); assert.equal(final.generation, first.generation + 1);
  const history = state.current.records.receipts.obligations[first.key].history;
  assert.deepEqual(history.map(row => row.kind), ['defined', 'retired', 'defined']);
  assert.equal(history.filter(row => row.kind === 'defined' && row.generation === 2).length, 1);
});
test('restore rebuilds current definitions once without editing existing generation history or real receipts', () => {
  const f = setup([edit], {}, room({ cat: true }));
  f.act('edit', { round: 3 }); const saved = f.engine.serialize();
  f.calls.length = 0; f.engine.restore(saved);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.engine.serialize().rooms.room.current.records.receipts.obligations, saved.rooms.room.current.records.receipts.obligations);
});
test('receipt actor and policy cannot be forged; command cannot rewrite generation, history or earlier receipts', () => {
  const attacks = [command('bad', { recordPaths: ['current.records.decisions.scoreNotes'], receipts: true, write: (r, p) => ({ receipts: [p.binding] }) }),
    command('bad_record', { recordPaths: ['current.records.decisions.scoreNotes'], write: () => ({ patch: { 'current.records.receipts.obligations': {} } }) })];
  const f = setup(attacks, {}, room({ cat: true })), row = currentWork(f.engine.getPrivateRoom('room'));
  const before = f.engine.serialize();
  assert.throws(() => f.act('bad', { binding: binding(row) }), TypeError); // A judge cannot impersonate system delivery.
  assert.throws(() => f.act('bad', { binding: { ...binding(row), actorRole: 'system' } }), TypeError);
  assert.throws(() => f.act('bad_record'), TypeError);
  assert.deepEqual(f.engine.serialize(), before);
});
