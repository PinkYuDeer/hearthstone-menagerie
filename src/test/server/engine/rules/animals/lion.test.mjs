import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { archivedExecutionConfirmed } from '#server/engine/record-readers.mjs';
import lion from '#server/engine/rules/animals/lion.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture, ids, order } from '#test/server/engine/rules/support/source-fixture.mjs';

// 原公共来源表三条：声明、完整存活榜、最终分与裁决对象断言均保留。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score lion/${source}: validated declarations and facts → settlement`, () => {
    const rules = createRuleSet([lion, ...(source === 'copy' ? [parrot] : [])],
      { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
    const s = sourceScoreFixture('lion', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { gameRound: 10, ...(source === 'copy' ? { mode: 'use' } : {}) }, { id: 'use:lion', stage: 'during' });
    s.record('board.recruitStart', { gameRound: 11 }, { players: order.map((seat, index) =>
      ({ playerId: ids[seat], place: index + 1, health: 30 })) });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `lion/${source} final score`);
    assert.ok(result.effects.some(row => row.kind === 'constraint' && row.source?.animalKey === 'lion' && row.recipient === 'H'));
  });
}

// 成就最低层：冻结归档中的执行/榜单证明只读；readers由调用方注入，不载全局规则集。
test('lion归档成就：实际自裁有窗口与死亡时点证明；决赛需完整两人生效榜', () => {
  const results = new Map(ids.map((playerId, index) => [playerId, { playerId, rank: index + 1 }]));
  const declaration = submittedUse({ id: 'archive-lion', playerId: 'A', animalKey: 'lion', payload: {} });
  const instance = { instanceId: 'native-lion', subject: 'A', origin: 'native' };
  const review = { id: declaration.id, status: 'approved', lionTargetState: 'bound' };
  const snapshot = { players: ids.map(id => ({ id })), judges: [{ id: 'archive-judge' }], current: {
    confirmedAt: '2026-11-13T00:00:00.000Z', skills: [{ id: declaration.id, collaboration: { playerIds: ['A', 'B'],
      completions: ['A', 'B'].map(playerId => ({ playerId, completedAt: '2026-11-13T00:00:00.000Z',
        completedBy: { role: 'judge', id: 'archive-judge' } })) } }] } };
  const context = { snapshot, results, declaration, instance, review, result: { playerId: 'A', rank: 2 }, data: {},
    fromRound: 9, finalRound: 15, ownerName: 'ArchiveLion', helpers: { readers: { archivedExecutionConfirmed,
      runtimeSkillEffect: () => ({ targetIds: ['A'], effectRound: 11 }),
      eliminationRoundFor: () => 11,
    } } };
  assert.deepEqual(lion.achievements.forUse(context), [{ name: 'ArchiveLion', id: 'fallen_lion_king' }]);
  assert.deepEqual(lion.achievements.forUse({ ...context, fromRound: 12 }), []);
  assert.deepEqual(lion.achievements.forUse({ ...context, helpers: { readers: {
    ...context.helpers.readers, runtimeSkillEffect: () => ({ targetIds: ['A'], effectRound: 11, immune: true }),
  } } }), []);

  const board = { gameRound: 11, phase: 'recruit', boundary: 'round_start', players: [] };
  const binding = { board, boardDigest: 'frozen-board', targetId: 'B' };
  const proof = { state: 'satisfied', boardDigest: 'frozen-board', targetId: 'B', livingPlayerIds: ['A', 'B'] };
  const duel = { ...context, result: results.get('A'), helpers: { readers: { archivedExecutionConfirmed,
    runtimeSkillEffect: () => ({ targetIds: ['B'], effectRound: 11 }),
    eliminationRoundFor: (_snapshot, id) => id === 'B' ? 11 : 10,
    currentLionBinding: () => binding, evaluateLionSurvivorBoard: () => proof,
  } } };
  assert.deepEqual(lion.achievements.forUse(duel), [{ name: 'ArchiveLion', id: 'king_of_forest' }]);
  assert.deepEqual(lion.achievements.forUse({ ...duel, helpers: { readers: {
    ...duel.helpers.readers, evaluateLionSurvivorBoard: () => ({ ...proof, livingPlayerIds: ['A', 'B', 'C'] }),
  } } }), []);
  assert.deepEqual(lion.achievements.forUse({ ...duel, helpers: { readers: {
    ...duel.helpers.readers, eliminationRoundFor: (_snapshot, id) => id === 'B' ? 11 : 12,
  } } }), []);
  const oldDuel = { ...duel, review: { ...review, lionSelection: 'frozen-old-selection' }, helpers: { readers: {
    ...duel.helpers.readers, currentLionBinding() { assert.fail('old frozen selection must not invent a current board'); },
  } } };
  assert.deepEqual(lion.achievements.forUse(oldDuel), [{ name: 'ArchiveLion', id: 'king_of_forest' }]);
});
