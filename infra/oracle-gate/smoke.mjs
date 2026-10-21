#!/usr/bin/env node
// Disposable local validation only. Never addresses an existing Compose project.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const project = `zoo-oracle-smoke-${process.pid}-${randomBytes(3).toString('hex')}`;
const admin = randomBytes(32).toString('hex');
const listener = createServer();
await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const env = { ...process.env, ORACLE_CAP_ADMIN_KEY: admin, ORACLE_PUBLIC_ORIGIN: `http://127.0.0.1:${port}`, ORACLE_CAP_PORT: String(port) };
const composeArgs = ['compose', '-p', project, '-f', 'infra/oracle-gate/compose.yaml'];
const docker = async (...args) => (await run('docker', args, { cwd: root, env, timeout: 60_000, maxBuffer: 1024 * 1024 })).stdout.trim();
const compose = (...args) => docker(...composeArgs, ...args);
const origin = `http://127.0.0.1:${port}`;
async function request(route, options = {}) {
  return fetch(`${origin}${route}`, { ...options, signal: AbortSignal.timeout(5000) });
}
async function health(status) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try { if ((await request('/health')).status === status) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Readiness did not reach ${status}`);
}

try {
  await compose('up', '-d', '--wait', '--wait-timeout', '45');
  await health(200);
  assert.equal((await request('/health/live')).status, 200);
  const capId = await compose('ps', '-q', 'cap');
  const valkeyId = await compose('ps', '-q', 'valkey');
  const [cap] = JSON.parse(await docker('inspect', capId));
  const [valkey] = JSON.parse(await docker('inspect', valkeyId));
  assert.deepEqual(cap.NetworkSettings.Ports['3000/tcp'], [{ HostIp: '127.0.0.1', HostPort: String(port) }]);
  assert.equal(valkey.NetworkSettings.Ports['6379/tcp'], null);
  assert.equal(cap.HostConfig.Memory, 384 * 1024 * 1024);
  assert.equal(valkey.HostConfig.Memory, 320 * 1024 * 1024);
  assert.equal(cap.HostConfig.NanoCpus, 1_000_000_000);
  assert.equal(valkey.HostConfig.NanoCpus, 500_000_000);
  const settings = await compose('exec', '-T', 'valkey', 'valkey-cli', 'CONFIG', 'GET', 'appendonly', 'maxmemory', 'maxmemory-policy');
  assert.ok(settings.includes('noeviction') && settings.includes('201326592') && settings.includes('yes'));

  const loginResponse = await request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ admin_key: admin }) });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  const authorization = `Bearer ${Buffer.from(JSON.stringify({ token: login.session_token, hash: login.hashed_token })).toString('base64')}`;
  const keyResponse = await request('/server/keys', { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'disposable-oracle-smoke', instrumentation: true, protocol: 'hashwx', hashwxDifficulty: 50000 }) });
  assert.equal(keyResponse.status, 200);
  const key = await keyResponse.json();
  assert.ok(key.siteKey && key.secretKey);
  const challengeResponse = await request(`/${key.siteKey}/challenge`, { method: 'POST', headers: { 'x-oracle-client-ip': '192.0.2.1', 'user-agent': 'Mozilla/5.0 OracleDeploymentSmoke' } });
  assert.equal(challengeResponse.status, 200);
  const challenge = await challengeResponse.json();
  assert.equal(challenge.format, 2);
  assert.ok(challenge.challenges.some(({ protocol }) => protocol === 'hashwx'));
  assert.ok(challenge.challenges.some(({ protocol }) => protocol === 'instrumentation'));
  const invalid = await request(`/${key.siteKey}/siteverify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: key.secretKey, response: 'invalid-smoke-token' }) });
  assert.equal((await invalid.json()).success, false);
  assert.equal((await request('/assets/widget.js')).status, 404);

  await compose('exec', '-T', 'valkey', 'valkey-cli', 'SET', 'oracle-smoke-persist', 'survives');
  await compose('restart', 'valkey');
  await health(200);
  assert.equal(await compose('exec', '-T', 'valkey', 'valkey-cli', 'GET', 'oracle-smoke-persist'), 'survives');
  await compose('stop', 'valkey');
  await health(503);
  assert.equal((await request('/health/live')).status, 200);
  await compose('start', 'valkey');
  await health(200);
  console.log('PASS: pinned Cap/Valkey readiness, liveness, loopback/private ports, limits, instrumentation challenge, invalid-token rejection, persistence, dependency outage/recovery.');
} finally {
  // The random project was created above; its named volume contains only disposable fixtures.
  await compose('down', '--volumes', '--remove-orphans');
  console.log(`Removed disposable project ${project}.`);
}
