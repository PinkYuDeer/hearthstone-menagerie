import test from 'node:test';
import assert from 'node:assert/strict';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';

function fixture() {
  const room = { id: 'scope-room', roundNumber: 1, revision: 100, phase: 'playing',
    current: { companionAttemptId: 'attempt-a' },
    players: [{ id: 'seat-a', seat: 1 }, { id: 'seat-b', seat: 2 }] };
  const engine = { rooms: { [room.id]: room } };
  let cursor = 0;
  const event = (gameUuid, kind, value, { review = false, round = room.roundNumber, playerId = 'seat-a' } = {}) => ({
    cursor: ++cursor, roomId: room.id, roomRev: cursor, contextRevision: 1, eventId: `scope-event-${cursor}`,
    sealId: `scope-seal-${cursor}`, key: [...(review ? ['review'] : []), room.id, round, gameUuid, 3, kind, playerId]
      .map(value => encodeURIComponent(String(value))).join('/'), value, evidence: [],
  });
  return { room, event, apply: events => applyIngestRoomEvents(engine, events),
    row: (id = 'seat-a') => room.formalCompanion?.rosterStatus.players.find(row => row.playerId === id) };
}

test('a different capture game cannot reset the current roster through reviews, identities or late facts', () => {
  const f = fixture();
  f.apply([f.event('current-game', 'player.hero', 'BG20_HERO_201'),
    f.event('current-game', 'player.health_observed', 25), f.event('current-game', 'player.armor', 5),
    f.event('current-game', 'player.hero_powers', [{ dbId: 71464, cardId: 'BG20_HERO_201p' }]),
    f.event('current-game', 'player.hero', 'BG35_HERO_001', { playerId: 'seat-b' }),
    f.event('current-game', 'player.health_observed', 28, { playerId: 'seat-b' }),
    f.event('current-game', 'battle.result', 'win')]);
  const before = structuredClone(f.room);
  assert.deepEqual(f.apply([
    f.event('old-game', 'player.hero', { reason: 'source_conflict' }, { review: true }),
    f.event('old-game', 'identity.name', 'Old Name'),
    f.event('old-game', 'identity.fullBattleTag', 'Old Name#1000'),
    f.event('old-game', 'player.health_observed', 1),
    f.event('old-game', 'player.hero', 'OLD_HERO'),
  ]), []);
  assert.deepEqual(f.room, before, 'ignored games cannot clear either player or advance this room revision');
  f.apply([f.event('current-game', 'player.health_observed', 23)]);
  assert.equal(f.row().health, 23);
  assert.equal(f.row().heroCardId, 'BG20_HERO_201');
  assert.deepEqual(f.row().heroPowers, [{ dbId: 71464, cardId: 'BG20_HERO_201p' }]);
  assert.equal(f.row('seat-b').heroCardId, 'BG35_HERO_001');
  assert.equal(f.room.formalCompanion.battles['3:seat-a'].result, 'win');
});

test('reviews and binding-only identities cannot pin the first game; an accepted display ID can establish it', () => {
  const f = fixture();
  assert.deepEqual(f.apply([
    f.event('unconfirmed-game', 'player.hero', { reason: 'source_conflict' }, { review: true }),
    f.event('unconfirmed-game', 'identity.name', 'Name'),
  ]), []);
  assert.equal(f.room.formalCompanion, undefined);
  f.apply([f.event('confirmed-game', 'identity.fullBattleTag', 'Name#1000')]);
  assert.equal(f.room.formalCompanion.gameUuid, 'confirmed-game');
  assert.equal(f.room.formalCompanion.gameNames['seat-a'].gameName, 'Name#1000');
  f.apply([f.event('confirmed-game', 'player.hero', 'BG20_HERO_201')]);
  assert.equal(f.room.formalCompanion.gameUuid, 'confirmed-game');
  assert.equal(f.row().heroCardId, 'BG20_HERO_201');
  f.apply([f.event('confirmed-game', 'player.armor', { reason: 'source_conflict' }, { review: true })]);
  assert.equal(f.room.formalCompanion.reviewCount, 1, 'reviews for the established game remain visible');
  assert.equal(f.row().heroCardId, 'BG20_HERO_201');
});

test('a new website round establishes a new game without carrying the earlier round roster', () => {
  const f = fixture();
  f.apply([f.event('game-a', 'player.hero', 'OLD_HERO'), f.event('game-a', 'player.health_observed', 4)]);
  f.room.roundNumber = 2;
  f.apply([f.event('game-b', 'player.hero', 'NEW_HERO'), f.event('game-a', 'player.health_observed', 1, { round: 1 })]);
  assert.equal(f.room.formalCompanion.gameUuid, 'game-b');
  assert.equal(f.room.formalCompanion.roomRound, 2);
  assert.equal(f.row().heroCardId, 'NEW_HERO');
  assert.equal(f.row().health, undefined);
});

test('an explicit same-round test restart releases the projection game binding', () => {
  const f = fixture();
  f.apply([f.event('game-a', 'player.hero', 'OLD_HERO'), f.event('game-a', 'player.health_observed', 4)]);
  // restartBetaGame deletes the live projection and creates a fresh attempt.
  // SourceConsumer owns attempt/time validation before these public events.
  delete f.room.formalCompanion;
  f.room.current.companionAttemptId = 'attempt-b';
  f.apply([f.event('game-b', 'player.hero', 'NEW_HERO'), f.event('game-b', 'player.health_observed', 30)]);
  f.apply([f.event('game-a', 'player.hero', 'OLD_HERO'), f.event('game-a', 'player.health_observed', 1)]);
  assert.equal(f.room.formalCompanion.gameUuid, 'game-b');
  assert.equal(f.row().heroCardId, 'NEW_HERO');
  assert.equal(f.row().health, 30);
});
