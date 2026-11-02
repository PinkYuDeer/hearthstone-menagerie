import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { memoryCombatRows } from '../../services/ingest/extractors.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';

// The memory bridge reads the client's leaderboard combat list of every
// player. A solo capture then knows the other seven players' battles too.
const sourceContext = { gameUuid: 'memory-game', gameType: 'friendly', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1 };
const seats = [1, 2, 3, 4, 5, 6, 7, 8];
const roomContext = () => ({ roomId: 'memory-room', roomRound: 1, gameUuid: 'memory-game', revision: 1,
  players: seats.map(id => ({ playerId: `seat-${id}`, gamePlayerId: id, accountId: `account-${id}` })) });
const entry = (ownerId, opponentId, listOrdinal, damage, damageTarget) =>
  ({ ownerId, opponentId, listOrdinal, damage, damageTarget, isDefeated: false });
// One fight is two rows: each side's own list.
const fight = (a, b, ordinal, damage, target) => [entry(a, b, ordinal, damage, target), entry(b, a, ordinal, damage, target)];
const memory = (seq, gameRound, entries) => ({ seq, kind: 'public_combat_memory', gameRound, phase: 'recruit',
  visibility: 'public', observedAt: '2026-11-01T12:00:00Z', evidence: { eventId: `memory:${seq}` },
  payload: { gameUuid: 'memory-game', entries, evidence: 'client_public_combat_cache', quality: 'supplementary',
    gameBinding: 'observed_current_game', roundAssociation: 'list_ordinal_unverified', autoAdjudication: false } });
const website = () => {
  const room = { id: 'memory-room', roundNumber: 1, revision: 20, phase: 'playing',
    players: seats.map(id => ({ id: `seat-${id}`, seat: id })) };
  return { room, engine: { rooms: { 'memory-room': room } }, cursor: 0 };
};

test('a list entry is the round after its ordinal; damage goes to the named hero and a tie hurts nobody', () => {
  const rows = memoryCombatRows(memory(1, 3, [...fight(2, 3, 1, 6, 3), ...fight(4, 5, 1, 0, 100000), ...fight(6, 7, 0, 2, 6)]));
  const at = (playerId, gameRound) => rows.find(row => row.playerId === playerId && row.gameRound === gameRound);
  assert.deepEqual(at(2, 2), { playerId: 2, gameRound: 2, opponentPlayerId: 3, damageTaken: 0, damageDealt: 6 });
  assert.deepEqual(at(3, 2), { playerId: 3, gameRound: 2, opponentPlayerId: 2, damageTaken: 6, damageDealt: 0 });
  assert.deepEqual([at(4, 2).damageTaken, at(4, 2).damageDealt, at(5, 2).damageTaken], [0, 0, 0]);
  assert.deepEqual([at(6, 1).damageTaken, at(7, 1).damageDealt], [2, 2]);
});

test('unfinished rounds, contradicting mirrors, duplicate slots and malformed rows give no battle', () => {
  const rows = event => memoryCombatRows(event).map(row => `${row.playerId}:${row.gameRound}`).sort();
  assert.deepEqual(rows(memory(1, 3, fight(2, 3, 2, 4, 3))), [], 'the read round itself has not finished');
  assert.deepEqual(rows({ ...memory(1, null, fight(2, 3, 0, 4, 3)) }), [], 'an unknown read round binds nothing');
  assert.deepEqual(rows(memory(1, 5, [entry(2, 3, 1, 4, 3), entry(3, 4, 1, 4, 3)])), [], 'the mirror names another opponent');
  assert.deepEqual(rows(memory(1, 5, [entry(2, 3, 1, 4, 3), entry(3, 2, 1, 5, 3)])), [], 'the mirror reports other damage');
  assert.deepEqual(rows(memory(1, 5, [entry(2, 3, 1, 4, 3), entry(2, 4, 1, 4, 4)])), [], 'one slot read twice is ambiguous');
  assert.deepEqual(rows(memory(1, 5, [entry(2, 3, 1, 4, 99), entry(2, 2, 2, 0, 100000), entry(0, 3, 1, 0, 100000),
    entry(2, 3, -1, 0, 100000), { ...entry(2, 3, 1, 4, 3), damage: null }, null])), [], 'malformed rows');
  const ghost = memoryCombatRows(memory(1, 5, [entry(2, 6, 3, 9, 6)]));
  assert.deepEqual(ghost, [{ playerId: 2, gameRound: 4, opponentPlayerId: 6, damageTaken: 0, damageDealt: 9, ghost: true }],
    'an eliminated player has no row: the fight against its ghost still counts');
});

test('a solo capture stores every player battle from memory, including earlier rounds of a later full read', () => {
  const reducer = createSourceReducer({ captureId: 'memory-capture', sourceContext });
  const round1 = [...fight(1, 2, 0, 3, 1), ...fight(3, 4, 0, 2, 4), ...fight(5, 6, 0, 0, 100000), ...fight(7, 8, 0, 5, 7)];
  const round2 = [...fight(1, 3, 1, 4, 3), ...fight(2, 4, 1, 6, 2), ...fight(5, 7, 1, 1, 5), ...fight(6, 8, 1, 7, 8)];
  reducer.applyBatch([memory(1, 2, round1)]);
  // After a reconnect the whole list is read again together with the new round.
  reducer.applyBatch([memory(2, 3, [...round1, ...round2])]);
  const claims = Object.values(reducer.getSummary().rounds).flatMap(round => round.claims)
    .filter(claim => claim.kind === 'battle.public');
  assert.equal(new Set(claims.map(claim => `${claim.subjectPlayerId}:${claim.gameRound}`)).size, 16);

  const aggregator = createRoomAggregator({ context: roomContext() });
  aggregator.updateSource({ sourceId: 'source-1', accountId: 'account-1', summary: reducer.getSummary() });
  const sealed = aggregator.seal({ sealId: 'round-3', gameRound: 3 });
  assert(!sealed.events.some(value => value.type === 'review'), 'one memory read never disputes itself');
  const target = website();
  applyIngestRoomEvents(target.engine, sealed.events.filter(value => value.type === 'fact')
    .map(value => ({ ...value, cursor: ++target.cursor })));
  const battles = target.room.formalCompanion.battles;
  const of = key => [battles[key].publicOpponentPlayerId, battles[key].damageTaken, battles[key].damageDealt];
  assert.deepEqual(of('1:seat-3'), ['seat-4', 0, 2]);
  assert.deepEqual(of('1:seat-4'), ['seat-3', 2, 0]);
  assert.deepEqual(of('2:seat-6'), ['seat-8', 0, 7]);
  assert.deepEqual(of('2:seat-8'), ['seat-6', 7, 0]);
  assert.equal(battles['1:seat-5'].died, false, 'the ambiguous isDefeated flag never marks a death');
  assert(!Object.values(battles).some(battle => battle.ghost), 'every fight has both rows: nobody is a ghost');
});

test('a fight whose opponent has no row in the same read is a ghost fight; the corpse takes nothing', () => {
  const reducer = createSourceReducer({ captureId: 'memory-capture', sourceContext });
  // Seat 2 was eliminated in round 2; in round 3 seat 6 hit its ghost for 31.
  reducer.applyBatch([memory(1, 4, [...fight(1, 3, 2, 4, 3), entry(6, 2, 2, 31, 2)])]);
  const aggregator = createRoomAggregator({ context: roomContext() });
  aggregator.updateSource({ sourceId: 'source-1', accountId: 'account-1', summary: reducer.getSummary() });
  const target = website();
  applyIngestRoomEvents(target.engine, aggregator.seal({ sealId: 'round-4', gameRound: 4 }).events
    .filter(value => value.type === 'fact').map(value => ({ ...value, cursor: ++target.cursor })));
  const battles = target.room.formalCompanion.battles;
  assert.deepEqual([battles['3:seat-6'].ghost, battles['3:seat-6'].publicOpponentPlayerId, battles['3:seat-6'].damageDealt], [true, 'seat-2', 31]);
  assert.equal(battles['3:seat-2'], undefined, 'the dead seat has no battle of its own');
  assert.equal(battles['3:seat-1'].ghost, undefined);
});
