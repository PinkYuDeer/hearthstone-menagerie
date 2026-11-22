import test from 'node:test';
import assert from 'node:assert/strict';
import { liveRoot } from '#server/paths.mjs';
import { parseRunArguments } from '#scripts/server/run-config.mjs';

// One runner serves both sites; the main-site profile is used from the switchover on (plan stage 08 task 4).
const ROWS = [
  { title: 'no site → beta on 4175, accounts off, loopback, beta address', args: [],
    expected: { site: 'beta', websitePort: 4175, authEnabled: false, host: '127.0.0.1', publicOrigin: 'https://test.pinkyudeer.asia' } },
  { title: 'beta with accounts → accounts on', args: ['--auth-enabled'],
    expected: { site: 'beta', websitePort: 4175, authEnabled: true, host: '127.0.0.1', publicOrigin: 'https://test.pinkyudeer.asia' } },
  { title: 'main → 4173, accounts always on, listening like the old main site, main address', args: ['--site', 'main'],
    expected: { site: 'main', websitePort: 4173, authEnabled: true, host: '0.0.0.0', publicOrigin: 'https://web.pinkyudeer.asia' } },
  { title: 'main rehearsal port → 4178', args: ['--site', 'main', '--website-port', '4178'],
    expected: { site: 'main', websitePort: 4178, authEnabled: true, host: '0.0.0.0', publicOrigin: 'https://web.pinkyudeer.asia' } },
];

for (const { title, args, expected } of ROWS) test(`run config: ${title}`, () => {
  const config = parseRunArguments(args);
  assert.deepEqual({ site: config.site, websitePort: config.websitePort, authEnabled: config.authEnabled, host: config.host,
    publicOrigin: config.publicOrigin }, expected);
  assert.equal(config.dataDirectory, liveRoot);
});

test('run config: a port, address or site of the other site, or an unknown site → refused', () => {
  assert.throws(() => parseRunArguments(['--site', 'main', '--website-port', '4175']), /4173 或 4178/);
  assert.throws(() => parseRunArguments(['--website-port', '4173']), /4175 或 4176/);
  assert.throws(() => parseRunArguments(['--site', 'main', '--public-origin', 'https://test.pinkyudeer.asia']), /web\.pinkyudeer\.asia/);
  assert.throws(() => parseRunArguments(['--site', 'other']), /beta 或 main/);
});
