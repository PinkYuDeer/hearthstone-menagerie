import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { derive, deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';

// Explicit J inputs, not commands or a post-hoc fixture normalizer. No animal
// effects obscure whether the real canonical graph and pipeline change a ruling.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const baseScores = [9, 7, 6, 5, 4, 3, 2, 1];
const ruleSet = createRuleSet([], { facts: FACT_DEFINITIONS });
function savedRoom({ players = ids, scoreAdjustments = {}, scoreNotes = {} } = {}) {
  return { id: 'canonical-adjustments', phase: 'settlement', roundNumber: 1,
    players: players.map(id => ({ id })), meta: { baseScores: [...baseScores] }, rounds: [],
    current: { records: {
      draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks: Object.fromEntries(players.map(id => [id, null])) },
      declarations: createDeclarationRecords(),
      facts: { ...createFactRecords(), physicalPlacements: [...players] },
      decisions: { ...createDecisionRecords(), scoreAdjustments, scoreNotes },
      receipts: createReceiptRecords(), observations: createObservationRecords(),
    } } };
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
const person = (result, playerId) => result.settlement.preview.find(row => row.playerId === playerId);
function pipelineWithDecisionInputs(room, decisionInputs) {
  const derivation = derive(ruleSet, room);
  const records = { ...derivation.records, decisions: { ...derivation.records.decisions, ...decisionInputs } };
  return runPipeline({ ruleSet, ...derivation, records });
}
function assertUnchanged(room, before) {
  assert.deepEqual(room, before);
  assert.deepEqual(room.current.records.decisions.scoreAdjustments, before.current.records.decisions.scoreAdjustments);
  assert.deepEqual(room.current.records.decisions.scoreNotes, before.current.records.decisions.scoreNotes);
}

test('canonical adjustments: zero, fractions and an explicit empty note retain exact values through real derivation', () => {
  const input = savedRoom({ scoreAdjustments: { A: 0, B: 1 / 3, C: -0.125 },
    scoreNotes: { A: '', B: 'original fractional ruling' } });
  const before = structuredClone(input), { records } = derive(ruleSet, freeze(input)), result = deriveScores(ruleSet, input);
  assert.deepEqual(records.decisions.scoreAdjustments, { A: 0, B: 1 / 3, C: -0.125 });
  assert.deepEqual(records.decisions.scoreNotes, { A: '', B: 'original fractional ruling' });
  assert.equal(result.settlement.state, 'ready');
  assert.equal(person(result, 'A').adjustment, 0);
  assert.equal(person(result, 'A').note, '');
  assert.equal(person(result, 'B').adjustment, 1 / 3);
  assert.equal(person(result, 'B').finalScore, baseScores[1] + 1 / 3);
  assert.equal(person(result, 'B').note, 'original fractional ruling');
  assert.equal(person(result, 'C').adjustment, -0.125);
  assert.equal(person(result, 'C').finalScore, baseScores[2] - 0.125);
  for (const id of ids.slice(3)) {
    assert.equal(person(result, id).adjustment, 0);
    assert.equal(person(result, id).finalScore, baseScores[ids.indexOf(id)]);
  }
  assertUnchanged(input, before);
});

for (const playerId of ['A', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
  test(`canonical adjustments: notes-only ${playerId} reads no inherited value and never persists a zero`, () => {
    const players = [playerId, ...ids.slice(1)];
    const input = savedRoom({ players, scoreNotes: Object.fromEntries([[playerId, `note for ${playerId}`]]) });
    const before = structuredClone(input), { records } = derive(ruleSet, freeze(input)), result = deriveScores(ruleSet, input);
    assert.equal(Object.getPrototypeOf(input.current.records.decisions.scoreAdjustments), Object.prototype);
    assert.equal(Object.hasOwn(input.current.records.decisions.scoreAdjustments, playerId), false);
    assert.deepEqual(records.decisions.scoreAdjustments, {});
    assert.equal(Object.hasOwn(records.decisions.scoreAdjustments, playerId), false);
    assert.deepEqual(records.decisions.scoreNotes, Object.fromEntries([[playerId, `note for ${playerId}`]]));
    assert.equal(result.settlement.state, 'ready');
    assert.equal(person(result, playerId).adjustment, 0);
    assert.equal(person(result, playerId).finalScore, baseScores[0]);
    assert.equal(person(result, playerId).note, `note for ${playerId}`);
    assert.deepEqual(Object.keys(input.current.records.decisions.scoreAdjustments), []);
    assertUnchanged(input, before);
  });
}

test('canonical adjustments: own special-name player values and empty notes are actual rulings, not prototype members', () => {
  const players = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', ...ids.slice(4)];
  const values = [0, 0.25, -0.5, 1 / 8];
  const scoreAdjustments = Object.fromEntries(players.slice(0, 4).map((id, index) => [id, values[index]]));
  const scoreNotes = Object.fromEntries(players.slice(0, 4).map(id => [id, '']));
  const input = savedRoom({ players, scoreAdjustments, scoreNotes }), before = structuredClone(input);
  const { records } = derive(ruleSet, freeze(input)), result = deriveScores(ruleSet, input);
  assert.equal(result.settlement.state, 'ready');
  for (const [index, playerId] of players.slice(0, 4).entries()) {
    assert.equal(Object.hasOwn(input.current.records.decisions.scoreAdjustments, playerId), true);
    assert.equal(Object.hasOwn(records.decisions.scoreAdjustments, playerId), true);
    assert.equal(records.decisions.scoreAdjustments[playerId], values[index]);
    assert.equal(person(result, playerId).adjustment, values[index]);
    assert.equal(person(result, playerId).finalScore, baseScores[index] + values[index]);
    assert.equal(person(result, playerId).note, '');
  }
  assertUnchanged(input, before);
});

for (const field of ['delta', 'amount', 'adjustment']) {
  test(`canonical adjustments: a persisted old object ${field} is not repaired by a reader`, () => {
    const raw = { [field]: 1.25, note: 'old mixed value' };
    const input = savedRoom({ scoreAdjustments: { A: raw } }), before = structuredClone(input);
    const { records } = derive(ruleSet, freeze(input));
    assert.deepEqual(records.decisions.scoreAdjustments, { A: raw });
    assert.throws(() => deriveScores(ruleSet, input), { name: 'TypeError', message: 'Adjustment must be finite' });
    assertUnchanged(input, before);
  });
  test(`canonical adjustments: direct canonical J with an old ${field} object cannot masquerade as a numeric value`, () => {
    const input = savedRoom(), before = structuredClone(input);
    const value = { [field]: 1.25 }, original = structuredClone(value);
    assert.throws(() => pipelineWithDecisionInputs(freeze(input), { scoreAdjustments: { A: freeze(value) } }),
      { name: 'TypeError', message: 'Adjustment must be finite' });
    assert.deepEqual(value, original);
    assertUnchanged(input, before);
  });
}

test('canonical adjustments: numeric player ID cannot match an existing string ID through coercion', () => {
  const input = savedRoom({ players: ['1', ...ids.slice(1)], scoreAdjustments: { '1': 1.25 } });
  const before = structuredClone(input), result = deriveScores(ruleSet, freeze(input));
  assert.equal(person(result, '1').adjustment, 1.25);
  assert.equal(person(result, '1').finalScore, baseScores[0] + 1.25);
  const derivation = derive(ruleSet, input);
  const game = { ...derivation.game, players: [{ id: 1 }, ...derivation.game.players.slice(1)] };
  const original = structuredClone(game);
  assert.throws(() => runPipeline({ ruleSet, ...derivation, game: freeze(game) }), TypeError);
  assert.deepEqual(game, original);
  assertUnchanged(input, before);
});

test('canonical adjustments: old row arrays remain old data and cannot be interpreted as canonical maps', () => {
  const oldRows = [{ playerId: 'A', delta: 1.25 }, { playerId: 'A', amount: -0.5 }];
  const input = savedRoom({ scoreAdjustments: oldRows }), before = structuredClone(input);
  const { records } = derive(ruleSet, freeze(input));
  assert.deepEqual(records.decisions.scoreAdjustments, oldRows);
  assert.throws(() => deriveScores(ruleSet, input),
    { name: 'TypeError', message: 'Invalid adjustment map' });
  assertUnchanged(input, before);
});

test('canonical adjustments: unknown and ambiguous recipients are explicit errors, not dropped rulings', () => {
  const unknown = savedRoom({ scoreAdjustments: { missing: 2 } }), before = structuredClone(unknown);
  assert.throws(() => deriveScores(ruleSet, freeze(unknown)),
    { name: 'TypeError', message: 'Unknown or ambiguous adjustment player' });
  assertUnchanged(unknown, before);
  const input = savedRoom({ scoreAdjustments: { A: 2 } }), derivation = derive(ruleSet, input);
  const duplicate = { ...derivation.game, players: [{ id: 'A' }, { id: 'A' }, ...derivation.game.players.slice(2)] };
  assert.throws(() => runPipeline({ ruleSet, ...derivation, game: duplicate }), TypeError);
});

for (const [label, value] of [['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity],
  ['numeric string', '1.25'], ['boolean', true], ['null', null], ['undefined', undefined]]) {
  test(`canonical adjustments: ${label} value fails explicitly without mutation`, () => {
    const input = savedRoom({ scoreAdjustments: { A: value } }), before = structuredClone(input);
    const { records } = derive(ruleSet, freeze(input));
    assert.equal(Object.hasOwn(records.decisions.scoreAdjustments, 'A'), true);
    assert.deepEqual(records.decisions.scoreAdjustments.A, value);
    assert.throws(() => deriveScores(ruleSet, input), { name: 'TypeError', message: 'Adjustment must be finite' });
    assertUnchanged(input, before);
  });
}

for (const [label, note] of [['null', null], ['boolean', false], ['number', 1], ['object', {}],
  ['array', []], ['undefined', undefined]]) {
  test(`canonical adjustments: an own ${label} note is invalid, not silently omitted or stringified`, () => {
    const input = savedRoom({ scoreAdjustments: { A: 0 }, scoreNotes: { A: note } }), before = structuredClone(input);
    const { records } = derive(ruleSet, freeze(input));
    assert.equal(Object.hasOwn(records.decisions.scoreNotes, 'A'), true);
    assert.deepEqual(records.decisions.scoreNotes.A, note);
    assert.throws(() => deriveScores(ruleSet, input), { name: 'TypeError', message: 'Adjustment note must be a string' });
    assertUnchanged(input, before);
  });
}

test('canonical adjustments: finite base score and original J value cannot overflow a recipient settlement total', () => {
  // A single canonical J map cannot hold duplicate adjustment rows. Exercise
  // the genuine total overflow boundary instead of reviving that retired shape.
  const input = savedRoom({ scoreAdjustments: { A: Number.MAX_VALUE } });
  input.meta.baseScores[0] = Number.MAX_VALUE;
  const before = structuredClone(input);
  assert.throws(() => deriveScores(ruleSet, freeze(input)),
    { name: 'TypeError', message: 'Settlement total must be finite' });
  assertUnchanged(input, before);
});
