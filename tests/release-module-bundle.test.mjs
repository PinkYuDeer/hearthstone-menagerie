import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { parse } from 'espree';
import { bundleTournamentModules, TOURNAMENT_ENTRY } from '../tools/release/bundle.mjs';
import { buildRelease, readTree, verifyRelease, writeReleaseTree } from '../tools/release/build.mjs';
import { publishRelease } from '../tools/release/pipeline.mjs';
import { DemoRooms } from '../lib/demo-rooms.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const buffer = value => Buffer.from(value);
const buildOptions = { id: 'bundle-test', commit: 'test', entries: ['tournament.html'], createdAt: '2026-10-24T00:00:00Z' };
const work = process.platform === 'win32' ? workPath('tests') : os.tmpdir();
const moduleImports = source => parse(source, { ecmaVersion: 'latest', sourceType: 'module' }).body
  .filter(node => node.type === 'ImportDeclaration' || node.type.startsWith('Export') && node.source);

async function directory(t) {
  await fs.mkdir(work, { recursive: true });
  const result = await fs.mkdtemp(path.join(work, 'release-bundle-'));
  t.after(() => fs.rm(result, { recursive: true, force: true }));
  await fs.writeFile(path.join(result, 'package.json'), '{"type":"module"}');
  return result;
}

function fixture() {
  return new Map([
    ['tournament.html', buffer('<script src="js/roles.js"></script><script type="module" src="js/tournament/main.js"></script>')],
    ['js/roles.js', buffer('window.ZOO_ROLES=[];')],
    [TOURNAMENT_ENTRY, buffer("import { value } from './feature.js'; export const result = value;")],
    ['js/tournament/feature.js', buffer("export const value = 'snapshot value';")],
  ]);
}

function runModule(filename, body = 'console.log(JSON.stringify(await import(process.argv[1])));') {
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', body, pathToFileURL(filename).href],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 }));
}

test('unmodularized fixtures retain identical release bytes and input Maps are never modified', async () => {
  const source = new Map([
    ['tournament.html', buffer('<script src="js/app.js"></script>')],
    ['js/app.js', buffer('window.ready = true;')],
  ]);
  const before = [...source].map(([name, bytes]) => [name, Buffer.from(bytes)]);
  const result = await bundleTournamentModules(source);
  assert.notEqual(result, source);
  assert.deepEqual([...source], before);
  assert.deepEqual(buildRelease(result, buildOptions), buildRelease(source, buildOptions));
});

test('bundling resolves only the captured memory bytes, even when disk and caller buffers change', async t => {
  const root = await directory(t);
  const original = fixture();
  await writeReleaseTree(path.join(root, 'dist'), original);
  const source = await readTree(path.join(root, 'dist'));
  const captured = new Map([...source].map(([name, bytes]) => [name, Buffer.from(bytes)]));
  const pending = bundleTournamentModules(source);
  source.get('js/tournament/feature.js').fill(32);
  source.set(TOURNAMENT_ENTRY, buffer("throw Error('caller changed');"));
  await fs.writeFile(path.join(root, 'dist/js/tournament/feature.js'), "throw Error('disk changed');");
  const result = await pending;
  assert.equal(result.get('js/tournament/feature.js').toString(), captured.get('js/tournament/feature.js').toString());
  assert.equal(source.get(TOURNAMENT_ENTRY).toString(), "throw Error('caller changed');");
  const compiled = result.get(TOURNAMENT_ENTRY).toString();
  assert.equal(moduleImports(compiled).length, 0);
  const filename = path.join(root, 'compiled.mjs');
  await fs.writeFile(filename, compiled);
  assert.deepEqual(runModule(filename), { result: 'snapshot value' });
});

test('compile never runs module initialization and preserves live bindings and side-effect order at runtime', async t => {
  const root = await directory(t);
  const source = new Map([
    [TOURNAMENT_ENTRY, buffer("import { value, increment } from './counter.js'; import './observer.js'; globalThis.bundleEvents.push('main:' + value); increment(); export { value };")],
    ['js/tournament/counter.js', buffer("globalThis.bundleEvents.push('counter'); export let value=1; export function increment(){value++;}")],
    ['js/tournament/observer.js', buffer("import { value } from './counter.js'; globalThis.bundleEvents.push('observer:' + value);")],
  ]);
  assert.equal(globalThis.bundleEvents, undefined);
  const result = await bundleTournamentModules(source);
  assert.equal(globalThis.bundleEvents, undefined);
  await writeReleaseTree(root, source);
  const filename = path.join(root, 'bundled.mjs');
  await fs.writeFile(filename, result.get(TOURNAMENT_ENTRY));
  const run = "globalThis.bundleEvents=[]; const module=await import(process.argv[1]); console.log(JSON.stringify({value:module.value,events:bundleEvents}));";
  const expected = { value: 2, events: ['counter', 'observer:1', 'main:1'] };
  assert.deepEqual(runModule(path.join(root, TOURNAMENT_ENTRY), run), expected);
  assert.deepEqual(runModule(filename, run), expected);
});

test('missing, escaping and unsupported module imports fail closed without changing the input', async () => {
  for (const [specifier, reason] of [
    ['./missing.js', /Missing module/],
    ['../../../outside.js', /Escaping module path/],
    ['../../%2e%2e/outside.js', /Escaping module path/],
    ['./bad%5cpath.js', /Invalid module path/],
    ['esbuild', /Unsupported module import/],
    ['node:fs', /Unsupported module import/],
    ['https://example.invalid/module.js', /Unsupported module import/],
    ['//example.invalid/module.js', /Unsupported module import/],
    ['./feature.json', /Unsupported module file/],
  ]) {
    const source = fixture();
    source.set(TOURNAMENT_ENTRY, buffer(`import ${JSON.stringify(specifier)};`));
    const before = [...source].map(([name, bytes]) => [name, Buffer.from(bytes)]);
    await assert.rejects(bundleTournamentModules(source), reason, specifier);
    assert.deepEqual([...source], before, specifier);
  }
});

test('nested lazy imports remain separate, relocate correctly and retain their hash plus URL suffix', async t => {
  const source = fixture();
  source.set(TOURNAMENT_ENTRY, buffer("export { load } from './nested/feature.js';"));
  source.set('js/tournament/nested/feature.js', buffer("export const load = () => import('../../lesson.js?v=1#ready');"));
  source.set('js/lesson.js', buffer("export const lesson = 'loaded lazily';"));
  const bundled = await bundleTournamentModules(source);
  const built = buildRelease(bundled, buildOptions);
  assert.equal(moduleImports(bundled.get(TOURNAMENT_ENTRY).toString()).length, 0);
  const main = built.output.get(built.manifest.assets[TOURNAMENT_ENTRY].path).toString();
  assert.ok(main.includes('../' + path.posix.basename(built.manifest.assets['js/lesson.js'].path) + '?v=1#ready'));
  assert.equal(bundled.get('js/lesson.js').toString(), source.get('js/lesson.js').toString());
  const root = await directory(t);
  await writeReleaseTree(root, built.output);
  assert.deepEqual(runModule(path.join(root, built.manifest.assets[TOURNAMENT_ENTRY].path),
    'const module=await import(process.argv[1]); console.log(JSON.stringify(await module.load()));'), { lesson: 'loaded lazily' });
});

test('dry-run and build-only both bundle by default; a formal publication still requires smoke', async t => {
  const root = await directory(t);
  await writeReleaseTree(path.join(root, 'dist'), fixture());
  const releaseRoot = path.join(root, 'release');
  const options = { repo: root, releaseRoot, entries: ['tournament.html'], commit: 'test' };
  let smokeCount = 0;
  const preview = await publishRelease({ ...options, dryRun: true, runSmoke: () => { smokeCount++; } });
  assert.equal(smokeCount, 1);
  await assert.rejects(fs.stat(releaseRoot), { code: 'ENOENT' });
  const result = await publishRelease({ ...options, buildOnly: true, skipSmoke: true });
  assert.equal(preview.assets[TOURNAMENT_ENTRY].sha256, result.assets[TOURNAMENT_ENTRY].sha256);
  const main = await fs.readFile(path.join(result.directory, result.assets[TOURNAMENT_ENTRY].path), 'utf8');
  assert.equal(moduleImports(main).length, 0);
  await assert.rejects(fs.stat(path.join(releaseRoot, 'pointer.json')), { code: 'ENOENT' });
  await assert.rejects(publishRelease({ ...options, skipSmoke: true }), /--skip-smoke requires/);
  await assert.rejects(publishRelease({ ...options, runSmoke: () => { throw Error('smoke rejected'); } }), /smoke rejected/);
  await assert.rejects(fs.stat(path.join(releaseRoot, 'pointer.json')), { code: 'ENOENT' });
});

test('the real site release has one static tournament entry, correct references and smaller gzip/Brotli payloads', async t => {
  const source = await readTree(path.join(repo, 'dist'));
  const snapshot = new Map([...source].map(([name, bytes]) => [name, Buffer.from(bytes)]));
  const bundled = await bundleTournamentModules(source);
  assert.deepEqual([...source], [...snapshot]);
  for (const [name, bytes] of source) if (name !== TOURNAMENT_ENTRY) assert.deepEqual(bundled.get(name), bytes, name);
  const entries = JSON.parse(await fs.readFile(path.join(repo, 'tools/release/entries.json'), 'utf8'));
  const before = buildRelease(source, { ...buildOptions, entries });
  const after = buildRelease(bundled, { ...buildOptions, entries });
  assert.doesNotThrow(() => verifyRelease(after.output, after.manifest));
  const mainPath = after.manifest.assets[TOURNAMENT_ENTRY].path;
  const main = after.output.get(mainPath);
  assert.equal(moduleImports(main.toString()).length, 0);
  assert.deepEqual(gunzipSync(after.output.get(mainPath + '.gz')), main);
  assert.deepEqual(brotliDecompressSync(after.output.get(mainPath + '.br')), main);
  const html = after.output.get('tournament.html').toString();
  assert.ok(html.indexOf('js/roles.js') < html.indexOf(mainPath), 'the catalog provider retains its execution order');
  assert.ok(html.includes(mainPath));
  assert.ok(after.output.get(after.manifest.assets['js/tournament.js'].path).toString().includes(path.posix.basename(mainPath)));
  assert.equal(after.manifest.assets['js/roles.js'], undefined, 'roles remain server supplied');
  const names = [...source.keys()].filter(name => name.startsWith('js/tournament/') && name.endsWith('.js'));
  const transferBytes = (release, filenames, encoding) => filenames.reduce((total, name) => {
    const asset = release.manifest.assets[name].path;
    return total + (release.output.get(asset + encoding) || release.output.get(asset)).length;
  }, 0);
  const metrics = {};
  for (const encoding of ['', '.gz', '.br']) {
    const unbundled = transferBytes(before, names, encoding);
    const bundledBytes = transferBytes(after, [TOURNAMENT_ENTRY], encoding);
    metrics[encoding || 'identity'] = { unbundled, bundled: bundledBytes };
    if (encoding) assert.ok(bundledBytes < unbundled * 0.9, `${encoding}: ${JSON.stringify(metrics[encoding])}`);
  }
  t.diagnostic(JSON.stringify({ site: path.basename(path.resolve(repo)), staticModuleCount: names.length, metrics }));
});

// Native import is intentional: this tests executable ESM rather than comparing
// text after extraction or evaluating it through a legacy declaration loader.
const runtimeHarness = `
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { workPath } from '../tools/maintenance/work-root.mjs';
const fixture=JSON.parse(readFileSync(process.argv[2], 'utf8'));
const listeners=[], calls=[], elements=new Map();
const element=id=>elements.get(id)||elements.set(id,{id,innerHTML:'',dataset:{},
  setAttribute(){},removeAttribute(){},querySelectorAll:()=>[],querySelector:()=>null,contains:()=>false,
  addEventListener(type,handler){if(typeof handler!=='function')throw Error('bad element listener');listeners.push(id+':'+type);}
}).get(id);
globalThis.document={getElementById:element,activeElement:null,cookie:'',querySelectorAll:()=>[],
  addEventListener(type,handler){if(typeof handler!=='function')throw Error('bad document listener');listeners.push('document:'+type);}};
globalThis.window={ZOO_ROLES:fixture.golden.fixture.roles,createZooReminderAudio:()=>({update(){}}),
  ZooDemoClient:class{constructor(options){calls.push(options);}},
  addEventListener(type,handler){if(typeof handler!=='function')throw Error('bad window listener');listeners.push('window:'+type);}};
globalThis.location={search:'',pathname:'/arena',hash:''};
globalThis.sessionStorage={getItem:()=>null};
globalThis.ZooAccountReady=new Promise(()=>{});
globalThis.fetch=()=>new Promise(()=>{});
globalThis.setInterval=(_callback,ms)=>{listeners.push('interval:'+ms);return 1;};
const {ui,actions}=await import(process.argv[1]);
const initial={roles:ui.roles,session:ui.session,room:ui.room,actions:Object.keys(actions).sort(),listeners,
  chooseIdentity:globalThis.ZooChooseIdentity===actions.chooseIdentity,bootstrap:window.ZOO_ARENA_BOOTSTRAP instanceof Promise};
const accepted=[],acceptRoom=actions.acceptRoom;actions.acceptRoom=(...args)=>accepted.push(args);
calls[0].onRoom({id:'provider-callback'});actions.acceptRoom=acceptRoom;
const forms=fixture.golden.cases.map(entry=>{
  Object.assign(ui,structuredClone(fixture.golden.fixture));
  return createHash('sha256').update(actions.skillFields(entry.roleId,{},entry.review,'p1',entry.god)).digest('hex');
});
const views=fixture.views.map(entry=>{
  Object.assign(ui,structuredClone(entry.state));ui.demoRenderer={clear(){},render(markup){element('app').innerHTML=markup;}};
  actions.renderContents();
  return {mode:entry.mode,sha256:createHash('sha256').update(element('app').innerHTML).digest('hex'),
    seats:(element('app').innerHTML.match(/class="seat-card /g)||[]).length};
});
console.log(JSON.stringify({initial,accepted,forms,views}));
`;

test('real native and bundled startup, catalog callbacks, frozen forms and all five room views execute equivalently', async t => {
  const root = await directory(t);
  const source = await readTree(path.join(repo, 'dist/js/tournament'));
  const modules = new Map([...source].map(([name, bytes]) => ['js/tournament/' + name, bytes]));
  modules.set(TOURNAMENT_ENTRY, buffer(modules.get(TOURNAMENT_ENTRY).toString() + "\nexport { ui, actions } from './runtime.js';\n"));
  const bundled = await bundleTournamentModules(modules);
  const native = path.join(root, 'native.mjs'), compiled = path.join(root, 'bundled.mjs');
  await fs.writeFile(native, `import ${JSON.stringify(pathToFileURL(path.join(repo, 'dist', TOURNAMENT_ENTRY)).href)}; export { ui, actions } from ${JSON.stringify(pathToFileURL(path.join(repo, 'dist/js/tournament/runtime.js')).href)};`);
  await fs.writeFile(compiled, bundled.get(TOURNAMENT_ENTRY));
  const golden = JSON.parse(await fs.readFile(path.join(repo, 'tests/fixtures/tournament-modules/skill-form-golden.json'), 'utf8'));
  const views = [];
  for (const mode of ['formal', 'player', 'judge', 'auto', 'test']) {
    const demos = new DemoRooms({ random: () => 0 });
    try {
      const created = demos.create();
      const selected = demos.action(created.room.id, created.session.token, { type: 'demo_mode', mode: mode === 'formal' ? 'judge' : mode });
      const state = { room: selected.room, session: created.session };
      if (mode === 'formal') {
        delete state.room.demo;
        state.session = { ...created.session, name: '发布验收#1000' };
        state.room.judgeName = state.session.name;
        state.room.judges = [{ name: state.session.name }];
      }
      views.push({ mode, state });
    } finally { demos.close(); }
  }
  const input = path.join(root, 'runtime-fixture.json');
  await fs.writeFile(input, JSON.stringify({ golden, views }));
  const run = filename => JSON.parse(execFileSync(process.execPath,
    ['--input-type=module', '-e', runtimeHarness, pathToFileURL(filename).href, input],
    { encoding: 'utf8', timeout: 15000, windowsHide: true }));
  const expected = run(native), actual = run(compiled);
  assert.deepEqual(actual, expected);
  assert.deepEqual(actual.accepted, [[{ id: 'provider-callback' }, true]]);
  assert.equal(actual.initial.chooseIdentity, true);
  assert.equal(actual.initial.bootstrap, true);
  assert.deepEqual(actual.forms, golden.cases.map(entry => entry.sha256));
  assert.ok(actual.views.every(view => view.seats === 8));
  for (const listener of ['document:submit', 'document:click', 'document:input', 'window:pagehide', 'interval:5000']) {
    assert.ok(actual.initial.listeners.includes(listener), listener);
  }
});
