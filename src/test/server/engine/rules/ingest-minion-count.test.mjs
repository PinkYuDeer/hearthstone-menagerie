import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const query = s => ({ playerId: s.id(0), gameRound: 4 });
const board = count => Array.from({ length: count }, (_, index) => ({ entityId: index + 5000,
  controller: 1, cardType: 'MINION', zone: 'PLAY', position: index + 1, definitionComplete: true }));
const opening = (count, overrides = {}) => ({ seq: 2, section: 'combatOpenings', visibility: 'owner_private',
  value: { round: 4, localPlayerId: 1, opponentPlayerId: 4, quality: 'complete', trigger: 'combat_setup_complete',
    friendlyBoardComplete: true, friendlyBoard: board(count), ...overrides } });
const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const apply = (s, events, capture = {}) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { captures: [{ next: false, actual: false, events, ...capture }] }));
const fact = s => createRoomFacts(s.room).get('board.minionCount', query(s));

test('R1.5 自动阵容：仅凭完整本人开战阵容产生基础数量，是否上场由同一事实推导', () => {
  const s = setup(); apply(s, [opening(7)]);
  const row = fact(s), facts = createRoomFacts(s.room);
  assert.equal(row.state, 'known');
  assert.equal(row.value.count, 7);
  assert.equal(row.value.closed, true);
  assert.equal(facts.get('minion.play', query(s)).value.present, true);
  assert.equal(facts.observe('minion.play', at(4)).value.length, 1);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(facts.restrict(['board.minionCount'], { requestId }).get('board.minionCount', { ...query(s), requestId }), row);
  apply(s, [opening(0)]);
  assert.equal(fact(s).value.count, 0);
  assert.equal(createRoomFacts(s.room).get('minion.play', query(s)).value.present, false);
});

test('R1.5 自动阵容：缺阵容、非开战时点、缺完整性、无效实体和不可信来源均保持未知', () => {
  const invalid = [[], [opening(1, { friendlyBoardComplete: false })], [opening(1, { round: 5 })],
    [opening(1, { trigger: 'late_snapshot' })], [{ ...opening(1), phase: 'recruit' }],
    [opening(1, { friendlyBoard: [{ ...board(1)[0], controller: 2 }] })],
    [opening(2, { friendlyBoard: [board(1)[0], board(1)[0]] })],
    [opening(1, { friendlyBoard: [{ ...board(1)[0], cardType: 'HERO' }] })],
    [opening(1, { friendlyBoard: [{ ...board(1)[0], zone: 'SETASIDE' }] })],
    [opening(1, { friendlyBoard: [{ ...board(1)[0], definitionComplete: false }] })],
    [opening(1, { friendlyBoard: [{ ...board(1)[0], position: null }] })],
    [opening(2, { friendlyBoard: board(2).map(entity => ({ ...entity, position: 1 })) })],
    [opening(8)]];
  for (const events of invalid) { const s = setup(); apply(s, events); assert.equal(fact(s).state, 'unknown', JSON.stringify(events)); }
  for (const capture of [{ interrupted: true }, { accountId: 'wrong-account' }, { sourceContext: { localRole: 'spectator' } }]) {
    const s = setup(); apply(s, [opening(1)], capture); assert.equal(fact(s).state, 'unknown');
  }
});

test('R1.5 自动阵容：独立来源数量矛盾保留，人工更正与撤回对基础/推导事实共同生效', () => {
  const s = setup();
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [0, 1].map(count => ({
    next: false, actual: false, events: [opening(count)],
  })) }));
  assert.equal(fact(s).state, 'conflict');
  assert.equal(createRoomFacts(s.room).get('minion.play', query(s)).state, 'conflict');
  s.act('record_rule_fact', { kind: 'board.minionCount', key: query(s), value: { count: 0, cannotPlay: true },
    operationId: 'minion-count-manual-correction' });
  assert.equal(fact(s).value.count, 0);
  assert.equal(createRoomFacts(s.room).get('minion.play', query(s)).value.cannotPlay, true);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回阵容更正', operationId: 'minion-count-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 本人阵容别名：单一/一致别名可用，矛盾完整性、不同阵容或非法回合不能被略过', () => {
  const s = setup();
  const legacy = opening(2);
  legacy.value.board = legacy.value.friendlyBoard; legacy.value.localBoardComplete = true;
  delete legacy.value.friendlyBoard; delete legacy.value.friendlyBoardComplete;
  apply(s, [legacy]);
  assert.equal(fact(s).value.count, 2);
  apply(s, [opening(2, { localBoardComplete: true, board: board(2).reverse() })]);
  assert.equal(fact(s).value.count, 2);
  apply(s, [opening(2, { localBoardComplete: true,
    board: board(2).map(entity => ({ ...entity, cardType: '4', zone: '1' })) })]);
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value.count, 2);
  for (const event of [
    opening(0, { friendlyBoardComplete: false, localBoardComplete: true }),
    opening(0, { friendlyBoardComplete: 'invalid', localBoardComplete: true }),
    opening(0, { localBoardComplete: true, board: board(2) }),
    opening(2, { localBoardComplete: true, board: board(2).map(entity => ({ ...entity, entityId: entity.entityId + 20 })) }),
    opening(0, { round: 'invalid' }),
  ]) { apply(s, [event]); assert.equal(fact(s).state, 'unknown', JSON.stringify(event)); }
});

test('R1.5 开局前第0回合：快照可保存原始事件，但不生成非法回合事实或中断事务', () => {
  const s = setup();
  assert.doesNotThrow(() => apply(s, [{ ...opening(1, { round: 0 }), round: 0 }]));
  assert.equal(fact(s).state, 'unknown');
});
