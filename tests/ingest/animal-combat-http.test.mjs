import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { startFormalBetaIngestV2 } from '../../tools/formal-beta/run-v2.mjs';
import { createServer } from '../../server.mjs';
import { formalSkillClock } from '../../lib/formal-skill-timing.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

async function freePort() {
  const server = createNetServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

async function request(origin, path, body, auth) {
  const response = await fetch(origin + path, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    body: JSON.stringify(body) });
  const result = await response.json();
  assert.ok(response.ok, `${path}: ${response.status} ${JSON.stringify(result)}`);
  return result;
}

async function fixture(t, { battleAnimals = false } = {}) {
  const root = workPath('tests'); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'animal-run-v2-'));
  const websitePort = await freePort(), ingestPort = await freePort();
  const websiteOrigin = `http://127.0.0.1:${websitePort}`, ingestOrigin = `http://127.0.0.1:${ingestPort}`;
  const config = { dataDirectory: directory, websitePort, ingestPort,
    websiteOrigin, ingestOrigin, publicOrigin: websiteOrigin, host: '127.0.0.1', authEnabled: false };
  let db;
  const start = () => startFormalBetaIngestV2(config, { createWebsite: options => createServer({ ...options,
    ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0, ssePublishIntervalMs: 0,
    extension: context => { db = context.db; } }) });
  let runtime = await start();
  t.after(async () => { await runtime.stop(); await rm(directory, { recursive: true, force: true }); });
  let engine = runtime.website.tournamentEngine;
  const judge = engine.createSession({ name: 'AnimalFixtureJudge#9000', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `AnimalFixture${i + 1}#9000`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: 'Eight-source animal integration', plannedRounds: 1 }).id;
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token,
    { type, ...payload, revision: engine.getPrivateRoom(roomId).revision });
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  let room = engine.getPrivateRoom(roomId);
  const ids = room.players.map(player => player.id);
  // Controlled draw only. Every combat and placement below enters over HTTP.
  const roles = battleAnimals ? [23, 21, 22, 1, 11, 8, 9, 10] : [17, 18, 22, 23, 11, 8, 9, 10];
  room.current.picks = Object.fromEntries(ids.map((id, i) => [id, roles[i]]));
  room.betaTest = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
  room.phase = 'pregame';
  if (battleAnimals) act(actors[0], 'request_skill', { payload: { gameRound: 6 } });
  else {
    act(actors[0], 'request_skill', { payload: { targetIds: ids.slice(5) } });
    act(actors[1], 'request_skill', { payload: { targetId: ids[7] } });
  }
  for (const skill of engine.getPrivateRoom(roomId).current.skills.filter(skill => skill.status === 'pending'))
    act(judge, 'resolve_skill', { requestId: skill.id, approved: true });
  room = engine.getPrivateRoom(roomId);
  if (battleAnimals) {
    room.settings.godWorkflowVersion = 1;
    act(judge, 'start_game');
  } else room.phase = 'playing';
  const feederToken = (await readFile(join(directory, 'feeder.token'), 'utf8')).trim();
  const sources = [];
  for (let i = 0; i < 8; i++) {
    const pairing = await request(ingestOrigin, '/ingest/v2/pairings', {});
    await request(websiteOrigin, '/internal/feeder/pairings',
      { roomId, battleTag: actors[i].name, code: pairing.code }, feederToken);
    const session = await request(ingestOrigin, '/ingest/v2/sessions', { deviceToken: pairing.deviceToken });
    const captureId = `animal-capture-${i + 1}`;
    await request(ingestOrigin, '/ingest/v2/captures', { captureId, gameUuid: 'animal-http-game',
      context: { gameUuid: 'animal-http-game', gameType: 'friendly', localRole: 'player',
        localPlayerId: i + 1, perspectiveOwner: i + 1 } }, session.sessionToken);
    sources.push({ captureId, token: session.sessionToken, seq: 0, i });
  }
  async function send(source, inputs) {
    const firstSeq = source.seq + 1;
    const events = inputs.map(input => {
      const seq = ++source.seq;
      return { seq, gameRound: 9, phase: 'combat', visibility: 'public',
        subjectPlayerId: source.i + 1, observedAt: '2026-11-01T12:00:00Z', ...input,
        evidence: { eventId: `${source.captureId}:${seq}`, source: 'anonymous-semantic-fixture', line: seq } };
    });
    const body = { schema: 2, captureId: source.captureId, firstSeq, lastSeq: source.seq, events };
    const result = await request(ingestOrigin, `/ingest/v2/captures/${source.captureId}/frames`, body, source.token);
    assert.equal(result.ack, source.seq);
    return body;
  }
  const players = actors.map((actor, i) => ({ playerId: i + 1, name: actor.name, fullBattleTag: actor.name,
    health: 30, armor: 0, tavernTier: 5, placement: i + 1 }));
  for (const source of sources) await send(source, [
    { kind: 'session_context', payload: { gameUuid: 'animal-http-game', gameType: 'GT_BATTLEGROUNDS_FRIENDLY',
      localRole: 'player', localPlayerId: source.i + 1, perspectiveOwner: source.i + 1 } },
    { kind: 'game_started', phase: 'recruit', payload: { gameUuid: 'animal-http-game', players } },
    { kind: 'player_snapshot', phase: 'recruit', payload: { boundary: 'round_start', players } },
  ]);
  return { get runtime() { return runtime; }, get engine() { return engine; }, get db() { return db; },
    restart: async () => { await runtime.stop(); runtime = await start(); engine = runtime.website.tournamentEngine; },
    ids, sources, send, request: (source, body) => request(ingestOrigin,
    `/ingest/v2/captures/${source.captureId}/frames`, body, source.token),
    room: () => engine.getPrivateRoom(roomId), act, judge };
}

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
