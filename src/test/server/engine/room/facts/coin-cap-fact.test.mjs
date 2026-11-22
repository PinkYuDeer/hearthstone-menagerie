import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { room, at, ids } from '#test/server/engine/room/support/fixture.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { gameplayAchievementEvents } from '#server/achievements/gameplay-achievements.mjs';

// Pure admission boundary: all observations pass through the real source
// reducer and sealed snapshot. No achievement result or automatic state is mocked.
function input() {
  const value = room();
  stored(value).observations.scope = { roomId: value.id, roomRound: stored(value).game, attemptId: null, gameUuid: 'coin-game' };
  return value;
}
function snapshot(value, { coinCap = 25, localRole = 'player', visibility = 'owner_private', subject = 1, priorCoinCaps = [] } = {}) {
  const sourceId = 'coin-source';
  const source = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
    gameUuid: 'coin-game', gameType: 'friendly', localRole, localPlayerId: 1, perspectiveOwner: 1,
    isSpectating: localRole === 'spectator', intervalId: 'coin-interval',
  } });
  source.applyBatch([...priorCoinCaps, coinCap].map((observedCoinCap, index) => ({ seq: index + 1, kind: 'coin_cap_snapshot', gameRound: 8, phase: 'complete', visibility,
    observedAt: at, evidence: { eventId: index === 0 ? 'real-coin-observation' : `real-coin-observation-${index + 1}`, ownerPlayerId: 1 }, payload: {
      playerId: subject, coinCap: observedCoinCap, coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
      stateQuality: 'observed_tag_state', final: true,
    } })));
  return createRuleSnapshot({ context: { roomId: value.id, roomRound: stored(value).game,
    attemptId: null, gameUuid: 'coin-game', revision: stored(value).revision,
    players: stored(value).players.map(player => ({ ...player, accountId: player.id === 'A' ? 'coin-account' : `account:${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'coin-account', summary: structuredClone(source.getSummary()) }] });
}
function apply(value, patch) {
  const result = structuredClone(value);
  for (const [path, record] of Object.entries(patch)) {
    const keys = path.split('.'), leaf = keys.pop(); let target = result;
    for (const key of keys) target = target[key] ??= {};
    target[leaf] = structuredClone(record);
  }
  return result;
}
function admit(value, seal, repository = createObservationRepository()) {
  const observationSources = repository.begin();
  const admitted = acceptIngestSnapshot(value, seal, { at, id: () => `coin-admission-${seal.digest}`, observationSources });
  const input = resolvedObservationRoom(apply(value, admitted.patch), observationSources);
  const committed = resolvedObservationRoom(apply(input, finalizeSnapshotSourceInputs(input, observationSources)), observationSources);
  observationSources.commit();
  return committed;
}
const cap = value => createRoomFacts(value).get('coin.cap', { playerId: 'A' });

test('铸币上限：本人伴侣的完赛观察成为完赛值；观战、公开或别人的观察不能提供本人的私有上限', () => {
  const value = input();
  assert.deepEqual([cap(admit(value, snapshot(value))).state, cap(admit(value, snapshot(value))).value],
    ['known', { coinCap: 25, final: true, gameRound: 8, playerId: 'A' }]);
  for (const options of [{ localRole: 'spectator' }, { visibility: 'public' }, { subject: 2 }])
    assert.notEqual(cap(admit(value, snapshot(value, options))).state, 'known', JSON.stringify(options));
});

test('铸币上限：同一来源取最后一条；本人登记并经裁判核准的值优先于自动值', () => {
  const value = input();
  assert.equal(cap(admit(value, snapshot(value, { coinCap: 30, priorCoinCaps: [25] }))).value.coinCap, 30);
  const repository = createObservationRepository(), manual = input();
  setReportCases(manual, 'achievementClaims', [{
    claim: { id: 'human', playerId: 'A', coinCap: 99, authority: 'human', revisions: [] },
    review: { id: 'human', status: 'approved' }, observation: { id: 'human', source: 'judge' } }],
  { scope: stored(manual).observations.scope, observationRepository: repository });
  assert.equal(cap(admit(manual, snapshot(manual), repository)).value.coinCap, 99);
});

test('铸币上限：已结束的对局经引擎取回观察后，黄金矿工由事实池给出', () => {
  const repository = createObservationRepository(), value = input();
  const live = stored(admit(value, snapshot(value), repository));
  const archived = buildRoom({ id: live.id, phase: 'finished', game: live.game, players: live.players,
    games: [{ number: live.game, confirmedAt: at, records: structuredClone(live.records),
      results: [{ playerId: 'A', rank: 1, finalScore: 9 }] }] });
  const engine = new RoomEngine({ rooms: { [archived.id]: archived }, sessions: {} }, { observationRepository: repository });
  assert.deepEqual(gameplayAchievementEvents(engine.observedRoom(archived)).map(event => event.id), ['golden_miner']);
});
