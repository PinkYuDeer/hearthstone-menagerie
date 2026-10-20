import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const sources = ['achievements.js', 'achievement-renderer.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const expected = [
  ['panda_savior', '救世英熊', 'uncommon'],
  ['turtle_breath', '龟息大法', 'rare'],
  ['chosen_one_koi', '天选之子', 'uncommon'],
  ['bomb_defusal_expert', '拆弹专家', 'uncommon'],
  ['fallen_lion_king', '王者落幕', 'uncommon'],
  ['hello_npc', 'NPC，你好！', 'uncommon'],
  ['mastermind_flamingo', '幕后凶手', 'epic'],
  ['comeback_dog', '逆转乾坤', 'uncommon'],
];

test('new discussion milestones use the confirmed titles and fixed rarities in catalog and profiles', () => {
  const scope = {};
  runInNewContext(sources, scope);
  const renderer = scope.ZooAchievementRenderer;
  const catalog = renderer.render(null, { mode:'catalog' }).gameplay.html;
  assert.equal(renderer.render(null).gameplay.html, '');
  for (const [id, title, rarity] of expected) {
    const definition = scope.ZOO_ACHIEVEMENTS.find(item => item.id === id);
    assert.equal(definition.title, title);
    assert.equal(definition.rarity, rarity);
    assert.equal(definition.category, 'gameplay');
    const card = catalog.match(new RegExp('<article[^>]*data-achievement-id="' + id + '"[^]*?</article>'))?.[0];
    assert.ok(card);
    assert.ok(card.includes(title));
    assert.match(card, new RegExp('data-rarity="' + rarity + '"'));
    assert.match(card, /待解锁/);
    assert.doesNotMatch(card, /sunflower|鲍勃救我|来自|署名/);
    const profile = renderer.render({ achievements:[{ id, earnedAt:'2026-10-17T12:00:00Z', count:2 }] }).gameplay.html;
    assert.match(profile, /is-earned/);
    assert.match(profile, /累计解锁 2 次/);
    assert.match(profile, new RegExp('data-rarity="' + rarity + '"'));
  }
});
