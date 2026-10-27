import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, PUBLIC_ORIGIN } from '../tools/formal-beta/config.mjs';
import { ingestV2DeploymentConfig, parseIngestV2Arguments } from '../tools/formal-beta/v2-config.mjs';

test('formal beta v2 config isolates ports and data from the legacy platform', () => {
  const config = ingestV2DeploymentConfig();
  assert.equal(config.websitePort, 4175);
  assert.equal(config.ingestPort, 4182);
  assert.equal(config.publicOrigin, PUBLIC_ORIGIN);
  assert.equal(config.dataDirectory, join(ROOT, 'data/formal-beta-v2'));
  assert.equal(config.ingestOrigin, 'http://127.0.0.1:4182');
});

test('formal beta v2 arguments reject legacy platform ports and repository data', () => {
  assert.equal(parseIngestV2Arguments(['--website-port', '4176', '--ingest-port', '4183']).websitePort, 4176);
  assert.throws(() => parseIngestV2Arguments(['--ingest-port', '4182', '--data-directory', ROOT]), /独立 data\/formal-beta-v2/);
  assert.throws(() => parseIngestV2Arguments(['--website-port', '4173']), /端口/);
});

test('formal beta v2 can opt into website account authentication without the legacy bridge', () => {
  const config = parseIngestV2Arguments(['--auth-enabled']);
  assert.equal(config.authEnabled, true);
  assert.equal(ingestV2DeploymentConfig().authEnabled, false);
});
