import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const sources = ['achievements.js', 'achievement-renderer.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const newIds = ['golden_miner', 'deer_spirit_guardian', 'king_of_forest', 'jungle_king_wolf', 'being_targeted'];
const fixture = (fetch = async () => ({ ok:true, json:async () => ({ totalPlayers:100, achievements:[] }) })) => {
  const requests = [], scope = { fetch: (...args) => { requests.push(args); return fetch(...args); } };
  runInNewContext(sources, scope);
  return { renderer:scope.ZooAchievementRenderer, definitions:Array.from(scope.ZOO_ACHIEVEMENTS), requests };
};
const card = (sections, id) => Object.values(sections).map(section => section.html).join('')
  .match(new RegExp('<(article|a)\\b[^>]*data-achievement-id="' + id + '"[^]*?<\\/\\1>'))?.[0];
const statsFor = (ids, percentage, totalPlayers = 100) => ({ totalPlayers,
  achievements:ids.map(id => ({ id, unlockedPlayers:Math.round(totalPlayers * percentage / 100), percentage })) });

test('accepted milestones show locked cards in the catalog and only earned cards on profiles', () => {
  const { renderer, definitions, requests } = fixture();
  const locked = renderer.render(null, { mode:'catalog' });
  assert.equal(renderer.render(null).gameplay.html, '');
  const earned = renderer.render({ achievements:newIds.map(id => ({ id, count:1, earnedAt:'2026-10-15' })) });
  assert.deepEqual(Array.from(earned.gameplay.items, item => item.id), newIds);
  for (const id of newIds) {
    assert.equal(definitions.filter(item => item.id === id).length, 1);
    assert.match(card(locked, id), /待解锁/);
    assert.doesNotMatch(card(locked, id), /is-earned|account-achievement-repeat/);
    assert.match(card(earned, id), /is-earned/);
    assert.doesNotMatch(card(earned, id), /account-achievement-repeat/);
    if (['deer_spirit_guardian', 'king_of_forest', 'jungle_king_wolf'].includes(id)) {
      assert.match(card(locked, id), /鹦鹉复制或上帝借用技能达成时同样有效/);
    }
  }
  assert.match(card(locked, 'golden_miner'), /至少达到 18，由裁判确认/);
  assert.doesNotMatch(card(locked, 'golden_miner'), /鹦鹉复制|上帝借用/);
  assert.match(card(locked, 'deer_spirit_guardian'), /2 或 3[\s\S]*7 或 9/);
  assert.match(card(locked, 'king_of_forest'), /仅剩两名[\s\S]*第二名[\s\S]*冠军/);
  assert.match(card(locked, 'jungle_king_wolf'), /真正击杀全部 3 个指定目标/);
  assert.match(card(locked, 'being_targeted'), /BO2[\s\S]*完整赛事[\s\S]*至少参赛 2 局[\s\S]*第 8 名[\s\S]*每局最终结算分都为负/);
  assert.deepEqual(requests, [], 'rendering conditions never fetches aggregate statistics');
});

test('repeated awards show an accessible count in all three categories only above one', () => {
  const { renderer } = fixture(), ids = ['golden_miner', 'player_tutorial', 'sponsor'];
  for (const count of [undefined, 0, 1, 2, 7, -1, 1.5, '3', Infinity, NaN]) {
    const sections = renderer.render({ achievements:ids.map(id => ({ id, count })) });
    for (const id of ids) {
      const markup = card(sections, id);
      if (Number.isSafeInteger(count) && count > 1) {
        assert.match(markup, new RegExp('aria-label="累计达成 ' + count + ' 次"'));
        assert.ok(markup.includes('×' + count + '</span>'));
      } else assert.doesNotMatch(markup, /account-achievement-repeat|累计达成|×1/);
    }
  }
});

test('global rarity follows every percentage threshold for locked and unlocked achievements', () => {
  const { renderer } = fixture();
  for (const [percentage, id, label] of [[100,'common','常见'], [50,'common','常见'], [49.99,'uncommon','少见'],
    [20,'uncommon','少见'], [19.99,'rare','稀有'], [5,'rare','稀有'], [4.99,'epic','史诗'],
    [1,'epic','史诗'], [.99,'legendary','传说'], [0,'legendary','传说']]) {
    const achievementStats = statsFor(['golden_miner'], percentage);
    for (const account of [null, { achievements:[{ id:'golden_miner', count:2 }] }]) {
      const markup = card(renderer.render(account, { mode:account ? 'profile' : 'catalog', achievementStats }), 'golden_miner');
      assert.match(markup, new RegExp('data-rarity="' + id + '"[^>]*>' + label + '<'));
      assert.ok(markup.includes(`全球 ${percentage}% 已解锁`));
    }
  }
});

test('statistics appear on certificates, identity cards and gameplay without changing unlock state', () => {
  const { renderer } = fixture(), ids = ['golden_miner', 'player_tutorial', 'sponsor'];
  const sections = renderer.render(null, { mode:'catalog', achievementStats:statsFor(ids, 12.5) });
  for (const id of ids) {
    assert.match(card(sections, id), /data-rarity="rare"/);
    assert.match(card(sections, id), /全球 12.5% 已解锁/);
    assert.doesNotMatch(card(sections, id), /is-earned|account-achievement-repeat/);
  }
});

test('unavailable, empty and malformed statistics omit rarity and percentages instead of inventing zeros', () => {
  const { renderer } = fixture();
  for (const achievementStats of [undefined, null, {}, { totalPlayers:100, achievements:[null] }, { totalPlayers:0, achievements:[{ id:'golden_miner', percentage:0 }] },
    statsFor(['other'], 10), statsFor(['golden_miner'], undefined), statsFor(['golden_miner'], null),
    statsFor(['golden_miner'], '25'), statsFor(['golden_miner'], Infinity), statsFor(['golden_miner'], -1),
    statsFor(['golden_miner'], 101), statsFor(['golden_miner'], 25, -1)]) {
    assert.doesNotMatch(card(renderer.render(null, { mode:'catalog', achievementStats }), 'golden_miner'),
      /account-achievement-meta|全球|data-rarity=/);
  }
  assert.match(card(renderer.render(null, { mode:'catalog', achievementStats:statsFor(['golden_miner'], .001) }), 'golden_miner'),
    /全球 &lt;0.01% 已解锁/);
});

test('global statistics never reveal hidden public achievements or repeat counts', () => {
  const { renderer } = fixture(), ids = ['golden_miner', 'sponsor', 'player_tutorial'];
  const account = { privacy:{ hideAchievements:true }, achievements:ids.map(id => ({ id, count:3 })) };
  const sections = renderer.render(account, { publicProfile:true, achievementStats:statsFor(ids, 12.5) });
  assert.equal(sections.gameplay.html, '');
  assert.equal(sections.identity.html, '');
  assert.match(card(sections, 'player_tutorial'), /毕业认证/);
  assert.doesNotMatch(Object.values(sections).map(section => section.html).join(''), /黄金矿工|赞助者|赞助伙伴/);
});

test('aggregate loading starts explicitly and reuses one pending and completed same-origin request', async () => {
  let release;
  const { renderer, requests } = fixture(() => new Promise(resolve => { release = resolve; }));
  renderer.render(null);
  assert.equal(requests.length, 0);
  const first = renderer.loadStats(), second = renderer.loadStats();
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/api/account/achievements');
  assert.equal(requests[0][1].credentials, 'same-origin');
  assert.equal(requests[0][1].cache, 'no-store');
  const data = statsFor(['golden_miner'], 10);
  release({ ok:true, json:async () => data });
  assert.equal(await first, data);
  assert.equal(await renderer.loadStats(), data);
  assert.equal(requests.length, 1);
});

test('aggregate failures stay silent and repeated views do not retry the failed request', async () => {
  for (const response of [async () => { throw new Error('offline'); }, async () => ({ ok:false }),
    async () => ({ ok:true, json:async () => { throw new Error('invalid JSON'); } }),
    async () => ({ ok:true, json:async () => ({}) })]) {
    const { renderer, requests } = fixture(response);
    assert.equal(await renderer.loadStats(), null);
    assert.equal(await renderer.loadStats(), null);
    assert.equal(requests.length, 1);
  }
});
