import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { room, sessions, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { combatResult, recruitmentBoard } from '#test/server/support/ingest-animal-evidence.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function sealed(input, events) {
  const sourceId = 'battle-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: { gameUuid: 'battle-game',
    gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1, intervalId: 'battle-interval' } });
  reducer.applyBatch(events.map((event, index) => ({ visibility: 'public', observedAt: at, ...event, seq: index + 1,
    evidence: { eventId: `battle-source-${index + 1}` } })));
  return createRuleSnapshot({ context: { roomId: stored(input).id, roomRound: stored(input).game, attemptId: null,
    gameUuid: 'battle-game', revision: stored(input).revision, players: stored(input).players.map(player => ({ ...player,
      accountId: player.id === 'A' ? 'source-account' : `account-${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'source-account', summary: structuredClone(reducer.getSummary()) }] });
}
const pairing = (round, opponentPlayerId, opponentHealth = 30) => ({ kind: 'combat_pairing', gameRound: round, phase: 'recruit',
  payload: { round, localPlayerId: 1, opponentPlayerId, source: 'next_opponent_player_id', boundary: 'next_opponent_observed',
    pairingScope: 'scheduled_in_recruit', players: [{ playerId: 1, health: 30 }, { playerId: opponentPlayerId, health: opponentHealth }] } });

test('对局中战斗记录带尸体标记与公开伤害字段，裁判看到全部、选手只看到自己，观战者没有', () => {
  const input = room();
  const board = ids.map((_, index) => ({ playerId: index + 1, health: 30, placement: index + 1 }));
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at });
  engine.reconcileRules('room', sealed(input, [recruitmentBoard(board, 1),
    pairing(2, 3), combatResult({ gameRound: 2, opponentPlayerId: 3, outcome: 'loss', healthLost: 6, armorLost: 0, damageApplied: 6 }),
    pairing(3, 2, 0), combatResult({ gameRound: 3, opponentPlayerId: 2, outcome: 'win', healthLost: 4, armorLost: 0, damageApplied: 4 }),
    pairing(4, 3), combatResult({ gameRound: 4, opponentPlayerId: 3, outcome: 'win', healthLost: 7, armorLost: 0, damageApplied: 7 }),
    pairing(5, 4)]));
  for (const [role, token] of [['judge', 'judge'], ['player', 'player-A'], ['other', 'player-B'], ['observer', null]]) {
    const { display, control } = engine.getRoomPage('room', token);
    const battles = display.playing.battles;
    const own = battles.filter(row => row.playerId === 'A');
    assert.equal(own.length, ['judge', 'player'].includes(role) ? 4 : 0, role);
    if (!own.length) continue;
    const of = round => own.find(row => row.gameRound === round);
    assert.deepEqual([of(2).result, of(3).result, of(4).result, of(5).result], ['loss', 'win', 'win', null]);
    assert.equal(of(3).corpse, true);
    assert.equal(of(4).corpse, false);
    assert.equal(of(4).damage, 7);
    assert.equal(of(5).opponentId, 'D');
    for (const row of own) for (const field of ['killerId', 'damageTaken', 'damageDealt']) assert.ok(Object.hasOwn(row, field));
    if (role === 'judge') publicRoomSample('playing-battles-judge', { display: { stage: display.stage, viewingAs: display.viewingAs,
      gameNumber: display.gameNumber, participants: display.participants.slice(0, 4), standings: [], resultConflicts: [],
      playing: { ...display.playing, seats: display.playing.seats.slice(0, 4), battles: own } }, control });
  }
});
