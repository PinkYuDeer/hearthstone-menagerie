import test from 'node:test';
import assert from 'node:assert/strict';
import { at } from '#server/engine/rules/index.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot, roomFacts, privateRoom, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { signedFactCatalog, boardBuild, boardUnit, combatBoardCapture, combatBoardSnapshot } from '#test/server/support/combat-board-facts.mjs';

const query = s => ({ playerId: s.id(0), gameRound: 4 });
const apply = (s, options) => applyEvidence(s, opponentFactSnapshot(s, options));

test('R1.5 提取失败原子回滚：新封印的提取器抛错 → 命令报原错，房间与原事实池不变（旧“试运行隔离”不搬）', async () => {
  const s = sourceScenario('fox', 'native'); bindFactGame(s);
  const request = declare(s, { gameRound: 3, effectiveRound: 4 });
  assert.ok(request);
  const getVerifiedCardCatalog = await signedFactCatalog();
  const capture = combatBoardCapture({ friendly: [boardUnit('DUAL', 1)],
    opponent: Array.from({ length: 7 }, (_, index) => boardUnit('NEUTRAL', index + 1, 4)) });
  const first = combatBoardSnapshot(s, [capture]);
  applyEvidence(s, first, { getVerifiedCardCatalog });
  const before = structuredClone(privateRoom(s)), pool = structuredClone(before.current.ingestFactPool);
  // A changed capture is a new sealed upload; its extraction must be all-or-nothing.
  const next = combatBoardSnapshot(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1)], health: 25 })]);
  const failure = new Error('injected fact extractor failure');
  let reads = 0;
  const catalog = getVerifiedCardCatalog(boardBuild);
  const broken = Object.freeze({ ...catalog, cards: new Proxy(catalog.cards, {
    get() { reads += 1; throw failure; },
  }) });
  assert.throws(() => applyEvidence(s, next, { getVerifiedCardCatalog: () => broken }), /injected fact extractor failure/);
  assert.ok(reads > 0, 'the real board extractor reached the injected card lookup failure');
  assert.deepEqual(privateRoom(s), before);
  assert.deepEqual(privateRoom(s).current.ingestFactPool, pool);
});

test('R1.5 自动对位：无需专用声明 → 招募预告与真实开场分别进入共享事实池', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  apply(s, { captures: [{ actual: false }] });
  let facts = roomFacts(s);
  assert.equal(facts.get('opponent.next', query(s)).value.opponentId, s.id(3));
  assert.equal(facts.get('opponent.actual', query(s)).state, 'unknown');
  apply(s);
  facts = roomFacts(s);
  for (const kind of ['opponent.next', 'opponent.actual']) {
    const row = facts.get(kind, query(s));
    assert.equal(row.state, 'known');
    assert.equal(row.value.ghost, false);
    assert.equal(row.value.opponentId, s.id(3));
    assert.equal(facts.observe(kind, at(4), { playerId: s.id(0) }).value.length, 1);
    assert.ok(row.refs.every(ref => ref.evidenceRefs[0].eventId));
    for (const requestId of ['native', 'copy', 'symbiosis'])
      assert.deepEqual(facts.restrict([kind], { requestId }).get(kind, { ...query(s), requestId }), row);
  }
  assert.equal(facts.get('opponent.next', { id: 'not-a-physical-coordinate' }).state, 'unknown');
});

test('R1.5 自动事实来源：缺幽灵证明、中断、错账号或观战 → 保留缺证；确证死亡 → 幽灵', () => {
  for (const capture of [{ health: null }, { interrupted: true }, { accountId: 'wrong-facts-account' },
    { sourceContext: { localRole: 'spectator' } }, { payloadRound: 5 }, { payloadRound: 'invalid' }]) {
    const s = sourceScenario('deer', 'native'); bindFactGame(s); apply(s, { captures: [capture] });
    for (const kind of ['opponent.next', 'opponent.actual'])
      assert.equal(roomFacts(s).get(kind, query(s)).state, 'unknown');
  }
  const s = sourceScenario('deer', 'native'); bindFactGame(s); apply(s, { captures: [{ health: 0 }] });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).value.ghost, true);
});

test('R1.5 时间点：招募预告取最新；后续战果缺幽灵字段不能抹掉已证实开场，异对位须冲突', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  apply(s, { captures: [{ latestOpponent: 2, result: true }] });
  let facts = roomFacts(s);
  assert.equal(facts.get('opponent.next', query(s)).value.opponentId, s.id(2));
  assert.equal(facts.get('opponent.actual', query(s)).value.opponentId, s.id(3));
  apply(s, { captures: [{ result: true, resultOpponent: 2 }] });
  facts = roomFacts(s);
  assert.equal(facts.get('opponent.actual', query(s)).state, 'conflict');
});

test('R1.5 真实伴侣身份质量：已绑定本地或人工身份的战斗开场 → 仍可提供实际对位', () => {
  for (const openingQuality of ['log_local_binding', 'manual_identity_binding']) {
    const s = sourceScenario('deer', 'native'); bindFactGame(s); apply(s, { captures: [{ openingQuality }] });
    assert.equal(roomFacts(s).get('opponent.actual', query(s)).state, 'known');
  }
});

test('R1.5 旧人工战斗与自动对位共存 → 人工优先，列表按物理坐标只出现一次', () => {
  const s = sourceScenario('owl', 'native');
  const request = declare(s, { gameRound: 10 }); bindFactGame(s);
  s.act('record_skill_battle', { skillRequestId: request.id, opponentId: s.id(1), gameRound: 4, outcome: 'win' });
  apply(s);
  const facts = roomFacts(s);
  assert.equal(facts.get('opponent.actual', query(s)).value.opponentId, s.id(1));
  const observed = facts.observe('opponent.actual', at(4));
  assert.equal(observed.value.length, 1);
  assert.equal(observed.value[0].opponentId, s.id(1));
});

test('R1.5 自动事实合并：同值多源去重、异值冲突；人工更正优先，撤回恢复自动事实', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  apply(s, { captures: [{}, {}] });
  assert.equal(roomFacts(s).observe('opponent.actual', at(4)).value.length, 1);
  apply(s, { captures: [{}, { opponent: 2 }] });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).state, 'conflict');
  s.act('record_rule_fact', { kind: 'opponent.actual', key: query(s),
    value: { opponentId: s.id(1), ghost: false }, operationId: 'facts-manual-correction' });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).value.opponentId, s.id(1));
  assert.equal(roomFacts(s).observe('opponent.actual', at(4)).value.length, 1);
  const row = privateRoom(s).current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回测试更正', operationId: 'facts-withdraw-operation' });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).state, 'conflict');
});

test('R1.5 自动事实事务：重放不增修订、旧水位不覆盖；撤销来源清空；坏封印不写入', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  const snapshot = opponentFactSnapshot(s);
  applyEvidence(s, snapshot);
  const revision = s.room.revision;
  applyEvidence(s, snapshot);
  assert.equal(s.room.revision, revision);
  apply(s, { throughSeq: 11, captures: [{ opponent: 2 }] });
  applyEvidence(s, snapshot);
  assert.equal(roomFacts(s).get('opponent.next', query(s)).value.opponentId, s.id(2));
  const bad = structuredClone(opponentFactSnapshot(s)); bad.sources[0].throughSeq += 1;
  const before = structuredClone(s.room);
  assert.throws(() => applyEvidence(s, bad), error => error.status === 409);
  assert.deepEqual(s.room, before);
  // 旧上传缺省来源=撤回来源的语义已删除；新层按旧水位拒绝，撤回走显式复核/撤回命令。
  const stale = apply(s, { captures: [] });
  assert.equal(stale.changed, false);
  assert.equal(roomFacts(s).get('opponent.next', query(s)).value.opponentId, s.id(2));
});

test('R1.5 自动事实隐私：四个读取视角均不获得原始事实池或逐源证明', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s); apply(s);
  assert.ok(privateRoom(s).current.ingestFactPool);
  for (const token of [s.judge.token, s.players[0].token, s.players[1].token, null]) {
    const room = s.engine.getRoom(s.room.id, token);
    assert.equal(room.current.ingestFactPool, undefined);
    assert.equal(room.current.ingestEvidence, undefined);
    assert.equal(room.current.ingestReviewDecisions, undefined);
  }
});

test('R1.5 同封印重放：不重提取、不增修订；事实池是记录不是可编辑缓存（旧“重提取”语义已删除）', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  const snapshot = opponentFactSnapshot(s);
  assert.equal(applyEvidence(s, snapshot).changed, true);
  const room = privateRoom(s), pool = structuredClone(room.current.ingestFactPool), revision = s.room.revision;
  assert.equal(roomFacts(s).get('opponent.next', query(s)).state, 'known');
  assert.equal(applyEvidence(s, snapshot).changed, false);
  assert.equal(s.room.revision, revision);
  assert.deepEqual(privateRoom(s).current.ingestFactPool, pool);
});
