import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeSkillEffect } from '#server/achievements/archived-effects.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { buildRoom } from '#test/server/support/room-builder.mjs';

// 归档技能摘要是唯一区分两种反弹方式的读取方：场内限制被臭鼬反弹时记为限制反转（constraint），
// 积分技能被反弹只翻转分数（flipScore），摘要不报限制反转、不改写作用对象。
// 依据：臭鼬图鉴「指定场内效果反转」与各动物图鉴的反弹交互说明。
// A 持有被测动物，C 的臭鼬反弹 H；第 2 局，免去首局共生时点。
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const others = ids.filter(id => id !== 'A');
const confirmedAt = '2026-11-08T00:00:00.000Z';
const timed = { gameRound: 3, effectiveRound: 4 };

// payload 为 null 表示进入对局自动生效，没有发动申请，只有裁判批准的能力引用。
const ROWS = [
  { title: 'cat 全场禁升、skunk 反弹 H → 全场受限，H 一人记为限制反转', animalKey: 'cat', payload: timed,
    expected: { targetIds: ids, layers: ['reverse'], reversals: [{ targetId: 'H', reversed: true }], changed: true } },
  { title: 'rabbit 全场必升、skunk 反弹 H → 全场受限，H 一人记为限制反转', animalKey: 'rabbit', payload: timed,
    expected: { targetIds: ids, layers: ['reverse'], reversals: [{ targetId: 'H', reversed: true }], changed: true } },
  { title: 'pangolin 除持有者外禁上怪、skunk 反弹 H → 持有者豁免，H 记为限制反转', animalKey: 'pangolin', payload: null,
    expected: { targetIds: others, layers: ['reverse'], reversals: [{ targetId: 'H', reversed: true }], changed: true } },
  { title: 'rhino 除持有者外禁叠甲、skunk 反弹 H → 持有者豁免，H 记为限制反转', animalKey: 'rhino', payload: null,
    expected: { targetIds: others, layers: ['reverse'], reversals: [{ targetId: 'H', reversed: true }], changed: true } },
  { title: 'koala 第 3 回合全员沉睡、skunk 反弹 H → 全员（含自己）受限，H 记为限制反转', animalKey: 'koala', payload: { gameRound: 3 },
    expected: { targetIds: ids, layers: ['reverse'], reversals: [{ targetId: 'H', reversed: true }], changed: true } },
  { title: 'electric-eel 麻痹 H、skunk 反弹 H → 麻痹改由发动者 A 承担', animalKey: 'electric-eel', payload: { ...timed, targetId: 'H' },
    expected: { targetIds: ['A'], layers: ['reverse'], reversals: [], changed: true } },
  { title: 'panda 自动生效、skunk 反弹 H → 只翻分，摘要不报限制反转', animalKey: 'panda', payload: null,
    expected: { targetIds: [], layers: [], reversals: [], changed: false } },
  { title: 'rooster 自动生效、skunk 反弹 H → 只翻分，摘要不报限制反转', animalKey: 'rooster', payload: null,
    expected: { targetIds: [], layers: [], reversals: [], changed: false } },
  { title: 'spider 投毒 H、skunk 反弹 H → 投毒目标仍是 H，摘要不报限制反转', animalKey: 'spider', payload: { targetId: 'H' },
    expected: { targetIds: ['H'], layers: [], reversals: [], changed: false } },
];

function archivedRoom(animalKey) {
  const players = ids.map((id, index) => ({ id, name: id, number: index + 1 }));
  const live = { number: 2, confirmedAt, rankings: [...ids], combatEvents: [], adjustments: {}, notes: {} };
  const draft = { picks: { A: animalKey, C: 'skunk' } };
  return buildRoom({ id: 'archived-reflection', game: 2, players, rulesVersion: '1013', draft, live });
}

for (const { title, animalKey, payload, expected } of ROWS) test(title, () => {
  const room = archivedRoom(animalKey);
  const skunk = submittedUse({ id: 'reverse', playerId: 'C', animalKey: 'skunk', payload: { targetId: 'H' } });
  const use = payload && submittedUse({ id: 'ability', playerId: 'A', animalKey, payload });
  const abilityRef = { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey };
  const review = payload ? { id: 'ability', status: 'approved' } : { id: 'ability', status: 'approved', abilityRef };
  const uses = use ? [use, skunk] : [skunk];
  setDeclarations(room, { uses, reviews: [review, { id: 'reverse', status: 'approved' }] });
  const effect = runtimeSkillEffect(room, use ?? review);
  const reversals = effect.restrictionReversals.map(({ targetId, reversed }) => ({ targetId, reversed }));
  assert.deepEqual({ targetIds: effect.targetIds, layers: effect.reflectionRequestIds, reversals,
    changed: effect.reversalChanged === true }, expected);
  assert.equal(effect.reflected, expected.layers.length > 0);
  assert.equal(effect.ineffective, false);
});
