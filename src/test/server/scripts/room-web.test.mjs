import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildPath } from '#server/paths.mjs';
import { createStaticHttp } from '#server/http/static-http.mjs';
import { buildRoomWeb } from '#scripts/release/room-web.mjs';
import { publishRelease } from '#scripts/release/pipeline.mjs';

async function fixture(t) {
  const base = buildPath('tests/room-web');
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'room-')), webRoot = join(root, 'src/main/web');
  t.after(() => rm(root, { recursive: true, force: true }));
  async function put(name, text) {
    await mkdir(dirname(join(webRoot, name)), { recursive: true });
    await writeFile(join(webRoot, name), text);
  }
  await put('index.html', '<main>Existing</main>');
  await put('js/navigation.js', '/* site request adapter */');
  await put('js/theme.js', 'document.documentElement.dataset.theme = "light";');
  await put('css/navigation.css', '.nav-identity { display: inline-flex }');
  await put('css/theme-controls.css', '.theme-toggle { position: fixed }');
  await put('css/theme.css', ':root { color-scheme: light dark }');
  await put('js/theme-assets.js', '/* theme cloud pictures */');
  for (const picture of ['loader-poster', 'portal', 'curtain-left', 'curtain-right']) await put(`assets/forest-entry/${picture}.webp`, 'RIFF');
  await put('room/main.tsx', "import './style.css'; import { text } from './state'; document.getElementById('room-app')!.textContent = text;");
  await put('room/identity-dialog.tsx', "export { text as showIdentityForm } from './state';");
  await put('room/state.ts', "export const text: string = 'first-build';");
  await put('room/style.css', 'main { padding: 1rem }');
  return { root, webRoot, directory: join(root, 'generated'), put };
}
const jsFile = html => html.match(/src="\/room-next\/(app\.[a-f0-9]{12}\.js)"/)[1];
const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 12);

test('开发监听：传递导入保存后生成新哈希，HTML 最后切换，旧哈希仍可加载', { timeout: 15000 }, async t => {
  const f = await fixture(t), changed = Promise.withResolvers();
  await f.put('css/sample.css', '@import url("/css/theme.css"); main { background: url("../assets/forest-entry/portal.webp") }');
  await f.put('pages/sample/page.html', '<html><head><script src="/js/theme.js"></script><link rel="stylesheet" href="/css/sample.css"><!--page-assets--></head><body><main id="sample"></main></body></html>');
  await f.put('pages/sample/main.tsx', "import { text } from '../../room/state'; document.getElementById('sample')!.textContent = text;");
  const compiler = await buildRoomWeb({ ...f, watch: true, onBuild(files) {
    if ([...files.values()].some(data => data.includes('second-build'))) changed.resolve();
  } });
  t.after(() => compiler.dispose());
  const html = () => readFile(join(f.directory, 'index.html'), 'utf8');
  const initial = await html(), before = jsFile(initial);
  assert.ok(initial.includes('<main id="room-app" tabindex="-1"></main>'));
  assert.ok(initial.indexOf('class="arena-loader"') < initial.indexOf('id="room-app"'), 'the forest loader paints before the room script runs');
  assert.match(initial, /<header class="arena-header">[\s\S]*?<nav aria-label="赛事导航">[\s\S]*?<a[^>]*href="\/catalog"/);
  assert.match(initial, /<footer class="arena-footer">[\s\S]*?id="connection-status"/);
  assert.ok(initial.includes('class="arena-cloud-world"') && initial.includes('/js/theme-assets.js'));
  assert.match(initial, /href="\/room-next\/app\.[a-f0-9]{12}\.css"/);
  const staticHttp = createStaticHttp({ staticDirectory: f.webRoot, releaseRoot: null, roomWebDevRoot: f.directory });
  const load = async pathname => readFile((await staticHttp.locate({}, pathname)).file);
  assert.ok((await load('/room-next/index.html')).equals(Buffer.from(initial)));
  await f.put('room/state.ts', "export const text: string = 'second-build';");
  await changed.promise;
  const after = jsFile(await html());
  assert.notEqual(after, before);
  const data = await load('/room-next/' + after);
  assert.equal(after, `app.${hash(data)}.js`);
  assert.ok(data.includes('second-build'));
  assert.ok((await load('/room-next/' + before)).includes('first-build'));
  assert.ok((await load('/room-next/identity.js')).includes('second-build'), 'the lazy identity form is replaced on rebuild');
  assert.equal((await staticHttp.locate({}, '/room-next/identity.js')).immutable, false);
  const page = await readFile(join(f.directory, 'sample.html'), 'utf8'), pageJs = page.match(/src="\/room-next\/(sample\.[a-f0-9]{12}\.js)"/)[1];
  assert.ok(page.includes('<main id="sample"></main>') && page.includes('<script>document.documentElement.dataset.theme'), 'a page keeps its shell and applies the theme without fetching another script');
  const bundledStyle = page.match(/href="(\/room-next\/sample\.[a-f0-9]{12}\.css)"/)[1];
  const css = (await load(bundledStyle)).toString();
  assert.ok(!page.includes('/css/sample.css') && css.includes('color-scheme') && css.includes('/assets/forest-entry/portal.webp'));
  assert.ok((await load('/room-next/sample.html')).equals(Buffer.from(page)));
  assert.ok((await load('/room-next/' + pageJs)).includes('second-build'), 'a page bundle follows the modules it imports');
  await assert.rejects(load('/pages/sample/main.tsx'), { status: 404 });
  await assert.rejects(load('/room/main.tsx'), { status: 404 });
  await assert.rejects(load('/js/../room/state.ts'), { status: 404 });
});

test('build-only：同一 esbuild 函数进入不可变发布包；不发布 TS/TSX、不切换指针、不改变其他页面', async t => {
  const f = await fixture(t), releaseRoot = join(f.root, 'pages');
  const release = await publishRelease({ repo: f.root, releaseRoot, id: 'fixture-room',
    entries: ['index.html', 'room-next/index.html'], buildOnly: true, skipSmoke: true });
  const read = name => readFile(join(release.directory, name), 'utf8');
  const html = await read('room-next/index.html'), name = jsFile(html), js = await read('room-next/' + name);
  assert.ok(js.includes('first-build'));
  assert.equal(name, `app.${hash(js)}.js`);
  assert.ok(release.files.some(file => file.path === 'room-next/' + name && file.immutable));
  assert.ok(!release.files.some(file => file.path.startsWith('room/') || /\.tsx?$/.test(file.path)));
  assert.ok(!html.includes('/room-next/app.js'));
  assert.equal(await read('index.html'), '<main>Existing</main>');
  assert.ok(!(await readdir(releaseRoot)).includes('pointer.json'));
});
