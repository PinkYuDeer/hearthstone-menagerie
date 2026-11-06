import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { signedFactCatalog, boardBuild, boardUnit, combatBoardCapture, combatBoardSnapshot } from '#test/server/support/combat-board-facts.mjs';

const query = s => ({ playerId: s.id(0), gameRound: 4 });
const apply = (s, options) => s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, options));

test('R1.5 试运行隔离：新提取器抛错 → 保留原池与房间，旧采集仍登记真实狐狸目标', async t => {
  const s = sourceScenario('fox', 'native'); bindFactGame(s);
  const request = declare(s, { effectiveRound: 4 });
  const getVerifiedCardCatalog = await signedFactCatalog();
  const capture = combatBoardCapture({ friendly: [boardUnit('DUAL', 1)],
    opponent: Array.from({ length: 7 }, (_, index) => boardUnit('NEUTRAL', index + 1, 4)) });
  capture.events[1].seq = 3;
  capture.events.push({ seq: 2, section: 'battles', phase: 'recruit', value: {
    kind: 'combat_pairing', round: 4, playerId: 1, localPlayerId: 1, opponentPlayerId: 4, ghost: false,
    source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
    players: [{ playerId: 1, health: 30 }, { playerId: 4, health: 30 }],
  } }, { seq: 4, round: 5, section: 'players', phase: 'recruit', value: { playerId: 1, boundary: 'round_start', health: 30 } });
  const snapshot = combatBoardSnapshot(s, [capture]);
  s.engine.applyIngestFactEvidence(s.room.id, snapshot, { getVerifiedCardCatalog });
  const room = s.engine.getPrivateRoom(s.room.id), pool = room.current.ingestFactPool;
  const before = structuredClone(room);
  const failure = new Error('injected fact extractor failure');
  let reads = 0;
  const catalog = getVerifiedCardCatalog(boardBuild);
  const broken = Object.freeze({ ...catalog, cards: new Proxy(catalog.cards, {
    get() { reads += 1; throw failure; },
  }) });
  const log = t.mock.method(console, 'error', () => {});
  const result = s.engine.applyIngestFactEvidence(s.room.id, snapshot, { getVerifiedCardCatalog: () => broken });
  assert.ok(reads > 0, 'the real board extractor reached the injected card lookup failure');
  assert.deepEqual(result, { changed: false });
  assert.equal(room.current.ingestFactPool, pool);
  assert.deepEqual(s.engine.getPrivateRoom(s.room.id), before);
  assert.equal(log.mock.calls.length, 1);
  assert.deepEqual(log.mock.calls[0].arguments, ['trial rule fact extraction failed', s.room.id, failure.message]);
  s.engine.applyIngestOpeningEvidence(s.room.id, snapshot, { getVerifiedCardCatalog });
  assert.equal(s.skill(request.id).payload.targetId, s.id(3));
  assert.deepEqual(s.skill(request.id).collaboration.playerIds, [s.id(3)]);
  assert.ok(s.room.current.ingestOpeningRegistrations.some(row => row.requestId === request.id && row.status === 'recorded'));
  assert.equal(s.room.current.formalExecutionPenalties.filter(row => row.playerId === s.id(3) && row.active).length, 1);
  assert.deepEqual(s.engine.getPrivateRoom(s.room.id).current.ingestFactPool, pool);
});

test('R1.5 自动对位：无需专用声明 → 招募预告与真实开场分别进入共享事实池', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  apply(s, { captures: [{ actual: false }] });
  let facts = createRoomFacts(s.room);
  assert.equal(facts.get('opponent.next', query(s)).value.opponentId, s.id(3));
  assert.equal(facts.get('opponent.actual', query(s)).state, 'unknown');
  apply(s);
  facts = createRoomFacts(s.room);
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
      assert.equal(createRoomFacts(s.room).get(kind, query(s)).state, 'unknown');
  }
  const s = sourceScenario('deer', 'native'); bindFactGame(s); apply(s, { captures: [{ health: 0 }] });
  assert.equal(createRoomFacts(s.room).get('opponent.actual', query(s)).value.ghost, true);
});

test('R1.5 时间点：招募预告取最新；后续战果缺幽灵字段不能抹掉已证实开场，异对位须冲突', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  apply(s, { captures: [{ latestOpponent: 2, result: true }] });
  let facts = createRoomFacts(s.room);
  assert.equal(facts.get('opponent.next', query(s)).value.opponentId, s.id(2));
  assert.equal(facts.get('opponent.actual', query(s)).value.opponentId, s.id(3));
  apply(s, { captures: [{ result: true, resultOpponent: 2 }] });
  facts = createRoomFacts(s.room);
  assert.equal(facts.get('opponent.actual', query(s)).state, 'conflict');
});

test('R1.5 真实伴侣身份质量：已绑定本地或人工身份的战斗开场 → 仍可提供实际对位', () => {
  for (const openingQuality of ['log_local_binding', 'manual_identity_binding']) {
    const s = sourceScenario('deer', 'native'); bindFactGame(s); apply(s, { captures: [{ openingQuality }] });
    assert.equal(createRoomFacts(s.room).get('opponent.actual', query(s)).state, 'known');
  }
});

test('R1.5 旧人工战斗与自动对位共存 → 人工优先，列表按物理坐标只出现一次', () => {
  const s = sourceScenario('owl', 'native');
  const request = declare(s, { gameRound: 10 }); bindFactGame(s);
  s.act('record_skill_battle', { skillRequestId: request.id, opponentId: s.id(1), gameRound: 4, outcome: 'win' });
  apply(s);
  const facts = createRoomFacts(s.room);
  assert.equal(facts.get('opponent.actual', query(s)).value.opponentId, s.id(1));
  const observed = facts.observe('opponent.actual', at(4));
  assert.equal(observed.value.length, 1);
  assert.equal(observed.value[0].opponentId, s.id(1));
});

test('R1.5 自动事实合并：同值多源去重、异值冲突；人工更正优先，撤回恢复自动事实', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  apply(s, { captures: [{}, {}] });
  assert.equal(createRoomFacts(s.room).observe('opponent.actual', at(4)).value.length, 1);
  apply(s, { captures: [{}, { opponent: 2 }] });
  assert.equal(createRoomFacts(s.room).get('opponent.actual', query(s)).state, 'conflict');
  s.act('record_rule_fact', { kind: 'opponent.actual', key: query(s),
    value: { opponentId: s.id(1), ghost: false }, operationId: 'facts-manual-correction' });
  assert.equal(createRoomFacts(s.room).get('opponent.actual', query(s)).value.opponentId, s.id(1));
  assert.equal(createRoomFacts(s.room).observe('opponent.actual', at(4)).value.length, 1);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回测试更正', operationId: 'facts-withdraw-operation' });
  assert.equal(createRoomFacts(s.room).get('opponent.actual', query(s)).state, 'conflict');
});

test('R1.5 自动事实事务：重放不增修订、旧水位不覆盖；撤销来源清空；坏封印不写入', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  const snapshot = opponentFactSnapshot(s);
  s.engine.applyIngestFactEvidence(s.room.id, snapshot);
  const revision = s.room.revision;
  s.engine.applyIngestFactEvidence(s.room.id, snapshot);
  assert.equal(s.room.revision, revision);
  apply(s, { throughSeq: 11, captures: [{ opponent: 2 }] });
  s.engine.applyIngestFactEvidence(s.room.id, snapshot);
  assert.equal(createRoomFacts(s.room).get('opponent.next', query(s)).value.opponentId, s.id(2));
  const bad = structuredClone(opponentFactSnapshot(s)); bad.sources[0].throughSeq += 1;
  const before = structuredClone(s.room);
  assert.throws(() => s.engine.applyIngestFactEvidence(s.room.id, bad), error => error.status === 409);
  assert.deepEqual(s.room, before);
  apply(s, { captures: [] });
  assert.equal(createRoomFacts(s.room).get('opponent.next', query(s)).state, 'unknown');
});

test('R1.5 自动事实隐私：HTTP 四视角均不获得原始事实池或逐源证明', async t => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s); apply(s);
  assert.ok(s.room.current.ingestFactPool);
  const h = await httpFixture(t, s);
  for (const actor of [s.judge, s.players[0], s.players[1], null]) {
    const room = await h.view(actor);
    assert.equal(room.current.ingestFactPool, undefined);
  }
});

test('R1.5 自动池恢复：旧派生缓存漏事实时，同一封印重提取且再次重放不增修订', () => {
  const s = sourceScenario('deer', 'native'); bindFactGame(s);
  const snapshot = opponentFactSnapshot(s);
  s.engine.applyIngestFactEvidence(s.room.id, snapshot);
  // Persisted cache boundary: an earlier extractor did not emit this fact kind.
  // This is a rebuildable cache fixture, not a forged accepted business result.
  const persisted = s.engine.getPrivateRoom(s.room.id).current.ingestFactPool;
  persisted.facts = persisted.facts.filter(row => row.kind !== 'opponent.next');
  assert.equal(createRoomFacts(s.room).get('opponent.next', query(s)).state, 'unknown');
  assert.equal(s.engine.applyIngestFactEvidence(s.room.id, snapshot).changed, true);
  assert.equal(createRoomFacts(s.room).get('opponent.next', query(s)).state, 'known');
  const revision = s.room.revision;
  assert.equal(s.engine.applyIngestFactEvidence(s.room.id, snapshot).changed, false);
  assert.equal(s.room.revision, revision);
});
