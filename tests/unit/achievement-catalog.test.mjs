import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS, TUTORIAL_ACHIEVEMENTS } from '../../lib/accounts.mjs';
import { GAMEPLAY_ACHIEVEMENTS } from '../../lib/gameplay-achievements.mjs';
import { COMMEMORATIVE_ACHIEVEMENTS } from '../../lib/commemorative-achievements.mjs';
import { GOD_SERVICE_ACHIEVEMENTS } from '../../lib/god-bureau.mjs';
import { ZOO_CHAIR_ACHIEVEMENTS } from '../../lib/zoo-chair-achievements.mjs';

const scope = {};
runInNewContext(readFileSync(new URL('../../dist/js/achievements.js', import.meta.url), 'utf8'), scope);
const catalog = JSON.parse(JSON.stringify(scope.ZOO_ACHIEVEMENTS));

test('catalog covers each implemented identity, certificate and gameplay achievement once', () => {
  const identityIds = Object.entries(INVITE_TIERS).filter(([, tier]) => tier.achievement).map(([id]) => id);
  const tutorialIds = Object.values(TUTORIAL_ACHIEVEMENTS).map(item => item.id);
  const gameplayIds = Object.keys(GAMEPLAY_ACHIEVEMENTS);
  const expected = {
    identity: [...identityIds, 'co_creator', ...Object.keys(COMMEMORATIVE_ACHIEVEMENTS), ...Object.keys(GOD_SERVICE_ACHIEVEMENTS), ...Object.keys(ZOO_CHAIR_ACHIEVEMENTS)].sort(),
    tutorial: tutorialIds.sort(),
    gameplay: gameplayIds.sort(),
  };
  assert.equal(catalog.length, new Set(catalog.map(item => item.id)).size, 'IDs are unique');
  assert.equal(catalog.length, Object.values(expected).flat().length, 'no unsupported achievement is advertised');
  for (const [category, ids] of Object.entries(expected)) {
    assert.deepEqual(catalog.filter(item => item.category === category).map(item => item.id).sort(), ids);
  }
  for (const item of catalog.filter(item => item.category === 'gameplay')) {
    assert.equal(item.title, GAMEPLAY_ACHIEVEMENTS[item.id].title, item.id);
  }
  for (const id of identityIds) {
    assert.equal(catalog.find(item => item.id === id).title, INVITE_TIERS[id].achievement, id);
  }
  for (const achievement of Object.values(GOD_SERVICE_ACHIEVEMENTS)) {
    const definition = catalog.find(item => item.id === achievement.id);
    assert.equal(definition.title, achievement.title, achievement.id);
    assert.equal(definition.rarity, achievement.rarity, achievement.id);
    assert.equal(definition.godService.requiredTournaments, achievement.minTournaments, achievement.id);
    assert.equal(Object.hasOwn(definition.godService, 'requiredRounds'), false);
    assert.match(definition.descriptionLines[0], /辅助裁判.*场.*赛事/u);
  }
  assert.equal(catalog.find(item => item.id === TUTORIAL_ACHIEVEMENTS.player.id).title, '选手证');
  assert.equal(catalog.find(item => item.id === TUTORIAL_ACHIEVEMENTS.judge.id).title, '裁判证');
});

test('catalog includes the contribution achievement generated from a real account topic award', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db);
  const member = await accounts.register({ name: '图鉴创作者#1014', password: 'Catalog-Creator!2026', inviteCode: accounts.bootstrapInvite().code });
  accounts.recordDiscussionRewards([{ kind: 'topic_author', name: member.account.name,
    sourceId: 'catalog-topic', topicId: 'catalog-topic', title: '图鉴议题' }]);
  const achievement = accounts.profile(member.account.id).achievements.find(item => item.id === 'co_creator');
  assert.ok(achievement, 'accepted self-authored topics really emit the advertised achievement');
  const definition = catalog.find(item => item.id === achievement.id);
  assert.equal(definition.title, achievement.title);
  assert.equal(definition.category, 'identity');
  assert.equal(accounts.profile(member.account.id).collaborationStats.topicAdoptionCount, 1);
});
