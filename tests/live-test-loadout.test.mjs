import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { createLiveTestRoom, matchSummary } from '../lib/live-test-room.mjs';
import { reduceLiveTestFacts } from '../lib/live-test-automation.mjs';

function fixture() {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '本机#1000' });
  const room = engine.getPrivateRoom(created.roomId);
  const account = { hi: '1', lo: '8' };
  const fact = (sequence, kind, data = {}, round = 0, sessionId = 'loadout-game') => ({
    factId: `${sessionId}-${sequence}`, kind, payload: { kind, sequence, data, historical: false,
      sessionId, gameRound: round, phase: round === 0 ? 'hero_selection' : 'recruit' } });
  const options = { captureId: 'loadout-capture', runId: 'run', ownerPlayerId: created.playerId,
    otherPlayerIds: created.managedPlayerIds, ownerAccountName: '本机#1000' };
  const project = facts => {
    room.liveTest.automation = reduceLiveTestFacts(room.liveTest.automation ?? null, { ...options, facts });
    return matchSummary(room);
  };
  const start = [fact(1, 'game_started'), fact(2, 'player_registered', { playerId: 8, account }),
    fact(3, 'identity_observed', { account, battleTag: '本机#1000' })];
  const snapshot = (sequence, player, round = 3, sessionId) => fact(sequence, 'player_snapshot', {
    players: [{ playerId: 8, ...player }], boundary: 'round_start' }, round, sessionId);
  const me = summary => summary.participants.find(player => player.playerId === created.playerId);
  return { room, fact, snapshot, project, start, me };
}

test('hero selection binds round zero metadata without producing battle or scoring effects', () => {
  const f = fixture();
  const summary = f.project([...f.start, f.snapshot(4, { heroCardId: 'BG20_HERO_201', heroPowerDbId: 71464,
    lesserTrinketDbId: 0, greaterTrinketDbId: 0 }, 0),
  f.fact(5, 'round_changed', { round: 0, phase: 'hero_selection', turn: 0 })]);
  assert.equal(summary.phase, 'hero_selection');
  assert.equal(summary.gameRound, 0);
  assert.equal(summary.status, 'collecting');
  assert.equal(f.me(summary).heroCardId, 'BG20_HERO_201');
  assert.equal(f.me(summary).heroPowerDbId, 71464);
  assert.equal(f.me(summary).heroPowerCardId, null);
  assert.equal(f.me(summary).lesserTrinketDbId, 0);
  assert.deepEqual(summary.battles, []);
  assert.deepEqual(f.room.liveTest.automation.effects, []);
  assert.deepEqual(summary.issues, []);
  assert.equal(Object.hasOwn(f.me(summary), 'loadoutObservations'), false);
  assert.equal(Object.hasOwn(f.me(summary), 'account'), false);
});

test('live test keeps the full power list and explicit removals without leaking a prior game', () => {
  const f = fixture(), powers = [{ dbId: 63320 }, { dbId: 117410 }];
  let summary = f.project([...f.start, f.snapshot(4, { heroPowerDbId: 63320, heroPowers: powers })]);
  assert.deepEqual(f.me(summary).heroPowers, powers);
  summary = f.project([f.snapshot(5, { heroPowers: null })]);
  assert.deepEqual(f.me(summary).heroPowers, powers);
  summary = f.project([f.snapshot(6, { heroPowers: [] })]);
  assert.deepEqual(f.me(summary).heroPowers, []);
  summary = f.project([f.snapshot(7, { heroPowers: powers }, 5, 'other-game')]);
  assert.deepEqual(f.me(summary).heroPowers, []);
});

test('loadouts replace atomically, preserve omitted fields, clear explicit unknowns and reject delayed older rounds', () => {
  const f = fixture();
  f.project([...f.start, f.snapshot(4, { heroCardId: 'BG20_HERO_201', heroPowerCardId: 'OLD_POWER',
    lesserTrinketDbId: 0, greaterTrinketDbId: 0 }, 0)]);
  let summary = f.project([f.snapshot(6, { heroPowerDbId: 57567, lesserTrinketDbId: 112397 }),
    f.snapshot(5, { heroPowerDbId: 71464 }, 2),
    f.fact(7, 'round_changed', { round: 3, phase: 'recruit', turn: 5 }, 3)]);
  assert.equal(f.me(summary).heroPowerDbId, 57567);
  assert.equal(f.me(summary).heroPowerCardId, null, 'new DBF ID cannot use the previous CardID fallback');
  summary = f.project([f.snapshot(8, { heroPowerDbId: 71464, lesserTrinketDbId: 0 }, 2),
    f.snapshot(9, { health: 27 }, 4)]);
  assert.equal(f.me(summary).heroPowerDbId, 57567);
  assert.equal(f.me(summary).lesserTrinketDbId, 112397);
  assert.equal(f.me(summary).heroCardId, 'BG20_HERO_201');
  summary = f.project([f.snapshot(10, { heroPowerDbId: null, heroPowerCardId: 'FUTURE_POWER', lesserTrinketDbId: null }, 4)]);
  assert.equal(f.me(summary).heroPowerDbId, null);
  assert.equal(f.me(summary).heroPowerCardId, 'FUTURE_POWER');
  assert.equal(f.me(summary).lesserTrinketDbId, null);
  assert.equal(f.me(summary).greaterTrinketDbId, 0);
  summary = f.project([f.fact(11, 'player_changed', { playerId: 8, after: {
    heroPowerDbId: 0, heroPowerCardId: 'OLD_POWER', lesserTrinketDbId: 0 } }, 4)]);
  assert.equal(f.me(summary).heroPowerDbId, 0);
  assert.equal(f.me(summary).heroPowerCardId, null);
  assert.equal(f.me(summary).lesserTrinketDbId, 0);
  summary = f.project([f.snapshot(12, { greaterTrinketDbId: '112397' }, 4)]);
  assert.equal(f.me(summary).greaterTrinketDbId, null, 'malformed IDs do not preserve a falsely equipped trinket');
});

test('loadout observations stay within the selected game and rebuild from retained version-five evidence', () => {
  const f = fixture();
  f.project([...f.start, f.snapshot(4, { heroPowerDbId: 57567 })]);
  let summary = f.project([f.fact(5, 'game_started', {}, 0, 'foreign-game'),
    f.snapshot(6, { heroPowerDbId: 71464 }, 5, 'foreign-game')]);
  assert.equal(f.me(summary).heroPowerDbId, 57567);
  f.room.liveTest.automation.version = 5;
  delete f.room.liveTest.automation.participants[8].heroPowerDbId;
  summary = f.project([]);
  assert.equal(f.me(summary).heroPowerDbId, 57567);
  const fresh = fixture();
  summary = fresh.project([...fresh.start, fresh.snapshot(4, { health: 30 })]);
  assert.equal(Object.hasOwn(fresh.me(summary), 'heroPowerDbId'), false);
  assert.equal(Object.hasOwn(fresh.me(summary), 'lesserTrinketDbId'), false);
});

test('late round-zero phase and equipment cannot return a playing session to hero selection', () => {
  const f = fixture();
  f.project([...f.start, f.snapshot(4, { heroPowerDbId: 57567 }),
    f.fact(5, 'round_changed', { round: 3, phase: 'recruit', turn: 5 }, 3)]);
  const summary = f.project([f.snapshot(6, { heroPowerDbId: 71464 }, 0),
    f.fact(7, 'round_changed', { round: 0, phase: 'hero_selection' })]);
  assert.equal(summary.phase, 'recruit');
  assert.equal(summary.gameRound, 3);
  assert.equal(f.me(summary).heroPowerDbId, 57567);
  assert.equal(f.room.liveTest.automation.issues.includes('game_round_regression'), true);
});

test('a current snapshot blocks older loadout changes even when its round boundary is missing', () => {
  const f = fixture();
  f.project([...f.start, f.snapshot(4, { heroPowerDbId: 57567, lesserTrinketDbId: 0 }, 4)]);
  const summary = f.project([f.snapshot(5, { health: 25 }, 5),
    f.snapshot(6, { heroPowerDbId: 71464, lesserTrinketDbId: 112397 }, 4)]);
  assert.equal(f.me(summary).heroPowerDbId, 57567);
  assert.equal(f.me(summary).lesserTrinketDbId, 0);
});
