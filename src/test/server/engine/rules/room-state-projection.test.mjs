import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { projectRoomStates } from '#server/engine/rules/adapters/room-state-projection.mjs';

// Pure current-derivation DTO contract, using real canonical facts and pipeline.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const room = () => ({ id: 'room-states', roundNumber: 2, workflowVersion: 2, phase: 'playing',
  players: ids.map((id, index) => ({ id, seat: index + 1 })), judges: [{ id: 'judge' }],
  baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { rulesVersion: '1013', picks: {}, physicalRankings: [],
    god: {}, skills: [], ruleFacts: [], combatEvents: [], battleReports: [] } });
const fact = (value, kind, key, data) => value.current.ruleFacts.push({ id: `fact:${value.current.ruleFacts.length}`,
  kind, key, value: data, status: 'accepted', version: 1,
  scope: { roomId: value.id, roomRound: value.roundNumber, attemptId: null, gameUuid: null } });
const derive = value => deriveScores(RULE_SET, value);
const read = value => projectRoomStates(value, derive(value));
const use = (value, playerId, animal, targetId) => {
  value.current.picks[playerId] = legacyIdFor(animal);
  value.current.skills.push({ id: `use:${playerId}`, playerId, roleId: legacyIdFor(animal), kind: 'use',
    status: 'approved', payload: { targetId }, createdAt: '2026-11-08T12:00:00.000Z' });
};

function firstGod() {
  const value = room(); value.roundNumber = 1; value.god = { id: 'god' };
  value.current.god = { borrowedRoleId: legacyIdFor('bear'), boundPlayerId: 'A', effectStartRound: 9,
    boundAtGameRound: 8, alivePlayerIds: ids };
  return value;
}

test('04房间投影：无相关记录时输出已知空集合，不读取旧公开cache', () => {
  const value = room(); Object.assign(value.current, { timingRequiredPlayerIds: ['old'], timingMissingPlayerIds: ['old'],
    duckBindings: [{ playerIds: ['old', 'other'] }], skillTargetImmunity: [{ playerId: 'old', fromRound: 1 }] });
  const result = read(value);
  assert.deepEqual(result.timingRequiredPlayerIds, []);
  assert.deepEqual(result.timingMissingPlayerIds, []);
  assert.deepEqual(result.duckBindings, []);
  assert.equal(result.duckBindingsState, 'known');
  assert.deepEqual(result.skillTargetImmunity, []);
  assert.equal(result.skillTargetImmunityState, 'known');
});

test('04房间投影：时点名单只转同次preparation真实需要，unknown与conflict都未齐', () => {
  const value = firstGod(); value.current.physicalRankings = [...ids];
  let d = derive(value), result = projectRoomStates(value, d);
  assert.deepEqual(result.timingRequiredPlayerIds, d.preparationInputs.requiredTimings.map(row => row.playerId));
  assert.deepEqual(result.timingMissingPlayerIds, ['B']);
  fact(value, 'eliminationRound', { playerId: 'B' }, { gameRound: 12 });
  result = read(value);
  assert.deepEqual(result.timingRequiredPlayerIds, ['B']);
  assert.deepEqual(result.timingMissingPlayerIds, []);
});

test('04房间投影：真实早终局免God绑定，公开旧免除flag不能覆盖更正', () => {
  const value = room(); value.roundNumber = 1;
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  assert.equal(read(value).god.bindingNotRequired, true);
  value.current.god.bindingNotRequired = true;
  value.current.ruleFacts[0].value.gameRound = 9;
  assert.equal(read(value).god.bindingNotRequired, false);
});

test('04房间投影：鸭真实finalize边去重保source，公开原技能不产生第二次规则计算', () => {
  const value = room(); value.current.physicalRankings = [...ids];
  use(value, 'A', 'mandarin-duck', 'B'); use(value, 'B', 'mandarin-duck', 'A');
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 12 });
  const before = structuredClone(value), d = derive(value), result = projectRoomStates(value, d);
  assert.equal(result.duckBindingsState, 'known');
  assert.equal(result.duckBindings.length, 1);
  assert.deepEqual(new Set(result.duckBindings[0].playerIds), new Set(['A', 'B']));
  assert.deepEqual(result.duckBindings[0].sources.map(row => row.useId).sort(), ['use:A', 'use:B']);
  assert.deepEqual(value, before);
});

test('04房间投影：鸭缺终局保unknown，独立终局冲突保conflict不伪已知无边', () => {
  const value = firstGod(); value.current.god.borrowedRoleId = legacyIdFor('mandarin-duck');
  value.current.skills.push({ id: 'use:god', actorType: 'god', ownerId: 'god', playerId: 'A',
    roleId: legacyIdFor('mandarin-duck'), kind: 'use', status: 'approved', payload: { targetId: 'B' } });
  assert.equal(read(value).duckBindingsState, 'unknown');
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 11 });
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 12 });
  assert.equal(read(value).duckBindingsState, 'conflict');
});

test('04房间投影：原生与复制熊按各自grant来源给真实窗口，不造被动skills', () => {
  const value = room(); value.current.picks.A = legacyIdFor('bear'); value.current.picks.B = legacyIdFor('parrot');
  value.current.skills.push({ id: 'copy:B', playerId: 'B', roleId: legacyIdFor('parrot'), kind: 'copy', status: 'approved',
    payload: { targetId: 'A', copiedRoleId: legacyIdFor('bear') } });
  const result = read(value);
  assert.equal(result.skillTargetImmunityState, 'known');
  assert.deepEqual(result.skillTargetImmunity.map(row => [row.playerId, row.fromRound, row.origin]), [['A', 1, 'native'], ['B', 1, 'copy']]);
  assert.equal(value.current.skills.length, 1);
});

test('04房间投影：God熊早物理终局不生效，晚终局窗口起点9且保God归属', () => {
  const value = firstGod(); fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  assert.deepEqual(read(value).skillTargetImmunity, []);
  value.current.ruleFacts[0].value.gameRound = 12;
  const result = read(value);
  assert.equal(result.skillTargetImmunityState, 'known');
  assert.deepEqual(result.skillTargetImmunity.map(row => [row.playerId, row.fromRound, row.actorType, row.ownerId]), [['A', 9, 'god', 'god']]);
});

test('04房间投影：God熊未绑定真实缺证不伪空已知，读旧derivation不被后续事实改变', () => {
  const value = firstGod(); delete value.current.god.boundPlayerId;
  let result = read(value);
  assert.equal(result.skillTargetImmunityState, 'unknown');
  const d = derive(value);
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  result = projectRoomStates(value, d);
  assert.equal(result.skillTargetImmunityState, 'unknown');
  assert.equal(result.god.bindingNotRequired, false);
});
