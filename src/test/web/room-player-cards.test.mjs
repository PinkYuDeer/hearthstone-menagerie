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

test('积分榜 before scores: each player turns through public achievements every two seconds; hovering holds it with its own tip',
  async t => {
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
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    // Math.random .5: the card starts on its first medal, half a period (1 s) from its first turn.
    t.mock.method(Math, 'random', () => .5);
    const dom = roomDom(t), { PlayerCards } = await loadRoomModule(t, 'components/player-cards.tsx');
    dom.mount(PlayerCards, { display });
    await dom.act(async () => { await new Promise(resolve => setImmediate(resolve)); });
    const panel = dom.root.querySelector('[aria-label="积分榜"]');
    assert.equal(panel.querySelector('h2').textContent, '积分榜');
    assert.equal(panel.querySelector('.room-scoreboard-title span').textContent, '首局结束后显示积分');
    assert.ok(asked.includes(first.name) && asked.includes(second.name), 'every player\'s public profile is read');
    const card = person => [...panel.querySelectorAll('.room-player-card')].find(item => item.textContent.includes(person.name));
    const medal = () => card(first).querySelector('.room-player-card-medal');
    const tip = () => medal().querySelector('[role="tooltip"]').textContent;
    assert.equal(medal().dataset.rarity, 'mythic');
    assert.equal(tip(), '玩法的起点。');
    assert.ok(medal().querySelector('.room-player-card-timer'), 'a countdown line runs under the medal');
    // A player with no public achievement shows the default card and its nudge.
    assert.match(card(second).querySelector('.room-player-card-medal.is-default').textContent, /动物园新面孔继续参与动物园/);
    await dom.act(() => t.mock.timers.tick(999));
    assert.equal(medal().dataset.rarity, 'mythic');
    await dom.act(() => t.mock.timers.tick(1));
    assert.equal(medal().dataset.rarity, 'rare');
    assert.equal(tip(), '最早的园长。', 'the tip turns with the medal');
    // Hovering holds the medal, however long; leaving resumes with the time that was left.
    await dom.act(() => t.mock.timers.tick(500));
    await dom.act(() => card(first).dispatchEvent(new dom.window.MouseEvent('mouseenter')));
    assert.ok(card(first).hasAttribute('data-held'));
    await dom.act(() => t.mock.timers.tick(5000));
    assert.equal(medal().dataset.rarity, 'rare');
    await dom.act(() => card(first).dispatchEvent(new dom.window.MouseEvent('mouseleave')));
    await dom.act(() => t.mock.timers.tick(1499));
    assert.equal(medal().dataset.rarity, 'rare');
    await dom.act(() => t.mock.timers.tick(1));
    assert.equal(medal().dataset.rarity, 'mythic');
  });

test('积分榜 before scores: a shuffled order shows every medal once before any repeats', async t => {
  const { display } = roomSample('draw-phase-judge');
  const [first] = [...display.participants].sort((a, b) => a.seat - b.seat);
  const ids = ['a', 'b', 'c', 'd', 'e'];
  globalThis.ZOO_ACHIEVEMENTS = ids.map(id => ({ id, title: id, category: 'identity' }));
  globalThis.ZooAchievementRenderer = { ...renderer, achievementTitle: item => item.id, achievementRarity: () => undefined };
  t.after(() => {
    delete globalThis.ZOO_ACHIEVEMENTS;
    delete globalThis.ZooAchievementRenderer;
  });
  t.mock.method(globalThis, 'fetch', async url => new URL(url, 'http://localhost').searchParams.get('name') === first.name
    ? Response.json({ account: { achievements: ids.map(id => ({ id })) } }) : new Response('{}', { status: 404 }));
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const dom = roomDom(t), { PlayerCards } = await loadRoomModule(t, 'components/player-cards.tsx');
  dom.mount(PlayerCards, { display });
  await dom.act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  const shown = () => [...dom.root.querySelectorAll('.room-player-card')].find(item => item.textContent.includes(first.name))
    .querySelector('.room-player-card-medal strong').textContent;
  const seen = [shown()];
  for (let turn = 0; turn < 4; turn++) {
    await dom.act(() => t.mock.timers.tick(2000));
    seen.push(shown());
  }
  assert.deepEqual([...seen].sort(), ids, 'five turns, five different medals');
});
