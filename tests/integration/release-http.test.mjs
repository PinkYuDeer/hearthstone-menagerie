import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createServer as createPortProbe } from 'node:net';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { createServer } from '../../server.mjs';
import { publishRelease, rollbackRelease } from '../../tools/release/pipeline.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

async function fixture(t) {
  const work = process.platform === 'win32' ? workPath('tests') : tmpdir();
  await mkdir(work, { recursive: true });
  const directory = await mkdtemp(join(work, 'release-http-'));
  const dist = join(directory, 'dist'), releaseRoot = join(directory, 'release');
  await mkdir(join(dist, 'js'), { recursive: true });
  await cp(new URL('../../dist/js/roles.js', import.meta.url), join(dist, 'js/roles.js'));
  await mkdir(join(dist, 'data'), { recursive: true });
  await cp(new URL('../../dist/data/animal-history.json', import.meta.url), join(dist, 'data/animal-history.json'));
  await writeFile(join(dist, 'js/app.js'), `window.testVersion = 1;${'// hello\n'.repeat(180)}`);
  await writeFile(join(dist, 'js/oracle-cap-runner.js'), '// protected runner\n'.repeat(120));
  await writeFile(join(dist, 'oracle-cap-runner.html'), '<p>protected runner</p>\n'.repeat(120));
  for (const name of ['index', 'tournament', 'profile', 'auth']) await writeFile(join(dist, name + '.html'), `<h1>${name} A</h1><script src="js/app.js"></script>`);
  const publish = id => publishRelease({ repo: directory, releaseRoot, id, runSmoke: () => {} });
  const first = await publish('first');
  // Zero explicitly disables preview; allocate a nonzero fixture-only port.
  const probe = createPortProbe();
  probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const previewPort = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), staticDirectory: dist, releaseRoot, previewPort, mengConfig: null });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const preview = `http://127.0.0.1:${server.previewServer.address().port}`;
  const user = await server.accounts.register({ name: '发布验收#1234', password: 'Release-Test!2026', inviteCode: server.accounts.pendingBootstrapInvite().code });
  const headers = { cookie: `zoo_account=${user.token}` };
  t.after(async () => { server.closeAllConnections(); server.previewServer.closeAllConnections(); await new Promise(done => server.close(done)); await rm(directory, { recursive: true, force: true }); });
  return { server, directory, dist, releaseRoot, publish, first, origin, preview, headers, user };
}

function raw(url, headers = {}, method = 'GET') {
  return new Promise((accept, reject) => {
    const req = httpRequest(url, { headers, method }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => accept({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks) }));
    }); req.on('error', reject); req.end();
  });
}

test('publication changes HTML without restart, keeps old hashes, and preview shares accounts but reads dist', async t => {
  const h = await fixture(t);
  const read = path => fetch(h.origin + path, { headers: h.headers }).then(response => response.text());
  assert.match(await read('/'), /index A/);
  await writeFile(join(h.dist, 'index.html'), '<h1>index B</h1><script src="js/app.js"></script>');
  await writeFile(join(h.dist, 'js/app.js'), 'window.testVersion = 2;');
  const preview = await raw(h.preview + '/', { ...h.headers, 'accept-encoding': 'br, gzip' });
  assert.match(preview.bytes.toString(), /index B/);
  assert.equal(preview.headers['cache-control'], 'no-store'); assert.equal(preview.headers['content-encoding'], undefined);
  assert.match(await read('/'), /index A/);
  await h.publish('second'); assert.match(await read('/'), /index B/);
  await writeFile(join(h.dist, 'index.html'), '<h1>index C</h1>'); await h.publish('third');
  const old = await raw(h.origin + '/' + h.first.assets['js/app.js'].path, h.headers);
  assert.equal(old.status, 200); assert.match(old.headers['cache-control'], /immutable/); assert.match(old.bytes.toString(), /testVersion = 1/);
  await rollbackRelease({ releaseRoot: h.releaseRoot }); assert.match(await read('/'), /index B/);
});

test('HTML and generated roles revalidate, 304 visits still count, and encoded variants honor q=0', async t => {
  const h = await fixture(t); let visits = 0;
  const record = h.server.accounts.recordPageVisit.bind(h.server.accounts);
  h.server.accounts.recordPageVisit = (...args) => { visits++; return record(...args); };
  const first = await raw(h.origin + '/', h.headers);
  assert.match(first.headers['cache-control'], /no-cache/); assert.ok(first.headers.etag);
  const warm = await raw(h.origin + '/', { ...h.headers, 'if-none-match': first.headers.etag });
  assert.equal(warm.status, 304); assert.equal(warm.bytes.length, 0); assert.equal(visits, 2);
  const hashed = h.origin + '/' + h.first.assets['js/app.js'].path;
  const br = await raw(hashed, { ...h.headers, 'accept-encoding': 'br, gzip;q=0.8' });
  assert.equal(br.headers['content-encoding'], 'br'); assert.match(br.headers.vary, /Accept-Encoding/);
  assert.match(brotliDecompressSync(br.bytes).toString(), /testVersion = 1/);
  const gzip = await raw(hashed, { ...h.headers, 'accept-encoding': 'br;q=0, gzip;q=1' });
  assert.equal(gzip.headers['content-encoding'], 'gzip'); assert.deepEqual(gunzipSync(gzip.bytes), brotliDecompressSync(br.bytes));
  const head = await raw(hashed, { ...h.headers, 'accept-encoding': 'br' }, 'HEAD');
  assert.equal(head.bytes.length, 0); assert.equal(head.headers['content-length'], br.headers['content-length']);
  const roles = await raw(h.origin + '/js/roles.js', { ...h.headers, 'accept-encoding': 'br' });
  assert.equal(roles.headers['content-encoding'], 'br'); assert.ok(roles.headers.etag);
  assert.equal((await raw(h.origin + '/js/roles.js', { ...h.headers, 'accept-encoding': 'br', 'if-none-match': roles.headers.etag })).status, 304);
  assert.equal((await raw(hashed, { ...h.headers, 'accept-encoding': 'br;q=0,gzip;q=0' })).headers['content-encoding'], undefined);
});

test('JSON compression retains no-store and preview never compresses', async t => {
  const h = await fixture(t);
  const result = await raw(h.origin + '/api/auth/me', { ...h.headers, 'accept-encoding': 'gzip' });
  assert.equal(result.headers['content-encoding'], 'gzip'); assert.match(result.headers['cache-control'], /no-store/);
  assert.equal(JSON.parse(gunzipSync(result.bytes)).account.id, h.user.account.id);
  const preview = await raw(h.preview + '/api/auth/me', { ...h.headers, 'accept-encoding': 'gzip' });
  assert.equal(preview.headers['content-encoding'], undefined);
  assert.equal(JSON.parse(preview.bytes).account.id, h.user.account.id);
});

test('compressed sidecars cannot be fetched as URLs around dedicated asset authorization', async t => {
  const h = await fixture(t);
  for (const file of ['/js/oracle-cap-runner.js.br', '/js/oracle-cap-runner.js.gz', '/oracle-cap-runner.html.br']) {
    for (const method of ['GET', 'HEAD']) assert.equal((await raw(h.origin + file, h.headers, method)).status, 404, file);
  }
});
