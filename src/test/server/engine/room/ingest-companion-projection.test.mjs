import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { room, sessions, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { recruitmentBoard, combatResult, placementEvidence } from '#test/server/support/ingest-animal-evidence.mjs';

function fixture() {
  const input = setStored(room(), 'revision', 10);
  stored(input).players.forEach(player => { player.accountId = `account-${player.id}`; });
  let calls = 0, sequence = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { now: () => at,
    id: () => `projection-event-${++sequence}`, derive(set, value) { calls++; return deriveScores(set, value); } });
  calls = 0;
  return { engine, input, calls: () => calls, raw: () => engine.getPrivateRoom('room') };
}
function seal(input, events) {
  const sourceId = 'projection-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
    gameUuid: 'projection-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
    perspectiveOwner: 1, intervalId: 'projection-interval' } });
  reducer.applyBatch(events.map((event, index) => ({ visibility: 'public', observedAt: at, ...event,
    seq: index + 1, evidence: { eventId: `projection-source-${index + 1}`, ...event.evidence } })));
  return createRuleSnapshot({ context: { roomId: input.id, roomRound: stored(input).game, revision: stored(input).revision,
    attemptId: stored(input).observations.attempt?.id ?? null, gameUuid: 'projection-game', players: stored(input).players,
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'account-A', summary: structuredClone(reducer.getSummary()) }] });
}
const roomEvent = (eventId, cursor = 1) => ({ cursor, roomRev: 1, contextRevision: 10, eventId, sealId: 'projection-seal' });

test('sealed companion evidence projects roster/battles into the web room without a display record', () => {
  const f = fixture();
  const players = ids.map((_, index) => ({ playerId: index + 1, health: index === 7 ? 12 : 30,
    armor: index, placement: index + 1 }));
  const events = [recruitmentBoard(players, 1),
    { kind: 'combat_pairing', gameRound: 4, phase: 'recruit', payload: { round: 4, localPlayerId: 1, opponentPlayerId: 2,
      source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
      ghost: false, players: [{ playerId: 1, health: 30 }, { playerId: 2, health: 30 }] } },
    combatResult({ gameRound: 4, localPlayerId: 1, opponentPlayerId: 2, outcome: 'win',
      healthLost: 0, armorLost: 0, damageApplied: 5 }),
    placementEvidence(1, 1, 8), placementEvidence(2, 2, 8)];
  const snapshot = seal(f.input, events);
  const result = f.engine.reconcileRules('room', snapshot, { roomEvent: roomEvent('projection-event-seal-1') });
  assert.equal(result.changed, true);
  assert.equal(stored(f.raw()).revision, 11);
  const view = f.engine.getRoom('room', 'judge'), formal = view.formalCompanion;
  assert.ok(formal.rosterStatus, 'roster status is projected from the sealed snapshot');
  assert.equal(formal.rosterStatus.gameRound, 8);
  const byId = new Map(formal.rosterStatus.players.map(row => [row.playerId, row]));
  assert.equal(byId.get('A').health, 30);
  assert.equal(byId.get('H').health, 12);
  assert.equal(byId.get('A').armor, 0);
  assert.equal(byId.get('A').gameRank, 1);
  assert.equal(byId.get('B').eliminated, true);
  assert.equal(formal.battles['4:A'].opponentPlayerId, 'B');
  assert.equal(formal.battles['4:A'].result, 'win');
  assert.equal(formal.battles['4:A'].damage, 5);
  // Retired registration lists keep their public shape as empty projections.
  assert.deepEqual(formal.requirements, []);
  assert.deepEqual(formal.registrations, []);
  // The display projection is read-only: repeated web reads never bump revision.
  f.engine.getRoom('room', 'judge'); f.engine.getRoom('room', 'player-A'); f.raw();
  assert.equal(stored(f.raw()).revision, 11);
});

test('a newer sealed companion batch updates the web room with exactly one derivation and revision', () => {
  const f = fixture();
  const first = seal(f.input, [recruitmentBoard(ids.map((_, index) => ({ playerId: index + 1, health: 30, armor: 0, placement: index + 1 })), 1)]);
  f.engine.reconcileRules('room', first, { roomEvent: roomEvent('projection-event-seal-1') });
  const calls = f.calls(), revision = stored(f.raw()).revision;
  const secondPlayers = ids.map((_, index) => ({ playerId: index + 1, health: 20, armor: 0, placement: index + 1 }));
  const second = seal(f.input, [recruitmentBoard(secondPlayers, 2), recruitmentBoard(secondPlayers, 3)]);
  f.engine.reconcileRules('room', second, { roomEvent: roomEvent('projection-event-seal-2', 2) });
  assert.equal(f.calls() - calls, 1);
  assert.equal(stored(f.raw()).revision, revision + 1);
  const rows = f.engine.getRoom('room', 'judge').formalCompanion.rosterStatus;
  assert.equal(rows.gameRound, 3);
  assert.equal(rows.players.find(row => row.playerId === 'A').health, 20);
  // Exact replay of the admitted event is a no-op for the web room too.
  const frozen = f.engine.serialize();
  assert.equal(f.engine.reconcileRules('room', second, { roomEvent: roomEvent('projection-event-seal-2', 2) }).changed, false);
  assert.deepEqual(f.engine.serialize(), frozen);
});
