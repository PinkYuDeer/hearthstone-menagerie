import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const props = (display, control) => ({ display: { referees: [], symbiosis: null, scores: [], history: [], ...display }, control,
  registrations: [], busy: false, submit: async () => assert.fail('viewing is not submitting') });
const seatOf = (dom, id) => dom.root.querySelector(`[aria-label="对局事实"] li[data-participant-id="${id}"]`);
function reduceMotion(t, reduce) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  globalThis.matchMedia = query => ({ matches: reduce && query.includes('reduce') });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'matchMedia', previous); else delete globalThis.matchMedia; });
}
/** Rows laid out one under another in DOM order, and every started animation recorded. */
function layout(dom) {
  const moves = [], prototype = dom.window.HTMLElement.prototype;
  prototype.getBoundingClientRect = function box() {
    const index = this.dataset?.participantId ? [...this.parentElement.children].indexOf(this) : 0;
    return { left: 0, top: index * 100, width: 100, height: 100, right: 100, bottom: index * 100 + 100 };
  };
  prototype.animate = function animate(frames) { moves.push([this.dataset.participantId, frames[0].transform]); return { cancel() {} }; };
  return moves;
}

test('playing owner and judge: the open hero choice shows face up, the pick highlighted and the others dimmed', async t => {
  const { display, control } = roomSample('playing-hero-preview-judge');
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  dom.mount(Playing, props(display, control));
  const preview = seatOf(dom, 'B').querySelector('.selection-preview');
  assert.equal(preview.getAttribute('aria-label'), '英雄选择 · 开局');
  assert.equal(preview.querySelector('h4').textContent, '已选择英雄 · 开局');
  const cards = [...preview.querySelectorAll('.selection-preview-card')];
  assert.deepEqual(cards.map(card => [card.getAttribute('aria-label').endsWith('已选择'), card.dataset.passed === 'true']),
    [[false, true], [true, false], [false, true], [false, true]]);
  assert.match(cards[0].querySelector('.seat-loadout-portrait-art').style.backgroundImage, /TB_BaconShop_HERO_01\.jpg/);
  assert.equal(cards[1].querySelector('small').textContent, '战斗的荣耀');
  assert.equal(seatOf(dom, 'A').querySelector('.selection-preview'), null, 'a seat without its own choice shows none');
});

for (const reduce of [false, true]) test(`playing: the lineup can follow the live place, rows slide unless motion is reduced (${reduce})`, async t => {
  reduceMotion(t, reduce);
  const { display, control } = roomSample('playing-loadout-judge');
  const seats = display.playing.seats.map((seat, index, all) => ({ ...seat, place: all.length - index }));
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  const moves = layout(dom);
  dom.mount(Playing, props({ ...display, playing: { ...display.playing, seats } }, control));
  const order = () => [...dom.root.querySelectorAll('.playing-lineup-grid > li')].map(row => row.dataset.participantId);
  assert.deepEqual(order(), ['A', 'B', 'C']);
  assert.deepEqual(moves, [], 'the first paint never moves');
  const [byNumber, byPlace] = dom.root.querySelectorAll('[aria-label="选手排列方式"] button');
  dom.act(() => byPlace.click());
  assert.deepEqual(order(), ['C', 'B', 'A']);
  assert.equal(byPlace.getAttribute('aria-pressed'), 'true');
  // The lineup and the facts board slide together.
  const slide = [['C', 'translate(0px, 200px)'], ['A', 'translate(0px, -200px)']];
  assert.deepEqual(moves, reduce ? [] : [...slide, ...slide]);
  dom.act(() => byNumber.click());
  assert.deepEqual(order(), ['A', 'B', 'C']);
});

for (const reduce of [false, true]) test(`playing: a changed loadout cross-fades from a hidden copy unless motion is reduced (${reduce})`, async t => {
  reduceMotion(t, reduce);
  const { display, control } = roomSample('playing-loadout-judge');
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  dom.mount(Playing, props(display, control));
  const seats = display.playing.seats.map(seat => seat.playerId === 'A'
    ? { ...seat, heroCard: { ...seat.heroCard, name: '换了英雄' }, triples: 3 } : seat);
  dom.mount(Playing, props({ ...display, playing: { ...display.playing, seats } }, control));
  const loadout = seatOf(dom, 'A').querySelector('[aria-label="阵容"]');
  assert.equal(loadout.querySelector('.seat-loadout-current .seat-loadout-hero strong').textContent, '换了英雄');
  const previous = loadout.querySelector('.seat-loadout-previous');
  assert.equal(Boolean(previous), !reduce);
  assert.equal(seatOf(dom, 'A').querySelector('.seat-notice')?.textContent ?? null, reduce ? null : '第 3 次三连');
  if (reduce) return;
  assert.equal(previous.getAttribute('aria-hidden'), 'true');
  assert.equal(previous.querySelector('.seat-loadout-hero strong').textContent, '艾德温·范克里夫');
  assert.equal(seatOf(dom, 'B').querySelector('.seat-loadout-previous'), null, 'an unchanged seat does not fade');
  await dom.act(() => wait(500));
  assert.equal(loadout.querySelector('.seat-loadout-previous'), null, 'the copy leaves even without an animation end');
});

test('playing judge: dark gifts draw no particles when motion is reduced', async t => {
  reduceMotion(t, true);
  const { display, control } = roomSample('playing-loadout-judge');
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  dom.mount(Playing, props(display, control));
  assert.ok(seatOf(dom, 'A').querySelector('.seat-loadout-gift'));
  assert.equal(dom.root.querySelector('canvas.dark-gift-motes'), null);
  assert.equal(dom.document.querySelector('script[src="/js/native-keyword-renderer.js"]'), null);
});

for (const reduce of [false, true]) test(`hero portraits land once when everyone has selected (reduced motion ${reduce})`, async t => {
  reduceMotion(t, reduce);
  const { display, control } = roomSample('playing-hero-preview-judge');
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  const moves = layout(dom);
  dom.mount(Playing, props(display, control));
  assert.equal(moves.length, 0);
  const seats = display.playing.seats.map(seat => seat.playerId === 'A' ? { ...seat, hero: '已选择' } : seat);
  const playing = { ...display.playing, seats };
  dom.mount(Playing, props({ ...display, playing }, control));
  assert.equal(moves.length, reduce ? 0 : 1);
  dom.mount(Playing, props({ ...display, playing }, control));
  assert.equal(moves.length, reduce ? 0 : 1);
});
