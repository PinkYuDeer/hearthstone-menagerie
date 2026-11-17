import { stored } from '#test/server/support/room-builder.mjs';
import { PLAYING_EXECUTION_COMMANDS } from '#server/engine/room/commands/playing-execution.mjs';
import { allocateObligationGenerations } from '#server/engine/room/records/receipts.mjs';
import { projectRoom } from '#server/engine/room/projection.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { archivedExecutionConfirmed } from '#server/engine/rules/adapters/recorded-obligations.mjs';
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
  function snapshotFor(targetId, extraSurvivor = false) {
    const s = sourceScoreFixture('lion', 'native', { ruleSet: rules });
    s.request('A', { gameRound: 10 }, { id: 'archive-lion', stage: 'during' });
    const living = targetId === 'A' ? ids : ['A', ...(extraSurvivor ? ['C'] : []), targetId];
    const boardOrder = [...living.filter(id => id !== targetId), targetId, ...ids.filter(id => !living.includes(id))];
    s.record('board.recruitStart', { gameRound: 11 }, { players: boardOrder.map((playerId, index) =>
      ({ playerId, place: index + 1, health: living.includes(playerId) ? 30 : 0 })) });
    const room = structuredClone(s.clone({ judges: [judge] }).productRoom());
    let sequence = 0;
    const scope = roomScope(room), ctx = { actor: judge, scope, at, id: () => `archive-lion-${targetId}-${++sequence}` };
    const derivation = deriveScores(rules, room);
    const obligationState = allocateObligationGenerations(room, derivation.obligations, scope, at, ctx.id);
    const projected = projectRoom(room, { ...derivation, obligationState });
    stored(room).live.obligations = projected['current.obligations'];
    stored(room).live.ruleProjection = projected['current.ruleProjection'];
    assert.ok(Object.values(stored(room).live.obligations).some(row => row.kind === 'confirmExecution'
      && row.useId === 'archive-lion'), 'the real lion declaration and board publish their execution instruction');
    const notify = PLAYING_EXECUTION_COMMANDS.find(command => command.type === 'notify_skill');
    const notification = { type: notify.type, requestId: 'archive-lion' };
    notify.validate(room, notification, ctx);
    for (const delivery of notify.write(room, notification, ctx).deliveries) {
      const row = stored(room).live.obligations[delivery.key];
      stored(room).live.obligations = recordObligationReceipt(stored(room).live.obligations, { ...delivery,
        id: ctx.id(), at, actorId: 'notification-dispatcher', actorRole: 'system', source: notify.type,
        useId: row.useId, instanceId: row.instanceId, scope, audience: row.audience });
    }
    const complete = PLAYING_EXECUTION_COMMANDS.find(command => command.type === 'complete_skill_collaboration');
    const execution = { type: complete.type, requestId: 'archive-lion', playerId: targetId };
    complete.validate(room, execution, ctx);
    stored(room).receipts.executionConfirmations = complete.write(room, execution, ctx)
      .patch['current.records.receipts.executionConfirmations'];
    delete stored(room).live.obligations; delete stored(room).live.ruleProjection; stored(room).live.confirmedAt = at;
    return room;
  }
  const snapshot = snapshotFor('A'), declaration = stored(snapshot).declarations.uses[0];
  const instance = { instanceId: 'native:A:lion', subject: 'A', origin: 'native' };
  const review = stored(snapshot).decisions.declarationReviews.find(row => row.id === declaration.id);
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

  const duel = { ...context, snapshot: snapshotFor('B'), result: results.get('A'), helpers: { readers: { archivedExecutionConfirmed,
    runtimeSkillEffect: () => ({ targetIds: ['B'], effectRound: 11 }),
    eliminationRoundFor: (_snapshot, id) => id === 'B' ? 11 : 10,
  } } };
  assert.deepEqual(lion.achievements.forUse(duel), [{ name: 'ArchiveLion', id: 'king_of_forest' }]);
  assert.deepEqual(lion.achievements.forUse({ ...duel, snapshot: snapshotFor('B', true) }), []);
  assert.deepEqual(lion.achievements.forUse({ ...duel, helpers: { readers: {
    ...duel.helpers.readers, eliminationRoundFor: (_snapshot, id) => id === 'B' ? 11 : 12,
  } } }), []);
  const oldSnapshot = structuredClone(duel.snapshot);
  Object.defineProperty(stored(oldSnapshot).facts, 'entries', { enumerable: true,
    get() { assert.fail('old frozen selection must not invent a current board'); } });
  const oldDuel = { ...duel, snapshot: oldSnapshot, review: { ...review, lionSelection: 'frozen-old-selection' } };
  assert.deepEqual(lion.achievements.forUse(oldDuel), [{ name: 'ArchiveLion', id: 'king_of_forest' }]);
});
