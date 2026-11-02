import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { boardTribe } from '../../services/ingest/extractors.mjs';
import { applyIngestRoomEvents, roundEightGodRanking, foxOpponent } from '../../lib/ingest-room-projection.mjs';
import { openingFixture } from './opening-fixtures.mjs';
import { ingestDomainProjection } from '../helpers/ingest-domain-projection.mjs';

const sourceContext = { gameUuid: 'panel-game', gameType: 'friendly', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1 };
const seats = [1, 2, 3, 4, 5, 6, 7, 8];
const roomContext = () => ({ roomId: 'panel-room', roomRound: 1, gameUuid: 'panel-game', revision: 1,
  players: seats.map(id => ({ playerId: `seat-${id}`, gamePlayerId: id, accountId: `account-${id}` })) });
const event = (seq, kind, gameRound, payload, phase = 'recruit', visibility = 'public') => ({ seq, kind, gameRound, phase,
  visibility, observedAt: '2026-10-29T01:00:00Z', payload, evidence: { eventId: `panel:${seq}` } });
const source = reducer => ({ sourceId: 'source-1', accountId: 'account-1', summary: reducer.getSummary() });
const minion = (...races) => ({ cardType: 'MINION', metadata: { races } });
const website = () => {
  const room = { id: 'panel-room', roundNumber: 1, revision: 20, phase: 'playing',
    players: seats.map(id => ({ id: `seat-${id}`, seat: id })) };
  return { room, engine: { rooms: { 'panel-room': room } }, cursor: 0 };
};
const apply = (target, sealed) => applyIngestRoomEvents(target.engine, sealed.events
  .filter(value => value.type === 'fact').map(value => ({ ...value, cursor: ++target.cursor })));
const row = (target, id) => target.room.formalCompanion.rosterStatus.players.find(player => player.playerId === `seat-${id}`);

test('the board tribe is the unique most common tribe; amalgams count for it and ties are a mixed warband', () => {
  assert.deepEqual(boardTribe([minion('MECHANICAL'), minion('MECHANICAL'), minion('BEAST'), minion('ALL')]),
    { tribe: 'MECHANICAL', count: 3 });
  assert.deepEqual(boardTribe([minion('PIRATE', 'DRAGON'), minion('PIRATE'), minion('DRAGON')]), { tribe: null });
  assert.deepEqual(boardTribe([minion('ALL'), minion()]), { tribe: null });
  assert.deepEqual(boardTribe([minion('ABERRATION')]), { tribe: 'ABERRATION', count: 1 });
});

test('round-start places, triples, complete combat boards and public combat rows become roster facts', () => {
  const reducer = createSourceReducer({ captureId: 'panel-capture', sourceContext });
  reducer.applyBatch([
    event(1, 'player_snapshot', 3, { boundary: 'round_start', players: [{ playerId: 1, placement: 2 }, { playerId: 2, placement: 1 }] }),
    event(2, 'player_snapshot', 3, { boundary: 'intra_round_change', players: [{ playerId: 3, placement: 5 }] }),
    event(3, 'player_activity', 3, { playerId: 2, action: 'triple', fromValue: 0, toValue: 1 }),
    event(4, 'board_snapshot', 3, { trigger: 'combat_setup_complete', localPlayerId: 1, opponentPlayerId: 2,
      friendlyBoard: [minion('UNDEAD'), minion('UNDEAD')], friendlyBoardComplete: true,
      opponentBoard: [minion('BEAST')], opponentBoardComplete: false }, 'combat', 'owner_private'),
    event(5, 'public_combat_history', 3, { round: 3, mode: 'solo', players: [
      { playerId: 1, opponentPlayerId: 2, damageTaken: 0, dead: false, diedThisRound: false },
      { playerId: 2, opponentPlayerId: 1, damageTaken: 6, dead: false, diedThisRound: false }] }, 'combat'),
  ]);
  const claims = reducer.getSummary().rounds[3].claims;
  const of = kind => claims.filter(claim => claim.kind === kind).map(claim => [claim.subjectPlayerId, claim.value]);
  assert.deepEqual(of('player.leaderboard_place'), [[1, 2], [2, 1]], 'only the round-start leaderboard is a place');
  assert.deepEqual(of('player.triples'), [[2, 1]]);
  assert.deepEqual(of('player.tribe'), [[1, { tribe: 'UNDEAD', count: 2 }]], 'an incomplete opponent board is not a tribe');
  assert.equal(claims.find(claim => claim.kind === 'player.tribe').visibility, 'public', 'only the private board summary is public');
  assert.equal(of('battle.public').length, 2);

  const aggregator = createRoomAggregator({ context: roomContext() });
  aggregator.updateSource(source(reducer));
  const target = website(); apply(target, aggregator.seal({ sealId: 'round-3', gameRound: 3 }));
  assert.equal(row(target, 1).place, 2); assert.equal(row(target, 2).place, 1);
  assert.equal(row(target, 2).triples, 1);
  assert.deepEqual(row(target, 1).tribe, { tribe: 'UNDEAD', count: 2 });
  const battles = target.room.formalCompanion.battles;
  assert.deepEqual([battles['3:seat-1'].publicOpponentPlayerId, battles['3:seat-1'].damageTaken], ['seat-2', 0]);
  assert.deepEqual([battles['3:seat-2'].publicOpponentPlayerId, battles['3:seat-2'].damageTaken], ['seat-1', 6]);
});

test('a live value changed later in the same round updates the roster; a source conflict still needs review', () => {
  const reducer = createSourceReducer({ captureId: 'panel-capture', sourceContext });
  const aggregator = createRoomAggregator({ context: roomContext() }), target = website();
  reducer.applyBatch([event(1, 'player_snapshot', 4, { players: [{ playerId: 1, tavernTier: 3, health: 30 }] })]);
  aggregator.updateSource(source(reducer)); apply(target, aggregator.seal({ sealId: 'start', gameRound: 4 }));
  reducer.applyBatch([event(2, 'player_snapshot', 4, { players: [{ playerId: 1, tavernTier: 4, health: 30 }] })]);
  aggregator.updateSource(source(reducer));
  const upgraded = aggregator.seal({ sealId: 'upgrade', gameRound: 4 });
  assert(!upgraded.events.some(value => value.type === 'review'));
  apply(target, upgraded);
  assert.equal(row(target, 1).tavernTier, 4);

  const other = createSourceReducer({ captureId: 'other-capture', sourceContext });
  other.applyBatch([event(1, 'player_snapshot', 4, { players: [{ playerId: 1, tavernTier: 5 }] })]);
  aggregator.updateSource({ sourceId: 'source-2', accountId: 'account-1', summary: other.getSummary() });
  assert.equal(aggregator.claims().find(value => value.kind === 'player.tavern_tier').priority, 3);
  const disputed = aggregator.seal({ sealId: 'conflict', gameRound: 4 });
  assert(disputed.events.some(value => value.type === 'review' && value.key.includes('/player.tavern_tier/')
    && value.value.reason === 'source_conflict'));
  assert(!disputed.events.some(value => value.type === 'fact' && value.key.includes('/player.tavern_tier/')));
});

test('God is bound at round eight to the last of the complete leaderboard, eliminated players at their place', () => {
  const target = website(), calls = [];
  Object.assign(target.room, { god: { id: 'god-panel-room' }, current: { god: { boundPlayerId: null }, rankings: [] } });
  target.engine.getPrivateRoom = id => target.engine.rooms[id];
  target.engine.applyCompanionAction = (id, payload) => {
    if (payload.type === 'rank') { target.room.current.rankings[payload.rank - 1] = payload.playerId; return; }
    if (payload.type !== 'bind_god') return;
    calls.push(payload);
    target.room.current.god.boundPlayerId = payload.playerId;
  };
  const fact = (gameRound, kind, seat, value) => ({ type: 'fact', roomId: 'panel-room', roomRev: ++target.cursor,
    contextRevision: 1, sealId: `seal-${target.cursor}`, eventId: `event-${target.cursor}`, cursor: target.cursor,
    key: ['panel-room', 1, 'panel-game', gameRound ?? 'game', kind, `seat-${seat}`].map(encodeURIComponent).join('/'), value });
  // Seat 8 died in round 6 at eighth place; the living seven are ranked at round eight.
  applyIngestRoomEvents(target.engine, [fact(6, 'elimination.round', 8, 6), fact(null, 'placement.final', 8, 8)]);
  const places = [3, 1, 2, 4, 7, 5, 6];
  applyIngestRoomEvents(target.engine, places.slice(0, 6).map((place, index) => fact(8, 'player.leaderboard_place', index + 1, place)));
  assert.equal(calls.length, 0, 'an incomplete round-eight leaderboard does not bind');
  applyIngestRoomEvents(target.engine, [fact(8, 'player.leaderboard_place', 7, places[6])]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { type: 'bind_god', gameRound: 8, playerId: 'seat-8',
    rankings: ['seat-2', 'seat-3', 'seat-1', 'seat-4', 'seat-6', 'seat-7', 'seat-5', 'seat-8'],
    alivePlayerIds: ['seat-2', 'seat-3', 'seat-1', 'seat-4', 'seat-6', 'seat-7', 'seat-5'] });
  applyIngestRoomEvents(target.engine, [fact(8, 'player.health_observed', 1, 20)]);
  assert.equal(calls.length, 1, 'an existing binding is never replaced');
});

test('a rejected round-eight ranking becomes one review and is not retried; later games never auto-bind', () => {
  const room = { id: 'r', roundNumber: 1, players: seats.map(id => ({ id: `seat-${id}` })),
    formalCompanion: { rosterStatus: { gameRound: 8, players: seats.map(id => ({ playerId: `seat-${id}`, place: id, placeRound: 8 })) } } };
  assert.equal(roundEightGodRanking(room).rankings.at(-1), 'seat-8');
  room.formalCompanion.rosterStatus.players[0].place = 2;
  assert.equal(roundEightGodRanking(room), null, 'duplicate places are not a complete ranking');

  const target = website();
  Object.assign(target.room, { god: { id: 'god-panel-room' }, current: { god: { boundPlayerId: null } } });
  let attempts = 0;
  target.engine.applyCompanionAction = () => { attempts++; throw Object.assign(new Error('rejected'), { status: 409 }); };
  const facts = seats.map(seat => ({ type: 'fact', roomId: 'panel-room', roomRev: seat, contextRevision: 1,
    sealId: `s${seat}`, eventId: `e${seat}`, cursor: seat,
    key: ['panel-room', 1, 'panel-game', 8, 'player.leaderboard_place', `seat-${seat}`].map(encodeURIComponent).join('/'), value: seat }));
  applyIngestRoomEvents(target.engine, facts);
  applyIngestRoomEvents(target.engine, [{ ...facts[0], eventId: 'again', cursor: 9, roomRev: 9 }]);
  assert.equal(attempts, 1);
  assert.equal(target.room.formalCompanion.reviews.filter(review => review.kind === 'god.binding').length, 1);
  target.room.roundNumber = 2;
  target.room.formalCompanion.godBindingRejected = null;
  applyIngestRoomEvents(target.engine, [{ ...facts[0], eventId: 'later', cursor: 10, roomRev: 10, key: facts[0].key.replace('/1/', '/2/') }]);
  assert.equal(attempts, 1);
});

test('the tournament engine accepts the round-eight binding from ingest facts as an automatic companion action', async () => {
  const { TournamentEngine } = await import('../../lib/tournament.mjs');
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '共生裁判', role: 'judge' });
  const sessions = seats.map(seat => engine.createSession({ name: `共生${seat}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '第八回合共生', plannedRounds: 1 }).id;
  for (const [index, session] of sessions.entries()) engine.action(id, session.token,
    { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(id).revision });
  const room = engine.getPrivateRoom(id), ids = room.players.map(player => player.id);
  room.phase = 'playing';
  let cursor = 0;
  const fact = (gameRound, kind, index, value) => ({ type: 'fact', roomId: id, roomRev: ++cursor, contextRevision: 0,
    sealId: `seal-${cursor}`, eventId: `event-${cursor}`, cursor,
    key: [id, 1, 'panel-game', gameRound ?? 'game', kind, ids[index]].map(encodeURIComponent).join('/'), value });
  applyIngestRoomEvents(engine, [fact(5, 'elimination.round', 7, 5), fact(null, 'placement.final', 7, 8),
    ...[2, 1, 3, 4, 5, 6, 7].map((place, index) => fact(8, 'player.leaderboard_place', index, place))]);
  const god = engine.getPrivateRoom(id).current.god;
  assert.equal(god.boundPlayerId, ids[7]);
  assert.equal(god.bindingAutomatic, true); assert.equal(god.bindingSource, 'round-eight');
  assert.deepEqual(god.rankingsAtBinding, [ids[1], ids[0], ...ids.slice(2)]);
  assert.deepEqual(god.alivePlayerIds, [ids[1], ids[0], ...ids.slice(2, 7)]);
});

test('a viper\'s declared place on the round\'s complete start board is confirmed as its target; the judge can still correct it', async () => {
  const { TournamentEngine } = await import('../../lib/tournament.mjs');
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '毒液裁判', role: 'judge' });
  const sessions = seats.map(seat => engine.createSession({ name: `毒液${seat}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '毒液目标', plannedRounds: 1 }).id;
  const act = (session, type, payload = {}) => engine.action(id, session.token, { type, ...payload, revision: engine.getPrivateRoom(id).revision });
  for (const [index, session] of sessions.entries()) act(session, 'join', { seat: index + 1 });
  const room = engine.getPrivateRoom(id), ids = room.players.map(player => player.id);
  room.current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [13, 2, 3, 4, 6, 11, 20, 21][index]]));
  room.phase = 'pregame';
  act(sessions[0], 'request_skill', { payload: { gameRound: 6, targetRank: 3 } });
  engine.getPrivateRoom(id).phase = 'playing';
  const viper = () => engine.getPrivateRoom(id).current.skills.find(request => request.playerId === ids[0]);
  assert.equal(viper().status, 'approved');
  assert.equal(viper().payload.targetId, undefined);
  let cursor = 0;
  const fact = (gameRound, kind, index, value) => ({ type: 'fact', roomId: id, roomRev: ++cursor, contextRevision: engine.getPrivateRoom(id).revision,
    sealId: `seal-${cursor}`, eventId: `event-${cursor}`, cursor,
    key: [id, 1, 'panel-game', gameRound ?? 'game', kind, ids[index]].map(encodeURIComponent).join('/'), value });
  // Seat 8 died in round 4 at eighth place; round 5's board does not count.
  applyIngestRoomEvents(engine, [fact(4, 'elimination.round', 7, 4), fact(null, 'placement.final', 7, 8),
    ...[1, 2, 3, 4, 5, 6, 7].map((place, index) => fact(5, 'player.leaderboard_place', index, place))]);
  assert.equal(viper().payload.targetId, undefined, 'another round\'s board names no target');
  const places = [4, 1, 7, 2, 3, 5, 6];
  applyIngestRoomEvents(engine, places.slice(0, 6).map((place, index) => fact(6, 'player.leaderboard_place', index, place)));
  assert.equal(viper().payload.targetId, undefined, 'an incomplete board names no target');
  applyIngestRoomEvents(engine, [fact(6, 'player.leaderboard_place', 6, places[6])]);
  assert.equal(viper().payload.targetId, undefined, 'individual place claims plus a later death never synthesize an atomic board');
  applyIngestRoomEvents(engine, [fact(6, 'leaderboard.snapshot', 0, { phase: 'recruit', boundary: 'round_start',
    players: ids.map((playerId, index) => ({ playerId, place: index === 7 ? 8 : places[index], health: index === 7 ? 0 : 30 })) })]);
  assert.equal(viper().payload.targetId, ids[4], 'third at the start of round six');
  assert.equal(viper().executionStatus, 'confirmed');
  act(judge, 'confirm_viper_target', { requestId: viper().id, payload: { targetId: ids[2] } });
  assert.equal(viper().payload.targetId, ids[2], 'the judge corrects the automatic target');
  applyIngestRoomEvents(engine, [fact(6, 'player.health_observed', 1, 20)]);
  assert.equal(viper().payload.targetId, ids[2], 'a confirmed target is never replaced');
});

test('a current ingest-v2 fox never binds or opens a rejection review from public scalar pairings', async () => {
  const { TournamentEngine } = await import('../../lib/tournament.mjs');
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '魅惑裁判', role: 'judge' });
  const sessions = seats.map(seat => engine.createSession({ name: `魅惑${seat}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '狐狸对位', plannedRounds: 1 }).id;
  const act = (session, type, payload = {}) => engine.action(id, session.token, { type, ...payload, revision: engine.getPrivateRoom(id).revision });
  for (const [index, session] of sessions.entries()) act(session, 'join', { seat: index + 1 });
  const ids = engine.getPrivateRoom(id).players.map(player => player.id);
  engine.getPrivateRoom(id).current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [10, 2, 3, 4, 6, 11, 20, 21][index]]));
  engine.getPrivateRoom(id).phase = 'playing';
  act(sessions[0], 'request_skill', { payload: { gameRound: 2, effectiveRound: 3 } });
  const fox = () => engine.getPrivateRoom(id).current.skills.find(request => request.playerId === ids[0]);
  assert.equal(fox().status, 'approved', 'the charm needs no judge approval');
  assert.equal(fox().collaboration, undefined, 'nobody is notified at declaration');
  let cursor = 0;
  const fact = (gameRound, kind, index, value) => ({ type: 'fact', roomId: id, roomRev: ++cursor, contextRevision: engine.getPrivateRoom(id).revision,
    sealId: `seal-${cursor}`, eventId: `event-${cursor}`, cursor,
    key: [id, 1, 'panel-game', gameRound ?? 'game', kind, ids[index]].map(encodeURIComponent).join('/'), value });
  applyIngestRoomEvents(engine, [fact(2, 'battle.pair', 0, ids[5])]);
  assert.equal(fox().collaboration, undefined, 'the declaration round\'s pairing is not the charmed one');
  applyIngestRoomEvents(engine, [fact(3, 'battle.pair', 0, ids[3])]);
  assert.equal(fox().payload.targetId, undefined, 'the private fixed-snapshot rule must prove the true recruit pairing');
  assert.equal(fox().collaboration, undefined);
  assert.equal(engine.getPrivateRoom(id).formalCompanion.foxBindingsRejected, undefined);
  assert.ok(!(engine.getPrivateRoom(id).formalCompanion.reviews ?? []).some(item => item.kind === 'fox.opponent'));
});

test('a legacy non-v2 companion still resolves its observed opponent and uses the compatible domain binding', () => {
  const g = openingFixture(); g.room().settings.automaticReferee = false; g.room().formalCompanion.version = 1;
  const formal = { version: 1, battles: { pair: { gameRound: 6, playerId: g.ids[0], opponentPlayerId: g.ids[2] } } };
  const targetId = foxOpponent(formal, g.ids[0], 6);
  assert.equal(targetId, g.ids[2]);
  g.engine.applyCompanionAction(g.id, { type: 'bind_formal_fox_opponent', requestId: g.requestId,
    targetId, gameRound: 6, source: 'companion' });
  assert.equal(g.request().payload.targetId, g.ids[2]);
  assert.deepEqual(g.request().collaboration.playerIds, [g.ids[2]]);
});

test('a concession is that round\'s elimination; the fight against its ghost is not a hit; a lethal attack names the killer', () => {
  const reducer = createSourceReducer({ captureId: 'panel-capture', sourceContext: { ...sourceContext, localPlayerId: 5, perspectiveOwner: 5 } });
  const changed = (seq, round, playerId, before, after, phase) => event(seq, 'player_changed', round,
    { playerId, before: { playerId, health: before }, after: { playerId, health: after }, reason: 'log_state_change' }, phase);
  const result = (seq, round, opponentPlayerId, extra) => event(seq, 'combat_result', round,
    { localPlayerId: 5, opponentPlayerId, outcome: 'win', damageApplied: 15, pairingScope: 'actual_participant_result', ...extra }, 'combat');
  reducer.applyBatch([
    event(1, 'player_snapshot', 10, { boundary: 'round_start', players: [{ playerId: 2, health: 7 }, { playerId: 5, health: 30 }] }, 'combat'),
    result(2, 10, 2, { lethal: true }),
    changed(3, 10, 2, 7, -8, 'combat'),
    event(4, 'player_snapshot', 14, { boundary: 'round_start', players: [{ playerId: 3, health: 1 }, { playerId: 5, health: 30 }] }),
    // Player 3 concedes in the recruit phase, then player 5 meets its ghost.
    changed(5, 14, 3, 1, 0, 'recruit'),
    result(6, 14, 3, { lethal: true, damageApplied: 47 }),
  ]);
  const summary = reducer.getSummary();
  const claims = [...summary.gameClaims, ...Object.values(summary.rounds).flatMap(round => round.claims)];
  const of = kind => claims.filter(claim => claim.kind === kind).map(claim => [claim.gameRound, claim.subjectPlayerId, claim.value]);
  assert.deepEqual(of('elimination.round').sort(), [[null, 2, 10], [null, 3, 14]]);
  assert.deepEqual(of('kill.actor'), [[10, 2, 5]], 'only the real lethal attack is a kill');
  assert.deepEqual(of('battle.ghost'), [[14, 5, true]]);

  const aggregator = createRoomAggregator({ context: roomContext() });
  aggregator.updateSource({ sourceId: 'source-5', accountId: 'account-5', summary });
  const target = ingestDomainProjection('panel-room');
  apply(target, aggregator.seal({ sealId: 'end', gameRound: 14 }));
  assert.equal(target.room.formalCompanion.battles['14:seat-5'].ghost, true);
  assert.equal(target.room.formalCompanion.battles['10:seat-2'].killerPlayerId, 'seat-5');
  assert.deepEqual(Object.entries(target.room.current.eliminationRounds).sort(),
    [['seat-2', 10], ['seat-3', 14]], 'the judge no longer fills the concession round by hand');
});
