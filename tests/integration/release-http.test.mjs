import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createServer as createPortReservation } from 'node:net';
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
  await writeFile(join(dist, 'js/app.js'), `window.testVersion = 1;${'// hello\n'.repeat(180)}`);
  await writeFile(join(dist, 'js/oracle-cap-runner.js'), '// protected runner\n'.repeat(120));
  await writeFile(join(dist, 'oracle-cap-runner.html'), '<p>protected runner</p>\n'.repeat(120));
  for (const name of ['index', 'tournament', 'profile', 'auth']) await writeFile(join(dist, name + '.html'), `<h1>${name} A</h1><script src="js/app.js"></script>`);
  const publish = id => publishRelease({ repo: directory, releaseRoot, id, runSmoke: () => {} });
  const first = await publish('first');
  // Reserve an OS-assigned nonzero candidate, then release it for the real
  // preview listener. There is a small bind race; a collision fails explicitly
  // rather than falling back to a production port or changing 0's disable meaning.
  const reservation = createPortReservation();
  reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
  const previewPort = reservation.address().port;
  await new Promise((done, reject) => reservation.close(error => error ? reject(error) : done()));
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

test('HTML and generated roles revalidate and encoded variants honor q=0', async t => {
  const h = await fixture(t);
  const first = await raw(h.origin + '/', h.headers);
  assert.match(first.headers['cache-control'], /no-cache/); assert.ok(first.headers.etag);
  const warm = await raw(h.origin + '/', { ...h.headers, 'if-none-match': first.headers.etag });
  assert.equal(warm.status, 304); assert.equal(warm.bytes.length, 0);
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

test('the beta site serves dist in place: edits are live on the next request even with a published release', async t => {
  const h = await fixture(t);
  const beta = await createServer({ dataFile: join(h.directory, 'beta-rooms.json'), staticDirectory: h.dist,
    releaseRoot: h.releaseRoot, pagesFromDist: true, mengConfig: null });
  beta.listen(0, '127.0.0.1'); await once(beta, 'listening');
  try {
  const user = await beta.accounts.register({ name: '内测页面#1234', password: 'Release-Test!2026', inviteCode: beta.accounts.pendingBootstrapInvite().code });
  const origin = `http://127.0.0.1:${beta.address().port}`, headers = { cookie: `zoo_account=${user.token}` };
  assert.match(await fetch(origin + '/', { headers }).then(response => response.text()), /index A/);
  await writeFile(join(h.dist, 'index.html'), '<h1>index edited</h1><script src="js/app.js"></script>');
  const page = await raw(origin + '/', headers);
  assert.match(page.bytes.toString(), /index edited/);
  assert.equal(page.headers['cache-control'], 'private, no-cache');
  const script = await raw(origin + '/js/app.js', headers);
  assert.equal(script.status, 200); assert.equal(script.headers['cache-control'], 'private, no-cache'); assert.ok(script.headers.etag);
  // The main site keeps serving the published release until the next publication.
  assert.match(await fetch(h.origin + '/', { headers: h.headers }).then(response => response.text()), /index A/);
  } finally { beta.closeAllConnections(); await new Promise(done => beta.close(done)); }
});
