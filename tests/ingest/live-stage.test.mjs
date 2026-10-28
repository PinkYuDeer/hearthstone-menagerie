import test from 'node:test';
import assert from 'node:assert/strict';
import { createIngestLiveStageProjector } from '../../lib/ingest-live-stage.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

const at = second => `2026-10-28T12:00:${String(second).padStart(2, '0')}.000Z`;
const room = () => ({ id: 'isolated-stage', phase: 'playing', roundNumber: 1, current: { rankings: [] }, players: [] });
const match = (stage, second, attemptId = 'attempt') => ({ playerId: 'p1', matchmaking: { stage, observedAt: at(second), attemptId } });
const choice = (gameRound, second) => ({ playerId: 'p1', selections: { events: [{ gameRound,
  phase: gameRound === 0 ? 'hero_selection' : 'recruit', observedAt: at(second), data: { privateCard: 'do-not-expose' } }] } });

test('live stages follow real reports, cancellation, selections, rounds and explicit game end', () => {
  let now = Date.parse(at(0));
  const project = createIngestLiveStageProjector({ now: () => now }), r = room();
  assert.deepEqual(project(r), { stage: 'waiting_start', since: at(0) });
  now += 1000; assert.equal(project(r).since, at(0));
  assert.deepEqual(project(r, { matchmaking: [match('matching', 2)] }), { stage: 'matching', since: at(2) });
  assert.deepEqual(project(r, { matchmaking: [match('connecting', 3)] }), { stage: 'connecting', since: at(3) });
  assert.equal(project(r, { matchmaking: [match('waiting_hero_selection', 4)] }).stage, 'connecting');
  now = Date.parse(at(5));
  assert.deepEqual(project(r), { stage: 'waiting_start', since: at(5) }, 'cancelled attempt returns to waiting');
  assert.deepEqual(project(r, { selections: [choice(0, 6)] }), { stage: 'hero_selection', since: at(6) });
  r.formalCompanion = { roomRound: 1, rosterStatus: { gameRound: 1, observedAt: at(7) } };
  assert.deepEqual(project(r, { selections: [choice(0, 6)], matchmaking: [match('matching', 8)] }),
    { stage: 'in_game', gameRound: 1, since: at(7) });
  r.formalCompanion.rosterStatus = { gameRound: 10, observedAt: at(10) };
  assert.deepEqual(project(r), { stage: 'in_game', gameRound: 10, since: at(10) });
  r.formalCompanion.gameOver = { at: at(20), localPlayerId: 'p1', placement: 4 };
  assert.deepEqual(project(r), { stage: 'game_over', since: at(20) });
  assert.equal(r.phase, 'playing', 'a public preview does not settle the website game');
  assert.equal(r.formalCompanion.rosterStatus.gameRound, 10, 'last round remains historical');
});

test('stage clocks stay stable across viewers and receipts but reset for a new attempt or website round', () => {
  let now = Date.parse(at(0));
  const project = createIngestLiveStageProjector({ now: () => now }), r = room();
  const reports = { matchmaking: [match('matching', 1)] };
  assert.equal(project(r, reports).since, at(1));
  now += 5000; reports.matchmaking[0].matchmaking.observedAt = at(5);
  assert.equal(project(r, reports).since, at(1));
  reports.matchmaking[0].matchmaking.attemptId = 'new-attempt';
  assert.equal(project(r, reports).since, at(5));
  r.formalCompanion = { roomRound: 1, gameUuid: 'old-game', rosterStatus: { gameRound: 10 }, gameOver: { at: at(6) } };
  r.roundNumber = 2; now = Date.parse(at(7));
  assert.deepEqual(project(r), { stage: 'waiting_start', since: at(7) });
  r.phase = 'lobby'; assert.equal(project(r), null);
  r.phase = 'playing'; now = Date.parse(at(8)); assert.equal(project(r).since, at(8));
  r.formalCompanion = { roomRound: 2, gameUuid: 'first-game', rosterStatus: { gameRound: 1, observedAt: at(9) } };
  assert.equal(project(r).since, at(9));
  r.formalCompanion.gameUuid = 'replacement-game'; r.formalCompanion.rosterStatus.observedAt = at(10);
  assert.equal(project(r).since, at(10), 'a replacement game does not inherit the previous game clock');
});

test('selection rounds give public progress without exposing the private choice', () => {
  const r = room(), project = createIngestLiveStageProjector({ now: () => Date.parse(at(0)) });
  const value = project(r, { selections: [choice(6, 9)] });
  assert.deepEqual(value, { stage: 'in_game', gameRound: 6, since: at(9) });
  assert.doesNotMatch(JSON.stringify(value), /privateCard|do-not-expose|attempt|playerId|account/);
  r.formalCompanion = { roomRound: 1, gameUuid: 'known-start' };
  assert.equal(project(r).stage, 'hero_selection');
  delete r.formalCompanion;
  const mixed = { playerId: 'p1', selections: { events: [
    { ...choice(10, 8).selections.events[0], sessionId: 'previous-game' },
    { ...choice(0, 9).selections.events[0], sessionId: 'current-game' }
  ] } };
  assert.equal(project(r, { selections: [mixed] }).stage, 'hero_selection', 'old choice sessions cannot advance the current game');
});

test('all four isolated demos publish the same live-stage transitions through the production reducer', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    let now = 100000;
    const demos = new DemoRooms({ formalCompanionDemo: true, now: () => now, random: max => Math.max(0, max - 1) });
    try {
      const created = demos.create({ accountId: 'isolated-demo-account' }), entry = demos.rooms.get(created.room.id);
      demos.action(entry.roomId, entry.session.token, { type: 'demo_mode', mode }, 'isolated-demo-account');
      for (let count = 0; count < 8; count++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const r = entry.engine.getPrivateRoom(entry.roomId);
      r.phase = 'pregame'; r.current.picks = Object.fromEntries(r.players.map(player => [player.id, 5]));
      r.god.automatic = true;
      entry.engine.action(r.id, entry.session.token, { type: 'start_game', revision: r.revision });
      for (const [offset, stage] of [[0, 'matching'], [1200, 'connecting'], [2400, 'connecting'], [3600, 'hero_selection'], [14600, 'in_game']]) {
        now = 100000 + offset;
        const state = demos.snapshot(entry).formalCompanion.liveStage;
        assert.equal(state.stage, stage, `${mode}/${offset}`);
        assert.ok(Number.isFinite(Date.parse(state.since)));
        if (stage === 'in_game') assert.equal(state.gameRound, 6);
        now += 100;
        assert.deepEqual(demos.snapshot(entry).formalCompanion.liveStage, state, `${mode}/${stage} phase clock is stable`);
      }
      const current = entry.engine.getPrivateRoom(entry.roomId);
      current.phase = 'postgame'; current.current.rankings = current.players.map(player => player.id);
      const ended = demos.snapshot(entry).formalCompanion;
      assert.equal(ended.liveStage.stage, 'game_over');
      assert.equal(ended.liveStage.since, ended.gameOver.at);
      assert.equal(ended.simulated, true);
    } finally { demos.close(); }
  }
});
