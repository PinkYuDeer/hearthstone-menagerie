import test from 'node:test';
import assert from 'node:assert/strict';
import { formalSkillClock } from '../../lib/formal-skill-timing.mjs';
import { animalHttpFixture as fixture } from '../helpers/animal-http-fixture.mjs';

test('run-v2 eight-source semantic frames register one real kill and change actual wolf and spider scores', async t => {
  const g = await fixture(t);
  const source = g.sources[0], victim = g.sources[7];
  const killingFrame = await g.send(source, [
    { kind: 'combat_pairing', payload: { localPlayerId: 1, opponentPlayerId: 8 } },
    { kind: 'combat_result', payload: { localPlayerId: 1, opponentPlayerId: 8,
      outcome: 'win', damageApplied: 15, healthLost: 15, armorLost: 0, lethal: true } },
    { kind: 'player_outcome', payload: { playerId: 8, finalPlacement: 8, placementStatus: 'final',
      terminalEvidence: 'observed_terminal_outcome', eliminated: true, eliminationRound: 9 } },
  ]);
  await g.send(victim, [
    { kind: 'combat_pairing', payload: { localPlayerId: 8, opponentPlayerId: 1 } },
    { kind: 'combat_result', payload: { localPlayerId: 8, opponentPlayerId: 1,
      outcome: 'loss', damageApplied: 15, healthLost: 15, armorLost: 0, lethal: true } },
    { kind: 'player_outcome', payload: { playerId: 8, finalPlacement: 8, placementStatus: 'final',
      terminalEvidence: 'observed_terminal_outcome', eliminated: true, eliminationRound: 9 } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(g.room().current.combatEvents.length, 1, JSON.stringify(g.room().formalCompanion ??
    g.runtime.ingest.store.getSourceSummary(source.captureId)));
  assert.deepEqual(Object.fromEntries(['killerId', 'victimId', 'gameRound', 'lethal'].map(key =>
    [key, g.room().current.combatEvents[0][key]])), { killerId: g.ids[0], victimId: g.ids[7], gameRound: 9, lethal: true });
  assert.equal(g.room().current.combatEvents[0].damage, null, 'displayed damage is not yet actual-loss proof');
  assert.equal(g.room().formalCompanion.battles[`9:${g.ids[0]}`].damage, 15);
  const eventId = g.room().current.combatEvents[0].id;
  await g.request(source, killingFrame); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(g.room().current.combatEvents.length, 1);
  assert.equal(g.room().current.combatEvents[0].id, eventId);
  await g.restart();
  assert.equal(g.room().current.combatEvents[0].id, eventId, 'both services recover the persisted ledger');
  await g.request(source, killingFrame); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(g.room().current.combatEvents.length, 1, 'replay after a real SQLite restart remains idempotent');
  for (let i = 0; i < 7; i++) await g.send(g.sources[i], [
    { kind: 'player_outcome', payload: { playerId: i + 1, finalPlacement: i + 1,
      placementStatus: 'final', terminalEvidence: 'observed_terminal_outcome',
      ...(i ? { eliminated: true, eliminationRound: 10 + 7 - i } : {}) } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  g.engine.calculateSkills(g.room());
  const scores = g.engine.results(g.room());
  assert.equal(scores.find(row => row.playerId === g.ids[0]).skillScore, 0, 'wolf +2 and spider poison -2 both reach the scorer');
  const trace = g.room().current.skillTrace;
  assert.ok(trace.some(row => row.roleId === 17 && row.playerId === g.ids[0] && row.delta === 2));
  assert.ok(trace.some(row => row.roleId === 18 && row.playerId === g.ids[0] && row.delta === -2));
  assert.equal(scores.find(row => row.playerId === g.ids[0]).finalScore,
    scores.find(row => row.playerId === g.ids[0]).baseScore);
});

test('run-v2 actual domain registration and website cursor roll back together on SQLite failure', async t => {
  const g = await fixture(t);
  await g.runtime.website.drainIngestRoomEvents();
  const before = structuredClone(g.room());
  const cursor = g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor;
  const count = g.db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count;
  g.db.exec(`CREATE TRIGGER reject_animal_application BEFORE INSERT ON ingest_room_event_applications
    BEGIN SELECT RAISE(ABORT, 'forced_animal_commit_failure'); END`);
  await g.send(g.sources[0], [
    { kind: 'combat_pairing', payload: { localPlayerId: 1, opponentPlayerId: 8 } },
    { kind: 'combat_result', payload: { localPlayerId: 1, opponentPlayerId: 8, outcome: 'win', lethal: true } },
    { kind: 'player_outcome', payload: { playerId: 8, finalPlacement: 8, placementStatus: 'final',
      terminalEvidence: 'observed_terminal_outcome', eliminationRound: 9 } },
  ]);
  await assert.rejects(g.runtime.website.drainIngestRoomEvents(), /forced_animal_commit_failure/);
  assert.deepEqual(g.room(), before);
  assert.equal(g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor, cursor);
  assert.equal(g.db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count, count);
  g.db.exec('DROP TRIGGER reject_animal_application');
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(g.room().current.combatEvents.length, 1);
  assert.ok(g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor > cursor);
});

test('run-v2 authoritative timing clears on every source gap and restores only with a new semantic boundary', async t => {
  const g = await fixture(t);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(formalSkillClock(g.room()).phase, 'recruit');
  assert.equal(formalSkillClock(g.room()).gameRound, 9);
  await g.send(g.sources[0], [{ kind: 'combat_start_protection',
    payload: { trigger: 'combat_phase_start', localPlayerId: 1, opponentPlayerId: 8 } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(formalSkillClock(g.room()).phase, 'combat');
  for (const source of g.sources) await g.send(source, [{ kind: 'coverage_gap', payload: { reason: 'fixture_disconnect' } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(formalSkillClock(g.room()), null);
  await g.send(g.sources[0], [{ kind: 'round_changed', gameRound: 10, phase: 'recruit', payload: { round: 10 } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(formalSkillClock(g.room()).gameRound, 10);
  assert.equal(formalSkillClock(g.room()).phase, 'recruit');
});

test('run-v2 real ten-point armor loss registers hedgehog and owl and changes final scores once', async t => {
  const g = await fixture(t, { battleAnimals: true });
  const result = { damageApplied: 10, healthLost: 0, armorLost: 10, lethal: false,
    quality: 'observed_partial', issues: [],
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } };
  const frame = await g.send(g.sources[0], [
    { kind: 'combat_pairing', payload: { localPlayerId: 1, opponentPlayerId: 2 } },
    { kind: 'combat_result', payload: { ...result, localPlayerId: 1, opponentPlayerId: 2, outcome: 'win', attackValue: 99 } },
  ]);
  await g.send(g.sources[1], [
    { kind: 'combat_pairing', payload: { localPlayerId: 2, opponentPlayerId: 1 } },
    { kind: 'combat_result', payload: { ...result, localPlayerId: 2, opponentPlayerId: 1, outcome: 'loss', attackValue: 99 } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(g.room().current.damageReports.length, 1);
  assert.equal(g.room().current.battleReports.length, 1);
  const damage = g.room().current.damageReports[0], owl = g.room().current.battleReports[0];
  assert.equal(damage.status, 'approved');
  assert.deepEqual(damage.entries, [{ killerId: g.ids[0], gameRound: 9, outcome: 'loss', damage: 10 }]);
  assert.equal(owl.playerId, g.ids[0]); assert.equal(owl.opponentId, g.ids[1]); assert.equal(owl.outcome, 'win');
  assert.equal(g.room().current.combatEvents.length, 0, 'nonlethal actual loss never becomes a kill');
  const reportIds = [damage.id, owl.id];
  await g.restart(); await g.request(g.sources[0], frame); await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual([g.room().current.damageReports[0].id, g.room().current.battleReports[0].id], reportIds);
  for (let i = 0; i < 8; i++) await g.send(g.sources[i], [
    { kind: 'player_outcome', payload: { playerId: i + 1, finalPlacement: i + 1,
      placementStatus: 'final', terminalEvidence: 'observed_terminal_outcome',
      ...(i ? { eliminated: true, eliminationRound: 18 - i } : {}) } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  g.engine.calculateSkills(g.room());
  const scores = g.engine.results(g.room());
  assert.equal(scores.find(row => row.playerId === g.ids[0]).skillScore, -0.5, 'owl night win +0.5 and hedgehog actual source -1');
  assert.equal(scores.find(row => row.playerId === g.ids[1]).skillScore, 0.5);
  for (const i of [0, 1]) {
    const score = scores.find(row => row.playerId === g.ids[i]);
    assert.equal(score.finalScore, score.baseScore + score.skillScore);
  }
});

test('run-v2 nine-point loss and unknown zero damage never fabricate hedgehog or owl outcomes', async t => {
  const g = await fixture(t, { battleAnimals: true });
  await g.send(g.sources[1], [
    { kind: 'combat_pairing', payload: { localPlayerId: 2, opponentPlayerId: 3 } },
    { kind: 'combat_result', payload: { localPlayerId: 2, opponentPlayerId: 3, outcome: 'loss',
      damageApplied: 9, healthLost: 9, armorLost: 0, lethal: false, quality: 'observed_partial', issues: [],
      source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } } },
  ]);
  await g.send(g.sources[0], [
    { kind: 'combat_pairing', payload: { localPlayerId: 1, opponentPlayerId: 4 } },
    { kind: 'combat_result', payload: { localPlayerId: 1, opponentPlayerId: 4, outcome: 'tie',
      damageApplied: 0, healthLost: 0, armorLost: 0, lethal: false, quality: 'observed_partial', issues: [],
      source: { kind: 'hero_attack', evidence: 'unknown' } } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(g.room().formalCompanion.actualBattles[`9:${g.ids[1]}`].damageApplied, 9);
  assert.equal(g.room().formalCompanion.actualBattles[`9:${g.ids[0]}`], undefined);
  assert.deepEqual(g.room().current.damageReports, []);
  assert.deepEqual(g.room().current.battleReports, []);
  assert.deepEqual(g.room().current.combatEvents, []);
});
