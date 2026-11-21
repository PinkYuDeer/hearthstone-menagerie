import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Replaying a frozen baseline must not even load a planner or generation entry point.
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  if (/\/tournament\/demo(?:[-.]|\/)|\/replay\/(?:generate|coverage-plans)\.mjs$/.test(resolved.url))
    throw new Error(`Planner forbidden during frozen replay: ${resolved.url}`);
  return resolved;
} });
const { replaySample, commandRecorder, coverageOf } = await import('./harness.mjs');
const folder = new URL('./fixtures/', import.meta.url);
const files = (await readdir(folder)).filter(name => name.endsWith('.json')).sort();
const samples = await Promise.all(files.map(async name => JSON.parse(await readFile(new URL(name, folder), 'utf8'))));
for (const name of ['auto-22', 'auto-61', 'judge-4', 'judge-11', 'player-35'])
  assert.ok(samples.some(sample => sample.name === name), `Missing original demo seed/mode ${name}`);

// Every frozen sample is replayed by its own file (replay-<name>.test.mjs) so the samples run in parallel.
test('every frozen sample has its own replay test file', async () => {
  const own = (await readdir(new URL('./', import.meta.url))).filter(name => /^replay-.+.test.mjs$/.test(name));
  assert.deepEqual(own.sort(), files.map(name => `replay-${name.replace(/.json$/, '')}.test.mjs`).sort());
});

test('frozen expected scores are checked, not regenerated from the replay outcome', () => {
  const wrong = structuredClone(samples[0]);
  wrong.expected.games[0].results[0].finalScore += 1;
  assert.throws(() => replaySample(wrong), /every frozen per-game score item and trace/);
});

test('recorded entropy arguments and the command order are an enforced contract', () => {
  const wrong = structuredClone(samples[0]);
  const random = wrong.events.flatMap(event => event.entropy).find(row => row.kind === 'randomInt');
  random.args[0] += 1;
  assert.throws(() => replaySample(wrong), /Entropy at event/);
  const command = structuredClone(samples[0]);
  command.events[1].actor = 'actor-does-not-exist';
  assert.throws(() => replaySample(command));
});

test('sample actors are aliases and runtime tokens are never a fixture input', () => {
  const recorder = commandRecorder({ seed: 1 });
  const judge = recorder.engine.createSession({ name: 'Anonymous#1001', role: 'judge' });
  recorder.engine.createRoom(judge.token, { title: 'Alias contract', plannedRounds: 1 });
  recorder.finish();
  assert.ok(!JSON.stringify(recorder.events).includes(judge.token));
  for (const sample of samples) for (const event of sample.events) {
    assert.match(event.actor, /^actor-\d+$/);
    assert.ok(!/"(?:token|sessionToken|judgeSessionToken)"/.test(JSON.stringify(event.payload)));
    assert.ok(event.entropy.every(row => row.kind !== 'token' || Number.isSafeInteger(row.value)));
  }
});

test('coverage requires actual triggers for all 34 animals and every loaded interaction policy value', t => {
  const report = coverageOf(samples);
  assert.equal(report.animals.length, 34);
  assert.deepEqual(report.missingAnimals, []);
  assert.deepEqual(report.missingPolicies, []);
  assert.equal(report.policies.length, 12, 'Twelve values have actual loaded animal providers');
  for (const sample of samples) for (const row of sample.evidence) assert.notEqual(row.effect.kind, 'note');
  const triggers = samples.flatMap(sample => sample.triggers);
  for (const kind of ['effect', 'immunity', 'armor', 'reflection', 'placementBlast'])
    assert.ok(triggers.some(row => row.kind === kind), `Missing executed interaction evidence ${kind}`);
  assert.ok(triggers.some(row => row.source.selectedAnimalKey === 'parrot'
    && row.source.origin === 'copy' && row.source.grantUseId), 'Parrot must cause an actual copied downstream effect');
  assert.ok(triggers.some(row => row.source.selectedAnimalKey === 'chameleon'
    && row.source.animalKey !== 'chameleon'), 'A confirmed form must cause an actual downstream effect');
  assert.ok(!report.policies.includes('symbiosis.forbidden'), 'No real loaded animal supplies this reserved value');
  t.diagnostic(JSON.stringify({ samples: samples.length, games: samples.length * 3, animals: report.animals,
    policies: report.policies, proof: Object.fromEntries(Object.entries(report.proof)
      .map(([key, { sample, game, command, kind }]) => [key, { sample, game, command, kind }])) }));
});
