import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerArguments } from '../../tools/formal-beta/restart-live.mjs';

// The beta repository's 启动赛事 starts the beta site (website 4175 + ingest
// 4182) through tools/formal-beta/restart-live.mjs. The main site's own
// launcher (plain server on 4173) lives in the main repository.
const root = fileURLToPath(new URL('../../', import.meta.url));
const windowsOnly = { skip: process.platform !== 'win32', timeout: 60_000 };
const decode = bytes => { try { return new TextDecoder('utf8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('gb18030').decode(bytes); } };

test('the cmd entry forwards to the beta restart with authentication and the live data directory', windowsOnly, () => {
  // cmd.exe's explicit outer quotes keep the Unicode path with its spaces intact.
  const command = `""${join(root, '启动赛事.cmd')}" -CheckOnly"`;
  const environment = { ...process.env, Path: `${dirname(process.execPath)};${process.env.Path ?? process.env.PATH ?? ''}` };
  const result = spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', command], { cwd: root, env: environment,
    windowsHide: true, windowsVerbatimArguments: true, timeout: 30_000 });
  const output = decode(Buffer.concat([result.stdout, result.stderr]));
  assert.equal(result.status, 0, output);
  assert.match(output, /restart-live\.mjs -- --auth-enabled --data-directory data\/formal-beta-v2\/live-20261027/);
  assert.doesNotMatch(output, /server\.mjs|4173/, 'the beta entry never starts the main-site server');
});

test('the launcher keeps the Node 26+ runtime check and states its beta ports', windowsOnly, async () => {
  const script = await readFile(join(root, '启动赛事.ps1'), 'utf8');
  assert.match(script, /4175/); assert.match(script, /4182/); assert.match(script, /restart-live\.mjs/);
  assert.doesNotThrow(() => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    join(root, '启动赛事.ps1'), '-CheckRuntime'], { windowsHide: true, stdio: 'pipe', timeout: 20_000 }));
});

test('restart-live only recognises this repository\'s run-v2 and keeps its arguments', () => {
  assert.deepEqual(runnerArguments('"C:\\Program Files\\nodejs\\node.exe" C:\\repo\\tools\\formal-beta\\run-v2.mjs --auth-enabled --data-directory data/formal-beta-v2/live-20261027'),
    ['--auth-enabled', '--data-directory', 'data/formal-beta-v2/live-20261027']);
  assert.deepEqual(runnerArguments('node "C:\\a b\\tools\\formal-beta\\run-v2.mjs" --data-directory "data/with space"'),
    ['--data-directory', 'data/with space']);
  assert.equal(runnerArguments('node server.mjs --port 4173 --host 0.0.0.0'), null);
  assert.equal(runnerArguments('C:\\other\\app.exe'), null);
});
