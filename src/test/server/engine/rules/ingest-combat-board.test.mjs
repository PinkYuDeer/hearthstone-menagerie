import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { bindFactGame } from '#test/server/support/opponent-facts.mjs';
import { signedFactCatalog, boardUnit, combatBoardCapture, combatBoardSnapshot } from '#test/server/support/combat-board-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const query = s => ({ playerId: s.id(0), gameRound: 4 });
const read = s => createRoomFacts(s.room).get('board.combatStart', query(s));
const apply = (s, captures, getVerifiedCardCatalog) => s.engine.applyIngestFactEvidence(s.room.id,
  combatBoardSnapshot(s, captures), { getVerifiedCardCatalog });

test('R1.5 原子开战阵容：完整双空板无需目录即可观察，幽灵保留实际阵容且不镜像其本人', () => {
  const s = setup(); apply(s);
  assert.equal(read(s).state, 'known');
  assert.deepEqual(read(s).value.friendlyBoard, []);
  assert.deepEqual(read(s).value.opponentBoard, []);
  assert.equal(read(s).value.ghost, false);
  apply(s, [combatBoardCapture({ health: 0 })]);
  assert.equal(read(s).value.ghost, true);
  assert.equal(createRoomFacts(s.room).get('board.combatStart', { playerId: s.id(3), gameRound: 4 }).state, 'unknown');
});

test('R1.5 阵容目录：精确验签目录提供真实种族与星级，输出不绑定动物声明或客户端静态缓存', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  const captures = [combatBoardCapture({ friendly: [boardUnit('DUAL', 1), boardUnit('ALL_TRIBES', 2)],
    opponent: [boardUnit('NEUTRAL', 1, 4)] })];
  apply(s, captures, catalog);
  assert.equal(read(s).state, 'known');
  assert.deepEqual(read(s).value.friendlyBoard.map(row => row.tribes), [['ALL'], ['BEAST', 'DRAGON']]);
  assert.deepEqual(read(s).value.friendlyBoard.map(row => row.tavernTier), [1, 2]);
  assert.deepEqual(read(s).value.opponentBoard[0].tribes, []);
  assert.ok(read(s).refs.some(ref => ref.catalogDependency?.payloadSha256 === catalog('255790').payloadSha256));
});

test('R1.5 同一封印目录变化：缺目录→补齐→撤销均重新派生；相同输入重放不增修订', async () => {
  const s = setup(), getVerifiedCardCatalog = await signedFactCatalog();
  const snapshot = combatBoardSnapshot(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] })]);
  s.engine.applyIngestFactEvidence(s.room.id, snapshot);
  assert.equal(read(s).state, 'unknown');
  assert.equal(s.engine.applyIngestFactEvidence(s.room.id, snapshot, { getVerifiedCardCatalog }).changed, true);
  assert.equal(read(s).state, 'known');
  const revision = s.room.revision;
  assert.equal(s.engine.applyIngestFactEvidence(s.room.id, snapshot, { getVerifiedCardCatalog }).changed, false);
  assert.equal(s.room.revision, revision);
  const updatedCatalog = await signedFactCatalog({ revision: 2, races: ['DEMON'] });
  assert.equal(s.engine.applyIngestFactEvidence(s.room.id, snapshot, { getVerifiedCardCatalog: updatedCatalog }).changed, true);
  assert.deepEqual(read(s).value.friendlyBoard[0].tribes, ['DEMON']);
  assert.equal(s.engine.applyIngestFactEvidence(s.room.id, snapshot).changed, true);
  assert.equal(read(s).state, 'unknown');
});

test('R1.5 阵容证明边界：半板不拼接，异区间和原始实体/位置冲突不补齐，客户端星级不能冒充目录', async () => {
  const catalog = await signedFactCatalog(), s = setup();
  for (const captures of [
    [combatBoardCapture({ friendlyBoardComplete: false }), combatBoardCapture({ opponentBoardComplete: false })],
    [combatBoardCapture({ friendly: [boardUnit('DUAL', 1), boardUnit('DUAL', 1)] })],
    [combatBoardCapture({ friendly: [{ ...boardUnit('DUAL', 1), metadata: { gameBuild: '12345' } }] })],
    [combatBoardCapture({ build: '12345', friendly: [boardUnit('DUAL', 1)] })],
  ]) {
    apply(s, captures, catalog);
    assert.notEqual(read(s).state, 'known');
  }
  const switched = combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] });
  switched.events[1].sourceContext = { intervalId: 'other-interval' };
  apply(s, [switched], catalog);
  assert.equal(read(s).state, 'unknown');
});

test('card-data-v1：同帧日志种族与星级优先于静态目录，动态种族不附旧双种族', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  const unit = { ...boardUnit('DUAL', 1), tags: { CARDRACE: 'MURLOC', TECH_LEVEL: '5' },
    metadata: { race: 'MURLOC', raceSource: 'log_primary_tag', tavernTier: 5, tavernTierSource: 'log_tag' } };
  apply(s, [combatBoardCapture({ friendly: [unit] })], catalog);
  assert.equal(read(s).state, 'known');
  assert.deepEqual(read(s).value.friendlyBoard, [{ tribes: ['MURLOC'], tavernTier: 5 }]);
  unit.tags.CARDRACE = 'DRAGON'; unit.metadata.race = 'DRAGON';
  apply(s, [combatBoardCapture({ friendly: [unit] })], catalog);
  assert.deepEqual(read(s).value.friendlyBoard[0].tribes, ['BEAST', 'DRAGON']);
  unit.tags.CARDRACE = 'BLANK'; unit.metadata.race = 'BLANK';
  apply(s, [combatBoardCapture({ friendly: [unit] })], catalog);
  assert.deepEqual(read(s).value.friendlyBoard[0].tribes, []);
});

test('card-data-v1：裸元数据不能冒充日志；原始未知值不回退，日志与自报值矛盾保留冲突', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const extra of [
    { metadata: { race: 'MURLOC', raceSource: 'log_primary_tag' } },
    { metadata: { tavernTier: 5, tavernTierSource: 'log_tag' } },
    { tags: { CARDRACE: '14' } },
  ]) {
    apply(s, [combatBoardCapture({ friendly: [{ ...boardUnit('DUAL', 1), ...extra }] })], catalog);
    assert.equal(read(s).state, 'unknown');
  }
  for (const extra of [
    { tags: { CARDRACE: 'BEAST' }, metadata: { race: 'DRAGON', raceSource: 'log_primary_tag' } },
    { tags: { TECH_LEVEL: '5' }, metadata: { tavernTier: 2, tavernTierSource: 'log_tag' } },
  ]) {
    apply(s, [combatBoardCapture({ friendly: [{ ...boardUnit('DUAL', 1), ...extra }] })], catalog);
    assert.equal(read(s).state, 'conflict');
  }
});

test('R1.5 开场边界：损坏标签、冲突时间别名或已死本地主体均不能证明本人开战阵容', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const extra of [{ tags: 'damaged' }, { tags: null }]) {
    apply(s, [combatBoardCapture({ friendly: [{ ...boardUnit('DUAL', 1), ...extra }] })], catalog);
    assert.equal(read(s).state, 'unknown');
  }
  for (const opening of [{ phase: 'recruit' }, { observedRound: 3 },
    { players: [{ playerId: 1, health: 0, playState: 'LOST' }, { playerId: 4, health: 30 }] }]) {
    apply(s, [combatBoardCapture(opening)], catalog);
    assert.equal(read(s).state, 'unknown');
  }
});

test('R1.5 独立开场：实体编号不同的相同阵容一致，缺幽灵字段不反驳已知相同阵容', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  const capture = combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] });
  const alias = structuredClone(capture);
  alias.events[1].value.friendlyBoard[0].entityId += 1000;
  alias.events[1].value.players = [{ playerId: 1, health: 30 }];
  apply(s, [capture, alias], catalog);
  assert.equal(read(s).state, 'known');
  assert.ok(read(s).refs.some(ref => ref.identity.sourceId === 'facts-capture-1'));
  alias.events[1].value.friendlyBoard[0].cardId = 'NEUTRAL';
  apply(s, [capture, alias], catalog);
  assert.equal(read(s).state, 'conflict');
});

test('R1.5 完整阵容别名：等价类型与区域编码一致，实际卡牌或完整性矛盾仍缺证', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  const capture = combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] });
  const value = capture.events[1].value;
  value.board = [{ ...boardUnit('DUAL', 1), cardType: '4', zone: '1' }];
  apply(s, [capture], catalog);
  assert.equal(read(s).state, 'known');
  value.board[0].cardId = 'NEUTRAL';
  apply(s, [capture], catalog);
  assert.equal(read(s).state, 'unknown');
  value.board[0].cardId = 'DUAL'; value.localBoardComplete = false;
  apply(s, [capture], catalog);
  assert.equal(read(s).state, 'unknown');
});

test('R1.5 种族计数：无孔雀声明的通用阵容可查询任意集合；双种族与全种族每只仅计一次', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  apply(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1), boardUnit('ALL_TRIBES', 2)],
    opponent: [boardUnit('NEUTRAL', 1, 4), boardUnit('ALL_TRIBES', 2, 4)] })], catalog);
  for (const [tribes, selfCount, opponentCount] of [[['野兽', '龙'], 2, 1], [['中立'], 0, 1], [['鱼人'], 1, 1]]) {
    const facts = createRoomFacts(s.room), key = { ...query(s), tribes };
    const result = facts.get('tribe.count', key);
    assert.equal(result.state, 'known');
    assert.equal(result.value.selfCount, selfCount); assert.equal(result.value.opponentCount, opponentCount);
    assert.ok(result.refs.some(ref => ref.kind === 'board.combatStart'));
    assert.deepEqual(facts.restrict(['tribe.count'], { requestId: 'another-use' })
      .get('tribe.count', { ...key, requestId: 'another-use' }), result);
    const observed = facts.observe('tribe.count', at(4), key);
    assert.equal(observed.state, 'known'); assert.equal(observed.value.length, 1);
    assert.deepEqual(observed.value[0], result.value);
    for (const selector of [{ opponentId: s.id(2) }, { id: 'unrelated-battle' }, { factId: 'unrelated-fact' }])
      assert.equal(facts.get('tribe.count', { ...key, ...selector }).state, 'unknown');
  }
  for (const name of ['未知种族', 'constructor', '__proto__', 'BEAST'])
    assert.equal(createRoomFacts(s.room).get('tribe.count', { ...query(s), tribes: [name] }).state, 'unknown');
});

test('R1.5 人工阵容共享：幽灵原始阵容保留计数；直接更正计数优先，撤回恢复基础阵容推导', () => {
  const s = setup(), key = { ...query(s), tribes: ['野兽'] };
  s.act('record_rule_fact', { kind: 'board.combatStart', key: query(s), value: { opponentId: s.id(3), ghost: true,
    friendlyBoard: [{ tribes: ['BEAST'], tavernTier: 1 }], opponentBoard: [{ tribes: ['ALL'], tavernTier: 2 }] },
    operationId: 'manual-combat-board' });
  assert.equal(createRoomFacts(s.room).get('tribe.count', key).value.selfCount, 1);
  s.act('record_rule_fact', { kind: 'tribe.count', key, value: { opponentId: s.id(3), selfCount: 3, opponentCount: 0 },
    operationId: 'manual-tribe-correction' });
  assert.equal(createRoomFacts(s.room).get('tribe.count', key).value.selfCount, 3);
  assert.equal(createRoomFacts(s.room).get('tribe.count', { ...key, tribes: ['BEAST'] }).state, 'unknown');
  assert.throws(() => s.act('record_rule_fact', { kind: 'tribe.count', key: { ...key, tribes: ['BEAST'] },
    value: { opponentId: s.id(3), selfCount: 9, opponentCount: 9 }, operationId: 'unsupported-tribe-spelling' }),
  error => error.status === 400);
  const row = s.room.current.ruleFacts.find(row => row.kind === 'tribe.count');
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '恢复阵容推导', operationId: 'withdraw-tribe-correction' });
  assert.equal(createRoomFacts(s.room).get('tribe.count', key).value.selfCount, 1);
});

test('R1.5 旧战报与通用阵容并存：人工审批优先，物理列表只返回一次且保留战报引用', async () => {
  const s = sourceScenario('peacock', 'native');
  const use = declare(s, { gameRounds: [4, 5, 6], tribes: ['野兽'] });
  bindFactGame(s);
  const catalog = await signedFactCatalog(), key = { ...query(s), tribes: ['野兽'] };
  apply(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] })], catalog);
  s.act('record_skill_battle', { skillRequestId: use.id, gameRound: 4, opponentId: s.id(3),
    selfCount: 2, opponentCount: 2 }, s.players[0]);
  const report = s.room.current.battleReports.at(-1);
  assert.equal(createRoomFacts(s.room).get('tribe.count', key).state, 'unknown');
  s.act('resolve_skill_battle', { reportId: report.id, approved: true });
  const facts = createRoomFacts(s.room), observed = facts.observe('tribe.count', at(4), key);
  assert.equal(facts.get('tribe.count', key).value.selfCount, 2);
  assert.equal(observed.state, 'known'); assert.equal(observed.value.length, 1);
  assert.equal(observed.value[0].selfCount, 2);
  assert.ok(observed.refs.some(ref => ref.identity.reportId === report.id));
});
