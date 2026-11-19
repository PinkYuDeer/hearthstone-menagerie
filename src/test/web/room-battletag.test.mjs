import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const page = { history: [], referees: [], resultConflicts: [], scores: [], standings: [], symbiosis: null };
function clipboard(t, dom, fail = false) {
  const written = [];
  Object.defineProperty(dom.window.navigator, 'clipboard', { configurable: true, value: { writeText: async text => {
    if (fail) throw new Error('denied');
    written.push(text);
  } } });
  t.after(() => { delete dom.window.navigator.clipboard; });
  return written;
}
const click = (dom, node) => dom.act(async () => {
  node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  await new Promise(resolve => setTimeout(resolve, 0));
});

test('draw: clicking a seat card copies the Battle.net ID; its own controls and links do not', async t => {
  const { display, control, registrations } = roomSample('draw-phase-player');
  const dom = roomDom(t), { Draw } = await loadRoomModule(t, 'phases/draw.tsx');
  const written = clipboard(t, dom);
  dom.mount(Draw, { display: { ...page, ...display }, control, registrations, busy: false, submit: async () => undefined });
  const person = display.participants[0];
  const card = dom.root.querySelector(`li[data-player-id="${person.id}"]`);
  assert.equal(card.tabIndex, 0);
  assert.match(card.querySelector('.battletag-hint').textContent, /点击卡片空白区域复制选手战网ID/);
  await click(dom, card);
  assert.deepEqual(written, [person.name]);
  assert.equal(card.querySelector('[role="status"]').textContent, `已复制 ${person.name}`);
  const link = card.querySelector('a.profile-name-link');
  assert.equal(link.getAttribute('href'), `/p/${encodeURIComponent(person.name)}`);
  assert.equal(link.getAttribute('target'), '_blank');
  link.addEventListener('click', event => event.preventDefault());
  await click(dom, link);
  assert.equal(written.length, 1, 'following the profile link is not a copy');
});

test('pregame: a name that is not a complete Battle.net ID has no profile link and says it cannot be copied', async t => {
  const { display, control, registrations } = roomSample('pregame-display-player');
  const dom = roomDom(t), { Pregame } = await loadRoomModule(t, 'phases/pregame.tsx');
  const written = clipboard(t, dom);
  dom.mount(Pregame, { display: { ...page, ...display }, control, registrations, busy: false, submit: async () => undefined });
  const card = dom.root.querySelector('[aria-label="本局身份"] li[data-copy-battletag]');
  assert.equal(card.querySelector('a.profile-name-link'), null);
  await click(dom, card);
  assert.deepEqual(written, []);
  assert.match(card.querySelector('[role="status"]').textContent, /尚未填写完整战网 ID/);
});

test('lobby: an isolated demo room keeps names plain; a failed clipboard still shows the ID to copy by hand', async t => {
  const { display, control, registrations } = roomSample('lobby-display-judge');
  const dom = roomDom(t), { Lobby } = await loadRoomModule(t, 'phases/lobby.tsx');
  clipboard(t, dom, true);
  const props = { display: { ...page, ...display }, control, registrations, busy: false, submit: async () => undefined };
  dom.mount(Lobby, { ...props, isolated: true });
  assert.equal(dom.root.querySelector('a.profile-name-link'), null);
  const card = dom.root.querySelector('li.lobby-seat[data-copy-battletag]');
  await click(dom, card);
  assert.equal(card.querySelector('[role="status"]').textContent, `无法写入剪贴板，选手战网 ID：${display.participants[0].name}`);
  dom.mount(Lobby, props);
  assert.ok(dom.root.querySelector('li.lobby-seat a.profile-name-link'));
  assert.equal(dom.root.querySelectorAll('li.lobby-seat[data-copy-battletag]').length, 1, 'empty seats copy nothing');
});
