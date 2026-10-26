import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createWebsiteResolver } from '../../services/ingest/main.mjs';

test('website resolver forwards authenticated capture context and rejects unavailable authority', async t => {
  const requests = [];
  const website = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ url: req.url, auth: req.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    if (requests.length > 1) { res.writeHead(503); res.end(); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ state: 'in_room', roomId: 'test-room', contextRevision: 2 }));
  });
  website.listen(0, '127.0.0.1');
  await once(website, 'listening');
  t.after(() => new Promise(done => { website.close(done); website.closeAllConnections(); }));
  const resolver = createWebsiteResolver({ websiteUrl: `http://127.0.0.1:${website.address().port}`,
    internalToken: 'isolated-test-token' });
  const input = { captureId: 'test-capture', deviceAccount: 'test-account', context: { gameType: 'friendly' } };
  assert.deepEqual(await resolver(input), { state: 'in_room', roomId: 'test-room', contextRevision: 2 });
  assert.deepEqual(requests[0], { url: '/internal/ingest/v2/resolve-capture',
    auth: 'Bearer isolated-test-token', body: input });
  await assert.rejects(resolver(input), error => error.status === 503);
});
