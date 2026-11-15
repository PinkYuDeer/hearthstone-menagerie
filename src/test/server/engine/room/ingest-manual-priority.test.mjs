import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { bindFactGame, roomFacts, privateRoom, opponentFactSnapshot, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { at, whole, until, rounds, from } from '#server/engine/rules/kernel/windows.mjs';
import { signedFactCatalog, boardUnit, combatBoardCapture, combatBoardSnapshot, boardBuild } from '#test/server/support/combat-board-facts.mjs';
import { deriveScores, createRuleSet, FACT_DEFINITIONS } from '#server/engine/rules/index.mjs';
import dog from '#server/engine/rules/animals/dog.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import * as ingestAffordabilityCases from '#test/server/support/ingest-cases/ingest-affordability.mjs';
import * as ingestBattleCourageCases from '#test/server/support/ingest-cases/ingest-battle-courage.mjs';
import * as ingestBattleResultCases from '#test/server/support/ingest-cases/ingest-battle-result.mjs';
import * as ingestCombatBoardCases from '#test/server/support/ingest-cases/ingest-combat-board.mjs';
import * as ingestDamageCases from '#test/server/support/ingest-cases/ingest-damage.mjs';
import * as ingestDarkGiftCountCases from '#test/server/support/ingest-cases/ingest-dark-gift-count.mjs';
import * as ingestEliminationCases from '#test/server/support/ingest-cases/ingest-elimination.mjs';
import * as ingestFactsCases from '#test/server/support/ingest-cases/ingest-facts.mjs';
import * as ingestGhostCoverageCases from '#test/server/support/ingest-cases/ingest-ghost-coverage.mjs';
import * as ingestInitialArmorCases from '#test/server/support/ingest-cases/ingest-initial-armor.mjs';
import * as ingestKillCases from '#test/server/support/ingest-cases/ingest-kill.mjs';
import * as ingestMinionCountCases from '#test/server/support/ingest-cases/ingest-minion-count.mjs';
import * as ingestPlacementCases from '#test/server/support/ingest-cases/ingest-placement.mjs';
import * as ingestRecruitBoardCases from '#test/server/support/ingest-cases/ingest-recruit-board.mjs';
import * as ingestSurvivalCases from '#test/server/support/ingest-cases/ingest-survival.mjs';
import * as ingestUpgradeCases from '#test/server/support/ingest-cases/ingest-upgrade.mjs';
import * as physicalCoverageCases from '#test/server/support/ingest-cases/physical-coverage.mjs';

// Room-layer halves of the evidence topics (stage 08b task 4): manual correction and
// withdrawal over automatic values, and full source pipelines. Each test starts from
// the shared save (game two playing, deer on seat 1); its topic builders come from
// support/ingest-cases/. Bodies are unchanged from engine/rules/<topic>.test.mjs.
const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };

// ingest-affordability
{
  const { payload, frame, capture, apply, key, fact } = ingestAffordabilityCases;
test('R1.5 升本资源更正：完整多源异值冲突，人工更正共享且撤回恢复，满本需明确观察', () => {
  const s = setup();
  apply(s, [capture(), capture([frame(payload({ upgradeCost: 4, canUpgrade: true, shortfall: -2 }))])]);
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'tavern.affordability', key: key(s), value: {
    canUpgrade: false, exceptionAccepted: true, shortfall: 1 }, operationId: 'affordability-correction' });
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.equal(roomFacts(s).restrict(['tavern.affordability'], { requestId })
      .get('tavern.affordability', { ...key(s), requestId }).value.canUpgrade, false);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回资源更正', operationId: 'affordability-withdraw' });
  assert.equal(fact(s).state, 'conflict');
  // 旧上传会以缺省来源清空旧来源；新层保留已接纳来源，满本观察用独立夹具验证。
  const maximum = setup();
  apply(maximum, [capture([frame(payload({ quality: 'observed_maximum_tier', evidence: ['maximum_tavern_tier_observed'],
    tavernTier: 6, maximumTavernTier: 6, hand: [], board: [], handComplete: false, boardComplete: false,
    shortfall: null, upgradeCost: null, availableCoins: null }))])]);
  assert.deepEqual(fact(maximum).value, { ...key(maximum), canUpgrade: false, exceptionAccepted: true, shortfall: null });
});
}

// ingest-battle-courage
{
  const { opening, result, key, capture, apply, fact } = ingestBattleCourageCases;
test('R1.5 开战生命矛盾：同源不同开场或跨源不同损失保留冲突，人工更正及撤回可追溯', () => {
  const s = setup();
  apply(s, [opening(), { ...opening({ players: [{ playerId: 1, health: 13 }, { playerId: 4, health: 30 }] }), seq: 3 }, result()]);
  assert.equal(fact(s).state, 'conflict');
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    capture([opening(), result()]), capture([opening(), result({ damageApplied: 11, healthLost: 9 })]),
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'battle.courage', key: key(s), value: {
    opponentId: s.id(3), selfHealth: 12, opponentHealth: 30, damage: 10 }, operationId: 'courage-correction-operation' });
  assert.equal(fact(s).value.damage, 10);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回伤害更正', operationId: 'courage-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-battle-result
{
  const { query, result, apply, fact } = ingestBattleResultCases;
test('R1.5 自动战果：绑定型 partial 可用；异对位与矛盾结果冲突，人工撤回恢复冲突', () => {
  const s = setup();
  apply(s, { events: [result({ quality: 'partial', issues: ['manual_identity_binding'] })] });
  assert.equal(fact(s).state, 'known');
  apply(s, { events: [result({ opponentPlayerId: 3 })] });
  assert.equal(fact(s).state, 'conflict');
  apply(s, { health: 0, events: [result({ ghost: false })] });
  assert.equal(fact(s).state, 'conflict');
  apply(s, { events: [result(), { ...result({ outcome: 'loss' }), seq: 6 }] });
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'battle.result', key: query(s),
    value: { opponentId: s.id(3), outcome: 'win', ghost: false }, operationId: 'battle-manual-correction' });
  assert.equal(fact(s).value.outcome, 'win');
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回战果更正', operationId: 'battle-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});
test('R1.5 战果覆盖基础：明确幽灵仍保留战果，致死状态不从击杀记录缺席推断', () => {
  const s = setup();
  apply(s, { actual: false, events: [result({ ghost: true })] });
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value.ghost, true);
  assert.equal(fact(s).value.lethal, false);
  const ghostFacts = roomFacts(s);
  assert.notEqual(ghostFacts.get('damage', { ...query(s), occurrence: 1 }).state, 'known');
  assert.notEqual(ghostFacts.get('battle.courage', query(s)).state, 'known');
  assert.equal(ghostFacts.observe('kill', at(4)).items.length, 0);
  apply(s, { events: [result({ lethal: true })] });
  assert.equal(fact(s).value.lethal, true);
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false, events: [result({ lethal: true })] }, { next: false, events: [result({ lethal: false })] },
  ] }));
  assert.equal(fact(s).state, 'conflict', '同一战果的致死反证不因胜负一致而丢失');
  s.act('record_rule_fact', { kind: 'battle.result', key: query(s),
    value: { opponentId: s.id(3), outcome: 'win', ghost: false }, operationId: 'battle-without-lethal' });
  assert.equal(fact(s).value.lethal, undefined, '人工只登记胜负不能自动补为非致死');
  assert.throws(() => s.act('record_rule_fact', { kind: 'battle.result', key: query(s),
    value: { opponentId: s.id(3), outcome: 'tie', ghost: false, lethal: true }, operationId: 'battle-invalid-tie' }));
});
}

// ingest-combat-board
{
  const { query, read, apply } = ingestCombatBoardCases;
test('R1.5 目录随封印提供：缺目录的同封印重放不重派生；新封印补齐目录才生效，正确重放不增修订', async () => {
  const s = setup(), getVerifiedCardCatalog = await signedFactCatalog();
  const first = combatBoardSnapshot(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] })]);
  assert.equal(applyEvidence(s, first).changed, true);
  assert.equal(read(s).state, 'unknown');
  const revision = s.room.revision;
  // Same seal + catalog is an exact replay: no extraction, no derivation.
  assert.equal(applyEvidence(s, first, { getVerifiedCardCatalog }).changed, false);
  assert.equal(read(s).state, 'unknown');
  assert.equal(s.room.revision, revision);
  // A changed capture is a new upload; its own seal carries the catalog.
  const second = combatBoardSnapshot(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1)], health: 25 })]);
  assert.equal(applyEvidence(s, second, { getVerifiedCardCatalog }).changed, true);
  assert.equal(read(s).state, 'known');
  const after = s.room.revision;
  assert.equal(applyEvidence(s, second).changed, false);
  assert.equal(s.room.revision, after);
});
test('R1.5 人工阵容共享：幽灵原始阵容保留计数；直接更正计数优先，撤回恢复基础阵容推导', () => {
  const s = setup(), key = { ...query(s), tribes: ['野兽'] };
  s.act('record_rule_fact', { kind: 'board.combatStart', key: query(s), value: { opponentId: s.id(3), ghost: true,
    friendlyBoard: [{ tribes: ['BEAST'], tavernTier: 1 }], opponentBoard: [{ tribes: ['ALL'], tavernTier: 2 }] },
    operationId: 'manual-combat-board' });
  assert.equal(roomFacts(s).get('tribe.count', key).value.selfCount, 1);
  s.act('record_rule_fact', { kind: 'tribe.count', key, value: { opponentId: s.id(3), selfCount: 3, opponentCount: 0 },
    operationId: 'manual-tribe-correction' });
  assert.equal(roomFacts(s).get('tribe.count', key).value.selfCount, 3);
  assert.equal(roomFacts(s).get('tribe.count', { ...key, tribes: ['BEAST'] }).state, 'unknown');
  assert.throws(() => s.act('record_rule_fact', { kind: 'tribe.count', key: { ...key, tribes: ['BEAST'] },
    value: { opponentId: s.id(3), selfCount: 9, opponentCount: 9 }, operationId: 'unsupported-tribe-spelling' }),
  error => error.status === 400);
  const row = privateRoom(s).current.records.facts.entries.find(row => row.kind === 'tribe.count');
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '恢复阵容推导', operationId: 'withdraw-tribe-correction' });
  assert.equal(roomFacts(s).get('tribe.count', key).value.selfCount, 1);
});
test('R1.5 旧战报与通用阵容并存：人工审批优先，物理列表只返回一次且保留战报引用', async () => {
  const s = sourceScenario('peacock', 'native');
  const use = declare(s, { gameRounds: [4, 5, 6], tribes: ['野兽'] });
  bindFactGame(s);
  const catalog = await signedFactCatalog(), key = { ...query(s), tribes: ['野兽'] };
  apply(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] })], catalog);
  s.act('record_skill_battle', { skillRequestId: use.id, gameRound: 4, opponentId: s.id(3),
    tribes: ['野兽'], selfCount: 2, opponentCount: 2 }, s.players[0]);
  const report = privateRoom(s).current.records.decisions.reportReviews.battleClaims.at(-1);
  assert.equal(roomFacts(s).get('tribe.count', key).state, 'unknown');
  s.act('resolve_skill_battle', { reportId: report.id, approved: true });
  const facts = roomFacts(s), observed = facts.observe('tribe.count', at(4), key);
  assert.equal(facts.get('tribe.count', key).value.selfCount, 2);
  assert.equal(observed.state, 'known'); assert.equal(observed.value.length, 1);
  assert.equal(observed.value[0].selfCount, 2);
  assert.ok(observed.refs.some(ref => ref.identity.reportId === report.id));
});
}

// ingest-damage
{
  const { result, capture, key, fact } = ingestDamageCases;
test('R1.5 伤害矛盾与更正：不同实际金额保留冲突，人工覆盖与撤回不丢原始证明', () => {
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    capture(), capture([result({ healthLost: 9, damageApplied: 11 })]),
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'damage', key: key(s), value: { killerId: s.id(3), damage: 10, outcome: 'loss' },
    operationId: 'damage-correction-operation' });
  assert.equal(fact(s).value.damage, 10);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回伤害更正', operationId: 'damage-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-dark-gift-count
{
  const { start, end, pick, capture, key, fact } = ingestDarkGiftCountCases;
test('R1.5 黑赐跨源：分别闭合后比较次数，人工更正及撤回恢复自动冲突', () => {
  const s = setup();
  const sources = captures => applyEvidence(s, opponentFactSnapshot(s, { captures }));
  sources([capture([start(), pick(), end()]), capture([start(), pick(22), end()])]);
  assert.equal(fact(s).value?.used, 1);
  sources([capture([start(), pick(), end()]), capture([start(), end()])]);
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'darkGift.count', key: key(s), value: { used: 0 }, operationId: 'darkgift-count-correct' });
  assert.equal(fact(s).value.used, 0);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回次数更正', operationId: 'darkgift-count-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-elimination
{
  const { capture, proof, outcome, fact } = ingestEliminationCases;
test('R1.5 淘汰回合冲突及人工优先：独立死亡时间矛盾保留，更正撤回恢复自动来源', () => {
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { captures: [capture([outcome()]), capture([
    { ...outcome({ eliminationRound: 3, eliminationEvidence: proof(3) }), gameRound: 4 },
  ])] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: s.id(7) }, value: { gameRound: 4 }, operationId: 'elimination-death-correct' });
  assert.equal(fact(s).value, 4);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回淘汰更正', operationId: 'elimination-death-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-facts
{
  const { query, apply } = ingestFactsCases;
test('R1.5 提取失败原子回滚：新封印的提取器抛错 → 命令报原错，房间与原事实池不变（旧“试运行隔离”不搬）', async () => {
  const s = sourceScenario('fox', 'native'); bindFactGame(s);
  const request = declare(s, { gameRound: 3, effectiveRound: 4 });
  assert.ok(request);
  const getVerifiedCardCatalog = await signedFactCatalog();
  const capture = combatBoardCapture({ friendly: [boardUnit('DUAL', 1)],
    opponent: Array.from({ length: 7 }, (_, index) => boardUnit('NEUTRAL', index + 1, 4)) });
  const first = combatBoardSnapshot(s, [capture]);
  applyEvidence(s, first, { getVerifiedCardCatalog });
  const before = structuredClone(privateRoom(s)), pool = structuredClone(automaticFactPool(privateRoom(s)));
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
  assert.deepEqual(automaticFactPool(privateRoom(s)), pool);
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
  const s = setup();
  apply(s, { captures: [{}, {}] });
  assert.equal(roomFacts(s).observe('opponent.actual', at(4)).value.length, 1);
  apply(s, { captures: [{}, { opponent: 2 }] });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).state, 'conflict');
  s.act('record_rule_fact', { kind: 'opponent.actual', key: query(s),
    value: { opponentId: s.id(1), ghost: false }, operationId: 'facts-manual-correction' });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).value.opponentId, s.id(1));
  assert.equal(roomFacts(s).observe('opponent.actual', at(4)).value.length, 1);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回测试更正', operationId: 'facts-withdraw-operation' });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).state, 'conflict');
});
test('R1.5 自动事实事务：重放不增修订、旧水位不覆盖；撤销来源清空；坏封印不写入', () => {
  const s = setup();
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
  const s = setup(); apply(s);
  assert.ok(automaticFactPool(privateRoom(s)));
  for (const token of [s.judge.token, s.players[0].token, s.players[1].token, null]) {
    const room = s.engine.getRoom(s.room.id, token);
    assert.equal(room.current.ingestFactPool, undefined);
    assert.equal(room.current.ingestEvidence, undefined);
    assert.equal(room.current.ingestReviewDecisions, undefined);
  }
});
test('R1.5 同封印重放：不重提取、不增修订；事实池是记录不是可编辑缓存（旧“重提取”语义已删除）', () => {
  const s = setup();
  const snapshot = opponentFactSnapshot(s);
  assert.equal(applyEvidence(s, snapshot).changed, true);
  const room = privateRoom(s), pool = structuredClone(automaticFactPool(room)), revision = s.room.revision;
  assert.equal(roomFacts(s).get('opponent.next', query(s)).state, 'known');
  assert.equal(applyEvidence(s, snapshot).changed, false);
  assert.equal(s.room.revision, revision);
  assert.deepEqual(automaticFactPool(privateRoom(s)), pool);
});
}

// ingest-ghost-coverage
{
  const { board, apply, key, coverage } = ingestGhostCoverageCases;
test('R1.5 ghost proof cannot hide real damage/kill observations or manual battle corrections', () => {
  for (const kind of ['damage', 'kill', 'battle.result']) {
    const s = setup(); apply(s);
    const data = kind === 'damage'
      ? { key: { playerId: s.id(0), gameRound: 4, occurrence: 1 }, value: { killerId: s.id(3), damage: 0, outcome: 'win' } }
      : kind === 'kill' ? { key: { victimId: s.id(1), gameRound: 4 }, value: { killerId: s.id(0), lethal: true } }
        : { key: { playerId: s.id(0), gameRound: 4 }, value: { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: false } };
    s.act('record_rule_fact', { kind, ...data, operationId: `ghost-contradiction-${kind.replaceAll('.', '-')}` });
    for (const metric of ['damage', 'kills']) {
      assert.notEqual(coverage(s, metric).state, 'known', kind);
      assert.notEqual(roomFacts(s).get('kill.coverage', key(s, metric)).state, 'known', kind);
    }
  }
});
test('R1.5 ghost coverage: judge incomplete range overrides automatic closure; withdrawal restores it', () => {
  const s = setup(); apply(s);
  s.act('record_rule_fact', { kind: 'kill.coverage', key: key(s, 'kills'),
    value: { closed: false, complete: false, noTrigger: false }, operationId: 'ghost-incomplete-proof' });
  assert.equal(coverage(s, 'kills').state, 'unknown');
  const row = privateRoom(s).current.records.facts.entries.at(-1);
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回不完整范围', operationId: 'ghost-withdraw-proof' });
  assert.equal(coverage(s, 'kills').state, 'known');
});
test('R1.5 ghost closure follows corrected next-recruit board and actual opponent; withdrawal restores proof', () => {
  const s = setup(); apply(s);
  const players = board().payload.players.map(row => ({ playerId: s.id(row.playerId - 1),
    place: row.leaderboardPlace, health: row.playerId === 4 ? 30 : row.health }));
  s.act('record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 5 },
    value: { players }, operationId: 'ghost-correct-board' });
  const row = privateRoom(s).current.records.facts.entries.at(-1);
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'conflict');
  s.act('revise_rule_fact', { factId: row.id, version: row.version, key: { gameRound: 6 },
    value: { players }, note: '更正榜单回合', operationId: 'ghost-move-board' });
  for (const metric of ['damage', 'kills']) {
    assert.equal(coverage(s, metric).state, 'unknown');
    assert.equal(coverage(s, metric).reason, 'manual_coordinates_corrected');
  }
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version + 1,
    note: '撤回榜单更正', operationId: 'ghost-withdraw-board' });
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'known');
  s.act('record_rule_fact', { kind: 'opponent.actual', key: { playerId: s.id(0), gameRound: 4 },
    value: { opponentId: s.id(3), ghost: false }, operationId: 'ghost-correct-opponent' });
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'conflict');
});
test('R1.5 ghost closure: correcting all facts to another ghost cannot borrow the old pairing proof', () => {
  const s = setup(); apply(s);
  const rows = [
    { kind: 'opponent.actual', key: { playerId: s.id(0), gameRound: 4 },
      value: { opponentId: s.id(2), ghost: true } },
    { kind: 'battle.result', key: { playerId: s.id(0), gameRound: 4 },
      value: { opponentId: s.id(2), ghost: true, outcome: 'win', lethal: false } },
    { kind: 'board.recruitStart', key: { gameRound: 5 }, value: {
      players: board().payload.players.map(row => ({ playerId: s.id(row.playerId - 1),
        place: row.leaderboardPlace, health: row.playerId === 3 ? 0 : row.health })) } },
  ];
  for (const [index, row] of rows.entries())
    s.act('record_rule_fact', { ...row, operationId: `ghost-other-pair-${index}` });
  for (const metric of ['damage', 'kills']) assert.notEqual(coverage(s, metric).state, 'known');
  for (const row of [...privateRoom(s).current.records.facts.entries])
    s.act('withdraw_rule_fact', { factId: row.id, version: row.version,
      note: '撤回不同对位', operationId: `ghost-other-pair-withdraw-${row.id}` });
  for (const metric of ['damage', 'kills']) assert.equal(coverage(s, metric).state, 'known');
});
}

// ingest-initial-armor
{
  const { frame, capture, fact } = ingestInitialArmorCases;
test('R1.5 初甲跨源矛盾保留；通用人工更正及撤回在全图与单人查询一致生效', () => {
  const s = setup(), different = frame(); different.payload.players[0].armor = 10;
  applyEvidence(s, opponentFactSnapshot(s, { captures: [capture([frame()]), capture([different])] }));
  assert.equal(fact(s).state, 'conflict');
  const initialArmorByPlayer = Object.fromEntries(s.room.players.map(player => [player.id, 0]));
  s.act('record_rule_fact', { kind: 'armor.initial', key: {}, value: { initialArmorByPlayer }, operationId: 'initial-armor-correct' });
  assert.deepEqual(fact(s).value, initialArmorByPlayer);
  assert.equal(fact(s, { playerId: s.id(0) }).value, 0);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回初甲更正', operationId: 'initial-armor-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-kill
{
  const { result, board, capture, apply, key, fact } = ingestKillCases;
test('R1.5 击杀人工更正：原生复制共生共享，撤回恢复自动冲突', () => {
  const s = setup(); apply(s, [capture(), capture([result({ lethal: false })])]);
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'kill', key: key(s), value: { killerId: s.id(2), lethal: true },
    operationId: 'kill-correction-operation' });
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.equal(roomFacts(s).restrict(['kill'], { requestId }).get('kill', { ...key(s), requestId }).value.killerId, s.id(2));
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回击杀更正', operationId: 'kill-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});
test('R1.5 击杀与淘汰：归属冲突不抹掉独立死亡证明，人工移位即时生效且不缓存推导', () => {
  const s = setup(); apply(s, [capture([result()], [board(30, 4, 3), board()]), capture([result({ lethal: false })], [])]);
  assert.equal(fact(s).state, 'conflict');
  assert.equal(roomFacts(s).get('eliminationRound', { playerId: s.id(0) }).value, 4);
  const moved = setup(); apply(moved);
  moved.act('record_rule_fact', { kind: 'kill', key: key(moved), value: { killerId: moved.id(3), lethal: true },
    operationId: 'kill-move-initial' });
  const row = privateRoom(moved).current.records.facts.entries[0];
  moved.act('revise_rule_fact', { factId: row.id, version: 1, key: { victimId: moved.id(1), gameRound: 4 },
    value: row.value, note: '更正实际被击杀者', operationId: 'kill-move-victim' });
  assert.equal(fact(moved).state, 'unknown');
  assert.equal(roomFacts(moved).get('eliminationRound', { playerId: moved.id(0) }).state, 'unknown');
  assert.equal(roomFacts(moved).get('eliminationRound', { playerId: moved.id(1) }).value, 4);
  moved.act('withdraw_rule_fact', { factId: row.id, version: 2, note: '撤回整条更正', operationId: 'kill-move-withdraw' });
  assert.equal(roomFacts(moved).get('eliminationRound', { playerId: moved.id(0) }).value, 4);
});
test('R1.5 末战没有下一回合招募榜：损失与击杀保持缺证、不生成零值；裁判登记后得出结果', () => {
  const s = setup();
  apply(s, [capture([result()], [])]); // final battle, no next recruit board to confirm it
  const facts = roomFacts(s), damageKey = { playerId: s.id(0), gameRound: 4, occurrence: 1 };
  for (const [kind, factKey] of [['kill', key(s)], ['damage', damageKey]]) {
    const row = facts.get(kind, factKey);
    assert.equal(row.state, 'unknown', kind);
    assert.match(row.reason ?? '', /_unconfirmed$/, kind);
    assert.equal(row.value, null, kind);
  }
  assert.equal(facts.observe('kill', whole()).items.length, 1);
  assert.equal(facts.observe('kill', whole()).items[0].value, null);
  s.act('record_rule_fact', { kind: 'kill', key: key(s), value: { killerId: s.id(3), lethal: true },
    operationId: 'last-battle-kill-operation' });
  s.act('record_rule_fact', { kind: 'damage', key: damageKey, value: { killerId: s.id(3), damage: 10, outcome: 'loss' },
    operationId: 'last-battle-damage-operation' });
  const after = roomFacts(s);
  assert.equal(after.get('kill', key(s)).value.killerId, s.id(3));
  assert.equal(after.get('kill', key(s)).value.lethal, true);
  assert.equal(after.get('damage', damageKey).value.damage, 10);
});
}

// ingest-minion-count
{
  const { query, opening, fact } = ingestMinionCountCases;
test('R1.5 自动阵容：独立来源数量矛盾保留，人工更正与撤回对基础/推导事实共同生效', () => {
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { captures: [0, 1].map(count => ({
    next: false, actual: false, events: [opening(count)],
  })) }));
  assert.equal(fact(s).state, 'conflict');
  assert.equal(roomFacts(s).get('minion.play', query(s)).state, 'conflict');
  s.act('record_rule_fact', { kind: 'board.minionCount', key: query(s), value: { count: 0, cannotPlay: true },
    operationId: 'minion-count-manual-correction' });
  assert.equal(fact(s).value.count, 0);
  assert.equal(roomFacts(s).get('minion.play', query(s)).value.cannotPlay, true);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回阵容更正', operationId: 'minion-count-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-placement
{
  const { capture, outcome, fact } = ingestPlacementCases;
test('R1.5 独立名次矛盾：别的来源较晚或多数票不覆盖，人工更正与撤回保留冲突', () => {
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { throughSeq: 100, captures: [
    capture([outcome(8, 8)]), capture([{ ...outcome(8, 7, 50), gameRound: 6 }]), capture([outcome(8, 7, 70)]),
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'placement.final', key: { playerId: s.id(7) }, value: { rank: 8 }, operationId: 'placement-manual-correct' });
  assert.equal(fact(s).value, 8);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回名次更正', operationId: 'placement-manual-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-recruit-board
{
  const { board, capture, apply, fact } = ingestRecruitBoardCases;
test('R1.5 招募榜冲突：真实榜位或独立完整榜矛盾保留；通用人工更正与撤回可恢复来源', () => {
  const s = setup();
  const duplicatePlace = board(); duplicatePlace[0].value.leaderboardPlace = 2;
  apply(s, duplicatePlace); assert.equal(fact(s).state, 'conflict');
  const disagreeingPlace = board(); disagreeingPlace[0].value.placement = 2;
  apply(s, disagreeingPlace); assert.equal(fact(s).state, 'conflict');
  const changed = board(); changed[0].value.health = 29;
  applyEvidence(s, opponentFactSnapshot(s, { captures: [capture(board()), capture(changed)] }));
  assert.equal(fact(s).state, 'conflict');
  const players = board().map(row => ({ playerId: s.id(row.value.playerId - 1),
    place: row.value.leaderboardPlace, health: row.value.health }));
  s.act('record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 4 }, value: { players }, operationId: 'board-manual-correction' });
  assert.equal(fact(s).state, 'known');
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回招募榜更正', operationId: 'board-withdraw-correction' });
  assert.equal(fact(s).state, 'conflict');
});
}

// ingest-survival
{
  const { key, read, capture, apply } = ingestSurvivalCases;
test('R1.5 生还矛盾：独立完整或部分保护反证保留冲突，通用人工更正优先且撤回恢复', async () => {
  const s = setup(), catalog = await signedFactCatalog();
  for (const other of [capture({ own: { immune: true } }), capture({ own: { iceBlock: true }, withResult: false })]) {
    apply(s, [capture(), other], catalog);
    assert.equal(read(s).state, 'conflict');
  }
  s.act('record_rule_fact', { kind: 'survival.killable', key: key(s),
    value: { opponentId: s.id(3), killable: true, survived: true, hasIceBlock: false },
    operationId: 'manual-survival-correction' });
  assert.equal(read(s).value.hasIceBlock, false);
  const saved = privateRoom(s).current.records.facts.entries.find(row => row.kind === 'survival.killable');
  s.act('withdraw_rule_fact', { factId: saved.id, version: saved.version, note: '恢复原始保护争议',
    operationId: 'withdraw-survival-correction' });
  assert.equal(read(s).state, 'conflict');
});
test('R1.5 生还全链：通用自动事实进入原生、复制与共生计分，幽灵不计分且人工不完整范围优先', async () => {
  const catalog = await signedFactCatalog(), rules = createRuleSet([dog, parrot], { facts: FACT_DEFINITIONS });
  for (const source of ['native', 'copy', 'god']) {
    const s = sourceScenario('dog', source);
    if (source === 'copy') declare(s, { mode: 'copy', targetId: s.id(1) });
    bindFactGame(s);
    const record = (kind, key, value, id) => s.act('record_rule_fact', {
      kind, key, value, operationId: `survival-pipeline-${source}-${id}`,
    });
    record('game.terminal', { kind: 'rules' }, { gameRound: 4 }, 'terminal');
    record('kill.coverage', { playerId: s.id(0), metric: 'survival', fromRound: 1, throughRound: 3 },
      { complete: true, closed: true, noTrigger: true }, 'early-coverage');
    const score = () => deriveScores(rules, privateRoom(s)).effects.filter(row => row.kind === 'score'
      && row.source.animalKey === 'dog' && row.recipient === s.id(0));
    apply(s, [capture()], catalog);
    assert.deepEqual(score().map(row => row.delta), [dog.params.reward], source);
    record('kill.coverage', { playerId: s.id(0), metric: 'survival', fromRound: 4, throughRound: 4 },
      { complete: false, closed: false, noTrigger: false }, 'incomplete-coverage');
    assert.equal(roomFacts(s).coverage('survival.killable', at(4), key(s)).state, 'unknown');
    apply(s, [capture({ opening: { players: [{ playerId: 1, health: 3, armor: 2 },
      { playerId: 4, health: 0, armor: 0, tavernTier: 6 }] }, battle: { ghost: true } })], catalog);
    assert.deepEqual(score(), [], source);
  }
});
}

// ingest-upgrade
{
  const { query, upgrade, tier, apply, fact } = ingestUpgradeCases;
test('R1.5 升本证明：明确事件独立成立，异源等级冲突保留；人工修正撤回恢复自动值', () => {
  const s = setup();
  apply(s, [tier(1, 3, 3), tier(4, 4, 3), upgrade(2, 2, 3)]);
  assert.equal(fact(s).value.upgraded, true);
  assert.equal(fact(s).value.explicitEvent, true);
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false, actual: false, events: [tier(1, 3, 2), tier(4, 4, 3)] },
    { next: false, actual: false, events: [tier(1, 3, 2), tier(4, 4, 2)] },
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'tavern.upgrade', key: query(s),
    value: { upgraded: true, fromTier: null, toTier: null, explicitEvent: true }, operationId: 'upgrade-manual-correction' });
  assert.equal(fact(s).value.upgraded, true);
  const row = privateRoom(s).current.records.facts.entries[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回测试更正', operationId: 'upgrade-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
}

// physical-coverage
{
  const { board, result, capture, apply, read, record } = physicalCoverageCases;
test('R1.5 击杀覆盖：明确非致死、本人击杀与本人被击杀分方向，缺lethal不能用空列表补零', () => {
  const s = setup();
  apply(s, [capture({ lethal: true }, { frames: [board([3])] })]);
  assert.equal(read(s, 'kills').state, 'known');
  assert.equal(read(s, 'kills').value.noTrigger, false);
  apply(s, [capture({ outcome: 'loss', lethal: true }, { frames: [board([0])] })]);
  assert.equal(read(s, 'kills').state, 'known');
  assert.equal(read(s, 'kills').value.noTrigger, true);
  record(s, 'battle.result', { playerId: s.id(0), gameRound: 4 },
    { opponentId: s.id(3), outcome: 'win', ghost: false });
  assert.equal(read(s, 'kills').state, 'unknown');
  assert.equal(read(s, 'battles').state, 'known');
});
test('R1.5 范围覆盖：离散回合只查所选回合；人工明确不完整范围优先，不能被自动证明绕过', () => {
  const s = setup(), playerId = s.id(0);
  for (const gameRound of [1, 3]) record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: false });
  assert.equal(read(s, 'battles', rounds([1, 3])).state, 'known');
  assert.equal(read(s, 'battles', until(3)).state, 'unknown');
  apply(s);
  record(s, 'kill.coverage', { playerId, metric: 'kills', fromRound: 4, throughRound: 4 },
    { closed: false, complete: false, noTrigger: false });
  assert.equal(read(s, 'kills').state, 'unknown');
  assert.equal(roomFacts(s).coverage('kill.coverage', at(4),
    { playerId, metric: 'kills', gameRound: 4 }).state, 'unknown');
  assert.equal(read(s, 'damage').state, 'known');
});
test('R1.5 首次击杀：人工单次击杀及窗口外候选都要完整前缀，通用kills覆盖才能闭合', () => {
  const s = setup(), playerId = s.id(0);
  record(s, 'kill', { victimId: s.id(7), gameRound: 4 },
    { killerId: playerId, lethal: true, alivePlayerIds: s.room.players.slice(0, 7).map(row => row.id) });
  const first = (binding = {}) => roomFacts(s).restrict(['kill.first'], binding).get('kill.first', { playerId });
  assert.equal(first().state, 'unknown');
  assert.equal(first({ grantWindow: from(5) }).state, 'unknown');
  const observed = roomFacts(s).observe('kill.first', whole(), { playerId }).items[0];
  assert.equal(observed.state, 'known');
  assert.equal(observed.candidate.window.until, 4);
  record(s, 'kill.coverage', { playerId, metric: 'kills', fromRound: 1, throughRound: 4 },
    { closed: true, complete: true, noTrigger: false });
  assert.equal(first().state, 'known');
  assert.equal(first({ grantWindow: from(5) }).state, 'known');
  assert.equal(first().value.gameRound, 4);
});
test('R1.5 击杀覆盖一致性：同回合已知击杀另一位非对手 → 保留对位冲突', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4;
  record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: true });
  record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: s.id(3), damage: 0, outcome: 'win' });
  for (const victimId of [s.id(3), s.id(2)])
    record(s, 'kill', { victimId, gameRound }, { killerId: playerId, lethal: true });
  assert.equal(read(s, 'kills').state, 'conflict');
});
test('R1.5 致死覆盖一致性：已知受害者实际损失为零 → 不能闭合致死战斗', () => {
  for (const outcome of ['loss', 'win']) {
    const s = setup(), playerId = s.id(0), gameRound = 4, opponentId = s.id(3);
    record(s, 'battle.result', { playerId, gameRound }, { opponentId, outcome, ghost: false, lethal: true });
    record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: opponentId, damage: 0, outcome });
    const victimId = outcome === 'loss' ? playerId : opponentId;
    const killerId = outcome === 'loss' ? opponentId : playerId;
    if (outcome === 'win') record(s, 'damage', { playerId: victimId, gameRound, occurrence: 1 },
      { killerId, damage: 0, outcome: 'loss' });
    record(s, 'kill', { victimId, gameRound }, { killerId, lethal: true });
    assert.equal(read(s, 'kills').state, 'conflict', outcome);
  }
});
test('R1.5 击杀覆盖一致性：不能只挑第一条伤害而漏掉同回合另一对手', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4;
  record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: false });
  record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: s.id(3), damage: 0, outcome: 'win' });
  record(s, 'damage', { playerId, gameRound, occurrence: 2 }, { killerId: s.id(2), damage: 3, outcome: 'loss' });
  assert.notEqual(read(s, 'kills').state, 'known');
  assert.notEqual(read(s, 'damage').state, 'known');
});
test('R1.5 幽灵覆盖：人工生命数值不代替幽灵身份；已知幽灵与真人勇事实矛盾时保留冲突', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4;
  const withoutGhost = result(); delete withoutGhost.value.ghost;
  apply(s, [{ next: false, actual: false, events: [withoutGhost] }]);
  record(s, 'battle.courage', { playerId, gameRound },
    { opponentId: s.id(3), selfHealth: 20, opponentHealth: 30, damage: 3 });
  assert.equal(read(s, 'courage').state, 'unknown');
  record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: true, lethal: false });
  assert.equal(read(s, 'courage').state, 'conflict');
});
test('R1.5 覆盖审计：勇与损失的完整范围保留必需的战果和幽灵资格引用', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4, opponentId = s.id(3);
  record(s, 'battle.result', { playerId, gameRound }, { opponentId, outcome: 'win', ghost: false, lethal: false });
  record(s, 'battle.courage', { playerId, gameRound }, { opponentId, selfHealth: 20, opponentHealth: 30, damage: 3 });
  record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: opponentId, damage: 0, outcome: 'win' });
  for (const metric of ['courage', 'damage']) {
    const row = read(s, metric);
    assert.equal(row.state, 'known');
    assert.ok(row.refs.some(ref => ref.kind === 'battle.result'), metric);
  }
});
}
