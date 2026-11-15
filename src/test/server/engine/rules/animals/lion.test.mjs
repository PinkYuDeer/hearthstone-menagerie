import { recordCurrentCommandObligations } from '#server/engine/rules/adapters/command-obligations.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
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
  const rules = createRuleSet([lion], { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
  const at = '2026-11-13T00:00:00.000Z', judge = { role: 'judge', id: 'archive-judge' };
  function snapshotFor(targetId) {
    const s = sourceScoreFixture('lion', 'native', { ruleSet: rules });
    s.request('A', { gameRound: 10 }, { id: 'archive-lion', stage: 'during' });
    const boardOrder = [...ids.filter(id => id !== targetId), targetId];
    s.record('board.recruitStart', { gameRound: 11 }, { players: boardOrder.map((playerId, index) =>
      ({ playerId, place: index + 1, health: 30 })) });
    const room = structuredClone(s.productRoom()); room.judges = [judge];
    room.current.obligations = structuredClone(deriveScores(rules, room).obligationState);
    const row = Object.values(room.current.obligations).find(row => row.kind === 'confirmExecution'
      && row.useId === 'archive-lion');
    assert.ok(row, 'the real lion declaration and board publish their execution instruction');
    const scope = roomScope(room), event = { kind: 'confirmExecution', key: row.key, digest: row.digest,
      generation: row.generation, useId: row.useId, instanceId: row.instanceId, scope, audience: row.audience,
      playerIds: [targetId], ...(row.content.executionRange ? { executionRange: row.content.executionRange } : {}) };
    const recorded = recordCurrentCommandObligations({ room, events: [event], actor: judge, at,
      id: `archive-lion-execution-${targetId}` });
    const { generation, history: _history, receipts: _receipts, state: _state, ...definition } = row;
    room.current.records.receipts.executionConfirmations = structuredClone(recorded.executionConfirmations);
    room.current.records.receipts.obligations = { [row.key]: { generation,
      receipts: structuredClone(recorded.obligations[row.key].receipts), history: [{
        id: `archive-lion-definition-${targetId}`, kind: 'defined', at, scope, generation,
        definition: structuredClone(definition) }] } };
    delete room.current.obligations; room.current.confirmedAt = at;
    return room;
  }
  const snapshot = snapshotFor('A'), declaration = snapshot.current.records.declarations.uses[0];
  const instance = { instanceId: 'native:A:lion', subject: 'A', origin: 'native' };
  const review = snapshot.current.records.decisions.declarationReviews.find(row => row.id === declaration.id);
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
  const duel = { ...context, snapshot: snapshotFor('B'), result: results.get('A'), helpers: { readers: { archivedExecutionConfirmed,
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
