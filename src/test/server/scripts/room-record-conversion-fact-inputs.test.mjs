import assert from 'node:assert/strict';
import test from 'node:test';
import { convertFactInputsSection } from '#scripts/maintenance/room-record-conversion/fact-inputs.mjs';

const scope = { roomId: 'room', roomRound: 2, attemptId: 'attempt', gameUuid: 'game' };
const options = discarded => ({ room: { id: 'room' }, roomRound: 2, label: 'room.current', discarded });
const judge = { name: 'Judge', role: 'judge' };
const evidence = (requirement, details, extra = {}) => ({ requestId: 'use', playerId: 'p1', gameRound: 4, requirement,
  verdict: 'satisfied', source: 'judge', details, reviewedAt: '2026-11-05T00:00:00.000Z', reviewedBy: judge, reviewNote: '核对',
  ...extra });
const section = (rows, entries = []) => ({ records: {
  observations: { scope, attempt: { id: 'attempt' } },
  facts: { entries, battleClaims: [] },
  declarations: { uses: [] },
  decisions: { declarationReviews: [], observationReviews: { ingestReviewDecisions: [], formalExecutionEvidence: rows } },
} });
const entryValue = entry => [entry.kind, entry.key, entry.value];

for (const [name, row, expected] of [
  ['完整阵容 → 阵容数量', evidence('maximum_six_minions', { windowClosed: true, boardComplete: true, observedCount: 7 }),
    ['board.minionCount', { playerId: 'p1', gameRound: 4 }, { count: 7, cannotPlay: false }]],
  ['等级比较 → 升本', evidence('do_not_upgrade_tavern', { windowClosed: true, fromTier: 2, toTier: 2, upgraded: false }),
    ['tavern.upgrade', { playerId: 'p1', gameRound: 4 }, { upgraded: false, fromTier: 2, toTier: 2, explicitEvent: false }]],
  ['明确升本事件 → 升本', evidence('upgrade_tavern', { windowClosed: true, explicitEvent: true, upgraded: true }),
    ['tavern.upgrade', { playerId: 'p1', gameRound: 4 }, { upgraded: true, fromTier: null, toTier: null, explicitEvent: true }]],
  ['单回合黑暗之赐 → 当回合次数', evidence('maximum_two_dark_gifts',
    { windowClosed: true, used: 1, effectFromRound: 5, observedThroughRound: 5 }, { gameRound: undefined }),
  ['darkGift.count', { playerId: 'p1', gameRound: 5 }, { used: 1 }]],
  ['跨回合黑暗之赐总数 → 不拆成逐回合事实', evidence('maximum_two_dark_gifts',
    { windowClosed: true, used: 2, effectFromRound: 3, observedThroughRound: 5 }), null],
  ['没有事实的要求 → 丢弃', evidence('other_requirement', {}), null],
  ['缺回合 → 从未被事实读取', evidence('play_minion', { windowClosed: true, boardComplete: true, observedCount: 1 },
    { gameRound: undefined }), null],
]) test(`人工执行证据转换：${name}`, () => {
  const value = section([row]), discarded = [];
  assert.equal(convertFactInputsSection(value, options(discarded)), true);
  assert.equal(Object.hasOwn(value.records.decisions.observationReviews, 'formalExecutionEvidence'), false);
  assert.deepEqual(value.records.facts.entries.map(entryValue), expected ? [expected] : []);
  assert.equal(discarded.length, 1);
  if (expected) {
    const [entry] = value.records.facts.entries;
    assert.deepEqual([entry.scope, entry.status, entry.version, entry.authority], [scope, 'accepted', 1, 'human']);
    assert.deepEqual([entry.history[0].actor, entry.history[0].note], [judge, '核对']);
  }
  const converted = structuredClone(value);
  assert.equal(convertFactInputsSection(value, options([])), false);
  assert.deepEqual(value, converted);
});

test('人工执行证据转换：同坐标已有登记 → 保留登记；重复证据只写一条', () => {
  const row = evidence('maximum_six_minions', { windowClosed: true, boardComplete: true, observedCount: 3 });
  const registered = { id: 'registered', kind: 'board.minionCount', scope, key: { playerId: 'p1', gameRound: 4 },
    value: { count: 6, cannotPlay: false }, status: 'accepted', authority: 'human', version: 2, history: [] };
  const shadowed = section([row], [registered]);
  convertFactInputsSection(shadowed, options([]));
  assert.deepEqual(shadowed.records.facts.entries, [registered]);
  const repeated = section([row, { ...row, reviewNote: '再次核对' }]);
  convertFactInputsSection(repeated, options([]));
  assert.equal(repeated.records.facts.entries.length, 1);
  const contradictory = section([row, { ...row, details: { ...row.details, observedCount: 4 } }]);
  assert.throws(() => convertFactInputsSection(contradictory, options([])), /contradictory/);
});

for (const [name, row] of [
  ['不完整阵容', evidence('maximum_six_minions', { windowClosed: true, observedCount: 3 })],
  ['升本只有结论', evidence('upgrade_tavern', { windowClosed: true, upgraded: true })],
  ['无法升本没有对应字段', evidence('do_not_upgrade_tavern', { windowClosed: true, fromTier: 3, toTier: 3, cannotUpgrade: true })],
  ['已撤回', evidence('maximum_six_minions', { windowClosed: true, boardComplete: true, observedCount: 3 }, { verdict: 'withdrawn' })],
]) test(`人工执行证据转换：${name} → 拒绝转换，不悄悄改成已知或缺失`, () => {
  assert.throws(() => convertFactInputsSection(section([row]), options([])));
});

test('生还登记转换：缺选手时按唯一声明补上；声明不唯一不猜', () => {
  const value = section([]);
  delete value.records.decisions.observationReviews.formalExecutionEvidence;
  value.records.declarations.uses = [{ id: 'use', playerId: 'p3' }, { id: 'twice', playerId: 'p1' }, { id: 'twice', playerId: 'p2' }];
  value.records.decisions.declarationReviews = [{ id: 'copied', abilityRef: { playerId: 'p4' } }];
  value.records.facts.battleClaims = [{ id: 'a', skillRequestId: 'use', metric: 'survival', survived: true },
    { id: 'b', skillRequestId: 'twice', metric: 'survival', survived: true },
    { id: 'c', skillRequestId: 'use', metric: 'courage' },
    { id: 'd', skillRequestId: 'copied', killable: true, survived: true }];
  assert.equal(convertFactInputsSection(value, options([])), true);
  assert.deepEqual(value.records.facts.battleClaims.map(claim => claim.playerId), ['p3', undefined, undefined, 'p4']);
  assert.equal(convertFactInputsSection(value, options([])), false);
});
