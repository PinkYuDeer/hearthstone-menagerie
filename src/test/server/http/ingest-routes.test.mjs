import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createIngestHttp } from '#server/http/routes/ingest.mjs';
import { json, readBodyJson } from '#server/http/request-http.mjs';

async function serve(t, ingest) {
  const routes = createIngestHttp({ ingest, json, readBodyJson });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (!await routes.website(request, response, url) && !await routes.companion(request, response)) {
      response.writeHead(404); response.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(done => server.close(done)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('采集网站路由：状态去掉内部战网 ID，归档开关只收布尔值，未配置采集模块时 503', async t => {
  const archives = [];
  const ingest = {
    handle: async () => false,
    roomStatus: roomId => ({ roomId, sources: [{ sourceId: 's1', available: true, observedTags: ['A#1'] }] }),
    setRoomArchive: (roomId, enabled) => { archives.push([roomId, enabled]); return { enabled }; },
  };
  const base = await serve(t, ingest), bare = await serve(t, null);
  const status = await fetch(`${base}/api/ingest/v2/status?roomId=R1`);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { roomId: 'R1', sources: [{ sourceId: 's1', available: true }] });
  assert.equal((await fetch(`${base}/api/ingest/v2/status?roomId=../x`)).status, 400);
  const post = (origin, body) => fetch(`${origin}/api/ingest/v2/archive`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post(base, { roomId: 'R1', enabled: 'yes' })).status, 400);
  assert.deepEqual(await (await post(base, { roomId: 'R1', enabled: true })).json(), { enabled: true });
  assert.deepEqual(archives, [['R1', true]]);
  assert.equal((await fetch(`${bare}/api/ingest/v2/status?roomId=R1`)).status, 503);
  assert.equal((await post(bare, { roomId: 'R1', enabled: true })).status, 503);
  assert.equal((await fetch(`${bare}/ingest/v2/health`)).status, 404);
});
