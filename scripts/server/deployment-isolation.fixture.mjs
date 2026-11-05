import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { webPath, logPath } from '#server/paths.mjs';
import { readDeployment } from './deployment.mjs';

const deployment = await readDeployment(), source = webPath('collector-pairing.css');
const original = await readFile(source), expected = await readFile(join(deployment.code, 'src/main/web/collector-pairing.css'));
if (!process.argv[2]) throw new Error('Provide the ignored authenticated session JSON path');
const { cookie } = JSON.parse(await readFile(process.argv[2], 'utf8'));
const changed = Buffer.concat([original, Buffer.from(`\n/* undeployed proof ${randomUUID()} */\n`)]);
const results = [];
try {
  await writeFile(source, changed);
  for (const origin of ['http://127.0.0.1:4175', 'https://test.pinkyudeer.asia']) {
    const response = await fetch(origin + '/collector-pairing.css', { signal: AbortSignal.timeout(15_000), headers: { 'cache-control': 'no-cache', cookie } });
    assert.equal(response.status, 200); assert.equal(Buffer.from(await response.arrayBuffer()).equals(expected), true, 'Served asset differs from deployment');
    results.push({ origin, sourceChanged: true, servesDeployment: true });
  }
} finally {
  assert.equal((await readFile(source)).equals(changed), true, 'Source changed concurrently; refusing to overwrite');
  await writeFile(source, original);
}
await mkdir(logPath('server-deploy'), { recursive: true });
await writeFile(logPath('server-deploy/source-isolation.json'), JSON.stringify({ passed: true, deployment: deployment.id, completedAt: new Date().toISOString(), results }, null, 2));
console.log(JSON.stringify({ passed: true, checks: 2, restoredSource: true, deployment: deployment.id }));
