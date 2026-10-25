import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { publishRelease, rollbackRelease, replacePointer, withReleaseLock } from '../tools/release/pipeline.mjs';
import { buildRelease, digest } from '../tools/release/build.mjs';
import { readReleasePointer, resolveReleaseDirectory } from '../lib/release-state.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

const work = process.platform === 'win32' ? workPath('tests') : os.tmpdir();
async function fixture(t) {
  await fs.mkdir(work, { recursive: true });
  const repo = await fs.mkdtemp(path.join(work, 'release-pipeline-'));
  t.after(() => fs.rm(repo, { recursive: true, force: true }));
  await fs.mkdir(path.join(repo, 'dist/js'), { recursive: true });
  await fs.mkdir(path.join(repo, 'dist/css'), { recursive: true });
  await fs.mkdir(path.join(repo, 'dist/assets'), { recursive: true });
  await fs.writeFile(path.join(repo, 'package.json'), JSON.stringify({ scripts: { 'test:smoke': 'node smoke.cjs' } }));
  await fs.writeFile(path.join(repo, 'smoke.cjs'), 'process.exit(0)');
  await fs.writeFile(path.join(repo, 'dist/assets/pic.png'), 'picture');
  await fs.writeFile(path.join(repo, 'dist/js/roles.js'), 'window.ROLES = []');
  await fs.writeFile(path.join(repo, 'dist/js/dep.js'), 'export const value = 1;');
  await fs.writeFile(path.join(repo, 'dist/js/app.js'), `import { value } from './dep.js';\nconst image='/assets/pic.png?v=2#part';\nconst api='/api/export.json';\nconst dynamic=\`/assets/\${name}.png\`;\n${'// padding\n'.repeat(130)}`);
  await fs.writeFile(path.join(repo, 'dist/css/base.css'), 'body { color: red }');
  await fs.writeFile(path.join(repo, 'dist/css/app.css'), '@import "./base.css"; body {background:url(../assets/pic.png)}');
  const html = '<link href="css/app.css" rel="stylesheet"><script src="/js/roles.js?v=1"></script><script type="module" src="js/app.js"></script><img src="assets/pic.png">';
  for (const name of ['index.html', 'tournament.html', 'profile.html']) await fs.writeFile(path.join(repo, 'dist', name), html);
  return { repo, releaseRoot: path.join(repo, 'release') };
}
const bytes = (value) => Buffer.from(value);

test('default smoke failure stops before release output or pointer creation', async (t) => {
  const options = await fixture(t);
  await fs.writeFile(path.join(options.repo, 'smoke.cjs'), 'process.exit(7)');
  await assert.rejects(publishRelease(options), /Smoke tests failed/);
  await assert.rejects(fs.stat(options.releaseRoot), { code: 'ENOENT' });
});

test('content hashes match final bytes and HTML/CSS/modules/runtime strings retain order and suffixes', async (t) => {
  const options = await fixture(t);
  const result = await publishRelease({ ...options, id: 'first', buildOnly: true, skipSmoke: true });
  assert.equal(readReleasePointer(options.releaseRoot), null);
  const html = await fs.readFile(path.join(result.directory, 'index.html'), 'utf8');
  assert.ok(html.indexOf('/js/roles.js?v=1') < html.indexOf(result.assets['js/app.js'].path));
  assert.ok(html.includes(result.assets['css/app.css'].path));
  assert.ok(html.includes(result.assets['assets/pic.png'].path));
  assert.equal(result.assets['js/roles.js'], undefined);
  for (const [source, asset] of Object.entries(result.assets)) {
    const body = await fs.readFile(path.join(result.directory, asset.path));
    assert.equal(digest(body), asset.sha256, source);
    assert.deepEqual(await fs.readFile(path.join(result.directory, source)), body);
  }
  const app = await fs.readFile(path.join(result.directory, result.assets['js/app.js'].path), 'utf8');
  assert.ok(app.includes('./' + path.basename(result.assets['js/dep.js'].path)));
  assert.ok(app.includes('/' + result.assets['assets/pic.png'].path + '?v=2#part'));
  assert.ok(app.includes("'/api/export.json'"));
  assert.ok(app.includes('`/assets/${name}.png`'));
  const css = await fs.readFile(path.join(result.directory, result.assets['css/app.css'].path), 'utf8');
  assert.ok(css.includes('./' + path.basename(result.assets['css/base.css'].path)));
  assert.ok(css.includes('../' + result.assets['assets/pic.png'].path));
  assert.ok(result.warnings.some((warning) => warning.includes('dynamic static URL')));
});

test('br/gz exist only for text above 1KB and round trip exactly', async (t) => {
  const result = await publishRelease({ ...await fixture(t), buildOnly: true, skipSmoke: true });
  const asset = result.assets['js/app.js'].path;
  const original = await fs.readFile(path.join(result.directory, asset));
  assert.deepEqual(gunzipSync(await fs.readFile(path.join(result.directory, asset + '.gz'))), original);
  assert.deepEqual(brotliDecompressSync(await fs.readFile(path.join(result.directory, asset + '.br'))), original);
  await assert.rejects(fs.stat(path.join(result.directory, result.assets['assets/pic.png'].path + '.gz')), { code: 'ENOENT' });
});

test('publish/rollback exchange logical slots, keep immutable old versions, and append history metadata', async (t) => {
  const options = await fixture(t);
  const first = await publishRelease({ ...options, id: 'first', commit: 'abc123' });
  await fs.writeFile(path.join(options.repo, 'dist/js/dep.js'), 'export const value = 2;');
  await publishRelease({ ...options, id: 'second', runSmoke: () => {} });
  assert.equal(readReleasePointer(options.releaseRoot).previous, 'first');
  assert.equal(resolveReleaseDirectory(options.releaseRoot), path.join(options.releaseRoot, 'versions/second'));
  assert.ok(await fs.stat(path.join(first.directory, first.assets['js/app.js'].path)));
  assert.equal((await rollbackRelease({ ...options, dryRun: true })).pointer.current, 'first');
  assert.equal(readReleasePointer(options.releaseRoot).current, 'second');
  await rollbackRelease(options);
  assert.equal(readReleasePointer(options.releaseRoot).current, 'first');
  assert.equal(readReleasePointer(options.releaseRoot).previous, 'second');
  const history = (await fs.readFile(path.join(options.releaseRoot, 'history.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(history.map((item) => item.action), ['publish', 'publish', 'rollback']);
  assert.equal(history[0].commit, 'abc123');
  assert.ok(history.every((item) => item.time && item.fileCount > 0 && item.bytes > 0));
});

test('missing references, bad entry, and cycles reject before switching pointer', async (t) => {
  const options = await fixture(t);
  await publishRelease({ ...options, id: 'good', runSmoke: () => {} });
  const before = await fs.readFile(path.join(options.releaseRoot, 'pointer.json'), 'utf8');
  await fs.writeFile(path.join(options.repo, 'dist/js/dep.js'), "import './app.js';");
  await assert.rejects(publishRelease({ ...options, runSmoke: () => {} }), /Cyclic content-hash/);
  await fs.writeFile(path.join(options.repo, 'dist/js/dep.js'), "import './missing.js';");
  await assert.rejects(publishRelease({ ...options, runSmoke: () => {} }), /Missing static reference/);
  await assert.rejects(publishRelease({ ...options, entries: ['absent.html'], runSmoke: () => {} }), /Missing release entry/);
  assert.equal(await fs.readFile(path.join(options.releaseRoot, 'pointer.json'), 'utf8'), before);
});

test('dry-run writes nothing; unsafe skip-smoke and ids are rejected', async (t) => {
  const options = await fixture(t);
  assert.equal((await publishRelease({ ...options, dryRun: true, skipSmoke: true })).dryRun, true);
  await assert.rejects(fs.stat(options.releaseRoot), { code: 'ENOENT' });
  await assert.rejects(publishRelease({ ...options, skipSmoke: true }), /requires/);
  await assert.rejects(publishRelease({ ...options, id: '../escape', runSmoke: () => {} }), /Invalid release version/);
});

test('each repository can declare its own required entry list', async (t) => {
  const options = await fixture(t);
  await fs.mkdir(path.join(options.repo, 'tools/release'), { recursive: true });
  await fs.writeFile(path.join(options.repo, 'tools/release/entries.json'), JSON.stringify(['collector.html']));
  await assert.rejects(publishRelease({ ...options, dryRun: true, skipSmoke: true }), /Missing release entry: collector.html/);
  await fs.writeFile(path.join(options.repo, 'dist/collector.html'), '<main>collector</main>');
  assert.deepEqual((await publishRelease({ ...options, dryRun: true, skipSmoke: true })).entries, ['collector.html']);
});

test('lock prevents concurrent publishers and rollback verifies previous bytes', async (t) => {
  const options = await fixture(t);
  await withReleaseLock(options.releaseRoot, async () => assert.rejects(withReleaseLock(options.releaseRoot, async () => {}), /Another release operation/));
  const first = await publishRelease({ ...options, id: 'first', runSmoke: () => {} });
  await publishRelease({ ...options, id: 'second', runSmoke: () => {} });
  await fs.writeFile(path.join(first.directory, first.assets['js/app.js'].path), 'corrupt');
  await assert.rejects(rollbackRelease(options), /integrity mismatch/);
  assert.equal(readReleasePointer(options.releaseRoot).current, 'second');
});

test('atomic pointer replacement exposes neither missing path nor partial JSON to concurrent readers', async (t) => {
  const options = await fixture(t);
  await fs.mkdir(options.releaseRoot, { recursive: true });
  const filename = path.join(options.releaseRoot, 'pointer.json');
  await replacePointer(options.releaseRoot, { schemaVersion: 1, current: 'a', previous: 'b' });
  const worker = new Worker(`const { parentPort, workerData }=require('node:worker_threads'); const fs=require('node:fs'); parentPort.postMessage('ready'); let count=0; const end=Date.now()+1800; try { while(Date.now()<end){const p=JSON.parse(fs.readFileSync(workerData,'utf8'));if(!['a','b'].includes(p.current))throw Error('bad slot');count++;} parentPort.postMessage({count}); }catch(e){parentPort.postMessage({error:String(e)});}`, { eval: true, workerData: filename });
  t.after(() => worker.terminate());
  await new Promise((resolve) => worker.once('message', resolve));
  const completed = new Promise((resolve) => worker.once('message', resolve));
  for (let index = 0; index < 100; index++) await replacePointer(options.releaseRoot, { schemaVersion: 1, current: index % 2 ? 'a' : 'b', previous: index % 2 ? 'b' : 'a' });
  const result = await completed;
  assert.equal(result.error, undefined);
  assert.ok(result.count > 100);
  assert.ok(readFileSync(filename, 'utf8').length > 0);
});

test('lexical rewrite preserves comments and regex and validates server-owned oracle aliases', () => {
  const source = new Map([
    ['index.html', bytes('<script src="/oracle-assets/runner.js"></script><script src="js/app.js"></script>')],
    ['js/oracle-cap-runner.js', bytes('window.ready=true')],
    ['js/app.js', bytes("// '/assets/missing.png'\nconst regex = /['\"]assets\\/missing.png/;\nconst image='/assets/pic.png';")],
    ['assets/pic.png', bytes('image')]
  ]);
  const result = buildRelease(source, { id: 'lexical', commit: null, entries: ['index.html'] });
  const app = result.output.get(result.manifest.assets['js/app.js'].path).toString();
  assert.ok(app.includes("// '/assets/missing.png'"));
  assert.ok(app.includes("/['\"]assets\\/missing.png/"));
  assert.ok(result.output.get('index.html').toString().includes('/oracle-assets/runner.js'));
});

test('inline scripts, style URLs and srcset are rewritten once against the final asset names', () => {
  const source = new Map([
    ['index.html', bytes(`<script>const html='<img src="/assets/pic.png">';</script><div style="background:url('/assets/pic.png')"></div><img srcset="assets/pic.png 1x, /assets/pic.png 2x">`)],
    ['assets/pic.png', bytes('image')]
  ]);
  const result = buildRelease(source, { id: 'inline', commit: null, entries: ['index.html'] });
  const html = result.output.get('index.html').toString();
  assert.equal(html.split(result.manifest.assets['assets/pic.png'].path).length - 1, 4);
  assert.ok(!html.includes('__ZOO_RELEASE_SCRIPT_'));
});

test('Oracle access-controlled assets retain dedicated public URLs and cannot acquire hash aliases', () => {
  const source = new Map([
    ['index.html', bytes('<script src="/js/oracle-gate.js"></script><link href="/css/oracle-gate.css"><script src="/oracle-assets/runner.js"></script>')],
    ['js/oracle-gate.js', bytes("const widget='/oracle-assets/widget.js';const css='/css/oracle-gate.css';")],
    ['css/oracle-gate.css', bytes('body {color:red}')],
    ['js/oracle-cap-runner.js', bytes("const widget='/oracle-assets/widget.js'")],
    ['vendor/cap/widget.js', bytes('window.Cap = function() {}')]
  ]);
  const result = buildRelease(source, { id: 'protected', commit: null, entries: ['index.html'] });
  for (const name of source.keys()) {
    assert.deepEqual(result.output.get(name), source.get(name), name);
    assert.equal(result.manifest.assets[name], undefined, name);
  }
  assert.equal(result.manifest.files.some(file => file.immutable), false);
});
