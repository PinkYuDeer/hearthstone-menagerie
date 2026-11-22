import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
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

test('builder writes the public catalog as JSON', async t => {
  const webRoot = await fixture(t);
  const data = await buildWebCatalog({ webRoot });
  assert.deepEqual(JSON.parse(await readFile(join(webRoot, 'assets/animal-catalog.json'), 'utf8')), data);
});
