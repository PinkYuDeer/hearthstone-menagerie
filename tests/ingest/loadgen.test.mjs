import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../../tools/formal-beta/config.mjs';

test('loadgen drives independent workers and records upload metrics', async t => {
  const root = await mkdtemp(join(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work', 'loadgen-test-'));
  const output = join(root, 'report.json');
  t.after(() => rm(root, { recursive: true, force: true }));
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['tools/ingest/loadgen.mjs', '--rooms', '2', '--sources', '2', '--viewers', '1', '--events', '3', '--workers', '2', '--out', output], { cwd: ROOT, windowsHide: true });
    let stderr = ''; child.stderr.on('data', value => { stderr += value; });
    child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(stderr || `loadgen exited ${code}`)));
  });
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.metrics.rooms, 2);
  assert.equal(report.metrics.uploadedEvents, 12);
  assert.equal(report.metrics.failures, 0);
  assert.equal(report.metrics.requests > 0, true);
  assert.equal(report.metrics.latencyP99Ms >= report.metrics.latencyP50Ms, true);
});
