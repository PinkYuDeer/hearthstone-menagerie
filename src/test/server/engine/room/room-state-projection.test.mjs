import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { acceptCompanionObservation } from '#server/ingest/integration/ingest-companion-observation.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { projectRoomStates } from '#server/engine/room/projections/room-state-projection.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Pure DTO projection over declarations and facts authored by production commands.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const at = '2026-11-08T12:00:00.000Z';
function room(matchRound = 2) {
  const builder = scenario({ id: 'room-states', matchRound, at, ruleSet: productionRuleSet() }).players(ids);
  stored(builder.input).players.forEach((player, index) => { player.seat = index + 1; });
  return builder.clone({ judges: [{ id: 'judge' }] }).input;
}
function author(value) {
  const builder = scenario({ at, ruleSet: productionRuleSet() }); builder.input = value; return builder;
}
const fact = (value, kind, key, data) => author(value).record(kind, key, data,
  { id: 'fact:' + (stored(value).facts.entries?.length ?? 0) });
const revise = (value, data) => {
  const row = stored(value).facts.entries[0]; author(value).revise(row.id, row.key, data);
};
const derive = value => deriveScores(productionRuleSet(), value);
const read = value => projectRoomStates(value, derive(value));
const use = (value, playerId, animal, targetId) => author(value).pick(playerId, animal)
  .request(playerId, { targetId }, { id: 'use:' + playerId, stage: 'pre' });
function firstGod(animal = 'bear') {
  const value = room(1); author(value).god(animal, { bind: 'A' }); return value;
}
function applyPatch(value, patch) {
  for (const [path, data] of Object.entries(patch)) {
    const keys = path.split('.'); let target = value;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = structuredClone(data);
  }
}
function terminalConflict(value) {
  author(value).rankings(ids);
  const snapshot = createRuleSnapshot({ context: { roomId: value.id, roomRound: stored(value).game,
    revision: stored(value).revision, gameUuid: 'projection-game', players: stored(value).players }, sources: [] });
  const repository = createObservationRepository(), view = repository.begin();
  applyPatch(value, acceptIngestSnapshot(value, snapshot, { at, id: () => 'seal', observationSources: view }).patch);
  for (const gameRound of [11, 12]) applyPatch(value, acceptCompanionObservation(value,
    { type: 'set_elimination_round', playerId: 'B', gameRound }, { at, id: () => 'observed:' + gameRound, observationSources: view }).patch);
  value.observationInputs = resolvedObservationRoom(value, view).observationInputs;
  view.commit();
}

test('04房间投影：无相关记录时输出已知空集合，不读取旧公开cache', () => {
  const value = room(); Object.assign(stored(value).live, { timingRequiredPlayerIds: ['old'], timingMissingPlayerIds: ['old'],
    shareBindings: [{ playerIds: ['old', 'other'] }], skillTargetImmunity: [{ playerId: 'old', fromRound: 1 }] });
  const result = read(value);
  assert.deepEqual(result.timingRequiredPlayerIds, []);
  assert.deepEqual(result.timingMissingPlayerIds, []);
  assert.deepEqual(result.shareBindings, []);
  assert.equal(result.shareBindingsState, 'known');
  assert.deepEqual(result.skillTargetImmunity, []);
  assert.equal(result.skillTargetImmunityState, 'known');
});

test('04房间投影：时点名单只转同次preparation真实需要，unknown与conflict都未齐', () => {
  const value = firstGod(); author(value).rankings(ids);
  let d = derive(value), result = projectRoomStates(value, d);
  assert.deepEqual(result.timingRequiredPlayerIds, d.preparationInputs.requiredTimings.map(row => row.playerId));
  assert.deepEqual(result.timingMissingPlayerIds, ['B']);
  fact(value, 'eliminationRound', { playerId: 'B' }, { gameRound: 12 });
  result = read(value);
  assert.deepEqual(result.timingRequiredPlayerIds, ['B']);
  assert.deepEqual(result.timingMissingPlayerIds, []);
});

test('04房间投影：真实早终局免God绑定，公开旧免除flag不能覆盖更正', () => {
  const value = room(1);
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  assert.equal(read(value).god.bindingNotRequired, true);
  stored(value).binding.bindingNotRequired = true;
  revise(value, { gameRound: 9 });
  assert.equal(read(value).god.bindingNotRequired, false);
});

test('04房间投影：鸭真实finalize边去重保source，公开原技能不产生第二次规则计算', () => {
  const value = room(); author(value).rankings(ids);
  use(value, 'A', 'mandarin-duck', 'B');
  author(value).pick('B', 'parrot').copy('B', 'A', { id: 'grant:B' })
    .request('B', { mode: 'use', targetId: 'A' }, { id: 'use:B', stage: 'pre' });
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 12 });
  const before = structuredClone(value), d = derive(value), result = projectRoomStates(value, d);
  assert.equal(result.shareBindingsState, 'known');
  assert.equal(result.shareBindings.length, 1);
  assert.deepEqual(new Set(result.shareBindings[0].playerIds), new Set(['A', 'B']));
  assert.deepEqual(result.shareBindings[0].sources.map(row => row.useId).sort(), ['use:A', 'use:B']);
  assert.deepEqual(value, before);
});

test('04房间投影：鸭缺终局保unknown，独立终局冲突保conflict不伪已知无边', () => {
  const value = firstGod('mandarin-duck');
  author(value).request('god', { targetId: 'B' }, { id: 'use:god', stage: 'pre' });
  assert.equal(read(value).shareBindingsState, 'unknown');
  terminalConflict(value);
  assert.equal(read(value).shareBindingsState, 'conflict');
});

test('04房间投影：原生与复制熊按各自grant来源给真实窗口，不造被动skills', () => {
  const value = room(); author(value).pick('A', 'bear').pick('B', 'parrot').copy('B', 'A');
  const result = read(value);
  assert.equal(result.skillTargetImmunityState, 'known');
  assert.deepEqual(result.skillTargetImmunity.map(row => [row.playerId, row.fromRound, row.origin]), [['A', 1, 'native'], ['B', 1, 'copy']]);
  assert.equal(stored(value).decisions.declarationReviews.length, 1);
});

test('04房间投影：God熊早物理终局不生效，晚终局窗口起点9且保God归属', () => {
  const value = firstGod(); fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  assert.deepEqual(read(value).skillTargetImmunity, []);
  revise(value, { gameRound: 12 });
  const result = read(value);
  assert.equal(result.skillTargetImmunityState, 'known');
  assert.deepEqual(result.skillTargetImmunity.map(row => [row.playerId, row.fromRound, row.actorType, row.ownerId]), [['A', 9, 'god', 'god']]);
});

test('04房间投影：God熊未绑定真实缺证不伪空已知，读旧derivation不被后续事实改变', () => {
  const value = firstGod(); delete stored(value).binding.boundPlayerId;
  let result = read(value);
  assert.equal(result.skillTargetImmunityState, 'unknown');
  const d = derive(value);
  fact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  result = projectRoomStates(value, d);
  assert.equal(result.skillTargetImmunityState, 'unknown');
  assert.equal(result.god.bindingNotRequired, false);
});
