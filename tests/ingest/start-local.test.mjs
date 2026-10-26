import test from 'node:test';
import assert from 'node:assert/strict';
import { devDatabaseUrl, parseDevArguments } from '../../tools/dev/start-local.mjs';

test('start-local exposes website and ingest ports and rejects repository data', () => {
  const options = parseDevArguments(['--website-port', '4290', '--ingest-port', '4291', '--data-dir', 'C:/temp/zoo-e']);
  assert.equal(options.websitePort, 4290);
  assert.equal(options.ingestPort, 4291);
  assert.throws(() => parseDevArguments(['--website-port', '4173']), /避开/);
  assert.throws(() => parseDevArguments(['--data-dir', `${process.cwd()}/data/dev`]), /不能位于/);
});

test('start-local no longer has a PostgreSQL dependency', () => {
  assert.throws(() => devDatabaseUrl(), /SQLite/);
});

