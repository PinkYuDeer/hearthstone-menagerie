import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { reduceLiveTestFacts as actual } from '../../lib/live-test-automation.mjs';
import { reduceLiveTestFacts as reference } from '../support/live-test-reducer-reference.mjs';
import { workRoot, confined, noLinks } from '../support/reducer-capture-safety.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const support = fileURLToPath(new URL('../support/', import.meta.url));
const journals = JSON.parse(readFileSync(resolve(support, 'reducer-fixtures/journals.json'), 'utf8'));
const calls = JSON.parse(readFileSync(resolve(support, 'reducer-fixtures/calls.json'), 'utf8'));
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
  const result = actual(previous, options), expected = reference(frozenPrevious, options);
  assert.deepEqual(result, expected, label);
  assert.deepEqual(previous, before, label + ': production previous mutated');
  assert.deepEqual(frozenPrevious, frozenBefore, label + ': reference previous mutated');
  return [result, expected];
}
function batches(facts, mode) {
  if (mode === 'original' || mode === 'whole') return [facts];
  if (mode === 'single') return facts.map(f => [f]);
  let seed = 0x51f15e, at = 0; const result = [];
  while (at < facts.length) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = 1 + seed % 11; result.push(facts.slice(at, at + n)); at += n;
  }
  return result.length ? result : [[]];
}
function compareStream(facts, options, mode, label) {
  let a = null, b = null;
  for (const [i, batch] of batches(facts, mode).entries()) [a, b] = step(a, b, { ...options, facts: batch }, `${label}/${mode}/${i}`);
  return a;
}
test('frozen reducer and dependency hashes cannot drift with production optimization', () => {
  const manifest = JSON.parse(readFileSync(resolve(support, 'frozen-reducer/baseline.json'), 'utf8'));
  const hash = value => createHash('sha256').update(value).digest('hex');
  for (const [name, expected] of Object.entries(manifest.canonicalSourceSha256)) {
    let text = readFileSync(resolve(support, name === 'live-test-automation.mjs' ? 'live-test-reducer-reference.mjs' : 'frozen-reducer/' + name), 'utf8');
    if (name === 'live-test-automation.mjs') text = text.replaceAll('./frozen-reducer/', './');
    assert.equal(hash(text.replaceAll('\r\n', '\n')), expected, name);
  }
  assert.equal(/(?:from\s*|import\s*)['"][^'"]*\/lib\//.test(readFileSync(resolve(support, 'live-test-reducer-reference.mjs'), 'utf8')), false);
});
for (const mode of ['original', 'single', 'random', 'whole']) test(`all captured repository journal fixtures: ${mode}`, () => {
  for (const [i, item] of journals.entries()) compareStream(item.facts, opts, mode, `${item.source}#${i}`);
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
test('optional external collector samples (never part of CI)', { skip: !process.env.REDUCER_PARITY_SAMPLES }, () => {
  const work = workRoot();
  const base = realpathSync(noLinks(resolve(work, 'samples/battle-collector')));
  confined(work, base);
  const selected = realpathSync(resolve(process.env.REDUCER_PARITY_SAMPLES));
  const rel = relative(base, selected);
  assert.equal(rel === '..' || rel.startsWith('..' + sep) || resolve(selected) === resolve(root), false, 'samples must stay under work-root samples/battle-collector');
  const visited = new Set();
  const walk = path => {
    const real = realpathSync(path), inside = relative(base, real);
    assert.equal(inside === '..' || inside.startsWith('..' + sep) || /^[A-Za-z]:/.test(inside), false, 'nested sample path escapes base');
    if (visited.has(real)) return []; visited.add(real);
    return statSync(real).isDirectory() ? readdirSync(real).flatMap(name => walk(resolve(real, name))) : /\.json$/.test(real) ? [real] : [];
  };
  let count = 0;
  for (const path of walk(selected)) {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    const sources = value.sources ? Object.values(value.sources) : [value];
    for (const source of sources) if (Array.isArray(source.journal)) {
      for (const field of ['captureId', 'runId', 'ownerAccountName']) assert.equal(typeof source[field], 'string', 'sample metadata missing: ' + field);
      const owner = source.playerId ?? source.ownerPlayerId;
      assert.equal(typeof owner, 'string', 'sample owner identifier missing');
      const sampleOptions = { ...opts, captureId: source.captureId ?? opts.captureId, runId: source.runId ?? opts.runId,
        ownerPlayerId: owner, ownerAccountName: source.ownerAccountName ?? opts.ownerAccountName,
        ...(source.gameSessionAliases ? { gameSessionAliases: source.gameSessionAliases } : {}),
        ...(source.owlBoundaryRound != null ? { owlBoundaryRound: source.owlBoundaryRound } : {}),
        otherPlayerIds: Array.from({ length: 7 }, (_, i) => `external-unbound-${i}`).filter(id => id !== owner) };
      let whole;
      for (const mode of ['original', 'single', 'random', 'whole']) {
        const output = compareStream(source.journal, sampleOptions, mode, 'external/' + count);
        if (mode === 'whole') whole = output;
      }
      if (source.replay?.identityStatus === 'verified') assert.equal(whole.identity.status, 'verified', 'sample expected verified identity path');
      count++;
    }
  }
  assert.ok(count > 0, 'no journal samples found');
});
