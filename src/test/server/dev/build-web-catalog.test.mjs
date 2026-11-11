import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { buildWebCatalog } from '#scripts/dev/rules/build-web-catalog.mjs';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { logPath } from '#server/paths.mjs';

async function fixture(t) {
  const root = logPath('rules/catalog-build-test');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('write=false returns the same public catalog without creating output files', async t => {
  const webRoot = await fixture(t);
  assert.deepEqual(await buildWebCatalog({ webRoot, write: false }), publicCatalog());
  assert.deepEqual(await readdir(webRoot), []);
});

test('one builder creates JSON and both browser wrappers from exactly one public dataset, with repeatable bytes', async t => {
  const webRoot = await fixture(t), data = await buildWebCatalog({ webRoot });
  const names = ['assets/animal-catalog.json', 'js/roles.js', 'js/animal-photos.js'];
  const first = await Promise.all(names.map(name => readFile(join(webRoot, name), 'utf8')));
  assert.deepEqual(JSON.parse(first[0]), data);
  const context = { window: {} };
  runInNewContext(first[1], context);
  runInNewContext(first[2], context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.window)), { ZOO_ROLES: data.roles, ...data.globals, ZOO_PHOTOS: data.photos });
  await buildWebCatalog({ webRoot });
  assert.deepEqual(await Promise.all(names.map(name => readFile(join(webRoot, name), 'utf8'))), first);
});
