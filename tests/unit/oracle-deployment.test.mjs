import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { deflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('../../', import.meta.url));
const asset = (name) => new URL(`../../dist/vendor/cap/${name}`, import.meta.url);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
// A Windows checkout under core.autocrlf expands LF to CRLF in text files, but the
// reviewed manifest records the committed bytes. Verify the content, and only undo
// that checkout expansion: any other difference still changes length or hash.
const reviewedBytes = (data) => {
  if (data.includes(0)) return data;
  const normalized = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
  return normalized.length === data.length ? data : normalized;
};
const lockBytes = await readFile(new URL('../../infra/oracle-gate/dependencies.json', import.meta.url));
const lock = JSON.parse(lockBytes);
const manifest = JSON.parse(await readFile(asset('manifest.json'), 'utf8'));

test('Cap browser assets have complete provenance and match the reviewed integrity manifest', async () => {
  assert.equal(manifest.lockSha256, sha256(reviewedBytes(lockBytes)));
  assert.deepEqual(manifest.packages.map(({ name, version }) => `${name}@${version}`), ['@cap.js/widget@0.1.58', '@cap.js/wasm@0.0.8', 'pako@2.1.0']);
  const required = ['widget.js', 'cap_wasm_bg.wasm', 'hashwx.wasm', 'cap_wasm.js', 'pako_inflate.min.js', 'LICENSE-APACHE-2.0.txt', 'LICENSE-CAP-NOTICE.txt', 'LICENSE-PAKO-MIT.txt', 'LICENSE-PAKO-ZLIB.txt'];
  assert.deepEqual(manifest.files.map(({ name }) => name).sort(), required.sort());
  for (const file of manifest.files) {
    const bytes = reviewedBytes(await readFile(asset(file.name)));
    assert.equal(bytes.length, file.bytes, file.name);
    assert.equal(sha256(bytes), file.sha256, file.name);
    if (!file.modified && file.originalSha256) assert.equal(file.originalSha256, file.sha256, file.name);
  }
  for (const pkg of manifest.packages) assert.match(pkg.integrity, /^sha512-[A-Za-z0-9+/]+=*$/);
  assert.match(await readFile(asset('LICENSE-APACHE-2.0.txt'), 'utf8'), /TERMS AND CONDITIONS FOR USE/);
});

test('widget keeps every executable dependency on the local asset route, including instrumentation fallback', async () => {
  const widget = await readFile(asset('widget.js'), 'utf8');
  assert.doesNotMatch(widget, /cdn\.jsdelivr\.net|unpkg\.com|importScripts\s*\(/i);
  for (const [override, local] of [
    ['CAP_CUSTOM_WASM_URL', 'cap_wasm_bg.wasm'],
    ['CAP_CUSTOM_HASHWX_URL', 'hashwx.wasm'],
    ['CAP_PAKO_URL', 'pako_inflate.min.js'],
  ]) {
    assert.ok(widget.includes(`window.${override}||`), override);
    assert.ok(widget.includes(`/oracle-assets/${local}`), local);
  }
  // Compiled assets must remain valid and use only the expected wasm host imports.
  for (const name of ['cap_wasm_bg.wasm', 'hashwx.wasm']) {
    const module = await WebAssembly.compile(await readFile(asset(name)));
    const imports = WebAssembly.Module.imports(module);
    assert.ok(imports.every((entry) => entry.module === 'wbg'), `${name}: unexpected host import`);
  }
  const glue = await readFile(asset('cap_wasm.js'), 'utf8');
  assert.doesNotMatch(glue, /https?:\/\//);
  assert.ok(glue.includes('new URL("cap_wasm_bg.wasm",import.meta.url)'));
});

test('vendored pako can decode the instrumentation deflate format without browser DecompressionStream', async () => {
  const context = vm.createContext({});
  vm.runInContext(await readFile(asset('pako_inflate.min.js'), 'utf8'), context, { timeout: 1000 });
  const instrumentation = 'window.parent.postMessage({ type: "cap:instr", result: { proof: "fixture" } }, "*");';
  const compressed = deflateRawSync(instrumentation);
  const decoded = context.pako.inflateRaw(compressed);
  assert.equal(Buffer.from(decoded).toString('utf8'), instrumentation);
});

test('container references are immutable published digests', async () => {
  const compose = await readFile(new URL('../../infra/oracle-gate/compose.yaml', import.meta.url), 'utf8');
  for (const image of [lock.capImage, lock.valkeyImage]) {
    assert.match(image, /:[\w.\-]+@sha256:[a-f0-9]{64}$/);
    assert.ok(compose.includes(`image: ${image}`));
  }
  assert.doesNotMatch(compose, /image:.*:latest/);
});

test('Compose resolves loopback Cap, internal durable noeviction Valkey and resource limits', (t) => {
  const probe = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (probe.error?.code === 'ENOENT' || probe.status !== 0) {
    t.skip('Docker Compose CLI unavailable; run infra/oracle-gate/smoke.mjs on deployment host');
    return;
  }
  const parsed = spawnSync('docker', ['compose', '-p', 'zoo-oracle-config-test', '-f', 'infra/oracle-gate/compose.yaml', 'config', '--format', 'json'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ORACLE_CAP_ADMIN_KEY: 'unit-config-only-key-at-least-32-chars', ORACLE_PUBLIC_ORIGIN: 'https://zoo.example.test', ORACLE_CAP_PORT: '3300' },
  });
  assert.equal(parsed.status, 0, parsed.stderr);
  const config = JSON.parse(parsed.stdout);
  const { cap, valkey } = config.services;
  assert.deepEqual(cap.ports.map(({ host_ip, published, target }) => ({ host_ip, published, target })), [{ host_ip: '127.0.0.1', published: '3300', target: 3000 }]);
  assert.equal(valkey.ports, undefined);
  assert.equal(config.networks['oracle-private'].internal, true);
  assert.deepEqual(Object.keys(valkey.networks), ['oracle-private']);
  assert.equal(cap.environment.ENABLE_ASSETS_SERVER, 'false');
  assert.equal(cap.environment.RATELIMIT_IP_HEADER, 'x-oracle-client-ip');
  assert.ok(cap.command[0].includes('ADMIN_KEY') && cap.command[0].includes('-ge 32'));
  assert.equal(cap.depends_on.valkey.condition, 'service_healthy');
  assert.ok(cap.healthcheck.test.join(' ').includes('/health'));
  assert.ok(valkey.healthcheck.test.includes('ping'));
  assert.ok(Number(cap.mem_limit) <= 384 * 1024 * 1024 && Number(cap.mem_limit) > 0);
  assert.ok(Number(valkey.mem_limit) <= 320 * 1024 * 1024 && Number(valkey.mem_limit) > 0);
  assert.equal(cap.cpus, 1);
  assert.equal(valkey.cpus, 0.5);
  assert.ok(valkey.command.includes('noeviction'));
  assert.ok(valkey.command.includes('192mb'));
  assert.ok(valkey.command.includes('--appendonly') && valkey.command.includes('yes'));
  assert.ok(valkey.volumes.some(({ source, target }) => source === 'valkey-data' && target === '/data'));
});
