import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { reduceLiveTestFacts as actual } from '../../lib/live-test-automation.mjs';
import { reduceLiveTestFacts as reference } from '../support/live-test-reducer-reference.mjs';
import { loadReducerFixtures } from '../support/reducer-fixtures.mjs';
import { baseline, sourceHashes, callsiteLines } from '../support/main-reducer-baseline.mjs';
const support = fileURLToPath(new URL('../support/', import.meta.url));
const journals = loadReducerFixtures('journals');
const calls = loadReducerFixtures('calls');
const opts = { captureId: 'parity-capture', runId: 'parity-run', ownerPlayerId: 'p1',
  otherPlayerIds: Array.from({ length: 7 }, (_, i) => `p${i + 2}`), ownerAccountName: 'Player1#1001' };
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); for (const child of Object.values(value)) freeze(child);
  }
  return value;
}
function step(previous, frozenPrevious, options, label) {
  const before = structuredClone(previous), frozenBefore = structuredClone(frozenPrevious);
  freeze(previous); freeze(frozenPrevious); freeze(options);
  const optionsBefore = structuredClone(options);
  const result = actual(previous, options), expected = reference(frozenPrevious, options);
  assert.deepEqual(options, optionsBefore, label + ': options mutated');
  assert.deepEqual(result, expected, label);
  assert.deepEqual(previous, before, label + ': production previous mutated');
  assert.deepEqual(frozenPrevious, frozenBefore, label + ': reference previous mutated');
  return [result, expected];
}
function batches(facts, mode) {
  if (mode === 'original' || mode === 'whole') return [facts];
  if (mode === 'single') return facts.length ? facts.map(f => [f]) : [[]];
  let seed = 0x51f15e, at = 0; const result = [];
  while (at < facts.length) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = 1 + seed % 11; result.push(facts.slice(at, at + n)); at += n;
  }
  return result.length ? result : [[]];
}
function compareStream(facts, options, mode, label, previous = null) {
  let a = structuredClone(previous), b = structuredClone(previous);
  for (const [i, batch] of batches(facts, mode).entries()) [a, b] = step(a, b, { ...options, facts: batch }, `${label}/${mode}/${i}`);
  return a;
}
test('frozen reducer and dependency hashes cannot drift with production optimization', () => {
  const manifest = JSON.parse(readFileSync(resolve(support, 'frozen-reducer/baseline.json'), 'utf8'));
  const hash = value => createHash('sha256').update(value).digest('hex');
  for (const [name, expected] of Object.entries(manifest.canonicalSourceSha256)) {
    let text = readFileSync(resolve(support, name === 'live-test-automation.mjs' ? 'live-test-reducer-reference.mjs' : 'frozen-reducer/' + name), 'utf8');
    if (name === 'live-test-automation.mjs') {
      for (const [original, rewritten] of Object.entries(manifest.rewrite)) {
        assert.equal(text.split("'" + rewritten + "'").length, 2, 'exactly one frozen import');
        text = text.replace("'" + rewritten + "'", "'" + original + "'");
      }
    }
    assert.equal(hash(text.replaceAll('\r\n', '\n')), expected, name);
  }
  assert.equal(manifest.canonicalSourceSha256['live-test-automation.mjs'], 'bbdbb903c40a66341173eb0f182be69259bd90d08590a63b405cce509df21ce9');
  assert.equal(manifest.canonicalSourceSha256['battletag.mjs'], '6b40663b0b5a53f0e7410187c3f29f23d013849ca554e958f3498104edfc22eb');
  assert.equal(manifest.canonicalSourceSha256['live-test-rankings.mjs'], 'de43e8f784c9cfa7f6f7e111f23d8de8aa804a05fe85dc9120eecc2937d1d754');
  assert.equal(manifest.repository, 'main');
  assert.equal(manifest.projectionVersion, 6);
  assert.equal(manifest.baseline, 'ea1b635c7ddb85f2b452d5816f6ecf373f7f2159');
  assert.deepEqual(Object.keys(manifest.canonicalSourceSha256).sort(), ['battletag.mjs', 'live-test-automation.mjs', 'live-test-rankings.mjs']);
  const corpus = JSON.parse(readFileSync(resolve(support, 'reducer-fixtures/manifest.json'), 'utf8'));
  assert.equal(corpus.baseline, manifest.baseline);
  assert.equal(corpus.repository, 'main');
  assert.equal(corpus.syntheticOnly, true);
  assert.equal(corpus.calls, calls.length); assert.ok(calls.length > 0);
  assert.equal(corpus.journals, journals.length); assert.ok(journals.length > 0);
  const counts = {};
  for (const call of calls) {
    assert.equal(call.baseline, baseline);
    assert.equal(call.testSourceSha256, sourceHashes[call.source]);
    assert.equal(call.callsiteLine, callsiteLines[call.source]);
    counts[call.source] = (counts[call.source] ?? 0) + 1;
  }
  assert.deepEqual(corpus.sourceCounts, counts);
  for (const [source, hash] of Object.entries(corpus.sourceSha256)) assert.equal(hash, sourceHashes[source]);
  for (const name of ['calls', 'journals']) assert.equal(hash(readFileSync(resolve(support, 'reducer-fixtures/' + name + '.json'))), corpus.dataSha256[name]);
  assert.equal(/(?:from\s*|import\s*)['"][^'"]*\/lib\//.test(readFileSync(resolve(support, 'live-test-reducer-reference.mjs'), 'utf8')), false);
});
for (const mode of ['original', 'single', 'random', 'whole']) test(`all captured repository journal fixtures: ${mode}`, () => {
  for (const [i, item] of journals.entries()) compareStream(item.facts, item.options, mode, `${item.origins[0].source}#${i}`, item.previous);
});
test('every captured original call preserves its exact previous and changing options', () => {
  // Capture includes no-fact alias changes, owner/options changes, duplicates, and restore histories.
  for (const [i, call] of calls.entries()) step(structuredClone(call.previous), structuredClone(call.previous), structuredClone(call.options), 'captured-call/' + i);
});
const fact = (sequence, kind, data, extra = {}) => ({ factId: `edge-${sequence}-${kind}`, kind,
  payload: { kind, sequence, sessionId: 'session', gameRound: 1, phase: 'recruit', data, ...extra } });
const opening = [fact(1, 'game_started', {}), fact(2, 'player_registered', { playerId: 1, account: { hi: '1', lo: '1' } }),
  fact(3, 'identity_observed', { account: { hi: '1', lo: '1' }, battleTag: 'Player1#1001' })];
test('late identity, lower semantic sequence, same sequence different ID, and changing empty-batch options', () => {
  const streams = [
    [...opening, fact(8, 'player_name_observed', { playerId: 3, name: 'Third#1003' }), fact(5, 'player_name_observed', { playerId: 2, name: 'Second#1002' })],
    [opening[0], opening[1], fact(5, 'combat_result', { localPlayerId: 1, opponentPlayerId: 2, result: 'win' }), opening[2]],
    [...opening, { ...fact(3, 'player_snapshot', { players: [] }), factId: 'conflicting-id' }],
  ];
  for (const [i, facts] of streams.entries()) for (const mode of ['original', 'single', 'random', 'whole']) compareStream(facts, opts, mode, 'edge/' + i);
  const outOfOrder = compareStream(streams[0], opts, 'single', 'semantic-sort-proof');
  assert.deepEqual(outOfOrder._journal.map(f => f.payload.sequence), [1, 2, 3, 5, 8]);
  let a = null, b = null;
  [a, b] = step(a, b, { ...opts, facts: opening }, 'options/open');
  for (const change of [{ ownerAccountName: 'Changed#9999' }, { owlBoundaryRound: 8 }, { gameSessionAliases: { alias: 'session' } },
    { captureId: 'other' }, { runId: 'other' }, { ownerPlayerId: 'other' }, { otherPlayerIds: [...opts.otherPlayerIds].reverse() }]) {
    step(structuredClone(a), structuredClone(b), { ...opts, ...change, facts: [] }, 'options/' + Object.keys(change)[0]);
  }
});
test('late opponent BattleTag upgrades pending battle and preserves original evidence', () => {
  const facts = [...opening, fact(4, 'player_snapshot', { boundary: 'initial', players: [
    { playerId: 1, name: 'Player1#1001', account: { hi: '1', lo: '1' }, health: 30 },
    { playerId: 2, name: 'Nickname', health: 30 }] }, { gameRound: 2, phase: 'combat' }),
  fact(5, 'round_changed', { turn: 4, round: 2, phase: 'combat' }, { gameRound: 2, phase: 'combat' }),
  fact(6, 'combat_result', { round: 2, localPlayerId: 1, opponentPlayerId: 2, outcome: 'loss', damageApplied: 3,
    healthLost: 0, armorLost: 3, lethal: false, quality: 'partial', issues: ['log_local_binding'],
    perspective: { source: 'unconfirmed' }, source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } }, { gameRound: 2, phase: 'combat' })];
  let a, b; [a, b] = step(null, null, { ...opts, facts }, 'late/pending');
  assert.equal(a.battles[2].status, 'pending'); assert.deepEqual(a.effects, []);
  [a, b] = step(a, b, { ...opts, facts: [fact(7, 'player_name_observed', { playerId: 2, name: 'Opponent#1002' })] }, 'late/resolved');
  assert.equal(a.battles[2].status, 'proven'); assert.equal(a.effects.length, 1);
  assert.equal(a.effects[0].evidenceFactId, 'edge-6-combat_result');
  const collision = compareStream([...opening, { ...fact(3, 'player_snapshot', { players: [] }), factId: 'other-id' }], opts, 'single', 'collision-proof');
  assert.ok(collision.issues.includes('event_sequence_conflict'));
});
