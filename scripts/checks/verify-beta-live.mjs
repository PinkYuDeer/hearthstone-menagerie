import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { dirname, resolve } from 'node:path';
import { verifyCompanionUpdateEnvelope } from '#server/engine/companion-updates.mjs';
import { dataPath, runPath, logPath } from '#server/paths.mjs';

const deployment = JSON.parse(await readFile(runPath('companion/app/deployment.json'), 'utf8'));
const db = new DatabaseSync(dataPath('live/website.sqlite'), { readOnly: true });
let roomId; try { roomId = db.prepare('SELECT id FROM rooms ORDER BY id LIMIT 1').get()?.id; } finally { db.close(); }
if (!roomId) throw new Error('Existing room required for anonymous SSE boundary probe');
const results = [];
for (const origin of ['http://127.0.0.1:4175', 'https://test.pinkyudeer.asia']) {
  const checks = [['/', 200], ['/auth', 200], ['/arena', 303], ['/api/auth/me', 200], ['/api/info', 401], ['/api/rooms', 401],
    [`/api/rooms/${roomId}/events`, 401], ['/companion/v1/updates/windows-x64/stable', 200]];
  for (const [path, status] of checks) {
    const response = await fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { 'x-zoo-update-capabilities': 'optional-runtime-v1' } });
    if (response.status !== status) throw new Error(`${origin} ${path} returned ${response.status}, expected ${status}`);
    const entry = { origin, path: path.includes(roomId) ? '/api/rooms/<existing>/events' : path, status };
    if (path === '/') {
      if (!(await response.text()).includes('id="auth-form"')) throw new Error('Anonymous homepage must present the login form');
    } else if (path === '/api/auth/me') {
      const body = await response.json(); if (body.enabled !== true || body.account !== null) throw new Error('Anonymous authentication boundary invalid');
      entry.authenticationEnabled = true;
    } else if (path.includes('/updates/')) {
      const payload = verifyCompanionUpdateEnvelope(await response.json(), deployment.updatePublicKey);
      entry.signedManifest = true; entry.version = payload.version;
    } else await response.body?.cancel();
    results.push(entry);
  }
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ name: 'layoutprobe#00001', password: 'invalid-layout-probe-only' }) });
  if (login.status !== 401) throw new Error(`Invalid website login returned ${login.status}`);
  await login.body?.cancel(); results.push({ origin, path: '/api/auth/login', status: 401 });
}
for (const origin of ['http://127.0.0.1:4175', 'https://test.pinkyudeer.asia']) {
  const health = await fetch(origin + '/ingest/v2/health', { signal: AbortSignal.timeout(15_000) });
  if (health.status !== 200 || (await health.json()).ready !== true) throw new Error('Ingest readiness failed');
  results.push({ origin, path: '/ingest/v2/health', status: 200 });
  const session = await fetch(origin + '/ingest/v2/sessions', { method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: 'invalid-layout-probe-device-token' }) });
  if (session.status !== 401) throw new Error(`Invalid companion credential returned ${session.status}`);
  await session.body?.cancel(); results.push({ origin, path: '/ingest/v2/sessions', status: 401 });
}
const report = { passed: true, completedAt: new Date().toISOString(), results,
  scope: 'Local/public transport, anonymous boundaries and signed feed; actual login, four views and match require separate acceptance.' };
const output = resolve(process.argv[2] ?? logPath('beta-live-probe.json')); await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, checks: results.length, signedFeed: 'verified', evidence: output }));
