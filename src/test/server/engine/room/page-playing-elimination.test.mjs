import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { placementEvidence, recruitmentBoard } from '#test/server/support/ingest-animal-evidence.mjs';

function sealed(input, events) {
  const sourceId = 'elimination-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: { gameUuid: 'elimination-game',
    gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1, intervalId: 'elimination-interval' } });
  reducer.applyBatch(events.map((event, index) => ({ visibility: 'public', observedAt: at, ...event, seq: index + 1,
    evidence: { eventId: `elimination-source-${index + 1}` } })));
  return createRuleSnapshot({ context: { roomId: stored(input).id, roomRound: stored(input).game, attemptId: null,
    gameUuid: 'elimination-game', revision: stored(input).revision, players: stored(input).players.map(player => ({ ...player,
      accountId: player.id === 'A' ? 'source-account' : `account-${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'source-account', summary: structuredClone(reducer.getSummary()) }] });
}

test('对局中座位带伴侣的出局标记与已采信的淘汰回合；观战者只见公开的淘汰回合', () => {
  const input = room();
  physicalFact(input, 'eliminationRound', { playerId: 'G' }, { gameRound: 6 });
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at });
  const players = ids.map((_, index) => ({ playerId: index + 1, placement: index + 1, health: index === 7 ? 0 : 30 }));
  engine.reconcileRules('room', sealed(input, [recruitmentBoard(players, 4), placementEvidence(8, 8, 5)]));
  for (const [role, token] of [['judge', 'judge'], ['player', 'player-H'], ['other', 'player-A'], ['observer', null]]) {
    const seats = engine.getRoomPage('room', token).display.playing.seats;
    const of = id => seats.find(seat => seat.playerId === id);
    assert.equal(of('G').eliminationRound, 6, role);
    assert.equal(of('H').eliminated, ['judge', 'player'].includes(role) ? true : null, `${role}: the marker follows roster visibility`);
    assert.equal(of('A').eliminated, null, 'a seat without a companion marker is unknown, not alive');
    assert.equal(of('A').eliminationRound, null);
  }
});
