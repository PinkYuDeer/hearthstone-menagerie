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
        assert.match(markup, new RegExp('aria-label="累计解锁 ' + count + ' 次"'));
        assert.ok(markup.includes('×' + count + '</small></h3>'), 'repeat count sits immediately after the achievement title');
      } else assert.doesNotMatch(markup, /account-achievement-repeat|累计解锁|×1/);
    }
  }
});

test('fixed rarity follows achievement difficulty while global percentage remains separate', () => {
  const { renderer } = fixture();
  for (const percentage of [100, 50, 12.5, 0]) {
    const achievementStats = statsFor(['golden_miner'], percentage);
    for (const account of [null, { achievements:[{ id:'golden_miner', count:2 }] }]) {
      const markup = card(renderer.render(account, { mode:account ? 'profile' : 'catalog', achievementStats }), 'golden_miner');
      assert.match(markup, /data-rarity="uncommon"/);
      assert.match(markup, /data-rarity="uncommon"[^>]*>[^]*优秀/);
      assert.ok(markup.includes(`全园 ${percentage}% 已解锁`));
    }
  }
});

test('unlock rates appear on certificates and gameplay while identity rarity has no percentage', () => {
  const { renderer } = fixture(), ids = ['golden_miner', 'player_tutorial', 'sponsor'];
  const sections = renderer.render(null, { mode:'catalog', achievementStats:statsFor(ids, 12.5) });
  for (const id of ids) {
    const markup = card(sections, id);
    if (id === 'golden_miner') assert.match(markup, /data-rarity="uncommon"/);
    if (id === 'sponsor') assert.match(markup, /data-rarity="epic"/);
    if (id === 'player_tutorial') assert.match(markup, /data-rarity="uncommon"/);
    if (id === 'sponsor') assert.doesNotMatch(markup, /account-achievement-global|全园/);
    else assert.match(markup, /全园 12\.5% 已解锁/);
    assert.doesNotMatch(card(sections, id), /is-earned|account-achievement-repeat/);
  }
});

test('unavailable, empty and malformed statistics retain fixed rarity without inventing percentages', () => {
  const { renderer } = fixture();
  for (const achievementStats of [undefined, null, {}, { totalPlayers:100, achievements:[null] }, { totalPlayers:0, achievements:[{ id:'golden_miner', percentage:0 }] },
    statsFor(['other'], 10), statsFor(['golden_miner'], undefined), statsFor(['golden_miner'], null),
    statsFor(['golden_miner'], '25'), statsFor(['golden_miner'], Infinity), statsFor(['golden_miner'], -1),
    statsFor(['golden_miner'], 101), statsFor(['golden_miner'], 25, -1)]) {
    const markup = card(renderer.render(null, { mode:'catalog', achievementStats }), 'golden_miner');
    assert.doesNotMatch(markup, /account-achievement-global|全园/);
    assert.match(markup, /data-rarity="uncommon"/);
  }
  assert.match(card(renderer.render(null, { mode:'catalog', achievementStats:statsFor(['golden_miner'], .001) }), 'golden_miner'),
    /全园 &lt;0.01% 已解锁/);
});

test('all difficulty grades stay fixed as the registered population and unlock percentage change', () => {
  const { renderer } = fixture();
  const grades = {
    great_sage_monkey:'mythic', true_five_virtues_rooster:'uncommon', faux_five_virtues_rooster:'uncommon',
    unlucky_mandarin_ducks:'common', flying_together_mandarin_ducks:'uncommon', golden_miner:'uncommon',
    million_pounds:'legendary', deer_spirit_guardian:'rare', king_of_forest:'rare', jungle_king_wolf:'epic', being_targeted:'common',
    founder:'mythic', tavern_founder:'mythic', developer:'legendary', management:'epic', sponsor:'epic', co_creator:'rare', beta:'epic',
  };
  for (const [id, rarity] of Object.entries(grades)) for (const percentage of [0, .2, 4, 25, 100]) {
    const account = { achievements:[{ id, count:2 }] };
    for (const options of [{}, { publicProfile:true }, { mode:'catalog' }]) {
      const sections = renderer.render(account, { ...options, achievementStats:statsFor([id], percentage) });
      const markup = card(sections, id);
      assert.ok(markup, id);
      assert.match(markup, new RegExp('data-achievement-id="' + id + '"[^>]*data-rarity="' + rarity + '"'));
      if (['founder','tavern_founder','developer','management','sponsor','co_creator','beta'].includes(id)) {
        assert.doesNotMatch(markup, /account-achievement-global|% 已解锁|全园/, id);
      } else assert.ok(markup.includes(`全园 ${percentage}% 已解锁`), id);
    }
  }
});

test('Million Pounds stays hidden until earned and replaces Golden Miner without inheriting its count', () => {
  const { renderer } = fixture();
  const statistics = statsFor(['golden_miner','million_pounds'], 10);
  for (const account of [null, { achievements:[{ id:'golden_miner', count:7 }] }]) {
    const sections = renderer.render(account, { mode:'catalog', achievementStats:statistics });
    assert.equal(card(sections, 'million_pounds'), undefined);
    assert.ok(card(sections, 'golden_miner'));
  }
  const account = { achievements:[{ id:'golden_miner', count:7 }, { id:'million_pounds', count:2, earnedAt:'2026-10-15' }] };
  for (const options of [{}, { publicProfile:true }, { mode:'catalog' }]) {
    const sections = renderer.render(account, { ...options, achievementStats:statistics });
    assert.equal(card(sections, 'golden_miner'), undefined);
    assert.match(card(sections, 'million_pounds'), /百万英镑[^]*×2<\/small><\/h3>/);
    assert.doesNotMatch(card(sections, 'million_pounds'), /×7/);
    assert.match(card(sections, 'million_pounds'), /你是说\.\.\.你把银行撬开了？[^]*99[^]*data-rarity="legendary"/);
  }
  const hidden = renderer.render({ ...account, privacy:{ hideAchievements:true } }, { publicProfile:true, achievementStats:statistics });
  assert.equal(hidden.gameplay.html, '');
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
