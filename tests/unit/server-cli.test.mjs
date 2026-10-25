import test from 'node:test';
import assert from 'node:assert/strict';
import { argumentsFromCLI, createServer } from '../../server.mjs';
import { readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { workPath } from '../../tools/maintenance/work-root.mjs';

test('formal CLI enables refresh coins and retains an explicit rollback switch', () => {
  assert.equal(argumentsFromCLI([]).refreshCoinsEnabled, true);
  assert.equal(argumentsFromCLI(['--refresh-coins', 'off']).refreshCoinsEnabled, false);
  assert.equal(argumentsFromCLI(['--refresh-coins=on']).refreshCoinsEnabled, true);
  assert.equal(argumentsFromCLI(['--persistence', 'legacy']).refreshCoinsEnabled, false);
  assert.equal(argumentsFromCLI(['--refresh-coins', 'on', '--persistence', 'legacy']).refreshCoinsEnabled, true);
  assert.equal(argumentsFromCLI(['--persistence', 'legacy', '--refresh-coins', 'off']).refreshCoinsEnabled, false);
  assert.deepEqual(argumentsFromCLI(['--port', '4217', '--host', '127.0.0.1', '--refresh-coins=off']),
    { port: 4217, host: '127.0.0.1', refreshCoinsEnabled: false });
  assert.throws(() => argumentsFromCLI(['--refresh-coins', 'false']), /刷新币开关须为 on 或 off/);
  assert.throws(() => argumentsFromCLI(['--refresh-coins']), /参数缺少值/);
});

test('preview CLI accepts explicit zero and nonzero ports while preserving omission', () => {
  assert.equal(argumentsFromCLI([]).previewPort, undefined);
  assert.equal(argumentsFromCLI(['--preview-port', '0']).previewPort, 0);
  assert.equal(argumentsFromCLI(['--preview-port=0']).previewPort, 0);
  assert.equal(argumentsFromCLI(['--preview-port', '43219']).previewPort, 43219);
  for (const value of ['-1', '65536', '0.5', 'invalid'])
    assert.throws(() => argumentsFromCLI(['--preview-port', value]), /预览端口须为 0–65535 的整数/);
});

test('the actual CLI entry retains default 4177 and forwards explicit zero without binding production ports', async () => {
  const source = await readFile(new URL('../../server.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))');
  assert.ok(start >= 0, 'the executable CLI entry exists');
  const entry = source.slice(start).replaceAll('import.meta.url', 'moduleUrl');
  for (const [args, expected] of [[[], 4177], [['--preview-port', '0'], 0], [['--preview-port', '43219'], 43219]]) {
    const calls = [], errors = [];
    const fakeServer = { on() {}, listen(port, host, callback) { calls.push({ port, host }); callback(); } };
    await runInNewContext('(async () => {' + entry + '})()', {
      moduleUrl: 'fixture:server', resolve: value => value, fileURLToPath: () => 'server.mjs',
      process: { argv: ['node', 'server.mjs', ...args], once() {}, on() {} }, argumentsFromCLI,
      async createServer(options) { calls.push({ options }); return fakeServer; },
      console: { log() {}, error(message) { errors.push(message); } },
    });
    assert.deepEqual(errors, []);
    assert.equal(calls[0].options.previewPort, expected);
    assert.equal(calls[1].port, 4173);
  }
});

test('explicit preview zero disables the real listener instead of allocating an ephemeral port', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'preview-disabled-'));
  let server;
  t.after(async () => {
    if (server) await new Promise(done => server.close(done));
    await rm(directory, { recursive: true, force: true });
  });
  server = await createServer({ dataFile: join(directory, 'rooms.json'), previewPort: 0,
    mengConfig: null, managementLoginFile: null });
  assert.equal(server.previewServer, undefined);
});
