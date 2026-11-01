import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement } from '../../lib/skills.mjs';
import { registerIngestCombats } from '../../lib/ingest-combat-registration.mjs';

function fixture({ skills = true, pufferfish = false } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '登记裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `登记${index + 1}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '普通击杀事实', plannedRounds: 1 }).id;
  const act = (actor, type, payload = {}) => engine.action(id, actor.token,
    { type, ...payload, revision: engine.getPrivateRoom(id).revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = engine.getPrivateRoom(id).players.map(player => player.id);
  let current = engine.getPrivateRoom(id);
  current.current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId,
    (skills ? [17, 18, 25, pufferfish ? 26 : 4, 3, 6, 8, 9] : [3, 4, 6, 8, 9, 10, 13, 14])[index]]));
  current.phase = 'pregame';
  if (skills) {
    const declarations = [{ targetIds: [ids[3], ids[4], ids[5]] }, { targetId: ids[3] }, { targetId: ids[0] }];
    declarations.forEach((payload, index) => {
      act(actors[index], 'request_skill', { payload });
      const request = engine.getPrivateRoom(id).current.skills.find(item => item.playerId === ids[index] && item.status === 'pending');
      if (request) act(judge, 'resolve_skill', { requestId: request.id, approved: true });
    });
  }
  current = engine.getPrivateRoom(id); current.phase = 'playing';
  current.current.rankings = ids;
  current.current.eliminationRounds = { [ids[3]]: 4 };
  current.formalCompanion = { enabled: true, version: 2, roomRound: current.roundNumber, gameUuid: 'registration-game',
    leaderboards: { 4: { boundary: 'round_start', phase: 'recruit',
      players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) } },
    rosterStatus: { players: ids.map(playerId => ({ playerId, ...(playerId === ids[3] ? { eliminationRound: 4, eliminated: true } : {}) })) },
    battles: {
      [`4:${ids[3]}`]: { playerId: ids[3], killerPlayerId: ids[0], opponentPlayerId: ids[0], gameRound: 4, result: 'loss', damage: 100 },
      [`4:${ids[0]}`]: { playerId: ids[0], opponentPlayerId: ids[3], gameRound: 4, result: 'win', damage: 100 },
    } };
  return { engine, id, ids, judge, act, room: () => engine.getPrivateRoom(id),
    register: () => registerIngestCombats(engine, engine.getPrivateRoom(id)) };
}

test('explicit real kill enters the shared ledger and changes wolf, spider and secret flamingo final scores', () => {
  const g = fixture();
  const before = calcSettlement(g.room());
  assert.deepEqual(g.register(), { registered: 1 });
  const event = g.room().current.combatEvents[0];
  assert.equal(event.killerId, g.ids[0]); assert.equal(event.victimId, g.ids[3]);
  assert.equal(event.gameRound, 4); assert.equal(event.lethal, true);
  assert.equal(event.damage, null, 'display damage is not an actual-loss proof');
  assert.equal(event.alivePlayerIds, undefined, 'partial facts never manufacture a living roster');
  const after = calcSettlement(g.room());
  const wolf = after.trace.find(item => item.roleId === 17 && item.delta === 2);
  const poison = after.trace.find(item => item.roleId === 18 && item.delta === -2);
  const flamingo = after.trace.find(item => item.roleId === 25 && item.delta === 1.5);
  assert.equal(wolf.playerId, g.ids[0]); assert.equal(poison.playerId, g.ids[0]);
  assert.equal(flamingo.playerId, g.ids[2]);
  const score = (result, id) => result.results.find(row => row.playerId === id).finalScore;
  assert.equal(score(after, g.ids[2]) - score(before, g.ids[2]), 3, 'real kill replaces the zero-kill -1.5 with +1.5');
});

test('ordinary kills register even with no related animal and never create skill battle or damage reports', () => {
  const g = fixture({ skills: false });
  assert.deepEqual(g.register(), { registered: 1 });
  assert.equal(g.room().current.combatEvents.length, 1);
  assert.equal(g.room().current.battleReports.length, 0);
  assert.equal(g.room().current.damageReports.length, 0);
});

test('repeated delivery and persisted restart never register a second kill or a second score effect', () => {
  const g = fixture(); g.register();
  const before = structuredClone(g.room()), scores = calcSettlement(g.room());
  assert.deepEqual(g.register(), { registered: 0 });
  assert.deepEqual(g.room(), before);
  g.engine.rooms[g.id] = structuredClone(g.room());
  assert.deepEqual(g.register(), { registered: 0 });
  assert.deepEqual(calcSettlement(g.room()), scores);
  assert.equal(g.room().current.combatEvents.length, 1);
});

test('a manual removal or conflicting correction is authoritative over later capture replay', () => {
  for (const correction of ['remove', 'killer']) {
    const g = fixture(); g.register();
    if (correction === 'remove') g.act(g.judge, 'remove_combat', { eventId: g.room().current.combatEvents[0].id });
    else g.room().current.combatEvents[0].killerId = g.ids[4];
    const events = structuredClone(g.room().current.combatEvents);
    assert.deepEqual(g.register(), { registered: 0 });
    assert.deepEqual(g.room().current.combatEvents, events);
    if (correction === 'remove') {
      assert.equal(g.room().current.ingestCombatReviews, undefined);
      assert.equal(Object.values(g.room().formalCompanion.combatRegistrations)[0].manualOverride, true);
    } else {
      assert.equal(g.room().formalCompanion.reviews.at(-1).reason, 'registered_combat_changed_requires_review');
      g.register(); assert.equal(g.room().formalCompanion.reviews.length, 1);
    }
  }
});

test('an existing manual kill remains unchanged and a contradictory killer creates a review', () => {
  for (const same of [true, false]) {
    const g = fixture();
    g.act(g.judge, 'record_combat', { killerId: g.ids[same ? 0 : 4], victimId: g.ids[3], gameRound: 4, lethal: true });
    const events = structuredClone(g.room().current.combatEvents);
    assert.deepEqual(g.register(), { registered: 0 });
    assert.deepEqual(g.room().current.combatEvents, events);
    assert.equal(g.room().formalCompanion.combatRegistrations, undefined);
    assert.equal(g.room().formalCompanion.reviews?.length ?? 0, same ? 0 : 1);
  }
});

test('ghosts, suicide, missing death, earlier death, conflicting pairing and contradictory outcomes do not register', () => {
  const mutations = [
    g => { g.room().formalCompanion.battles[`4:${g.ids[0]}`].ghost = true; },
    g => { g.room().formalCompanion.battles[`4:${g.ids[3]}`].killerPlayerId = g.ids[3]; },
    g => { delete g.room().current.eliminationRounds[g.ids[3]]; delete g.room().formalCompanion.rosterStatus.players[3].eliminationRound; },
    g => { g.room().current.eliminationRounds[g.ids[0]] = 3; },
    g => { g.room().formalCompanion.rosterStatus.players[3].eliminationRound = 3; },
    g => { g.room().formalCompanion.battles[`4:${g.ids[3]}`].publicOpponentPlayerId = g.ids[4]; },
    g => { g.room().formalCompanion.battles[`4:${g.ids[0]}`].result = 'tie'; },
    g => { g.room().formalCompanion.reviews = [{ kind: 'kill.actor', gameRound: 4, playerId: g.ids[3] }]; },
    g => { delete g.room().formalCompanion.leaderboards; },
    g => { g.room().formalCompanion.leaderboards[4].players[0].health = 0; },
    g => { g.room().formalCompanion.leaderboards[4].players.pop(); },
  ];
  for (const mutate of mutations) {
    const g = fixture(); mutate(g);
    assert.deepEqual(g.register(), { registered: 0 }, mutate.toString());
    assert.equal(g.room().current.combatEvents.length, 0, mutate.toString());
  }
});

test('split deliveries wait for an actual opponent and exact death round, then register once', () => {
  const g = fixture();
  delete g.room().formalCompanion.battles[`4:${g.ids[0]}`];
  delete g.room().formalCompanion.battles[`4:${g.ids[3]}`].opponentPlayerId;
  assert.deepEqual(g.register(), { registered: 0 });
  g.room().formalCompanion.battles[`4:${g.ids[3]}`].opponentPlayerId = g.ids[0];
  assert.deepEqual(g.register(), { registered: 1 });
});

test('a possible pufferfish trigger waits for the existing atomic explosion registration path', () => {
  const g = fixture({ pufferfish: true });
  // Activate the actual passive through a legal engine action before testing
  // its trigger; no synthetic explosion state is written by this adapter.
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[3], gameRound: 4 });
  assert.deepEqual(g.register(), { registered: 0 });
  assert.equal(g.room().current.combatEvents.length, 0);
  assert.equal(g.room().current.pufferfishPreRankings, undefined);
});

test('non-domain failures propagate to the enclosing website transaction', () => {
  const g = fixture();
  g.engine.applyCompanionAction = () => { throw new Error('forced_registration_commit_failure'); };
  assert.throws(g.register, /forced_registration_commit_failure/);
  assert.equal(g.room().formalCompanion.combatRegistrations, undefined);
});
