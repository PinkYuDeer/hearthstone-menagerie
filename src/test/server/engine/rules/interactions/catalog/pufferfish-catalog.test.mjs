import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnimalCatalogSeed } from '#server/engine/animal-catalog.mjs';
import { productionAnimalKeys, productionAnimalNames, productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { RULES_VERSION, animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { deriveScores } from '#server/engine/rules/index.mjs';
import { projectSkillNotices } from '#server/engine/room/projections/notice-projection.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// The production seed API reads the same generated public catalog as the web
// build, including release badges and ordering. Assertions inspect public data only.
const seed = createAnimalCatalogSeed();
const puffer = seed.roles.find(role => role.key === 'pufferfish');

// test-rules-allow: text — user-approved catalog alignment to README 4.2/4.5
// and facts guard 3/4 is specifically a wording/meaning requirement.
test('pufferfish catalog: real death and next-recruit facts replace kill attribution and pre-blast entry prerequisites', () => {
  assert.match(puffer.brief, /真实死亡/);
  assert.match(puffer.brief, /下一回合/);
  assert.match(puffer.rules, /死亡回合/);
  assert.match(puffer.rules, /下一回合招募开始/);
  assert.match(puffer.rules, /投降/);
  assert.match(puffer.rules, /自伤/);
  assert.match(puffer.note, /通用事实/);
  assert.match(puffer.note, /不补造.*击杀/);
  assert.match(puffer.note, /缺证.*待补证/);
  const text = [puffer.brief, puffer.rules, puffer.note, ...puffer.interactions].join('\n');
  assert.doesNotMatch(text, /被其他玩家真实击杀时引爆|被击杀引爆|自杀不触发|爆炸前.*名次|主体被击杀触发/);
});

test('pufferfish catalog: simultaneous natural deaths and protected survivors retain the confirmed interaction boundaries', () => {
  const text = puffer.interactions.join('\n');
  assert.match(text, /同回合多个本技能主体自然死亡时.*名次更靠后者先爆炸/);
  assert.match(text, /已出局者保留顺序、不随反弹翻转或复活/);
  assert.match(text, /被先前爆炸淘汰者不再触发/);
  assert.match(text, /先免疫后反弹，免疫者直接幸存、不再处理反弹/);
  assert.match(text, /反弹作用于技能主体时.*倒序/);
  assert.match(text, /作用于其他存活者时使其幸存/);
  assert.match(text, /多名幸存者继续游戏/);
  assert.match(text, /奇数反转、偶数恢复/);
  assert.match(text, /首局默认从第 9 回合起/);
});

test('shipped catalog: all animal identities and global reference sections remain complete', () => {
  assert.equal(seed.roles.length, productionAnimalKeys().length);
  assert.deepEqual(new Set(seed.roles.map(role => role.key)), new Set(productionAnimalKeys()));
  for (const key of productionAnimalKeys()) {
    const role = seed.roles.find(row => row.key === key);
    assert.equal(role.name, productionAnimalNames()[key]);
    for (const field of ['title', 'skill', 'effect', 'brief', 'when', 'rules', 'note', 'position'])
      assert.equal(typeof role[field], 'string');
    assert.ok(role.interactions.length > 0);
  }
  assert.deepEqual(Object.keys(seed.globals).sort(), ['ZOO_GOD', 'ZOO_INTERACTION_MECHANISMS', 'ZOO_RELEASES', 'ZOO_TIMINGS', 'ZOO_TRIBES', 'ZOO_VERSION']);
  assert.equal(seed.globals.ZOO_VERSION, RULES_VERSION);
  assert.equal(seed.globals.ZOO_GOD.id, 'god');
  assert.ok(seed.globals.ZOO_TIMINGS.some(timing => timing.ids.includes(puffer.id)));
  assert.equal(puffer.name, '河豚');
  assert.equal(puffer.emoji, '🐡');
  assert.equal(puffer.title, '爆裂终局');
  assert.equal(puffer.skill, '毒液飞溅');
});

test('pufferfish catalog facts: public non-combat death waits for physical next board, then projects the real blast notice', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear' } });
  g.start();
  const notices = () => projectSkillNotices(g.room(), deriveScores(productionRuleSet(), g.room()), { isJudge: true })
    .filter(notice => animalKeyOf(notice.animalKey) === 'pufferfish');
  assert.deepEqual(notices(), []);
  g.action(g.judge, 'record_rule_fact', { kind: 'eliminationRound', key: { playerId: g.ids[0] },
    value: { gameRound: 10 }, operationId: 'catalog-natural-death-fact' });
  const waiting = notices();
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].sourceId, g.ids[0]);
  assert.equal(waiting[0].awaitingRankings, true);
  assert.equal(deriveScores(productionRuleSet(), g.room()).blasts.length, 0);
  g.action(g.judge, 'record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 11 },
    value: { players: [...g.ids.slice(1), g.ids[0]].map((playerId, index) => ({ playerId, place: index + 1,
      health: playerId === g.ids[0] ? 0 : 20 })) }, operationId: 'catalog-next-recruit-board' });
  const derived = notices();
  assert.equal(derived.length, 1);
  assert.equal(derived[0].awaitingRankings, false);
  assert.deepEqual(derived[0].survivingPlayerIds, [g.ids[1]]);
  assert.equal(g.room().current.records.facts.combatEvents.length, 0);
  assert.match(puffer.rules, /下一回合招募开始/);
});
