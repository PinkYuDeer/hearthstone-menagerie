import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const definitions = [
  { id: 'founder', title: '动物园玩法创始人', category: 'identity', caption: '玩法的起点。' },
  { id: 'beta', title: '初创园长', category: 'identity', caption: '最早的园长。' },
];
const renderer = {
  achievementIcon: id => `<svg data-icon="${id}"></svg>`,
  achievementTitle: item => definitions.find(row => row.id === item.id)?.title ?? item.id,
  achievementRarity: item => item.id === 'founder' ? { id: 'mythic', label: '神话' } : { id: 'rare', label: '稀有' },
};

test('选手名片: each player turns through public achievements on its own timer; a player without a profile says so', async t => {
  const { display } = roomSample('draw-phase-judge');
  const [first, second] = [...display.participants].sort((a, b) => a.seat - b.seat);
  globalThis.ZOO_ACHIEVEMENTS = definitions;
  globalThis.ZooAchievementRenderer = renderer;
  t.after(() => {
    delete globalThis.ZOO_ACHIEVEMENTS;
    delete globalThis.ZooAchievementRenderer;
  });
  const asked = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const name = new URL(url, 'http://localhost').searchParams.get('name');
    asked.push(name);
    if (name !== first.name) return new Response('{}', { status: 404 });
    return Response.json({ account: { achievements: [{ id: 'founder' }, { id: 'beta' }] } });
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0);
  const dom = roomDom(t), { PlayerCards } = await loadRoomModule(t, 'components/player-cards.tsx');
  dom.mount(PlayerCards, { display });
  await dom.act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  const panel = dom.root.querySelector('[aria-label="选手名片"]');
  assert.equal(panel.querySelector('h2').textContent, '选手名片');
  assert.ok(asked.includes(first.name) && asked.includes(second.name), 'every player\'s public profile is read');
  const card = person => [...panel.querySelectorAll('.room-player-card')].find(item => item.textContent.includes(person.name));
  const medal = () => card(first).querySelector('.room-player-card-medal');
  assert.equal(medal().dataset.rarity, 'mythic');
  assert.match(medal().textContent, /动物园玩法创始人神话/);
  assert.equal(medal().title, '玩法的起点。');
  assert.match(card(first).textContent, /1\/2/);
  assert.equal(card(second).querySelector('.room-player-card-empty').textContent, '暂无公开成就');
  // After its own random wait, the card turns to another public achievement.
  await dom.act(() => t.mock.timers.tick(8000));
  assert.match(medal().textContent, /初创园长稀有/);
  assert.match(card(first).textContent, /2\/2/);
  // Hovering holds the current one.
  await dom.act(() => card(first).dispatchEvent(new dom.window.MouseEvent('mouseenter')));
  await dom.act(() => t.mock.timers.tick(8000));
  assert.match(medal().textContent, /初创园长/);
});
