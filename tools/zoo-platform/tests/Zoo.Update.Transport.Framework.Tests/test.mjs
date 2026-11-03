import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

if (process.platform !== 'win32') throw new Error('Framework transport verification requires Windows; no checks were run.');
const driver = resolve(process.argv[2] ?? '');
assert.ok(process.argv[2], 'Expected the isolated Framework driver executable');
const execute = promisify(execFile), content = Buffer.alloc(65536, 0x41), compressed = gzipSync(content);
const requests = [];
const server = createServer((request, response) => {
  requests.push({ path: request.url, encoding: request.headers['accept-encoding'], capabilities: request.headers['x-zoo-update-capabilities'] });
  const mode = request.url.slice(1);
  let body = Buffer.from(compressed);
  if (mode === 'crc') body[body.length - 8] ^= 1;
  if (mode === 'trailer') body = body.subarray(0, body.length - 3);
  if (mode === 'bomb') body = gzipSync(Buffer.alloc(65537, 0x41));
  if (mode === 'identity') body = content;
  response.writeHead(200, { 'Content-Encoding': mode === 'identity' ? 'identity' : mode === 'multiple' ? 'gzip, identity' : 'gzip',
    'Content-Length': body.length });
  if (mode === 'cancel' || mode === 'idle') response.write(body.subarray(0, body.length / 2));
  else response.end(body);
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
try {
  for (const [mode, expected] of [['gzip', 'OK'], ['identity', 'OK'], ['crc', 'InvalidDataException'], ['trailer', 'InvalidDataException'],
    ['bomb', 'InvalidDataException'], ['multiple', 'InvalidDataException'], ['cancel', 'OperationCanceledException'], ['idle', 'NetworkFailure']]) {
    const started = performance.now();
    const { stdout } = await execute(driver, [`http://127.0.0.1:${server.address().port}/${mode}`, mode], { windowsHide: true, timeout: 5000 });
    const [status, ...counts] = stdout.trim().split(' ');
    assert.equal(status, expected, stdout);
    if (mode === 'gzip') assert.deepEqual(counts.map(Number), [compressed.length, content.length, compressed.length]);
    if (mode === 'identity') assert.deepEqual(counts.map(Number), [content.length, content.length, content.length]);
    if (mode === 'cancel' || mode === 'idle') assert.ok(performance.now() - started < 2000, 'A partial compressed body did not terminate promptly');
    console.log('PASS Framework ' + mode + ': ' + stdout.trim());
  }
  assert.equal(requests.length, 8);
  assert.ok(requests.every(request => request.encoding === 'gzip'), 'Framework explicitly negotiates gzip for every request');
  assert.ok(requests.every(request => request.capabilities === 'optional-runtime-v1'), 'Framework identifies clients that support the optional runtime layout');
  console.log('8 Framework compression checks passed; 0 skipped.');
} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
