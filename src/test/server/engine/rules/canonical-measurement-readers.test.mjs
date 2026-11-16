import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/index.mjs';

// Pure persisted-record adapter boundary: these synthetic raw observations exercise
// only the public fact API, not command construction or animal verdict rules.
const key = { playerId: 'p1', gameRound: 4 };
const room = () => (observationInputRoom({ id: 'measurement-room', meta: { phase: 'playing', gameNumber: 2 }, players: Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}` })),
  current: { records: { receipts: createReceiptRecords(), observations: { scope: { roomId: 'measurement-room', roomRound: 2, attemptId: null, gameUuid: null } }, decisions: createDecisionRecords(),  facts: createFactRecords() }, battleReports: [], formalExecutionEvidence: [], formalUpgradeAssessments: [] } }, { scope: { roomId: 'measurement-room', roomRound: 2, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] } }));
const scope = value => ({ roomId: value.id, roomRound: value.meta.gameNumber, attemptId: null, gameUuid: null });
const get = (value, kind, query = key) => createRoomFacts(value).get(kind, query);
const raw = (details, requirement) => ({ id: 'measurement', ...key, requirement, source: 'judge', details });

for (const [kind, requirement, details, expected] of [
  ['board.minionCount', 'maximum_six_minions', { observedCount: 0, boardComplete: true, windowClosed: true }, 0],
  ['darkGift.count', 'maximum_two_dark_gifts', { used: 0, windowClosed: true, effectFromRound: 4, observedThroughRound: 4 }, 0],
  ['tavern.upgrade', 'upgrade_tavern', { fromTier: 2, toTier: 3, windowClosed: true }, true],
]) test(`04记录读取：${kind}原测量不随旧verdict/Hawk.state改变，独立撤回仍有效`, () => {
  const value = room(), row = raw(details, requirement);
  value.current.records.decisions.observationReviews.formalExecutionEvidence = [row];
  for (const verdict of ['satisfied', 'violation', 'conflict']) {
    Object.assign(row, { verdict, ingestHawk: { state: 'suspended', authority: 'human' },
      currentIngestEvidence: { state: 'conflict' }, scope: scope(value), evidenceRefs: [{ eventId: 'physical-proof' }] });
    const before = structuredClone(value), result = get(value, kind);
    assert.equal(result.state, 'known');
    assert.equal(result.value.count ?? result.value.used ?? result.value.upgraded, expected);
    assert.deepEqual(result.refs[0].evidenceRefs, [{ eventId: 'physical-proof' }]);
    assert.deepEqual(value, before);
  }
  row.withdrawn = true;
  assert.equal(get(value, kind).state, 'unknown');
  delete row.withdrawn;
  row.scope.roomRound++;
  assert.equal(get(value, kind).state, 'unknown');
});

for (const [kind, requirement, details] of [
  ['board.minionCount', 'maximum_six_minions', { observedCount: 0, windowClosed: true }],
  ['darkGift.count', 'maximum_two_dark_gifts', { windowClosed: true }],
  ['tavern.upgrade', 'upgrade_tavern', { upgraded: false, windowClosed: true, judgeVerdict: true }],
]) test(`04记录读取：${kind}只有批准/违规结论或不完整测量仍unknown`, () => {
  const value = room();
  value.current.records.decisions.observationReviews.formalExecutionEvidence = [{ ...raw(details, requirement), verdict: 'satisfied', status: 'approved' }];
  assert.equal(get(value, kind).state, 'unknown');
});

test('04记录读取：黑赐跨回合总数不拆造逐轮数，原始测量异值仍冲突', () => {
  const value = room(), row = raw({ used: 2, windowClosed: true, effectFromRound: 3, observedThroughRound: 5 }, 'maximum_two_dark_gifts');
  value.current.records.decisions.observationReviews.formalExecutionEvidence = [row];
  assert.equal(get(value, 'darkGift.count').state, 'unknown');
  assert.equal(createRoomFacts(value).observe('darkGift.count').items.length, 0);
  Object.assign(row.details, { effectFromRound: 4, observedThroughRound: 4 });
  value.current.records.decisions.observationReviews.formalExecutionEvidence.push({ ...row, id: 'other', details: { ...row.details, used: 1 } });
  assert.equal(get(value, 'darkGift.count').state, 'conflict');
});

test('04记录读取：升本只由实际等级变化或明确事件成立，不借cannotUpgrade决定是否升级', () => {
  const value = room(), row = raw({ fromTier: 3, toTier: 3, windowClosed: true, cannotUpgrade: true }, 'upgrade_tavern');
  value.current.records.decisions.observationReviews.formalExecutionEvidence = [row];
  assert.equal(get(value, 'tavern.upgrade').value.upgraded, false);
  row.details = { upgraded: true, explicitEvent: true };
  assert.equal(get(value, 'tavern.upgrade').value.upgraded, true);
  row.details = { upgraded: true };
  assert.equal(get(value, 'tavern.upgrade').state, 'unknown');
});

test('04记录读取：种族测量必须自带种族/回合/对手，后改声明不补测量坐标', () => {
  const value = room(), report = { id: 'tribes', ...key, opponentId: 'p2', skillRequestId: 'use', selfCount: 2, opponentCount: 0 };
  value.current.records.decisions.declarationReviews = [{ id: 'use', status: 'approved' }];
  value.current.skills = [{ id: 'use', payload: { tribes: ['野兽'] } }];
  setReportCases(value, 'battleClaims', [{ claim: report, review: { id: report.id, status: 'approved' },
    observation: { id: report.id, source: 'judge' } }]);
  assert.equal(get(value, 'tribe.count', { ...key, tribes: ['野兽'] }).state, 'unknown');
  report.tribes = ['野兽'];
  const measured = get(value, 'tribe.count', { ...key, tribes: ['野兽'] });
  assert.equal(measured.value.selfCount, 2);
  value.current.skills[0].payload.tribes = ['恶魔'];
  assert.deepEqual(get(value, 'tribe.count', { ...key, tribes: ['野兽'] }), measured);
  assert.equal(get(value, 'tribe.count', { ...key, tribes: ['恶魔'] }).state, 'unknown');
  delete report.gameRound;
  assert.equal(get(value, 'tribe.count', { tribes: ['野兽'] }).state, 'unknown');
});

test('04记录读取：升本能力按资源算术，不以自动acceptedCannotUpgrade或旧state冒人工决定', () => {
  let value = room();
  const row = { ...key, source: 'companion', trigger: 'round_start', quality: 'observed_complete',
    canUpgrade: false, acceptedCannotUpgrade: true, upgradeCost: 6, availableCoins: 0,
    boardMinionCount: 0, handMinionCount: 0, coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0 };
  value = observationInputRoom(value, { scope: scope(value), formal: { upgradeAssessments: [row] } });
  assert.equal(get(value, 'tavern.affordability').state, 'unknown', '自动旧摘要没有原证据承诺');
  Object.assign(row, { source: 'judge', acceptedCannotUpgrade: false, currentIngestEvidence: { state: 'conflict' } });
  value = observationInputRoom(value, { scope: scope(value), formal: { upgradeAssessments: [row] } });
  const measured = get(value, 'tavern.affordability');
  assert.equal(measured.state, 'known');
  assert.equal(measured.value.canUpgrade, false);
  assert.equal(measured.value.shortfall, 6);
  assert.equal(measured.value.exceptionAccepted, false);
  delete row.acceptedCannotUpgrade;
  value = observationInputRoom(value, { scope: scope(value), formal: { upgradeAssessments: [row] } });
  assert.equal(get(value, 'tavern.affordability').value.exceptionAccepted, false, '不默认伪造裁判接受');
});

test('04记录读取：独立人工不能升本决定可保留，自动摘要和原始资源不因读操作消失', () => {
  let value = room();
  const row = { ...key, source: 'companion', acceptedCannotUpgrade: true,
    reviewedAt: 'reviewed', reviewedBy: { role: 'judge' }, evidenceDigest: 'a'.repeat(64) };
  value = observationInputRoom(value, { scope: scope(value), formal: { upgradeAssessments: [row] } });
  const before = structuredClone(value), result = get(value, 'tavern.affordability');
  assert.equal(result.state, 'known');
  assert.equal(result.value.canUpgrade, false);
  assert.equal(result.value.exceptionAccepted, true);
  assert.deepEqual(value, before);
  row.withdrawn = true;
  value = observationInputRoom(value, { scope: scope(value), formal: { upgradeAssessments: [row] } });
  assert.equal(get(value, 'tavern.affordability').state, 'unknown');
});

test('04记录读取：狮子混合容器保原人工招募榜，不读自动目标结论，撤回/错误scope仍拒绝', () => {
  const value = room(), board = { gameRound: 4, phase: 'recruit', boundary: 'round_start',
    players: value.players.map(({ id: playerId }, index) => ({ playerId, place: index + 1, health: 30 })) };
  const fact = applyProductionFact(value, { type: 'record_rule_fact', operationId: 'measurement-lion-board',
    kind: 'board.recruitStart', key: { gameRound: 4 }, value: { players: board.players } }, { isJudge: true, name: 'Judge' },
  { now: () => '2026-11-15T00:00:00.000Z', id: () => 'measurement-lion-board' });
  const result = get(value, 'board.recruitStart', { gameRound: 4 });
  assert.equal(result.state, 'known');
  assert.deepEqual(result.value, board);
  const accepted = structuredClone(value);
  applyProductionFact(value, { type: 'withdraw_rule_fact', operationId: 'measurement-lion-withdraw', factId: fact.factId,
    version: 1, note: '撤回错误榜单' }, { isJudge: true, name: 'Judge' }, { now: () => '2026-11-15T00:01:00.000Z' });
  assert.equal(get(value, 'board.recruitStart', { gameRound: 4 }).state, 'unknown');
  value.current.records.facts.entries = accepted.current.records.facts.entries;
  value.current.records.facts.entries[0].scope.roomRound++;
  assert.equal(get(value, 'board.recruitStart', { gameRound: 4 }).state, 'unknown');
});
