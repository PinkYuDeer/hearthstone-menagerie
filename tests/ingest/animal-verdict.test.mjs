import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_KEYS } from '../../services/ingest/evidence-rules.mjs';
import { ANIMAL_VERDICT_STATES, createAnimalVerdict, validateAnimalVerdict, isAnimalVerdict } from '../../services/ingest/animal-verdict.mjs';

function input(patch = {}) {
  return { animalKey: 'hedgehog', rulesVersion: '2026-10-13', declarationId: 'declaration-1', state: 'satisfied',
    window: { scope: 'round', fromRound: 3, throughRound: 3, closed: false, closedBy: null },
    evidence: { refs: ['capture:10'], complete: false, missing: [], conflicts: [] }, reason: 'actual_loss_threshold', ...patch };
}
function closed(patch = {}) {
  return input({ state: 'no_trigger',
    window: { scope: 'effect_window', fromRound: 3, throughRound: 4, closed: true, closedBy: 'capture:closure' },
    evidence: { refs: ['capture:10', 'capture:closure'], complete: true, missing: [], conflicts: [] },
    reason: 'complete_window_without_trigger', ...patch });
}

test('all 28 stable animal keys share a contract and passive identities keep an explicit null declaration', () => {
  for (const animalKey of ANIMAL_KEYS) {
    const verdict = createAnimalVerdict(input({ animalKey, declarationId: null }));
    assert.equal(verdict.animalKey, animalKey);
    assert.equal(verdict.declarationId, null);
    assert.equal(validateAnimalVerdict(verdict), verdict);
    assert.equal(isAnimalVerdict(JSON.parse(JSON.stringify(verdict))), true);
  }
  assert.deepEqual(ANIMAL_VERDICT_STATES, ['pending_evidence', 'satisfied', 'violated', 'no_trigger', 'not_applicable', 'conflict']);
});

test('positive and violation facts can be decided before closure while absence requires the finite complete scope', () => {
  for (const state of ['satisfied', 'violated']) assert.equal(createAnimalVerdict(input({ state })).window.closed, false);
  assert.equal(createAnimalVerdict(closed()).state, 'no_trigger');
  const cases = [
    input({ state: 'no_trigger' }),
    closed({ evidence: { refs: ['capture:closure'], complete: false, missing: [], conflicts: [] } }),
    closed({ window: { scope: 'alive', fromRound: 3, throughRound: null, closed: true, closedBy: 'capture:closure' } }),
    closed({ window: { scope: 'game', fromRound: 3, throughRound: 4, closed: true, closedBy: 'capture:closure' } }),
    closed({ window: { scope: 'automatic', fromRound: null, throughRound: null, closed: true, closedBy: 'capture:closure' } }),
    closed({ evidence: { refs: ['capture:10'], complete: true, missing: [], conflicts: [] } }),
    closed({ evidence: { refs: ['capture:closure'], complete: true, missing: ['round:3:board'], conflicts: [] } }),
  ];
  for (const value of cases) assert.throws(() => createAnimalVerdict(value), /invalid_animal_verdict/);
});

test('pending, conflict and inapplicable outcomes preserve their different meanings and concrete reasons', () => {
  const pending = createAnimalVerdict(input({ state: 'pending_evidence', reason: null,
    evidence: { refs: [], complete: false, missing: ['round:3:armor_lost'], conflicts: [] } }));
  assert.deepEqual(pending.evidence.missing, ['round:3:armor_lost']);
  const conflict = createAnimalVerdict(input({ state: 'conflict',
    evidence: { refs: ['source-A:1', 'source-B:2'], complete: false, missing: [], conflicts: ['round:3:pairing'] } }));
  assert.equal(conflict.state, 'conflict');
  assert.equal(createAnimalVerdict(input({ state: 'not_applicable', reason: 'eliminated_before_effect_round',
    evidence: { refs: [], complete: false, missing: [], conflicts: [] } })).state, 'not_applicable');
  for (const value of [
    input({ state: 'pending_evidence', reason: null }),
    input({ state: 'conflict' }),
    input({ state: 'not_applicable', reason: null }),
    input({ evidence: { refs: ['source-A:1'], complete: false, missing: ['actual_loss'], conflicts: [] } }),
    input({ evidence: { refs: ['source-A:1', 'source-B:2'], complete: false, missing: [], conflicts: ['pairing'] } }),
  ]) assert.throws(() => createAnimalVerdict(value), /invalid_animal_verdict/);
});

test('digest ignores source arrival order and object key order but binds rules, declaration, window and evidence corrections', () => {
  const a = closed(), b = closed();
  b.evidence.refs.reverse();
  b.window = Object.fromEntries(Object.entries(b.window).reverse());
  assert.equal(createAnimalVerdict(a).evidence.digest, createAnimalVerdict(b).evidence.digest);
  const original = createAnimalVerdict(a);
  for (const mutate of [
    value => { value.rulesVersion = '2026-11-01'; },
    value => { value.declarationId = 'corrected-declaration'; },
    value => { value.window.throughRound = 5; },
    value => { value.evidence.refs.push('corrected-source:11'); },
    value => { value.state = 'satisfied'; },
  ]) {
    const changed = structuredClone(a); mutate(changed);
    assert.notEqual(createAnimalVerdict(changed).evidence.digest, original.evidence.digest);
    const persisted = structuredClone(original); mutate(persisted);
    assert.throws(() => validateAnimalVerdict(persisted), /digest_mismatch/);
    assert.equal(isAnimalVerdict(persisted), false);
  }
});

test('verdicts detach and deeply freeze evidence without mutating caller-owned summaries', () => {
  const source = closed(), verdict = createAnimalVerdict(source);
  source.evidence.refs.push('late-source:12'); source.window.throughRound = 7;
  assert.equal(verdict.window.throughRound, 4);
  assert.equal(verdict.evidence.refs.length, 2);
  assert.throws(() => verdict.evidence.refs.push('new-ref'), TypeError);
  assert.throws(() => { verdict.window.closed = false; }, TypeError);
  assert.equal(isAnimalVerdict(verdict), true);
});

test('strict fields reject raw payloads, unknown animals, numeric rules, implicit values and malformed scopes', () => {
  const cases = [null, [], input({ animalKey: '21' }), input({ rulesVersion: 20261013 }), input({ declarationId: undefined }),
    input({ state: true }), input({ completed: true }), input({ journal: [] }),
    input({ evidence: { refs: ['capture:10'], complete: false, missing: [], conflicts: [], raw: {} } }),
    input({ evidence: { refs: ['capture:10', 'capture:10'], complete: false, missing: [], conflicts: [] } }),
    input({ evidence: { refs: Array(1), complete: false, missing: [], conflicts: [] } }),
    input({ evidence: { refs: [], complete: false, missing: [], conflicts: [] } }),
    input({ window: { scope: 'round', fromRound: 3, throughRound: 4, closed: false, closedBy: null } }),
    input({ window: { scope: 'effect_window', fromRound: 4, throughRound: 3, closed: false, closedBy: null } }),
    input({ window: { scope: 'game', fromRound: 0, throughRound: 4, closed: false, closedBy: null } }),
    input({ window: { scope: 'round', fromRound: 3, throughRound: 3, closed: 'false', closedBy: null } }),
  ];
  for (const value of cases) assert.throws(() => createAnimalVerdict(value), TypeError);
  assert.equal(isAnimalVerdict({ completed: true }), false);
  const accessor = input(); Object.defineProperty(accessor, 'reason', { get() { throw new Error('must_not_read'); }, enumerable: true });
  assert.throws(() => createAnimalVerdict(accessor), /verdict.fields/);
});
