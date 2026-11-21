import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

async function mount(t, name) {
  const { display, control } = roomSample(name);
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  dom.mount(Playing, { display: { referees: [], symbiosis: null, scores: [], history: [], ...display }, control, registrations: [],
    busy: false, submit: async () => assert.fail('viewing is not submitting') });
  return id => dom.root.querySelector(`[aria-label="本局选手"] li[data-participant-id="${id}"] [aria-label="阵容"]`);
}

test('playing judge: the seat card shows the hero portrait, hero power, trinkets, triples, tribe and dark gifts', async t => {
  const seat = await mount(t, 'playing-loadout-judge');
  const a = seat('A');
  assert.ok(a);
  assert.equal(a.querySelector('.seat-loadout-hero strong').textContent, '艾德温·范克里夫');
  assert.match(a.querySelector('.seat-loadout-portrait-art').style.backgroundImage, /TB_BaconShop_HERO_01\.jpg/);
  assert.deepEqual([...a.querySelectorAll('.seat-loadout-card')].map(card => card.getAttribute('aria-label')),
    ['英雄技能：战斗的荣耀', '小饰品：屠夫钩镰']);
  assert.match(a.querySelector('.seat-loadout-card.is-power .seat-loadout-tip').textContent, /永久获得\+1攻击力/);
  assert.equal(a.querySelector('.seat-loadout-counter').title, '三连 2 次');
  assert.equal(a.querySelector('.seat-loadout-tribe').textContent, '野兽3第 3 回合开战');
  const gift = a.querySelector('.seat-loadout-gift');
  assert.equal(gift.querySelector('.seat-loadout-gift-keyword').textContent, '✦进攻献祭 ×2');
  assert.match(gift.querySelector('.seat-loadout-tip').textContent, /亡语/);
  assert.equal(a.closest('ul').querySelectorAll('.seat-loadout-gift').length, 1, 'no other seat has a known board');
});

test('playing judge: a seat whose hero is still being chosen keeps the default portrait and no loadout', async t => {
  const seat = await mount(t, 'playing-loadout-judge');
  assert.equal(seat('C'), null);
  assert.ok(seat('B').querySelector('.seat-loadout-portrait:not(.is-default)'));
});

test('playing observer: no loadout is public before the companion shows one', async t => {
  const seat = await mount(t, 'playing-display-observer');
  for (const id of ['A', 'B']) assert.equal(seat(id), null);
});
