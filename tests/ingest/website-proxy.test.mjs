import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';

test('website forwards ingest-v2 streaming requests without buffering', async t => {
  const upstream = httpServer((request, response) => {
    let bytes = 0; request.on('data', chunk => { bytes += chunk.length; });
    request.on('end', () => { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ method: request.method, bytes, codec: request.headers['x-ingest-codec'] })); });
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const directory = await mkdtemp(join(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work', 'proxy-test-'));
  const server = await createServer({ authEnabled: false, mengConfig: null, dataFile: join(directory, 'rooms.json'),
    ingestOrigin: `http://127.0.0.1:${upstream.address().port}` });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(done => server.close(done)); upstream.closeAllConnections(); await new Promise(done => upstream.close(done)); await rm(directory, { recursive: true, force: true }); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/ingest/v2/captures/c/frames`, { method: 'POST', headers: { 'x-ingest-codec': 'json', 'content-type': 'application/json' }, body: JSON.stringify({ a: 1 }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { method: 'POST', bytes: 7, codec: 'json' });
});

