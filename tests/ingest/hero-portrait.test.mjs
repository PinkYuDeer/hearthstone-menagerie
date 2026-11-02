import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';

const sourceContext = { gameUuid: 'hero-game', gameType: 'friendly', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1 };
const roomContext = () => ({ roomId: 'hero-room', roomRound: 1, gameUuid: 'hero-game', revision: 1,
  players: [1, 2].map(id => ({ playerId: `seat-${id}`, gamePlayerId: id, accountId: `account-${id}` })) });
const snapshot = (seq, heroCardId, gameRound, phase = 'recruit', extra = {}) => ({ seq,
  kind: 'player_snapshot', gameRound, phase, visibility: 'public', observedAt: '2026-10-28T01:00:00Z',
  payload: { players: [{ playerId: 1, heroCardId, health: 30, armor: 5, heroPowerCardId: 'BG20_HERO_201p' }] },
  evidence: { eventId: `hero-capture:${seq}` }, ...extra });
const source = (reducer, id = 1) => ({ sourceId: `source-${id}`, accountId: `account-${id}`,
  summary: reducer.getSummary() });
const website = () => {
  const room = { id: 'hero-room', roundNumber: 1, revision: 20, phase: 'playing',
    players: [1, 2].map(id => ({ id: `seat-${id}`, seat: id })) };
  return { room, engine: { rooms: { 'hero-room': room } }, cursor: 0 };
};
const applyHeroFacts = (target, sealed) => applyIngestRoomEvents(target.engine,
  sealed.events.filter(event => event.type === 'fact' && event.key.includes('/player.hero/'))
    .map(event => ({ ...event, cursor: ++target.cursor })));

test('selection and unknown zero-round heroes never become applied portraits; first chosen hero reaches the roster', () => {
  const reducer = createSourceReducer({ captureId: 'hero-capture', sourceContext });
  const aggregator = createRoomAggregator({ context: roomContext() });
  reducer.applyBatch([snapshot(1, 'OFFERED_HERO_A', null, 'hero_select'),
    snapshot(2, 'OFFERED_HERO_B', null, 'hero_select'), snapshot(3, 'UNCONFIRMED_HERO', null, 'unknown'),
    snapshot(4, '', null, 'hero_select')]);
  assert.equal(reducer.getSummary().claims.filter(claim => claim.kind === 'player.hero').length, 0);
  assert(reducer.getSummary().claims.some(claim => claim.kind === 'player.armor'), 'other visible loadout fields survive');
  aggregator.updateSource(source(reducer));
  assert(!aggregator.seal({ sealId: 'selection', gameRound: 0 }).events.some(event => event.key.includes('/player.hero/')));

  reducer.applyBatch([snapshot(5, 'BG20_HERO_201', 1)]);
  const claim = reducer.getSummary().claims.find(value => value.kind === 'player.hero');
  assert.equal(claim.gameRound, 1); assert.equal(claim.sourceSeq, 5);
  aggregator.updateSource(source(reducer));
  const chosen = aggregator.seal({ sealId: 'chosen-hero', gameRound: 1 });
  assert(!chosen.events.some(event => event.type === 'review' && event.key.includes('/player.hero/')));
  const target = website(); applyHeroFacts(target, chosen);
  assert.equal(target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-1').heroCardId,
    'BG20_HERO_201');
});

test('later-round hero transformations are separate facts and same-round cross-source disagreement still requires review', () => {
  const reducer = createSourceReducer({ captureId: 'hero-capture', sourceContext });
  const aggregator = createRoomAggregator({ context: roomContext() }), target = website();
  reducer.applyBatch([snapshot(1, 'BG20_HERO_201', 1)]); aggregator.updateSource(source(reducer));
  applyHeroFacts(target, aggregator.seal({ sealId: 'round1', gameRound: 1 }));
  reducer.applyBatch([snapshot(2, 'BG35_HERO_001', 2)]); aggregator.updateSource(source(reducer));
  const transformed = aggregator.seal({ sealId: 'round2', gameRound: 2 });
  assert(transformed.events.some(event => event.type === 'fact' && event.key.includes('/2/player.hero/')));
  assert(!transformed.events.some(event => event.type === 'review' && event.key.includes('/player.hero/')));
  applyHeroFacts(target, transformed);
  assert.equal(target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-1').heroCardId,
    'BG35_HERO_001');

  const other = createSourceReducer({ captureId: 'other-capture', sourceContext });
  other.applyBatch([snapshot(1, 'DISAGREEING_HERO', 2)]);
  aggregator.updateSource({ ...source(other, 2), accountId: 'account-1' });
  assert.equal(aggregator.claims().find(claim => claim.kind === 'player.hero' && claim.gameRound === 2).priority, 3);
  const disputed = aggregator.seal({ sealId: 'round2-conflict', gameRound: 2 });
  assert(disputed.events.some(event => event.type === 'review' && event.key.includes('/2/player.hero/')
    && event.value.reason === 'source_conflict'));
  assert(!disputed.events.some(event => event.type === 'fact' && event.key.includes('/2/player.hero/')));
  assert.equal(aggregator.verify(), true);
});

test('empty or known placeholder hero IDs in gameplay cannot seal before the real hero arrives', () => {
  const reducer = createSourceReducer({ captureId: 'hero-capture', sourceContext });
  const aggregator = createRoomAggregator({ context: roomContext() });
  const placeholders = ['', null, ' ', 'TB_BaconShop_HERO_PH', 'TB_BaconShop_HERO_KelThuzad', 'TB_BaconShopBob_SKIN_1'];
  reducer.applyBatch(placeholders.map((value, index) => snapshot(index + 1, value, 1)));
  assert(!reducer.getSummary().claims.some(claim => claim.kind === 'player.hero'));
  aggregator.updateSource(source(reducer));
  assert(!aggregator.seal({ sealId: 'unknown-portraits', gameRound: 1 }).events.some(event => event.key.includes('/player.hero/')));
  reducer.applyBatch([snapshot(placeholders.length + 1, 'BG31_HERO_005_SKIN_A', 1)]);
  aggregator.updateSource(source(reducer));
  const chosen = aggregator.seal({ sealId: 'confirmed-portrait', gameRound: 1 });
  assert(!chosen.events.some(event => event.type === 'review' && event.key.includes('/player.hero/')));
  const target = website(); applyHeroFacts(target, chosen);
  assert.equal(target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-1').heroCardId,
    'BG31_HERO_005_SKIN_A');
});

test('game-scoped claims choose the real source sequence across round partitions and survive restoration', () => {
  const reducer = createSourceReducer({ captureId: 'hero-capture', sourceContext });
  reducer.applyBatch([snapshot(1, 'OFFERED_HERO', null, 'hero_select', {
    payload: { players: [{ playerId: 1, name: 'OldName' }] } }), snapshot(2, 'BG20_HERO_201', 1, 'recruit', {
    payload: { players: [{ playerId: 1, name: 'CurrentName', heroCardId: 'BG20_HERO_201' }] } })]);
  const aggregator = createRoomAggregator({ context: roomContext() }); aggregator.updateSource(source(reducer));
  assert.equal(aggregator.claims().find(claim => claim.kind === 'identity.name').value, 'CurrentName');
  const restored = createRoomAggregator({ context: roomContext(), state: aggregator.snapshot() });
  assert.deepEqual(restored.claims(), aggregator.claims()); assert.equal(restored.verify(), true);
});

test('the latest own hero change within an already-sealed round updates the portrait', () => {
  const reducer = createSourceReducer({ captureId: 'hero-capture', sourceContext });
  const aggregator = createRoomAggregator({ context: roomContext() });
  reducer.applyBatch([snapshot(1, 'BG20_HERO_201', 1)]); aggregator.updateSource(source(reducer));
  aggregator.seal({ sealId: 'first-known-hero', gameRound: 1 });
  reducer.applyBatch([snapshot(2, 'BG35_HERO_001', 1)]); aggregator.updateSource(source(reducer));
  const updated = aggregator.seal({ sealId: 'changed-same-round', gameRound: 1 });
  assert(!updated.events.some(event => event.type === 'review' && event.key.includes('/1/player.hero/')));
  assert.deepEqual(updated.events.filter(event => event.type === 'fact' && event.key.includes('/1/player.hero/'))
    .map(event => event.value), ['BG35_HERO_001']);
  const target = website(); applyHeroFacts(target, updated);
  assert.equal(target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-1').heroCardId,
    'BG35_HERO_001');
});

test('a late older-round portrait cannot replace the newer chosen hero in the website roster', () => {
  const target = website();
  const fact = (gameRound, value) => ({ type: 'fact', roomId: 'hero-room', roomRev: gameRound,
    contextRevision: 1, sealId: `hero-round-${gameRound}`, eventId: `hero-event-${gameRound}`,
    key: ['hero-room', 1, 'hero-game', gameRound, 'player.hero', 'seat-1'].map(encodeURIComponent).join('/'), value });
  applyHeroFacts(target, { events: [fact(5, 'BG35_HERO_001')] });
  applyHeroFacts(target, { events: [fact(2, 'BG20_HERO_201')] });
  assert.equal(target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-1').heroCardId,
    'BG35_HERO_001');
});

test('another player\'s hero revealed during hero selection reaches the roster at once; the local offer does not', () => {
  const reducer = createSourceReducer({ captureId: 'hero-capture', sourceContext });
  reducer.applyBatch([{ ...snapshot(1, 'OFFERED_HERO', null, 'hero_select'), payload: { players: [
    { playerId: 1, heroCardId: 'OFFERED_HERO', health: 30, armor: 5 }, { playerId: 2, heroCardId: 'TB_BaconShop_HERO_PH' }] } },
  { ...snapshot(2, 'OFFERED_HERO', null, 'hero_select'), payload: { players: [{ playerId: 2, heroCardId: 'BG20_HERO_201', health: 30, armor: 12 }] } }]);
  const heroes = reducer.getSummary().claims.filter(claim => claim.kind === 'player.hero').map(claim => [claim.subjectPlayerId, claim.value]);
  assert.deepEqual(heroes, [[2, 'BG20_HERO_201']]);
  const aggregator = createRoomAggregator({ context: roomContext() }); aggregator.updateSource(source(reducer));
  const target = website(); applyHeroFacts(target, aggregator.seal({ sealId: 'selection', gameRound: null }));
  assert.equal(target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-2').heroCardId, 'BG20_HERO_201');
  assert.equal(target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'seat-1').heroCardId, undefined);
});
