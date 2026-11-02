import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const event = (seq, kind, gameRound, payload, phase = 'recruit') => ({ seq, kind, gameRound, payload, phase,
  visibility: 'public', observedAt: '2026-11-02T13:50:00Z', evidence: { eventId: `opponents:${seq}` } });
const pairing = (seq, round, playerId, opponentPlayerId, phase) => event(seq, 'combat_pairing', round,
  { playerId, localPlayerId: playerId, opponentPlayerId, source: 'next_opponent_player_id',
    boundary: 'next_opponent_observed', pairingScope: phase === 'combat' ? 'observed_in_combat' : 'scheduled_in_recruit' }, phase);
const pair = (reducer, round) => reducer.getRound(round).claims.find(claim => claim.kind === 'battle.pair');

test('a next-opponent tag just before the next recruit boundary cannot replace the fight that just ended', () => {
  const inputs = [
    pairing(1, 1, 1, 2, 'recruit'),
    event(2, 'combat_pairing', 1, { playerId: 1, opponentPlayerId: 2,
      boundary: 'scheduled_at_combat_boundary', pairingScope: 'scheduled_at_combat_boundary' }, 'combat'),
    event(3, 'combat_result', 1, { localPlayerId: 1, opponentPlayerId: 2, outcome: 'loss', damageApplied: 2 }, 'combat'),
    // The real client updates NEXT_OPPONENT before advancing TURN to round two.
    pairing(4, 1, 1, 3, 'combat'),
    event(5, 'round_changed', 2, { round: 2, phase: 'recruit' }),
    pairing(6, 2, 1, 3, 'recruit'),
  ];
  for (const batches of [[inputs], inputs.map(value => [value]), [inputs.slice(0, 3), inputs.slice(3)], [[...inputs].reverse()]]) {
    const reducer = createSourceReducer({ captureId: 'opponents' });
    for (const batch of batches) reducer.applyBatch(batch);
    assert.equal(pair(reducer, 1).value, 2, 'the completed fight keeps its true scheduled opponent');
    assert.equal(pair(reducer, 2).value, 3, 'the new recruit boundary proves the upcoming opponent');
    assert.equal(reducer.getRound(1).battles.at(-1).value.opponentPlayerId, 3, 'original evidence remains queryable');
  }
  const late = createSourceReducer({ captureId: 'late' });
  late.applyBatch([pairing(1, 1, 1, 3, 'combat'),
    event(2, 'combat_result', 1, { localPlayerId: 1, opponentPlayerId: 2, outcome: 'win' }, 'combat')]);
  assert.equal(pair(late, 1).value, 2, 'late entry may use the actual result, never an anticipated tag');
});

test('eight sources combine current recruit opponents and retain them after a late combat preview', () => {
  const seats = Array.from({ length: 8 }, (_, index) => index + 1);
  const context = { roomId: 'upcoming-room', roomRound: 1, gameUuid: 'upcoming-game', revision: 1,
    players: seats.map(id => ({ playerId: `seat-${id}`, gamePlayerId: id, accountId: `account-${id}` })) };
  const aggregator = createRoomAggregator({ context });
  const room = { id: context.roomId, roundNumber: 1, revision: 20, phase: 'playing',
    players: seats.map(id => ({ id: `seat-${id}`, seat: id })) };
  const target = { rooms: { [room.id]: room } };
  const sources = seats.map(id => createSourceReducer({ captureId: `capture-${id}`, sourceContext: {
    gameUuid: context.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: id, perspectiveOwner: id } }));
  const update = index => aggregator.updateSource({ sourceId: `capture-${index + 1}`, accountId: `account-${index + 1}`,
    summary: sources[index].getSummary() });
  let cursor = 0;
  const seal = sealId => {
    const sealed = aggregator.seal({ sealId, gameRound: 4 });
    applyIngestRoomEvents(target, sealed.events.filter(value => value.type === 'fact')
      .map(value => ({ ...value, cursor: ++cursor })));
    return sealed;
  };
  sources.forEach((source, index) => {
    const id = index + 1, opponent = id % 2 ? id + 1 : id - 1;
    source.applyBatch([pairing(1, 4, id, opponent, 'recruit')]); update(index);
  });
  seal('recruit');
  const runtime = {};
  runInNewContext(readFileSync(new URL('../../dist/js/roster-record.js', import.meta.url), 'utf8'), runtime);
  for (const id of seats) {
    const next = runtime.ZooRosterRecord.nextBattle(room.formalCompanion.battles, `seat-${id}`, [], new Map(), 4);
    assert.equal(next.opponentId, `seat-${id % 2 ? id + 1 : id - 1}`, `seat ${id} shows its own upcoming opponent`);
  }
  sources.forEach((source, index) => {
    const id = index + 1, opponent = id % 2 ? id + 1 : id - 1;
    source.applyBatch([event(2, 'combat_pairing', 4, { playerId: id, opponentPlayerId: opponent,
      boundary: 'scheduled_at_combat_boundary' }, 'combat'), pairing(3, 4, id, (id + 1) % 8 + 1, 'combat')]);
    update(index);
  });
  const afterCombat = seal('combat-preview');
  assert(!afterCombat.events.some(value => value.type === 'review' && value.key.includes('/battle.pair/')),
    'the next round preview creates no false source or applied-value conflict');
  for (const id of seats) assert.equal(room.formalCompanion.battles[`4:seat-${id}`].opponentPlayerId,
    `seat-${id % 2 ? id + 1 : id - 1}`);
});
