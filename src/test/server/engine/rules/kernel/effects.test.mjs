import test from 'node:test';
import assert from 'node:assert/strict';
import { score, note, constraint, need, effectKey, uniqueEffects } from '#server/engine/rules/kernel/effects.mjs';

// Pure effect contract inputs; no room state or cached approved skill is made.
const activation = () => ({ instance: { instanceId: 'native:A:test', animalKey: 'test',
  owner: 'A', subject: 'A', origin: 'native', sourceUseId: null }, use: null });

test('effects architecture §6: fact identity and slot → deterministic detached effect; no passive use', () => {
  const input = activation(), refs = [{ kind: 'kill', identity: { id: 'event' } }];
  const effect = score(input, 'kill', 'B', 1, { discriminator: { event: 'event', recipient: 'B' }, refs, round: 9 });
  assert.equal(effect.source.useId, null);
  assert.equal(effect.source.subjectId, 'A');
  assert.deepEqual(effect, score(input, 'kill', 'B', 1, { discriminator: { recipient: 'B', event: 'event' }, refs, round: 9 }));
  assert.throws(() => effect.refs.push({}), TypeError);
  assert.equal(Object.isFrozen(refs), false);
  assert.equal(Object.isFrozen(input), false);
  assert.notEqual(effect.key, score(input, 'other', 'B', 1, { discriminator: 'event' }).key);
});

test('effects architecture §6: reordered independent facts → identical keys and accumulation order', () => {
  const rows = ['event-b', 'event-a'].map(id => score(activation(), 'kill', 'B', 1, { discriminator: id }));
  assert.deepEqual(uniqueEffects(rows), uniqueEffects(rows.toReversed()));
  assert.deepEqual(uniqueEffects([...rows, rows[0]]), uniqueEffects(rows));
  assert.throws(() => uniqueEffects([...rows, score(activation(), 'kill', 'B', 2, { discriminator: 'event-a' })]), /Conflicting effect key/);
  assert.notEqual(effectKey(activation(), 'x:y', 'z'), effectKey(activation(), 'x', 'y:z'));
});

test('effects architecture §6: invalid scores, labels or identity → rejected before calculation', () => {
  for (const delta of [NaN, Infinity, -Infinity]) assert.throws(() => score(activation(), 'x', 'B', delta));
  for (const round of [0, 101, 1.5]) assert.throws(() => score(activation(), 'x', 'B', 1, { round }));
  for (const displayRound of [0, 101, 1.5, 'unknown'])
    assert.throws(() => score(activation(), 'x', 'B', 1, { round: 9, displayRound }));
  assert.throws(() => score(activation(), 'x', 'B', 1, { timing: 'arbitrary' }));
  assert.throws(() => score(activation(), 'x', 'B', 1, { timing: 'request_window', round: 9 }));
  for (const tags of [[], ['directed', 'final'], ['directed', 'unknown'], ['directed', 'directed']])
    assert.throws(() => score(activation(), 'x', 'B', 1, { tags }));
  assert.throws(() => score(activation(), 'x', 'B', 1, { tags: ['undirected'] }));
  assert.throws(() => score(activation(), 'x', 'B', 1, { source: { instanceId: 'forged' } }));
  assert.throws(() => score(activation(), 'x', 'B', 1, { delta: 2 }));
  assert.throws(() => score(activation(), 'x', 'B', 1, { recipient: 'C' }));
  assert.throws(() => note(activation(), 'x', { delta: 1 }));
  for (const discriminator of [NaN, Infinity, { id: undefined }, { id: () => 'x' }, [undefined]])
    assert.throws(() => effectKey(activation(), 'x', discriminator));
  const circular = {}; circular.id = circular;
  assert.throws(() => effectKey(activation(), 'x', circular));
  assert.throws(() => score(activation(), 'x', Infinity, 1));
  assert.throws(() => constraint(activation(), 'x', 'B', ''));
});

test('effect source retains supplied selected identity across copied and symbiosis abilities without guessing a provider', () => {
  for (const origin of ['copy', 'symbiosis']) {
    const input = activation();
    Object.assign(input.instance, { origin, animalKey: 'deer', selectedAnimalKey: 'cat' });
    const result = score(input, 'copied-score', 'B', 1);
    assert.equal(result.source.animalKey, 'deer');
    assert.equal(result.source.selectedAnimalKey, 'cat');
  }
  assert.equal(Object.hasOwn(score(activation(), 'standalone', 'B', 1).source, 'selectedAnimalKey'), false);
});

test('canonical S.id remains the effect root and source while original grant and legacy receipt coordinates remain separate', () => {
  for (const origin of ['native', 'copy', 'symbiosis']) {
    const input = activation();
    Object.assign(input.instance, { origin, selectedAnimalKey: 'parrot', sourceUseId: origin === 'native' ? null : 'saved-copy' });
    input.use = { id: 'original/id', payload: {} };
    input.source = { useId: 'must-not-replace-S', legacyRequestId: 'original/id' };
    const effect = score(input, 'slot', 'B', 1);
    assert.equal(effect.key, 'original%2Fid:slot:"B"');
    assert.equal(effect.source.useId, 'original/id');
    assert.equal(effect.source.grantUseId, origin === 'native' ? null : 'saved-copy');
    assert.equal(effect.source.legacyRequestId, 'original/id');
    assert.equal(Object.hasOwn(input.use, 'useId'), false);
  }
  const passive = activation();
  passive.source = { useId: null, legacyRequestId: 'real-Q-anchor' };
  const effect = score(passive, 'slot', 'B', 1);
  assert.equal(effect.key, 'native%3AA%3Atest:slot:"B"');
  assert.equal(effect.source.useId, null); assert.equal(effect.source.grantUseId, null);
  assert.equal(effect.source.legacyRequestId, 'real-Q-anchor'); assert.equal(passive.use, null);
});

test('effects architecture §6.5: missing and conflicting evidence → distinct needs, never score zero', () => {
  const query = { kind: 'kill.coverage', key: { playerId: 'A' }, op: 'coverage' };
  const missing = need(activation(), { state: 'unknown', source: 'manual', reason: 'not_closed' }, query);
  const conflict = need(activation(), { state: 'conflict', source: 'manual', reason: 'disagreed' }, query);
  assert.equal(missing.state, 'unknown'); assert.equal(conflict.state, 'conflict');
  assert.equal(missing.key, conflict.key);
  assert.equal('delta' in missing, false);
  assert.throws(() => need(activation(), { state: 'known', value: 0 }, query));
  assert.equal(note(activation(), 'unnecessary').delta, 0);
  assert.equal(constraint(activation(), 'execute', 'B', 'test.rule').kind, 'constraint');
});
