import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPageModule, roomDom } from '#test/web/support/room-dom.mjs';
import { catalog, fakeFetch, histories, settle } from '#test/web/support/catalog-fixture.mjs';

async function open(t, { variant = 'home', account = null, hash = '' } = {}) {
  const dom = roomDom(t, `https://zoo.example/${hash}`);
  dom.window.happyDOM.settings.device.prefersReducedMotion = 'reduce';
  const { GuideApp } = await loadPageModule(t, 'guide/guide-app.tsx');
  const { fetcher } = fakeFetch({ '/assets/animal-catalog.json': catalog, '/data/animal-history.json': histories,
    '/api/auth/me': { enabled: !!account, account } });
  const scene = [];
  dom.mount(GuideApp, { variant, entered: true, fetcher, onScene: ready => scene.push(ready) });
  await settle(dom);
  return { dom, root: dom.root, scene };
}

test('guide: counts follow the catalog, the sky lists every animal in number order, credits and the god card appear', async t => {
  const { root, scene } = await open(t, { account: { name: '选手#1', tutorialVersions: { player: 3 } } });
  assert.deepEqual(scene, [true], 'the loader hears once that the scene is drawn');
  assert.equal(root.querySelector('.cloud-ui h2').textContent, '一场对战，三种可能。');
  assert.equal(root.querySelector('.hero-description').textContent, '穿过密林，遇见另一种打法。3 位动物角色，让每一局都有新的变数。');
  assert.deepEqual([...root.querySelectorAll('.sky-card')].map(card => card.dataset.animal), ['1', '2', '31']);
  assert.equal(root.querySelector('.sky-card[data-animal="2"] img').getAttribute('src'), '/assets/animal-photos/bird.webp');
  assert.equal(root.querySelector('.sky-card[data-animal="1"] .sky-portrait-emoji').textContent, '✦');
  assert.equal(root.querySelector('.sky-god-card').getAttribute('href'), '#god-role');
  assert.equal(root.querySelector('#sky-current').textContent, '01 / 3');
  assert.equal(root.querySelector('.guide-button').getAttribute('href'), '/catalog#animals');
  assert.equal(root.querySelector('[data-tutorial-version="player"]').textContent, 'V3', 'the account\'s tutorial version wins');
  assert.equal(root.querySelectorAll('#role-grid .role-card').length, 3);
  assert.deepEqual([...root.querySelectorAll('#photo-credit-list li')].map(item => item.textContent), ['飞鸟摄影者CC BY 4.0']);
  assert.match(root.querySelector('.photo-credits .appendix-note').textContent, /云端使用 1 张/);
});

test('guide: the first forest scene can open before the author archive is requested', async t => {
  const dom = roomDom(t, 'https://zoo.example/');
  const { GuideApp } = await loadPageModule(t, 'guide/guide-app.tsx');
  const { fetcher, calls } = fakeFetch({ '/assets/animal-catalog.json': catalog, '/api/auth/me': { enabled: false } });
  const scene = [];
  dom.mount(GuideApp, { variant: 'home', entered: false, fetcher, onScene: ready => scene.push(ready) });
  await settle(dom);
  assert.deepEqual(scene, [true]);
  assert.ok(!calls.some(call => call.url === '/data/animal-history.json'));
});

test('guide: the manual variant points its second hero button at the quick catalog on the same page', async t => {
  const { root } = await open(t, { variant: 'manual' });
  assert.equal(root.querySelector('.guide-button').getAttribute('href'), '#roster');
  assert.equal(root.querySelector('[data-tutorial-version="player"]').textContent, 'V1');
});

test('guide: timing rows link their animals and preview the card front on focus', async t => {
  const { root, dom } = await open(t);
  const rows = [...root.querySelectorAll('.timing-row')];
  assert.deepEqual(rows.map(row => row.querySelector('h3').textContent), ['赛前申报', '自动生效']);
  assert.equal(rows[0].querySelector('.timing-note').textContent, '进入游戏前提交。');
  const link = rows[0].querySelector('.timing-link');
  assert.equal(link.getAttribute('href'), '#role-31');
  assert.equal(link.textContent, '甲虫 复制');
  const preview = root.querySelector('#timing-role-preview');
  await dom.act(() => link.dispatchEvent(new dom.window.FocusEvent('focus')));
  assert.ok(preview.classList.contains('is-visible'));
  assert.equal(preview.querySelector('.role-name').textContent, '甲虫');
  assert.equal(preview.querySelector('.role-preview-hint').textContent, '点击前往完整技能 ↘');
  await dom.act(() => link.dispatchEvent(new dom.window.FocusEvent('blur')));
  assert.equal(preview.classList.contains('is-visible'), false);
});

test('guide: per-animal supplements in number order with the god seat last; their links open the closed sections in place', async t => {
  const { root, dom } = await open(t);
  const items = [...root.querySelectorAll('.animal-interaction-item')];
  assert.deepEqual(items.map(item => item.id.replace('animal-interaction-', '')), ['1', '2', '31', 'god']);
  assert.equal(items[0].querySelector('a[href="#reflection-rules"]').textContent, '走兽奔袭 · 逐动物规则表 ↗', 'reflectors link the table');
  assert.equal(items[1].querySelector('a[href="#reflection-rules"]'), null);
  assert.equal(items[3].querySelector('.interaction-index').textContent, 'GOD');
  assert.equal(items[3].querySelector('.interaction-links a').getAttribute('href'), '#god-role');
  assert.equal(items[3].querySelector('li a.animal-reference').getAttribute('href'), '/animal.html?id=2');
  assert.ok(root.querySelector('#interaction-common-mechanisms #interaction-mechanisms'));
  const table = root.querySelector('#reflection-rules');
  await dom.act(() => items[0].querySelector('a[href="#reflection-rules"]').click());
  assert.equal(table.open, true);
  assert.equal(dom.window.location.hash, '#reflection-rules');
});

test('guide: an #animal-interaction-N address opens that entry and the list around it once the page is entered', async t => {
  const { root } = await open(t, { hash: '#animal-interaction-2' });
  assert.equal(root.querySelector('#animal-interactions').open, true);
  assert.equal(root.querySelector('#animal-interaction-2').open, true);
});

function forestShell(t) {
  const dom = roomDom(t, 'https://zoo.example/');
  dom.document.documentElement.classList.add('homepage-loading');
  dom.document.body.innerHTML = `<section id="homepage-loader" tabindex="-1"><p id="homepage-load-caption"></p>
    <progress id="homepage-load-progress" max="100" value="0"></progress><span id="homepage-load-percent">0%</span>
    <div class="homepage-loader-actions" hidden><button type="button" id="homepage-load-retry">重新载入</button>
    <button type="button" id="homepage-load-continue">先进入主页</button></div></section>
    <a class="skip" href="#draft">跳到规则正文</a><header class="topbar"></header><main id="top"></main><footer></footer>`;
  return dom;
}

test('forest loader: waits for the decoded scene and first portraits, reports progress and retries a failed image', async t => {
  const dom = forestShell(t);
  const main = dom.document.querySelector('main');
  main.innerHTML = `<section id="zoo-scene"><div class="scene-layer"><img src="/forest.webp"></div>
    <img class="sky-portrait" src="/first.webp"><img class="sky-portrait" data-src="/later.webp"></section>`;
  const [forest, first, later] = main.querySelectorAll('img');
  const pending = Promise.withResolvers();
  forest.decode = async () => {};
  first.decode = () => pending.promise;
  let laterRequests = 0;
  later.decode = () => { laterRequests++; return Promise.resolve(); };
  const { startLoader } = await loadPageModule(t, 'guide/loader.ts');
  const released = startLoader(Promise.resolve());
  await settle(dom, 3);
  assert.equal(main.inert, true);
  assert.equal(dom.document.getElementById('homepage-load-percent').textContent, '50%');
  pending.reject(new Error('incomplete image'));
  await settle(dom, 2);
  assert.equal(dom.document.documentElement.dataset.homepageLoadState, 'error');
  assert.equal(dom.document.querySelector('.homepage-loader-actions').hidden, false);
  first.decode = async () => {};
  dom.document.getElementById('homepage-load-retry').click();
  assert.equal(await released, 'ready');
  assert.equal(dom.document.getElementById('homepage-load-percent').textContent, '100%');
  assert.equal(main.inert, false);
  assert.equal(laterRequests, 0);
});

test('forest loader: content stays locked until 先进入主页; a missing catalog says so and offers both ways out', async t => {
  const dom = forestShell(t);
  const { startLoader } = await loadPageModule(t, 'guide/loader.ts');
  const released = startLoader(Promise.reject(new Error('catalog')));
  await settle(dom, 2);
  const main = dom.document.querySelector('main');
  assert.equal(main.inert, true);
  assert.equal(dom.document.documentElement.dataset.homepageLoadState, 'error');
  assert.equal(dom.document.getElementById('homepage-load-caption').textContent, '动物资料还没有抵达。你可以重试，或先进入主页。');
  assert.equal(dom.document.querySelector('.homepage-loader-actions').hidden, false);
  dom.document.getElementById('homepage-load-continue').click();
  assert.equal(await released, 'continued');
  assert.equal(main.inert, false);
  assert.equal(dom.document.documentElement.classList.contains('homepage-loading'), false);
  assert.equal(dom.document.getElementById('homepage-loader').hidden, true);
});

test('guide: the scene announces the v26.11.7 rules edition next to the catalog animal count', async t => {
  const { root } = await open(t);
  // test-rules-allow: text — the published edition label is the requirement (main site 30edab73).
  assert.equal(root.querySelector('.scene-version').textContent, 'v26.11.7 更新版');
  assert.match(root.querySelector('.scene-note').textContent, /3 动物身份/);
  assert.match(root.querySelector('.rule-notice').textContent, /v26\.11\.7 新增百灵鸟/);
});
