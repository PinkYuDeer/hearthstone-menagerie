import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { classify, createResolver, guardFiles, importClosure, importSpecifiers, listTestFiles, parseTap, repositoryRoot, runFiles,
  summarize } from '#scripts/dev/test-timing.mjs';
import { roomScores } from '#scripts/dev/test-score-hook.mjs';
import { buildRoom } from '#test/server/support/room-builder.mjs';

async function scratch(t) {
  const root = join(temporaryRoot, 'tmp', 'test-timing-tool');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(async () => {
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

test('test timing: layers come from the static import graph, guards from key-behaviours, counts from TAP', async t => {
  assert.deepEqual(importSpecifiers(`import a from './a.mjs';\nimport { b } from '#server/b.mjs';\nexport { c } from "../c.mjs";\nimport './side.mjs';\nconst d = await import('#test/d.mjs');\nimport test from 'node:test';`).sort(),
    ['#server/b.mjs', '#test/d.mjs', '../c.mjs', './a.mjs', './side.mjs', 'node:test']);
  const directory = await scratch(t);
  await writeFile(join(directory, 'package.json'), JSON.stringify({ imports: { '#pkg/*': './pkg/*' } }));
  await mkdir(join(directory, 'pkg'));
  await writeFile(join(directory, 'entry.test.mjs'), "import test from 'node:test';\nimport { x } from '#pkg/x.mjs';\n");
  await writeFile(join(directory, 'pkg', 'x.mjs'), "export { y as x } from './y.mjs';\n");
  await writeFile(join(directory, 'pkg', 'y.mjs'), 'export const y = 1;\n');
  await writeFile(join(directory, 'pkg', 'unused.mjs'), 'export const z = 1;\n');
  assert.deepEqual([...importClosure(join(directory, 'entry.test.mjs'), createResolver(directory))].map(file => file.slice(directory.length + 1).split(sep).join('/')).sort(),
    ['entry.test.mjs', 'pkg/x.mjs', 'pkg/y.mjs']);

  const at = path => join(repositoryRoot, 'src/test', path);
  assert.equal(classify(at('server/engine/rules/kernel/derive.test.mjs')), 'rules');
  assert.equal(classify(at('server/engine/rules/ingest-damage.test.mjs'), { reachesRoom: true }), 'rules-via-room');
  assert.equal(classify(at('server/engine/room/ingest.test.mjs'), { reachesRoom: true }), 'room');
  assert.equal(classify(at('server/animal-sources-2.test.mjs')), 'animal-sources');
  assert.equal(classify(at('server/demo-views.test.mjs')), 'demo');
  assert.equal(classify(at('server/room-options-guards.test.mjs'), { guard: true }), 'guard');
  const guards = guardFiles(listTestFiles()).map(file => file.split(/[\\/]/).pop());
  for (const name of ['room-contracts.test.mjs', 'room-options-guards.test.mjs', 'ingest-capability-guards.test.mjs', 'notification-guards.test.mjs'])
    assert.ok(guards.includes(name), name);

  assert.deepEqual(parseTap('ok 1 - a\n# tests 3\n# suites 0\n# pass 2\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n'),
    { tests: 3, pass: 2, fail: 1, skipped: 0, todo: 0, cancelled: 0 });
  const rows = [{ layer: 'room', tests: 2, pass: 2, fail: 0, skipped: 0, ms: 30 }, { layer: 'rules', tests: 5, pass: 4, fail: 1, skipped: 0, ms: 10 },
    { layer: 'room', tests: 1, pass: 1, fail: 0, skipped: 0, ms: 5 }];
  assert.deepEqual(summarize(rows), { total: { tests: 8, pass: 7, fail: 1, skipped: 0, ms: 45 },
    layers: { room: { files: 2, tests: 3, ms: 35 }, rules: { files: 1, tests: 5, ms: 10 } } });
});

test('test timing: every file runs in its own process; a failing file is reported with its exit code and counts', async t => {
  const directory = await scratch(t);
  await writeFile(join(directory, 'pass.test.mjs'), "import test from 'node:test';\ntest('one', () => {});\ntest('two', () => {});\n");
  await writeFile(join(directory, 'fail.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert';\ntest('bad', () => assert.fail('x'));\n");
  const rows = await runFiles([join(directory, 'pass.test.mjs'), join(directory, 'fail.test.mjs')], { concurrency: 2, cwd: directory });
  assert.deepEqual(rows.map(({ file, tests, pass, fail, code }) => ({ file: file.split(sep).pop(), tests, pass, fail, failed: code !== 0 })), [
    { file: 'fail.test.mjs', tests: 1, pass: 0, fail: 1, failed: true },
    { file: 'pass.test.mjs', tests: 2, pass: 2, fail: 0, failed: false }]);
  assert.ok(rows.every(row => Number.isSafeInteger(row.ms) && row.ms >= 0));
});

test('test score record: generated player ids become seats, god and unknown ids keep first-appearance names, rows sort by player', () => {
  const room = buildRoom({ phase: 'settlement', game: 2, players: [{ id: 'p-9f', seat: 2 }, { id: 'p-1a', seat: 1 }],
    formerPlayers: [{ id: 'p-old', seat: 3 }],
    games: [{ results: [{ playerId: 'p-9f', rank: 1, finalScore: 9, note: 'ignored', trace: [] }, { playerId: 'p-1a', rank: 2, finalScore: 7 }],
      godResult: { playerId: 'god-x', rank: 8, finalScore: 1 } }],
    live: { skillResults: [{ playerId: 'p-old', finalScore: 3 }, { playerId: 'stranger', finalScore: 0 }] }, extra: { totals: { 'p-1a': 7, 'p-9f': 9 } } });
  assert.deepEqual(roomScores(room), { phase: 'settlement', roundNumber: 2,
    rounds: [{ results: [{ player: 'seat1', rank: 2, finalScore: 7 }, { player: 'seat2', rank: 1, finalScore: 9 }], god: { player: 'god1', rank: 8, finalScore: 1 } }],
    current: [{ player: 'other2', finalScore: 0 }, { player: 'seat3', finalScore: 3 }], totals: { seat1: 7, seat2: 9 } });
});
