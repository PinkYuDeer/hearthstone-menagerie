import test from 'node:test';
import assert from 'node:assert/strict';
import { protectionPufferFixture, protectionHawkFixture, protectionHawkPicks, protectionHawkFinalize, assertProtectionSeal } from '../helpers/protection-matrix-http-fixture.mjs';
import { pufferQuietThrough, pufferRecruit, pufferAttack, pufferTerminal, pufferFinalize } from '../helpers/pufferfish-http-fixture.mjs';
import { hawkPenalties } from '../helpers/hawk-http-fixture.mjs';
import { bearImmunityWindows, pufferfishExplosions, runtimeSkillEffect, ROLE_NAMES } from '../../lib/skills.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';

const indexOf = (g, ids) => ids.map(id => g.ids.indexOf(id));
const rewards = history => history.results.flatMap(row => row.trace.filter(entry => entry.nonScoreReflection));

test('C11-M01 native/copied bears and self-reflected skunk survive one real blast with exact later ranks and no self reward', async t => {
  const g = await protectionPufferFixture(t, { roles: ['河豚', 'bear', 'parrot', 'skunk', '兔子', '狐狸', '小猫', '兔子'],
    declarations: ids => [{ index: 2, payload: { mode: 'copy', targetId: ids[1] } }, { index: 3, payload: { targetId: ids[3] } }] });
  await pufferQuietThrough(g, 7); await pufferAttack(g, { round: 8 });
  const blast = pufferfishExplosions(g.room())[0];
  await assertProtectionSeal(g);
  assert.deepEqual(new Set(indexOf(g, blast.protectedPlayerIds)), new Set([1, 2, 3]));
  assert.equal(blast.protectionLayers.length, 1); assert.equal(blast.protectionLayers[0].selfReflection, true);
  assert.equal(blast.protectionLayers[0].nonScoreReward, 0);
  assert.equal(g.room().current.rankings.filter(Boolean).length, 5); assert.notEqual(await g.uploadRequired(), false);
  await pufferTerminal(g, { round: 10, order: [2, 1, 3, 4, 5, 6, 7, 0].map(index => g.ids[index]) });
  const expected = [2, 1, 3, 4, 5, 6, 7, 0], history = await pufferFinalize(g, expected);
  assert.equal(history.skills.filter(row => row.playerId === g.ids[2] && row.kind !== 'copy' && row.automatic).length, 1);
  assert.equal(history.combatEvents.length, 1); assert.equal(rewards(history).length, 0);
});

for (const god of ['bear', 'copied-bear']) for (const round of [8, 9])
test(`C11-M02 ${god} real protection at round ${round} uses the actual bound passive window`, async t => {
  const g = await protectionPufferFixture(t, { god,
    roles: ['河豚', god === 'copied-bear' ? 'bear' : '小猫', '小猫', '兔子', '狐狸', '小猫', '兔子', '狐狸'] });
  await pufferQuietThrough(g, 7); await pufferRecruit(g, 8); await g.bindProtectionGod();
  assert.equal(bearImmunityWindows(g.room()).find(row => row.actorType === 'god').fromRound, 9);
  await pufferAttack(g, { round, start: round !== 8, reverse: round === 9, split: round === 9 });
  const blast = pufferfishExplosions(g.room())[0], protectedIndices = [
    ...(god === 'copied-bear' ? [1] : []), ...(round === 9 ? [7] : []),
  ];
  await assertProtectionSeal(g);
  assert.deepEqual(new Set(indexOf(g, blast.protectedPlayerIds)), new Set(protectedIndices));
  assert.equal(blast.protectionLayers.length, 0); assert.equal(effectiveCombatEvents(g.room()).length, 1);
  const protectedOrder = protectedIndices.toReversed(), expected = [...protectedOrder,
    ...[1, 2, 3, 4, 5, 6, 7].filter(index => !protectedIndices.includes(index)), 0];
  if (protectedOrder.length > 1) assert.notEqual(await g.uploadRequired(), false);
  await pufferTerminal(g, { round: round + 2, order: expected.map(index => g.ids[index]) });
  const history = await pufferFinalize(g, expected);
  assert.equal(rewards(history).length, 0);
  const passive = history.skills.filter(row => row.actorType === 'god' && row.kind !== 'copy');
  assert.equal(passive.length, 1); assert.equal(passive[0].playerId, g.ids[7]);
  assert.equal(god === 'copied-bear' ? ROLE_NAMES[passive[0].payload.copiedRoleId] : ROLE_NAMES[passive[0].roleId], '熊');
});

let forwardHawk;
for (const { layers, reverse } of [{ layers: 2, reverse: false }, { layers: 2, reverse: true }, { layers: 3, reverse: true }])
  test(`C12-M04 hawk ${layers} layers use fixed priority with ${reverse ? 'opposite split' : 'forward'} requests and immune original targets`, async t => {
    const g = await protectionHawkFixture(t, { layers, reverse }), use = g.hawkUse();
    const effect = runtimeSkillEffect(g.room(), use), target = effect.executionEffects.find(row => row.originalTargetId === g.ids[6]);
    const immune = effect.executionEffects.find(row => row.originalTargetId === g.ids[4]);
    assert.equal(target.reflectionCount, layers); assert.deepEqual(indexOf(g, target.targetIds), [layers % 2 ? 0 : 6]);
    assert.equal(immune.immune, true); assert.equal(immune.ineffective, true); assert.equal(immune.reflectionCount, 0);
    assert.deepEqual(indexOf(g, target.reflectionLayers.map(layer => layer.sourceId)), layers === 3 ? [1, 2, 7] : [1, 2]);
    const round = layers === 3 ? 9 : 3; await g.through(round);
    const frames = [];
    for (const owner of layers === 3 ? [4, 0] : [4])
      frames.push(...await protectionHawkPicks(g, round, owner, reverse));
    assert.equal(hawkPenalties(g).length, layers === 3 ? 1 : 0);
    if (layers === 3) assert.equal(hawkPenalties(g)[0].playerId, g.ids[0]);
    assert.equal((g.room().current.formalExecutionEvidence ?? []).some(row => row.playerId === g.ids[4]), false);
    await g.replay(frames); await g.restart(); await g.replay(frames); assert.equal(hawkPenalties(g).length, layers === 3 ? 1 : 0);
    const history = await protectionHawkFinalize(g, reverse), expected = layers === 3 ? { 1: 0, 2: 0, 7: 0 } : { 1: -0.5, 2: 0.5 };
    for (const [index, delta] of Object.entries(expected)) {
      const row = history.results.find(value => value.playerId === g.ids[Number(index)]);
      assert.equal(row.skillScore, delta); assert.equal(row.finalScore, row.baseScore + delta);
    }
    const punished = history.results.find(row => row.playerId === g.ids[layers % 2 ? 0 : 6]);
    assert.equal(punished.penaltyScore, layers === 3 ? -3 : 0); assert.equal(punished.finalScore, punished.baseScore - (layers === 3 ? 3 : 0));
    assert.equal(history.results.find(row => row.playerId === g.ids[4]).penaltyScore, 0);
    assert.equal(rewards(history).length, layers === 3 ? 0 : layers); assert(rewards(history).every(row => row.reflectedRequestId === use.id));
    assert.equal(history.formalExecutionEvidence.filter(row => row.requestId === use.id).length, 1);
    assert.equal(history.skills.find(row => row.id === use.id).collaboration.completedAt, null);
    await assertProtectionSeal(g, { hawk: true });
    if (layers === 2) {
      const normalized = { layers: indexOf(g, target.reflectionLayers.map(layer => layer.sourceId)),
        actual: indexOf(g, target.targetIds), results: history.results.toSorted((a, b) => a.rank - b.rank).map(row => ({
          player: g.ids.indexOf(row.playerId), rank: row.rank, base: row.baseScore, skill: row.skillScore,
          penalty: row.penaltyScore, final: row.finalScore })), rewards: rewards(history).map(row => ({
            owner: g.ids.indexOf(row.playerId), delta: row.delta, backlash: row.backlash, layer: row.reflectionLayerIndex })) };
      if (reverse) assert.deepEqual(normalized, forwardHawk, 'the same declarations and facts must keep priority, rewards and archived scores under reversed delivery');
      else forwardHawk = normalized;
    }
  });
