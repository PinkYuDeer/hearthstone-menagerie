import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { projectIngestStates } from '#server/engine/room/projections/ingest-state-projection.mjs';

// Pure projection boundary: canonical room records and a real sealed reducer
// snapshot admissions are inputs. Neither Effects nor target resolutions are mocked.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const scope = { roomId: 'ingest-state-room', roomRound: 1, attemptId: 'attempt', gameUuid: 'game' };
function room(confirmedTargetId = 'B') {
  const value = buildRoom({ id: scope.roomId, players: ids.map((id, index) => ({ id, name: id, seat: index + 1 })), revision: 1,
    draft: { picks: { A: 'viper' } },
    declarations: { uses: [submittedUse({ id: 'viper-use', playerId: 'A', animalKey: 'viper', kind: 'use', payload: { gameRound: 4, targetRank: 2 } })] },
    facts: { physicalPlacements: [...ids], entries: [] },
    decisions: { declarationReviews: [{ id: 'viper-use', status: 'approved', payload: { targetId: confirmedTargetId }, judgeUpdates: [{ id: 'judge-confirmation', kind: 'request_revision',
      payload: { gameRound: 4, targetRank: 2, targetId: confirmedTargetId } }] }] },
    observations: { attempt: { id: 'attempt' } }, live: { combatEvents: [] } });
  Object.defineProperty(value, 'observationInputs', { value: resolveObservationInputs(value, stored(value).live, stored(value).game, createObservationRepository()),
    writable: true, configurable: true, enumerable: false });
  return value;
}
function seal(value, { order = ids, health = 30, sourceId = 'source', gameRound = 4, incomplete = false } = {}) {
  const sourceContext = { gameUuid: 'game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
    perspectiveOwner: 1, intervalId: `interval:${sourceId}` };
  const reducer = createSourceReducer({ captureId: sourceId, sourceContext, verify: true });
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', gameRound, phase: 'recruit', visibility: 'public',
    observedAt: '2026-11-08T12:00:00.000Z', evidence: { eventId: `board:${sourceId}` }, payload: { boundary: 'round_start',
      quality: 'observed_partial', players: order.map((id, index) => ({ playerId: ids.indexOf(id) + 1, placement: index + 1,
        ...(incomplete && index === 0 ? {} : { health }) })) } }]);
  return { sourceId, accountId: 'account', summary: structuredClone(reducer.getSummary()) };
}
function evidence(value, options = [{}]) {
  const sources = options.map(option => seal(value, option));
  const snapshot = createRuleSnapshot({ context: { ...scope, revision: 1, players: stored(value).players.map(player => ({ ...player,
    accountId: player.id === 'A' ? 'account' : `account:${player.id}` })),
  bindings: Object.fromEntries(sources.map(source => [source.sourceId, Object.fromEntries(ids.map((id, index) => [index + 1, id]))])) }, sources });
  const repository = createObservationRepository(), observationSources = repository.begin();
  const admitted = acceptIngestSnapshot(value, snapshot, { at: '2026-11-08T12:00:00.000Z',
    id: () => 'state-projection-admission', observationSources });
  for (const [path, content] of Object.entries(admitted.patch)) {
    const keys = path.split('.'), leaf = keys.pop(); let target = value;
    for (const key of keys) target = target[key] ??= {};
    target[leaf] = content;
  }
  observationSources.commit();
  Object.defineProperty(value, 'observationInputs', { value: resolveObservationInputs(value, stored(value).live, stored(value).game, repository),
    writable: true, configurable: true, enumerable: false });
  return snapshot;
}
const derive = value => deriveScores(productionRuleSet(), value);
const score = d => d.effects.find(effect => effect.source.animalKey === 'viper' && effect.kind === 'score');

test('05蝮蛇投影：裁判目标与可信完整榜一致无冲突，实际仍对确认者扣2分', () => {
  const value = room(); evidence(value);
  const d = derive(value), before = structuredClone(value);
  assert.deepEqual(projectIngestStates(value, d).targetBindingConflicts, []);
  assert.deepEqual([score(d).recipient, score(d).delta], ['B', -2]);
  assert.deepEqual(value, before);
});

test('05蝮蛇投影：可信第2名A但裁判确认B，保双方来源并仅生成不符标记不改分数', () => {
  const value = room(), snapshot = evidence(value, [{ order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]);
  const d = derive(value), before = structuredClone(value), originalEffects = structuredClone(d.effects);
  const [conflict] = projectIngestStates(value, d).targetBindingConflicts;
  assert.deepEqual([conflict.requestId, conflict.hitIndex, conflict.gameRound, conflict.targetRank,
    conflict.confirmedTargetId, conflict.observedTargetId, conflict.state, conflict.reason],
  ['viper-use', 0, 4, 2, 'B', 'A', 'mismatch', 'confirmed_target_differs_from_trusted_board']);
  assert.deepEqual(conflict.scope, scope);
  assert.equal(conflict.snapshotDigest, snapshot.digest);
  assert.ok(conflict.refs.some(ref => ref.source === 'human'));
  assert.ok(conflict.refs.some(ref => ref.source === 'automatic' && ref.evidenceRefs.length));
  assert.deepEqual([score(d).recipient, score(d).delta], ['B', -2]);
  assert.deepEqual(d.effects, originalEffects);
  assert.deepEqual(derive(value).effects, originalEffects);
  assert.deepEqual(value, before);
});

test('05蝮蛇投影：人工榜覆盖自动查询不掩盖可信自动原榜，仍只按裁判目标计分', () => {
  const value = room(); evidence(value, [{ order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]);
  stored(value).facts.entries.push({ id: 'manual-board', kind: 'board.recruitStart', status: 'accepted', version: 1, scope,
    key: { gameRound: 4 }, value: { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) } });
  const d = derive(value);
  assert.equal(d.facts.get('board.recruitStart', { gameRound: 4 }).value.players.find(row => row.place === 2).playerId, 'B');
  assert.equal(projectIngestStates(value, d).targetBindingConflicts[0].observedTargetId, 'A');
  assert.deepEqual([score(d).recipient, score(d).delta], ['B', -2]);
});

test('05蝮蛇投影：旧room/round/attempt/game scope与过时推导不能生成当前不符', () => {
  for (const name of ['roomId', 'roomRound', 'attemptId', 'gameUuid']) {
    const value = room(); evidence(value, [{ order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]);
    const d = derive(value);
    if (name === 'roomId') value.id = 'other';
    else if (name === 'roomRound') setStored(value, 'game', 2);
    else if (name === 'attemptId') stored(value).observations.attempt.id = 'other';
    else stored(value).observations.scope = { ...stored(value).observations.scope, gameUuid: 'other' };
    assert.deepEqual(projectIngestStates(value, d).targetBindingConflicts, [], name);
  }
  const value = room(); evidence(value, [{ order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]);
  const d = derive(value); stored(value).observations.attempt = { id: 'next-attempt' };
  assert.deepEqual(projectIngestStates(value, d).targetBindingConflicts, []);
});

test('05蝮蛇投影：缺少/不完整/互相矛盾或不同回合的自动榜都不伪造mismatch', () => {
  for (const options of [null, [{ incomplete: true }], [{ gameRound: 5 }],
    [{}, { sourceId: 'other', order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]]) {
    const value = room(); if (options) evidence(value, options);
    assert.deepEqual(projectIngestStates(value, derive(value)).targetBindingConflicts, []);
  }
});

test('05采集复核投影：仅缺证/冲突或人工不符生成候选，完整一致自动值不制造噪声', () => {
  const value = room(); evidence(value);
  const existing = projectIngestStates(value, derive(value)).ingestReviews;
  assert.equal(existing.some(row => row.kind === 'board.recruitStart'), false);
  assert.ok(existing.every(row => ['unknown', 'conflict'].includes(row.state)));
  const incomplete = room(); evidence(incomplete, [{ incomplete: true }]);
  const candidate = projectIngestStates(incomplete, derive(incomplete)).ingestReviews.find(row => row.kind === 'board.recruitStart');
  assert.ok(candidate);
  assert.equal(candidate.category, 'board'); assert.equal(candidate.state, 'unknown');
  assert.equal(candidate.canUseCurrent, false); assert.equal(candidate.canKeep, false);
  assert.equal(Object.hasOwn(candidate, 'currentValue'), false);
});

test('05采集复核投影：人工原榜与自动原榜不符保双值，可采用值为原schema且摘要稳定', () => {
  const value = room(); evidence(value, [{ order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]);
  stored(value).facts.entries.push({ id: 'manual-board', kind: 'board.recruitStart', status: 'accepted', version: 3, scope,
    key: { gameRound: 4 }, value: { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) } });
  const d = derive(value), result = projectIngestStates(value, d), candidate = result.ingestReviews.find(row => row.kind === 'board.recruitStart');
  assert.equal(candidate.canUseCurrent, true); assert.equal(candidate.canKeep, true);
  assert.deepEqual([candidate.manualFactId, candidate.manualVersion, candidate.category], ['manual-board', 3, 'board']);
  assert.deepEqual(Object.keys(candidate.currentValue), ['players']);
  assert.equal(candidate.currentValue.players.find(row => row.place === 2).playerId, 'A');
  assert.equal(candidate.retainedValue.players.find(row => row.place === 2).playerId, 'B');
  assert.equal(candidate.snapshotDigest, automaticFactPool(value).snapshotDigest);
  assert.deepEqual(candidate.automaticRefs, automaticFactPool(value).facts.find(row => row.kind === 'board.recruitStart').refs);
  const before = structuredClone(value);
  assert.deepEqual(projectIngestStates(value, d), result); assert.deepEqual(value, before);
  stored(value).facts.entries[0].version++;
  assert.notEqual(projectIngestStates(value, derive(value)).ingestReviews.find(row => row.kind === 'board.recruitStart').digest, candidate.digest);
});

test('05采集复核投影：冲突不提供采用值；撤回/跨scope人工记录不被伪造为可保留', () => {
  const value = room(); evidence(value, [{}, { sourceId: 'other', order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]);
  const candidate = projectIngestStates(value, derive(value)).ingestReviews.find(row => row.kind === 'board.recruitStart');
  assert.equal(candidate.state, 'conflict'); assert.equal(candidate.canUseCurrent, false);
  assert.equal(Object.hasOwn(candidate, 'currentValue'), false);
  assert.equal(candidate.canKeep, false);
  stored(value).facts.entries.push({ id: 'retired', kind: 'board.recruitStart', status: 'withdrawn', version: 1,
    scope, key: { gameRound: 4 }, value: { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) } });
  assert.equal(projectIngestStates(value, derive(value)).ingestReviews.find(row => row.kind === 'board.recruitStart').canKeep, false);
  const priorDerivation = derive(value);
  stored(value).observations.attempt = { id: 'old' };
  assert.deepEqual(projectIngestStates(value, priorDerivation).ingestReviews, []);
});

test('05蝮蛇投影：已撤回或未确认目标不标记，重复只读查询不调用推导也不改原证', () => {
  const value = room(); evidence(value, [{ order: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'] }]);
  let calls = 0;
  const obtainDerivation = () => { calls++; return derive(value); };
  const d = obtainDerivation(), before = structuredClone(value); calls = 0;
  const first = projectIngestStates(value, d), second = projectIngestStates(value, d);
  assert.deepEqual(first, second); assert.equal(calls, 0); assert.deepEqual(value, before);
  stored(value).declarations.uses[0].withdrawal.active = true;
  assert.deepEqual(projectIngestStates(value, derive(value)).targetBindingConflicts, []);
  stored(value).declarations.uses[0].withdrawal.active = false;
  delete stored(value).decisions.declarationReviews[0].payload.targetId;
  assert.deepEqual(projectIngestStates(value, derive(value)).targetBindingConflicts, []);
});
