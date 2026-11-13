import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import lark from '#server/engine/rules/animals/lark.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { projectPublicRoom } from '#test/server/engine/rules/kit/public-projection.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const rulesFor = (...opponents) => createRuleSet([lark, ...opponents], { facts: FACT_DEFINITIONS });
const scores = (result, playerId) => result.effects.filter(effect => effect.kind === 'score'
  && effect.source.animalKey === 'lark' && effect.recipient === playerId).reduce((sum, effect) => sum + effect.delta, 0);
function orderFor(ownRank, targetRank) {
  const rest = ids.filter(id => !['A', 'D'].includes(id));
  return ids.map((_id, index) => index + 1 === ownRank ? 'A' : index + 1 === targetRank ? 'D' : rest.shift());
}
function fixture(source, { ownRank = 4, targetRank = 3, matchRound = 2, terminal = 20, opponents = [] } = {}) {
  const rules = rulesFor(...(source === 'copy' ? [parrot] : []), ...opponents);
  const s = scenario({ id: `lark-${source}`, matchRound, ruleSet: rules }).players(ids);
  if (source === 'native') s.pick('A', 'lark');
  if (source === 'copy') {
    s.pick('A', 'parrot').pick('B', 'lark');
    s.request('A', { mode: 'copy', targetId: 'B' }, { id: 'copy-grant', stage: 'pre' });
  }
  if (source === 'god') s.god('lark', { bind: 'A' });
  const actor = source === 'god' ? 'god' : 'A';
  s.request(actor, { targetId: 'D', ...(source === 'copy' ? { mode: 'use' } : {}) }, { id: 'song', stage: 'pre' });
  s.rankings(orderFor(ownRank, targetRank));
  s.record('game.terminal', { kind: 'rules' }, { gameRound: terminal });
  return { s, rules };
}

for (const source of ['native', 'copy', 'god']) {
  test(`lark/master1107 ${source}: four actual-rank combinations preserve both recipient scores and provenance`, () => {
    const cases = [
      { ownRank: 4, targetRank: 3, expected: [1.5, 2] },
      { ownRank: 5, targetRank: 4, expected: [1, -1] },
      { ownRank: 5, targetRank: 6, expected: [-1, -1.5] },
      { ownRank: 4, targetRank: 5, expected: [-0.5, 0.5] },
    ];
    for (const row of cases) {
      const { s, rules } = fixture(source, row);
      const before = s.productRoom();
      const result = deriveScores(rules, before);
      assert.equal(result.settlement.state, 'ready');
      assert.deepEqual([scores(result, 'A'), scores(result, 'D')], row.expected);
      assert.deepEqual(s.productRoom(), before);
      const effects = result.effects.filter(effect => effect.source.animalKey === 'lark');
      assert.ok(effects.every(effect => effect.source.origin === (source === 'god' ? 'symbiosis' : source)));
      assert.ok(effects.every(effect => effect.source.subjectId === 'A' && effect.source.useId === 'song'));
      if (source === 'copy') assert.ok(effects.every(effect => effect.source.grantUseId === 'copy-grant'));
    }
  });
}

test('lark/master1107 target rules: self and immune target reject at declaration; owner and target intercept independently', () => {
  const rules = rulesFor(bear, turtle, skunk);
  const s = scenario({ ruleSet: rules }).players(ids).pick('A', 'lark').pick('D', 'bear');
  assert.throws(() => s.request('A', { targetId: 'A' }, { stage: 'pre' }), { status: 400 });
  assert.throws(() => s.request('A', { targetId: 'D' }, { stage: 'pre' }), { status: 409 });
  const prepared = fixture('native', { opponents: [turtle, skunk] });
  prepared.s.god('turtle', { bind: 'D', fromRound: 1 });
  prepared.s.pick('C', 'skunk').request('C', { targetId: 'A' }, { id: 'reflection', stage: 'pre' });
  const result = deriveScores(prepared.rules, prepared.s.productRoom());
  assert.equal(result.settlement.state, 'ready');
  assert.equal(scores(result, 'A'), -1.5);
  assert.equal(scores(result, 'D'), 1);
  const rewards = result.effects.filter(effect => effect.reflectionReward === true);
  assert.equal(rewards.length, 1);
  assert.equal(rewards[0].delta, -0.75);
});

test('lark/master1107 first-game symbiosis: prebinding self cancels the whole song; earlier terminal yields no borrowed score', () => {
  const rules = rulesFor();
  const s = scenario({ id: 'lark-unbound', matchRound: 1, ruleSet: rules }).players(ids).god('lark');
  s.request('god', { targetId: 'A' }, { id: 'prebound-song', stage: 'pre' });
  s.god('lark', { bind: 'A', operationId: 'actual-binding' }).rankings(ids);
  s.record('game.terminal', { kind: 'rules' }, { gameRound: 20 });
  const result = deriveScores(rules, s.productRoom());
  assert.equal(result.settlement.state, 'ready');
  assert.equal(result.effects.filter(effect => effect.kind === 'score').length, 0);
  const early = fixture('god', { matchRound: 1, terminal: 8 });
  assert.equal(deriveScores(early.rules, early.s.productRoom()).effects.filter(effect => effect.kind === 'score').length, 0);
});

test('lark/master1107 privacy and missing evidence: hidden target, no notification and unknown-rank gate', () => {
  const { s, rules } = fixture('native');
  const room = s.productRoom();
  const owner = projectPublicRoom(room, { playerId: 'A' });
  const target = projectPublicRoom(room, { playerId: 'D' });
  const judge = projectPublicRoom(room, { isJudge: true });
  assert.equal(owner.current.skills.find(use => use.id === 'song').payload.targetId, 'D');
  assert.equal(judge.current.skills.find(use => use.id === 'song').payload.targetId, 'D');
  assert.equal(target.current.skills.find(use => use.id === 'song').payload?.targetId, undefined);
  assert.equal(lark.execution, undefined);
  const result = deriveScores(rules, s.withoutFacts('placement.final').productRoom());
  assert.equal(result.settlement.state, 'blocked');
  assert.ok(result.needs.some(need => need.query.kind === 'placement.final'));
});

// test-rules-allow: text — task8 requires the complete master7be6c54e public object to stay byte-for-byte in value.
test('lark master catalog and photo: original public fields remain exact and binary photo retains its SHA-256', async () => {
  assert.deepEqual(lark.catalog, {
    id: 29, name: '百灵鸟', emoji: '🐦', title: '倾喉而歌', status: '新角色', skill: '吟唱', effect: '这次，为你展喉',
    brief: '赛前偷偷选一人，唱首歌给他听。最后看双方各自是否进入前四，结算加减分。',
    when: '赛前申报',
    rules: '赛前秘密指定一名其他选手为吟唱对象，由裁判确认；目标在结算前保密。'
      + '结算时按双方最终实际名次判定（第 1–4 名为前四，第 5–8 名为后四）：'
      + '都前四，你 +1.5、其 +2；你后四其前四，你 +1、其 −1；都后四，你 −1、其 −1.5；你前四其后四，你 −0.5、其 +0.5。',
    note: '目标在结算前仅本人和裁判可见，无需通知目标；结算按双方最终实际名次自动计分。',
    position: '这次，为你展喉。',
    interactions: [
      '吟唱给你和目标的两条积分分别属于各自的动物技能分，按接收者处理熊「巨型」、乌龟「玄甲回响」与臭鼬「反弹」；'
        + '臭鼬「反弹」按分数取反，施加者获得反转后变化的一半。',
      '受熊「巨型」保护的选手不能被选为吟唱对象。名次判定按最终实际名次，不受大象「庇护」、鼠鼠「偷梁换柱」等积分调换影响。',
      '鹦鹉「复制」取得吟唱时，以复制者为技能主体并自选对象；上帝「共生」借用时以共生者的名次判定，'
        + '首局预先声明的对象后来成为共生者本人时，整项吟唱失效。',
    ],
    changedVersion: '1107',
    photo: {
      id: 29, src: 'assets/animal-photos/lark.webp',
      source: 'https://commons.wikimedia.org/wiki/File:Crested_lark_singing.jpg',
      author: 'Artemy Voikhansky', license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', position: '50% 40%',
    },
  });
  const photo = await readFile(new URL('../../../../../main/web/assets/animal-photos/lark.webp', import.meta.url));
  assert.equal(createHash('sha256').update(photo).digest('hex'),
    '3574926bfc47610cdd4da618dbbcd38a0a13036bc05217b171cacc04d7da6024');
});
