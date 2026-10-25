import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { createServer } from '../../server.mjs';

const seedPath = new URL('../../dist/js/roles.js', import.meta.url);
const globalsFrom = source => {
  const window = {};
  runInNewContext(source, { window });
  return JSON.parse(JSON.stringify(window));
};

async function fixture(t, { authEnabled = false, seed } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-animal-catalog-'));
  const dataFile = join(directory, 'rooms.json');
  const staticDirectory = seed === undefined ? undefined : join(directory, 'dist');
  if (staticDirectory) {
    await mkdir(join(staticDirectory, 'js'), { recursive: true });
    await writeFile(join(staticDirectory, 'js/roles.js'), seed);
  }
  let server;
  const start = async () => {
    server = await createServer({ dataFile, staticDirectory, authEnabled, mengConfig: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  return {
    async accountCookie() {
      const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
      const registered = await server.accounts.register({ name: '图鉴验证#2026', password: 'Catalog-Fixture!2026', inviteCode: invite.code });
      return `zoo_account=${registered.token}`;
    },
    request(path, options) { return fetch(`http://127.0.0.1:${server.address().port}${path}`, options); },
    async restart(nextSeed) {
      await stop();
      if (nextSeed !== undefined) await writeFile(join(staticDirectory, 'js/roles.js'), nextSeed);
      await start();
    },
    editAnimal(id, update) {
      const db = new DatabaseSync(`${dataFile}.sqlite`);
      try {
        const row = db.prepare('SELECT animal_json FROM animal_catalog WHERE id = ?').get(id);
        const animal = JSON.parse(row.animal_json);
        update(animal);
        db.prepare('UPDATE animal_catalog SET animal_json = ? WHERE id = ?').run(JSON.stringify(animal), id);
      } finally { db.close(); }
    },
  };
}

test('animal detail API and browser globals read the same database catalog', async t => {
  const expected = globalsFrom(await readFile(seedPath, 'utf8'));
  const h = await fixture(t);
  const script = await h.request('/js/roles.js?v=detail-redesign');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.deepEqual(globalsFrom(await script.text()), expected, 'all globals, release badges and role order are preserved');
  for (const role of expected.ZOO_ROLES) {
    const response = await h.request(`/api/animals/${role.id}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { version: expected.ZOO_VERSION, animal: role });
  }
  h.editAnimal(24, animal => { animal.interactions = ['数据库中的交互资料']; });
  assert.deepEqual((await (await h.request('/api/animals/24')).json()).animal.interactions, ['数据库中的交互资料']);
  const changedGlobals = globalsFrom(await (await h.request('/js/roles.js')).text());
  assert.deepEqual(changedGlobals.ZOO_ROLES.find(role => role.id === 24).interactions, ['数据库中的交互资料']);
  const head = await h.request('/js/roles.js', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.ok(Number(head.headers.get('content-length')) > 0);
});

test('catalog reads require the beta account gate and remain read-only after authentication', async t => {
  const h = await fixture(t, { authEnabled: true });
  assert.equal((await h.request('/api/animals/24')).status, 401);
  const cookie = await h.accountCookie();
  const authenticated = (url, options = {}) => h.request(url, { ...options, headers: { cookie, ...options.headers } });
  assert.equal((await authenticated('/api/animals/24')).status, 200);
  for (const id of ['0', '29', '01', '-1', '24.5', 'abc', '9007199254740992']) {
    assert.equal((await authenticated(`/api/animals/${id}`)).status, 404, id);
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const response = await authenticated('/api/animals/24', { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET');
  }
  assert.equal((await h.request('/api/animals/24/stats')).status, 401);
  assert.equal((await h.request('/api/animals/24/credit-feedback', { method: 'POST' })).status, 401);
  assert.equal((await h.request('/api/account')).status, 401);
});

test('a changed release seed updates stored rules and interactions without a duplicate rule source', async t => {
  const seed = await readFile(seedPath, 'utf8');
  const h = await fixture(t, { seed });
  h.editAnimal(24, animal => { animal.interactions = ['数据库中暂存的交互资料']; });
  await h.restart();
  assert.deepEqual((await (await h.request('/api/animals/24')).json()).animal.interactions, ['数据库中暂存的交互资料'], 'unchanged seed leaves database records intact');
  const changedSeed = seed + '\nwindow.ZOO_ROLES.find(role => role.id === 24).interactions = ["新版本种子中的交互资料"];';
  await h.restart(changedSeed);
  const expected = globalsFrom(changedSeed);
  assert.deepEqual(await (await h.request('/api/animals/24')).json(), { version: expected.ZOO_VERSION, animal: expected.ZOO_ROLES.find(role => role.id === 24) });
  assert.deepEqual(globalsFrom(await (await h.request('/js/roles.js')).text()), expected);
  assert.equal((await h.request('/api/animals/24/stats')).status, 200);
});
