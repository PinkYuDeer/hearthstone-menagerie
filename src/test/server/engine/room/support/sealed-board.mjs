import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

/** A sealed companion upload of the round-4 recruit board for the synthetic room, built the way a real upload is. */
export function sealedBoard(current, order = ids, seq = 1) {
  const sourceId = 'ingest-source';
  const reducer = createSourceReducer({ captureId: sourceId, sourceContext: { gameUuid: 'ingest-game',
    gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1, intervalId: 'ingest-interval' }, verify: true });
  reducer.applyBatch(Array.from({ length: seq }, (_, index) => ({ seq: index + 1, kind: 'player_snapshot', gameRound: 4,
    phase: 'recruit', visibility: 'public', observedAt: at, evidence: { eventId: `physical-source-${index + 1}` },
    payload: { boundary: 'round_start', quality: 'observed_partial', players: order.map((playerId, place) => ({
      playerId: ids.indexOf(playerId) + 1, placement: place + 1, health: 30 })) } })));
  return createRuleSnapshot({ context: { roomId: stored(current).id, roomRound: stored(current).game, attemptId: null,
    gameUuid: 'ingest-game', revision: stored(current).revision, players: stored(current).players.map(player => ({ ...player,
      accountId: player.id === 'A' ? 'source-account' : `account-${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'source-account', summary: structuredClone(reducer.getSummary()) }] });
}
