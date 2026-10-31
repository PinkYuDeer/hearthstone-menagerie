import test from 'node:test';
import assert from 'node:assert/strict';
import { extractRound } from '../../services/ingest/extractors.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';

// Armor, hero powers and trinkets observed in player snapshots reach the
// website's live roster (the fields the roster UI already renders).
const context = { gameUuid: 'game', gameType: 'GT_BATTLEGROUNDS', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 };
const snapshot = (seq, player) => ({ seq, kind: 'player_snapshot', gameRound: 3, phase: 'recruit', visibility: 'public',
  observedAt: '2026-10-28T00:00:00Z', evidence: { eventId: `capture:${seq}` },
  payload: { boundary: 'round_start', quality: 'observed', players: [player] } });

test('player snapshots yield armor, hero power and trinket claims', () => {
  const summary = extractRound([snapshot(1, { playerId: 2, armor: 7, heroCardId: 'BG35_HERO_001', heroPowerDbId: 71914,
    heroPowers: [{ cardId: null, dbId: 71914 }, { cardId: null, dbId: 80244 }], lesserTrinketDbId: 120809, greaterTrinketDbId: 117855 }),
  snapshot(2, { playerId: 3, armor: 0, heroPowerDbId: 70957, heroPowerCardId: 'BG20_HERO_101p', greaterTrinketDbId: null })],
  { round: 3, captureId: 'capture', contextAt: () => context });
  const claims = Object.fromEntries(summary.claims.map(claim => [`${claim.kind}/${claim.subjectPlayerId}`, claim.value]));
  assert.equal(claims['player.armor/2'], 7); assert.equal(claims['player.armor/3'], 0);
  assert.deepEqual(claims['player.hero_powers/2'], [{ dbId: 71914, cardId: null }, { dbId: 80244, cardId: null }]);
  assert.deepEqual(claims['player.hero_powers/3'], [{ dbId: 70957, cardId: 'BG20_HERO_101p' }], 'a single power without a list');
  assert.equal(claims['player.trinket_lesser/2'], 120809); assert.equal(claims['player.trinket_greater/2'], 117855);
  assert.equal(Object.hasOwn(claims, 'player.trinket_greater/3'), false, 'no trinket yet is no claim');
});

test('the website roster takes armor, hero powers and trinkets from sealed facts', () => {
  const room = { id: 'room', roundNumber: 1, revision: 5, phase: 'playing',
    players: [{ id: 'seat-1', seat: 1, name: 'A#1001' }, { id: 'seat-2', seat: 2, name: 'B#1002' }] };
  const engine = { rooms: { room }, getPrivateRoom: id => engine.rooms[id] };
  let cursor = 0;
  const fact = (kind, value, playerId = 'seat-2', round = 3) => ({ cursor: ++cursor, roomRev: cursor, roomId: 'room', eventId: `e${cursor}`,
    sealId: `s${cursor}`, contextRevision: 1, key: ['room', 1, 'game', round, kind, playerId].map(encodeURIComponent).join('/'), value });
  applyIngestRoomEvents(engine, [fact('player.armor', 7), fact('player.hero_powers', [{ dbId: 71914, cardId: null }, { dbId: 80244, cardId: null }]),
    fact('player.trinket_lesser', 120809), fact('player.trinket_greater', 117855), fact('player.hero_powers', 'not a list', 'seat-1')]);
  const row = room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-2');
  assert.equal(row.armor, 7); assert.equal(row.lesserTrinketDbId, 120809); assert.equal(row.greaterTrinketDbId, 117855);
  assert.deepEqual(row.heroPowers, [{ dbId: 71914, cardId: null }, { dbId: 80244, cardId: null }]);
  assert.equal(room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-1').heroPowers, undefined);
});

test('every hero quest reward and whether it is earned reaches the public roster', () => {
  const summary = extractRound([snapshot(1, { playerId: 2, heroPowerQuestReward: { dbId: 95867, cardId: 'BG24_Reward_350', completed: false } }),
    snapshot(2, { playerId: 3, questReward: { dbId: 95867, cardId: null, completed: true }, heroPowerQuestReward: { dbId: 0 } }),
    snapshot(3, { playerId: 4, armor: 1 })], { round: 3, captureId: 'capture', contextAt: () => context });
  const claims = Object.fromEntries(summary.claims.map(claim => [`${claim.kind}/${claim.subjectPlayerId}`, claim]));
  assert.deepEqual(claims['player.quest_rewards/2'].value, [{ source: 'hero_power', dbId: 95867, cardId: 'BG24_Reward_350', completed: false }]);
  assert.deepEqual(claims['player.quest_rewards/3'].value, [{ source: 'quest', dbId: 95867, cardId: null, completed: true }]);
  assert.equal(claims['player.quest_rewards/2'].visibility, 'public');
  assert.equal(Object.hasOwn(claims, 'player.quest_rewards/4'), false, 'no reward is no claim');
  const room = { id: 'room', roundNumber: 1, revision: 5, phase: 'playing', players: [{ id: 'seat-2', seat: 2, name: 'B#1002' }] };
  const engine = { rooms: { room }, getPrivateRoom: id => engine.rooms[id] };
  const fact = (cursor, value) => ({ cursor, roomRev: cursor, roomId: 'room', eventId: `e${cursor}`, sealId: `s${cursor}`, contextRevision: 1,
    key: ['room', 1, 'game', 3, 'player.quest_rewards', 'seat-2'].map(encodeURIComponent).join('/'), value });
  applyIngestRoomEvents(engine, [fact(1, [{ source: 'hero_power', dbId: 95867, cardId: 'BG24_Reward_350', completed: true },
    { source: 'other', dbId: 1 }, { source: 'quest', dbId: -1 }])]);
  assert.deepEqual(room.formalCompanion.rosterStatus.players[0].questRewards,
    [{ source: 'hero_power', dbId: 95867, cardId: 'BG24_Reward_350', completed: true }]);
});
