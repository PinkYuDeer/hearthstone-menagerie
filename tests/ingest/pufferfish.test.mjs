import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { ingestLeaderboardSnapshot, pufferfishUploadRequired, settleIngestPufferfish } from '../../lib/ingest-pufferfish.mjs';
import { resolveIngestCapture } from '../../lib/ingest-authority.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';
import { pufferfishCombatFixture } from '../helpers/pufferfish-combat-fixture.mjs';

function fixture({ bear = false, reflection = null } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '爆炸裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `爆炸${i + 1}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '即时爆炸', plannedRounds: 1 }).id;
  const act = (actor, type, payload = {}) => engine.action(id, actor.token,
    { type, ...payload, revision: engine.getPrivateRoom(id).revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = engine.getPrivateRoom(id).players.map(player => player.id);
  let room = engine.getPrivateRoom(id);
  room.current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, [26, bear ? 11 : 2, 12, 4, 3, 6, 8, 9][i]]));
  room.phase = 'pregame';
  if (reflection) act(actors[2], 'request_skill', { payload: { targetId: ids[reflection === 'source' ? 0 : 3] } });
  engine.getPrivateRoom(id).phase = 'playing';
  engine.applyCompanionAction(id, { type: 'rank', playerId: ids[7], rank: 8 });
  engine.applyCompanionAction(id, { type: 'set_elimination_round', playerId: ids[7], gameRound: 4 });
  engine.applyCompanionAction(id, { type: 'rank', playerId: ids[6], rank: 7 });
  engine.applyCompanionAction(id, { type: 'set_elimination_round', playerId: ids[6], gameRound: 5 });
  room = engine.getPrivateRoom(id);
  room.formalCompanion = { enabled: true, version: 2, roomRound: room.roundNumber, gameUuid: 'game',
    rosterStatus: { players: ids.map((playerId, i) => ({ playerId,
      ...(i === 0 ? { eliminated: true, eliminationRound: 10 } : i > 5 ? { eliminated: true, eliminationRound: i === 6 ? 5 : 4, gameRank: i + 1 } : {}) })) } };
  ingestLeaderboardSnapshot(room.formalCompanion, { kind: 'kill.actor', gameRound: 10,
    playerId: ids[0], event: { evidence: [{ observedAt: '2026-11-01T01:00:00Z' }] } }, ids);
  const order = [ids[3], ids[4], ids[0], ids[1], ids[2], ids[5], ids[6], ids[7]];
  const board = ({ boundary = 'lethal_combat', phase = 'combat', gameRound = 10, missing = false } = {}) => {
    const current = engine.getPrivateRoom(id);
    ingestLeaderboardSnapshot(current.formalCompanion, { kind: 'leaderboard.snapshot', gameRound,
      value: { boundary, phase, victimPlayerId: ids[0], players: order.map((playerId, index) => ({ playerId, place: index + 1,
        health: playerId === ids[0] || index > 5 ? -5 : 20 })).slice(0, missing ? 7 : 8) },
      event: { evidence: [{ observedAt: '2026-11-01T01:00:01Z' }] } }, ids);
  };
  const current = () => engine.getPrivateRoom(id);
  const combat = pufferfishCombatFixture({ engine, ids, id, actors, room: current });
  return { engine, ids, id, act, judge, actors, order, board, room: current, ...combat,
    settle: () => { combat.deliver(); settleIngestPufferfish(engine, current()); } };
}

for (const reflected of [false, true]) test(`a proven pufferfish death immediately registers all eight places${reflected ? ' in skunk-reversed order around bear immunity' : ''}`, () => {
  const g = fixture({ bear: reflected, reflection: reflected ? 'source' : null });
  g.board(); g.settle();
  assert.equal(g.room().current.combatEvents.length, 1, JSON.stringify(g.room().current.ingestCombatLedger?.proof));
  const blasted = reflected ? [g.ids[5], g.ids[2], g.ids[4], g.ids[3]] : [g.ids[3], g.ids[4], g.ids[1], g.ids[2], g.ids[5]];
  const expected = [...(reflected ? [g.ids[1]] : []), ...blasted, g.ids[0], g.ids[6], g.ids[7]];
  assert.deepEqual(g.room().current.rankings, expected);
  assert.equal(g.room().phase, 'postgame');
  assert.equal(pufferfishUploadRequired(g.room()), false);
  assert.deepEqual(g.room().current.pufferfishPreRankings, g.order);
  assert.equal(g.room().current.combatEvents.length, 1);
  g.settle();
  assert.equal(g.room().current.combatEvents.length, 1, 'a repeated ingest drain never adds a second kill');
  const account = { id: g.room().players[1].accountId, name: g.room().players[1].name };
  const resolved = resolveIngestCapture({ rooms: g.engine.rooms, account });
  assert.equal(resolved.webState.state, 'in_room');
  assert.equal(resolved.webState.uploadRequired, false);
  assert.equal(resolved.webState.uploadReason, 'pufferfish_finished');
  g.room().current = { ...g.room().current, pufferfishPreRankings: null };
  assert.equal(resolveIngestCapture({ rooms: g.engine.rooms, account }).webState.uploadRequired, undefined, 'a fresh attempt resumes upload');
});

test('bear and skunk-protected recipients continue until their relative places are known', () => {
  const g = fixture({ bear: true, reflection: 'recipient' });
  g.board(); g.settle();
  assert.equal(g.room().phase, 'playing');
  assert.deepEqual(g.room().current.rankings.slice(0, 2), [null, null]);
  assert.equal(pufferfishUploadRequired(g.room()), true);
  g.room().formalCompanion.rosterStatus.players.find(row => row.playerId === g.ids[3]).gameRank = 4;
  g.settle();
  assert.deepEqual(g.room().current.rankings.slice(0, 2), [g.ids[1], g.ids[3]]);
  assert.equal(g.room().phase, 'postgame');
  assert.equal(pufferfishUploadRequired(g.room()), false);
});

test('unproven deaths create no kill and incomplete/pre-attack leaderboards cannot confirm the blast order', () => {
  for (const mode of ['self', 'killer', 'death', 'incomplete', 'start', 'setup']) {
    const g = fixture();
    if (['self', 'killer', 'death'].includes(mode)) g.proof.mode = mode;
    g.board({ missing: mode === 'incomplete', boundary: mode === 'start' ? 'round_start' : mode === 'setup' ? 'combat_setup_complete' : 'lethal_combat' });
    g.settle();
    const unproven = ['self', 'killer', 'death'].includes(mode);
    assert.equal(g.room().current.combatEvents.length, unproven ? 0 : 1, mode);
    assert.equal(g.room().phase, unproven ? 'playing' : 'postgame', mode);
    assert.equal(g.room().current.pufferfishPreRankings, undefined, mode);
    assert.equal(pufferfishUploadRequired(g.room()), true, mode);
  }
});

test('the next recruitment leaderboard can resolve a death when immediate capture was partial', () => {
  const g = fixture();
  g.board({ gameRound: 11, phase: 'recruit', boundary: 'round_start' }); g.settle();
  assert.equal(g.room().phase, 'postgame');
  assert.deepEqual(g.room().current.pufferfishPreRankings, g.order);
});

test('website projection preserves its completed blast while retaining later physical facts privately', () => {
  const g = fixture({ bear: true, reflection: 'source' });
  delete g.room().formalCompanion;
  const applied = applyIngestRoomEvents(g.engine, [g.fact('leaderboard.snapshot', g.ids[0], {
      boundary: 'lethal_combat', phase: 'combat', victimPlayerId: g.ids[0],
      players: g.order.map((playerId, index) => ({ playerId, place: index + 1, health: index > 5 || playerId === g.ids[0] ? -1 : 20 })) })]);
  g.settle();
  assert.equal(applied[0].id, g.room().id);
  assert.equal(g.room().phase, 'postgame', 'the current private snapshot completes the actual domain kill and blast');
  const published = applyIngestRoomEvents(g.engine, [g.fact('player.health_observed', g.ids[1], 20, 10)]);
  assert.equal(published.length, 0, 'completed animal-rule rankings require no public physical refresh');
  const before = structuredClone(g.room());
  applyIngestRoomEvents(g.engine, [g.fact('placement.final', g.ids[4], 1, null),
    g.fact('elimination.round', g.ids[5], 13, null), g.fact('player.health_observed', g.ids[1], -5, 13)]);
  const after = structuredClone(g.room());
  assert.equal(after.current.ingestSettlementLedger.acceptedFacts.placements[g.ids[4]].value, 1);
  assert.equal(after.current.ingestSettlementLedger.acceptedFacts.eliminations[g.ids[5]].value, 13);
  delete after.current.ingestSettlementLedger; delete before.current.ingestSettlementLedger;
  assert.deepEqual(after, before, 'later physical facts neither change animal ranks, death timing, nor the live projection');
});

test('an atomic lethal leaderboard is extracted and every row is bound to a website seat', () => {
  const reducer = createSourceReducer({ captureId: 'blast-capture', sourceContext: { gameUuid: 'game', gameType: 'friendly',
    localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 } });
  const players = Array.from({ length: 8 }, (_, i) => ({ playerId: i + 1, placement: i + 1, health: i === 1 ? -2 : 20 }));
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', phase: 'combat', gameRound: 10, visibility: 'public',
    observedAt: '2026-11-01T01:00:00Z', payload: { boundary: 'lethal_combat', victimPlayerId: 2, players }, evidence: { eventId: 'blast:1' } }]);
  const aggregator = createRoomAggregator({ context: { roomId: 'r', roomRound: 1, gameUuid: 'game', revision: 1,
    players: players.map(player => ({ playerId: `seat-${player.playerId}`, gamePlayerId: player.playerId, accountId: `account-${player.playerId}` })) } });
  aggregator.updateSource({ sourceId: 'source', accountId: 'account-1', summary: reducer.getSummary() });
  const event = aggregator.seal({ sealId: 'blast', gameRound: 10 }).events.find(event => event.key.includes('/leaderboard.snapshot/'));
  assert.equal(event.value.players.length, 8);
  assert.equal(event.value.boundary, 'lethal_combat');
  assert.equal(event.value.victimPlayerId, 'seat-2');
  assert.deepEqual(event.value.players.map(player => player.playerId), players.map(player => `seat-${player.playerId}`));
});
