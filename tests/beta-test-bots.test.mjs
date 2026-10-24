import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { fillBetaTestSeats, tickBetaTestBots } from '../lib/beta-test-bots.mjs';

function fixture(count = 1) {
  const engine = new TournamentEngine({}, { betaTestRoomsEnabled: true, formalSettlementGuard() {}, godWorkflowVersion: 1 });
  const humans = Array.from({ length: count }, (_, i) => engine.createSession({ role: 'player', name: `真实${i + 1}#1000` }));
  const id = engine.createRoom(humans[0].token, { title: '缺人测试', plannedRounds: 1, settings: { betaTest: true } }).id;
  const act = (session, type, values = {}) => engine.action(id, session.token, { type, ...values, revision: engine.getPrivateRoom(id).revision });
  humans.forEach((session, index) => act(session, 'join', { seat: index + 1 }));
  return { engine, humans, id, act, get room() { return engine.getPrivateRoom(id); } };
}

for (const count of [1, 2, 7, 8]) test(`${count} real participants keep their seats and fill only the remaining seats`, () => {
  const f = fixture(count), before = f.room.players.map(p => ({ id: p.id, name: p.name, sessionToken: p.sessionToken }));
  const result = fillBetaTestSeats(f.engine, f.room, f.humans[0]);
  assert.equal(result.playerIds.length, 8 - count); assert.equal(result.changed, true);
  assert.equal(f.room.players.length, 8); assert.equal(new Set(f.room.players.map(p => p.seat)).size, 8);
  assert.deepEqual(f.room.players.slice(0, count).map(p => ({ id: p.id, name: p.name, sessionToken: p.sessionToken })), before);
  assert.equal(f.room.players.filter(p => p.testBot).length, 8 - count);
  assert.deepEqual(f.room.players.filter(p => p.testBot).map(p => p.name), Array.from({ length: 8 - count }, (_, i) => `人机${i + 1}`));
  assert.equal(fillBetaTestSeats(f.engine, f.room, f.humans[0]).changed, false);
  assert.equal(Object.values(f.engine.sessions).some(s => s.role === 'judge'), false);
});

test('only a seated authenticated host can fill a capability-enabled beta lobby', () => {
  const f = fixture(2), outsider = f.engine.createSession({ name: '旁观#1234', role: 'player' });
  for (const actor of [f.humans[1], outsider, { ...f.humans[1], name: f.humans[0].name }, { role: 'player', name: f.humans[0].name, token: 'fake' }])
    assert.throws(() => fillBetaTestSeats(f.engine, f.room, actor), e => e.status === 403);
  assert.equal(f.room.players.length, 2);
  f.engine.betaTestRoomsEnabled = false;
  assert.throws(() => fillBetaTestSeats(f.engine, f.room, f.humans[0]), e => e.status === 403);
  f.engine.betaTestRoomsEnabled = true; f.room.phase = 'draw';
  assert.throws(() => fillBetaTestSeats(f.engine, f.room, f.humans[0]), e => e.status === 409);
});

test('bots observe the actual draw reveal deadline and restored sessions retain player IDs', () => {
  const f = fixture(); fillBetaTestSeats(f.engine, f.room, f.humans[0]);
  f.engine.advanceFormalRoom(f.id); assert.equal(f.room.phase, 'draw');
  const bots = f.room.players.filter(p => p.testBot), ids = bots.map(p => p.id);
  f.room.current.animalRefreshOpensAt = new Date(Date.now() + 60000).toISOString();
  tickBetaTestBots(f.engine, f.room);
  assert.equal(Object.keys(f.room.current.animalDrawConfirmed).length, 0);
  const snapshot = f.engine.serialize();
  const restored = new TournamentEngine(snapshot, { betaTestRoomsEnabled: true, formalSettlementGuard() {}, godWorkflowVersion: 1 });
  const room = restored.getPrivateRoom(f.id); room.current.animalRefreshOpensAt = new Date(Date.now() - 1).toISOString();
  const result = tickBetaTestBots(restored, room);
  assert.deepEqual(room.players.filter(p => p.testBot).map(p => p.id), ids);
  assert.equal(result.actions.length, 7); assert.ok(result.actions.every(p => p.type === 'confirm_draw_animal'));
  assert.equal(Object.keys(restored.getPrivateRoom(f.id).current.animalDrawConfirmed).length, 7);
  assert.equal(restored.getPrivateRoom(f.id).current.animalDrawConfirmed[f.room.players[0].id], undefined);
  const revision = restored.getPrivateRoom(f.id).revision;
  assert.equal(tickBetaTestBots(restored, restored.getPrivateRoom(f.id)).changed, false);
  assert.equal(restored.getPrivateRoom(f.id).revision, revision);
});

test('legal tutorial choices are reused without fabricating armor, opponent, combat, completion or coverage', () => {
  const f = fixture(); fillBetaTestSeats(f.engine, f.room, f.humans[0]);
  const bots = f.room.players.filter(p => p.testBot), roles = [16, 10, 22, 23, 17, 25, 27];
  f.room.phase = 'pregame'; f.room.current.picks = Object.fromEntries(f.room.players.map((p, i) => [p.id, i ? roles[i - 1] : 5]));
  // Even a legacy borrowed role cannot make the beta driver operate a god.
  f.room.current.god.borrowedRoleId = 23;
  const before = f.engine.action.bind(f.engine), types = [];
  f.engine.action = (...args) => { types.push(args[2].type); return before(...args); };
  tickBetaTestBots(f.engine, f.room);
  const requests = f.room.current.skills;
  assert.ok(requests.some(r => r.playerId === bots[0].id));
  assert.equal(requests.find(r => r.playerId === bots[0].id).payload.initialArmorByPlayer, undefined);
  const fox = requests.find(r => r.playerId === bots[1].id);
  if (fox) assert.equal(fox.payload.targetId, undefined);
  assert.ok(types.every(type => ['request_skill', 'acknowledge_skill_collaboration'].includes(type)));
  assert.equal(f.room.current.combatEvents.length, 0); assert.equal(f.room.current.battleReports.length, 0);
  assert.equal(f.room.current.damageReports.length, 0); assert.equal(f.room.current.postgameCombatChecks.length, 0);
  assert.ok(requests.every(r => !r.executionConfirmed && !r.payload.windowComplete && r.actorType !== 'god'));
});

test('beta bots cannot run in ordinary rooms or when the server capability is disabled', () => {
  const f = fixture(); fillBetaTestSeats(f.engine, f.room, f.humans[0]); f.room.phase = 'pregame';
  f.room.current.picks = Object.fromEntries(f.room.players.map(p => [p.id, 14]));
  f.engine.betaTestRoomsEnabled = false; assert.deepEqual(tickBetaTestBots(f.engine, f.room).actions, []);
  f.engine.betaTestRoomsEnabled = true; delete f.room.betaTest;
  assert.deepEqual(tickBetaTestBots(f.engine, f.room).actions, []); assert.equal(f.room.current.skills.length, 0);
});
