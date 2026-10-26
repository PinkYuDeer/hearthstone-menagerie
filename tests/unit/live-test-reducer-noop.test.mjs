import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reduceLiveTestFacts as actual } from '../../lib/live-test-automation.mjs';
import { reduceLiveTestFacts as reference } from '../support/live-test-reducer-reference.mjs';
import { createReducerNoopMemo } from '../../lib/live-test-reducer-noop.mjs';
const options = { captureId: 'c', runId: 'r', ownerPlayerId: 'owner', otherPlayerIds: ['other'], facts: [] };
const fact = (id, kind = 'game_started', sequence = 1) => ({ factId: id, kind, payload: { kind, sequence, sessionId: 's', data: {} } });
function parity(previous, opts) {
  const before = structuredClone(previous);
  const expected = reference(previous, opts), result = actual(previous, opts);
  assert.deepEqual(result, expected); assert.deepEqual(previous, before);
  return result;
}
test('one value-guarded transition supports deserialization, rejects mutation, and isolates outputs', () => {
  const memo = createReducerNoopMemo(new Set(['game_started'])); let calls = 0;
  const reduce = previous => { calls++; return { ...structuredClone(previous), effects: [] }; };
  const state = { seenFactIds: ['known'], effects: ['prior'], nested: { middle: 1 } };
  const a = memo(state, { ...options, facts: [fact('known')] }, reduce);
  assert.equal(calls, 1); a.nested.middle = 99;
  const b = memo(structuredClone(state), { ...options, facts: [fact('ignored', 'ignored')] }, reduce);
  assert.equal(calls, 1); assert.equal(b.nested.middle, 1); assert.deepEqual(b.effects, []);
  state.nested.middle = 2;
  memo(state, options, reduce); assert.equal(calls, 2);
  memo(state, { ...options, gameSessionAliases: { a: 's' } }, reduce); assert.equal(calls, 3);
  memo(state, options, reduce); assert.equal(calls, 4, 'single slot evicts prior transition');
});
test('ordered object keys guard effects order; exotic and cyclic graphs fall back', () => {
  const memo = createReducerNoopMemo(new Set()); let count = 0;
  const reduce = previous => { count++; return structuredClone(previous); };
  const first = { seenFactIds: [], ledger: { first: 1, second: 2 } };
  memo(first, options, reduce);
  memo({ seenFactIds: [], ledger: { second: 2, first: 1 } }, options, reduce);
  assert.equal(count, 2, 'key insertion order is observable despite deepStrictEqual');
  for (const extra of [new Map(), new Set(), new Date(), Object.create(null)]) {
    const value = { seenFactIds: [], extra };
    memo(value, options, reduce); memo(value, options, reduce);
  }
  const cyclic = { seenFactIds: [] }; cyclic.self = cyclic;
  memo(cyclic, options, reduce); memo(cyclic, options, reduce);
  assert.equal(count, 12);
});
test('empty/repeated calls preserve exact effect clearing and historical ledger transitions', () => {
  const calls = JSON.parse(readFileSync(new URL('../support/reducer-fixtures/calls.json', import.meta.url), 'utf8'));
  const selected = calls.find(call => call.previous?.effects?.length);
  assert.ok(selected, 'corpus includes issued effects');
  let state = structuredClone(selected.previous), opts = { ...selected.options, facts: [] };
  for (let i = 0; i < 4; i++) state = parity(state, opts);
  assert.deepEqual(state.effects, []);
  for (const field of ['_journal', 'participants', 'bindings', '_effectProposals']) {
    const altered = structuredClone(selected.previous);
    if (Array.isArray(altered[field])) altered[field].push(fact('mutated', 'irrelevant', 30));
    else altered[field] = { ...altered[field], external: 'changed' };
    parity(altered, opts);
  }
});
test('warm cache invalidates same-object account ledger mutation and proposal key reordering', () => {
  const f = (n, kind, data) => ({ factId: 'account-' + n, kind, payload: { kind, sequence: n, sessionId: 's', gameRound: 1, phase: 'recruit', data } });
  const opts = { ...options, ownerPlayerId: 'p1', otherPlayerIds: ['p2'] };
  const a = parity(null, { ...opts, facts: [f(1, 'game_started', {}),
    f(2, 'player_registered', { playerId: 1, account: { hi: '1', lo: '1' } }),
    f(3, 'identity_observed', { account: { hi: '1', lo: '1' }, battleTag: 'Owner#1001' }),
    f(4, 'player_snapshot', { players: [{ playerId: 2, name: 'Other#1002', account: { hi: '2', lo: '2' } }] })] });
  parity(a, opts); parity(a, opts);
  a._accountBindings['2:2'] = 'p1';
  const b = parity(a, opts);
  assert.equal(b.participants[2].roomPlayerId, null);
  assert.ok(b.issues.includes('player_account_conflict:2'));
  const prior = parity(null, { ...options, facts: [fact('ledger')] });
  prior._effectProposals = { first: { type: 'skill_battle', gameRound: 3 }, second: { type: 'skill_battle', gameRound: 4 } };
  prior._effectKeys = ['first', 'second'];
  const before = parity(prior, options); parity(prior, options);
  prior._effectProposals = { second: prior._effectProposals.second, first: prior._effectProposals.first };
  const reordered = parity(prior, options);
  assert.deepEqual(before.effects.map(e => e.gameRound), [3, 4]);
  assert.deepEqual(reordered.effects.map(e => e.gameRound), [4, 3]);
});
test('shared graphs, subclass arrays and ignored deep payloads preserve baseline fallback', () => {
  const local = (n, kind, data) => ({ ...fact('topology-' + n, kind, n), payload: { ...fact('x', kind, n).payload, gameRound: 1, phase: 'recruit', data } });
  const base = parity(null, { ...options, facts: [local(1, 'game_started', {}),
    local(2, 'player_registered', { playerId: 1, account: { hi: '1', lo: '1' } }),
    local(3, 'identity_observed', { account: { hi: '1', lo: '1' }, battleTag: 'Owner#1' })] });
  base.bindings = {}; base._accountBindings = {};
  const independent = parity(base, options); parity(base, options);
  assert.equal(independent._accountBindings['1'], undefined);
  const shared = structuredClone(base); shared._accountBindings = shared.bindings;
  const sharedResult = parity(shared, options);
  assert.equal(sharedResult._accountBindings['1'], 'owner', 'shared graph changes reference account ledger through bindings alias');
  const memo = createReducerNoopMemo(new Set()); let calls = 0;
  const slow = value => { calls++; return structuredClone(value); };
  class CustomArray extends Array {}
  const unusual = { ...base, extra: new CustomArray() };
  memo(unusual, options, slow); memo(unusual, options, slow);
  assert.equal(calls, 2, 'subclass array never memoizes');
  const graph = { ...base, a: {} }; graph.b = graph.a;
  memo(graph, options, slow); memo(graph, options, slow);
  assert.equal(calls, 4, 'DAG sharing never memoizes');
  let deep = {}; for (let i = 0; i < 15000; i++) deep = { child: deep };
  const ignored = { factId: 'deep-ignored', kind: 'irrelevant', payload: deep };
  parity(base, { ...options, facts: [ignored] }); parity(base, { ...options, facts: [ignored] });
  const duplicate = { factId: 'topology-1', kind: 'game_started', payload: deep };
  parity(base, { ...options, facts: [duplicate] });
  const overridden = [ignored];
  overridden[Symbol.iterator] = function* () { yield null; };
  assert.ok(parity(base, { ...options, facts: overridden }).issues.includes('invalid_fact'));
  const customSeen = structuredClone(base);
  Object.defineProperty(customSeen.seenFactIds, Symbol.iterator, { value: function* () {} });
  parity(customSeen, options);
});
test('new rejected IDs, malformed facts and sparse arrays cannot masquerade as no-op ingestion', () => {
  const base = parity(null, { ...options, facts: [fact('known')] });
  const sparse = Array(1);
  for (const facts of [[null], [{}], [{ kind: 'ignored' }], sparse,
    [fact('new-invalid', 'game_started', 0)], [{ ...fact('historical', 'game_started', 2), payload: { ...fact('x').payload, historical: true } }],
    [fact('collision', 'game_started', 1)]]) {
    const result = parity(base, { ...options, facts });
    parity(base, { ...options, facts });
    if (facts === sparse) assert.ok(result.issues.includes('invalid_fact'));
  }
  const duplicate = { factId: 'known', kind: 'game_started', payload: null };
  parity(base, { ...options, facts: [duplicate] }); parity(base, { ...options, facts: [duplicate] });
});
test('options, aliases, old version, input issue order and last evidence remain reference-exact', () => {
  const base = parity(null, { ...options, facts: [fact('known')] });
  for (const change of [{ ownerAccountName: 'Name#1' }, { owlBoundaryRound: 7 }, { gameSessionAliases: { alias: 's' } },
    { captureId: 'other' }, { runId: 'other' }, { ownerPlayerId: 'different' }, { otherPlayerIds: ['changed'] }]) {
    const opts = { ...options, ...change };
    parity(base, opts); parity(base, opts);
  }
  const aliases = { alias: 's' };
  parity(base, { ...options, gameSessionAliases: aliases }); aliases.alias = 'changed';
  parity(base, { ...options, gameSessionAliases: aliases });
  const old = { ...structuredClone(base), version: 0, _inputIssues: ['b', 'a'], _lastInputEvidenceFactId: 'prior' };
  parity(old, options); parity(old, options);
  for (const opts of [{ ...options, facts: null }, { ...options, gameSessionAliases: { bad: '' } }]) {
    assert.throws(() => actual(base, opts), { name: 'TypeError', message: 'Invalid live test projection options' });
  }
});
