import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const markup = `<section class="arena-loader" aria-busy="true"><p data-entry-caption>稍等片刻</p><progress max="100" value="0"></progress>
<span data-entry-percent>0%</span><button type="button" data-entry-skip hidden>直接进入云端</button></section>
<div class="arena-entry-scene"><div class="arena-entry-portal"><img src="/assets/forest-entry/portal.webp" alt=""></div>
<div class="arena-entry-curtain-left"><img src="/assets/forest-entry/curtain-left.webp" alt=""></div>
<div class="arena-entry-curtain-right"><img src="/assets/forest-entry/curtain-right.webp" alt=""></div></div>
<main id="room-app"><section data-screen="loading">正在读取房间…</section></main>`;

test('a hall link visits the room in this document and browser history restores the hall', async t => {
  const dom = shell(t);
  const { installArenaNavigation } = await loadRoomModule(t, 'shell/arena-navigation.ts');
  const visited = [];
  installArenaNavigation(() => visited.push(dom.window.location.search));
  dom.root.innerHTML = '<a href="/arena?room=ROOM01"><span>进入房间</span></a>';
  const click = options => {
    const event = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ...options });
    // Model the browser consuming a modified link without opening another test window.
    dom.window.addEventListener('click', e => e.preventDefault(), { once: true });
    let intercepted;
    dom.document.addEventListener('click', e => { intercepted = e.defaultPrevented; }, { once: true });
    dom.root.querySelector('span').dispatchEvent(event);
    return intercepted;
  };
  assert.equal(click({ ctrlKey: true }), false);
  assert.deepEqual(visited, []);
  assert.equal(click({}), true);
  assert.deepEqual(visited, ['?room=ROOM01']);
  dom.window.history.replaceState(null, '', '/arena');
  dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
  assert.deepEqual(visited, ['?room=ROOM01', '']);
});

function shell(t, { reduced = false } = {}) {
  const dom = roomDom(t);
  const media = query => ({ matches: query.includes('reduce') ? reduced : query.includes('fine'), addEventListener() {} });
  Object.defineProperty(dom.window, 'matchMedia', { configurable: true, value: media });
  dom.document.body.className = 'arena-body';
  dom.document.body.dataset.arenaEntry = 'loading';
  dom.document.body.insertAdjacentHTML('beforeend', markup);
  return dom;
}

test('forest entry: reduced motion skips the loader and the curtains entirely', async t => {
  const dom = shell(t, { reduced: true });
  const { startArenaEntry } = await loadRoomModule(t, 'shell/arena-entry.ts');
  startArenaEntry();
  assert.equal(dom.document.body.dataset.arenaEntry, 'ready');
  assert.equal(dom.document.querySelector('.arena-loader').getAttribute('aria-busy'), 'false');
});

test('forest entry: the loader waits for the first real screen, never for slow pictures beyond its short limit', async t => {
  const dom = shell(t);
  const { startArenaEntry } = await loadRoomModule(t, 'shell/arena-entry.ts');
  startArenaEntry({ pictureWaitMs: 15, skipAfterMs: 5 });
  await wait(30);
  assert.equal(dom.document.body.dataset.arenaEntry, 'loading', 'the room is still loading its data');
  assert.equal(dom.document.querySelector('[data-entry-skip]').hidden, false, 'a slow start offers the skip button');
  const app = dom.document.getElementById('room-app');
  app.innerHTML = '<div class="room-shell">房间</div>';
  await wait(40);
  assert.equal(dom.document.body.dataset.arenaEntry, 'ready', 'pictures that did not arrive in time are skipped, not awaited');
});

test('forest entry: the skip button enters at once', async t => {
  const dom = shell(t);
  const { startArenaEntry } = await loadRoomModule(t, 'shell/arena-entry.ts');
  startArenaEntry({ skipAfterMs: 0 });
  await wait(5);
  await dom.act(() => dom.document.querySelector('[data-entry-skip]').click());
  assert.equal(dom.document.body.dataset.arenaEntry, 'ready');
});

test('cloud world: the camera follows the hall and then the room, and only a fine pointer drifts the sky', async t => {
  const dom = shell(t);
  const { startArenaWorld } = await loadRoomModule(t, 'shell/arena-world.ts');
  const app = dom.document.getElementById('room-app');
  app.innerHTML = '<div class="arena-hall">大厅</div>';
  startArenaWorld();
  assert.equal(dom.document.body.dataset.arenaLayer, 'hall');
  app.innerHTML = '<div class="room-shell">房间</div>';
  await wait(5);
  assert.equal(dom.document.body.dataset.arenaLayer, 'room');
  const move = pointerType => {
    const event = new dom.window.MouseEvent('pointermove', { clientX: 0, clientY: 0 });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    dom.window.dispatchEvent(event);
  };
  move('touch');
  await wait(40);
  assert.equal(dom.document.body.style.getPropertyValue('--arena-pointer-x'), '');
  move('mouse');
  await wait(60);
  assert.ok(Number(dom.document.body.style.getPropertyValue('--arena-pointer-x')) < 0, 'the sky drifts toward the pointer');
});
