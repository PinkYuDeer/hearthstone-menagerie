import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { startFormalBetaIngestV2 } from '../../tools/formal-beta/run-v2.mjs';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { activatePassiveSkills, ROLE_NAMES } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';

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

export async function animalHttpFixture(t, { battleAnimals = false, pangolin = false, tavernAnimal = null,
  reflectTavernTarget = null, openingAnimal = null, openingTribes = ['龙', '元素'], openingRounds = [6, 8, 10],
  reflectOpeningTarget = null, openingAutomaticReferee = true, gameRound = 9, ingestFetch = fetch,
  websiteOptions = {} } = {}) {
  const root = workPath('tests'); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'animal-run-v2-'));
  const websitePort = await freePort(), ingestPort = await freePort();
  const websiteOrigin = `http://127.0.0.1:${websitePort}`, ingestOrigin = `http://127.0.0.1:${ingestPort}`;
  const config = { dataDirectory: directory, websitePort, ingestPort,
    websiteOrigin, ingestOrigin, publicOrigin: websiteOrigin, host: '127.0.0.1', authEnabled: false };
  let db, internalToken;
  const start = () => startFormalBetaIngestV2(config, { createWebsite: options => {
    internalToken = options.platformInternalToken;
    return createServer({ ...options, ...websiteOptions,
    ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0, ssePublishIntervalMs: 0, ingestFetch,
    extension: context => { db = context.db; } }); } });
  let runtime = await start();
  t.after(async () => { await runtime.stop(); await rm(directory, { recursive: true, force: true }); });
  let engine = runtime.website.tournamentEngine;
  const judge = await request(websiteOrigin, '/api/session', { name: 'AnimalFixtureJudge#9000', role: 'judge' });
  const actors = [];
  for (let i = 0; i < 8; i++) actors.push(await request(websiteOrigin, '/api/session', { name: `AnimalFixture${i + 1}#9000`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: 'Eight-source animal integration', plannedRounds: 1 }).id;
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token,
    { type, ...payload, revision: engine.getPrivateRoom(roomId).revision });
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  let room = engine.getPrivateRoom(roomId);
  const ids = room.players.map(player => player.id);
  // Controlled draw only. Every combat and placement below enters over HTTP.
  const openingRole = openingAnimal ? ROLE_NAMES.indexOf(openingAnimal === 'fox' ? '狐狸' : '孔雀') : null;
  const roles = openingAnimal ? [openingRole, 3, 4, 6, 11, 2, reflectOpeningTarget === null ? 7 : 12, 14]
    : tavernAnimal ? [tavernAnimal === 'cat' ? 8 : 9, 3, 4, 6, 11, 2, reflectTavernTarget === null ? 7 : 12, 14] : pangolin ? [15, 3, 4, 6, 11, 8, 9, 10] : battleAnimals ? [23, 21, 22, 1, 11, 8, 9, 10] : [17, 18, 22, 23, 11, 8, 9, 10];
  room.current.picks = Object.fromEntries(ids.map((id, i) => [id, roles[i]]));
  room.betaTest = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
  room.phase = 'pregame';
  if (pangolin) {
    room.settings.automaticReferee = true; activatePassiveSkills(room);
    act(judge, 'notify_skill', { requestId: room.current.skills.find(skill => skill.roleId === 15).id });
  }
  if (tavernAnimal) { room.settings.automaticReferee = true; activatePassiveSkills(room); }
  if (openingAnimal) { room.settings.automaticReferee = openingAutomaticReferee; activatePassiveSkills(room); }
  const publicAction = (actor, type, payload = {}) => request(websiteOrigin, `/api/rooms/${roomId}/actions`,
    { type, ...payload, revision: engine.getPrivateRoom(roomId).revision }, actor.token);
  if (openingAnimal === 'peacock') await publicAction(actors[0], 'request_skill',
    { payload: { gameRounds: openingRounds, tribes: openingTribes } });
  if (openingAnimal && reflectOpeningTarget !== null) await publicAction(actors[6], 'request_skill',
    { payload: { targetId: ids[reflectOpeningTarget] } });
  if (tavernAnimal && reflectTavernTarget !== null) act(actors[6], 'request_skill', { payload: { targetId: ids[reflectTavernTarget] } });
  if (battleAnimals) act(actors[0], 'request_skill', { payload: { gameRound: 6 } });
  else if (!pangolin && !tavernAnimal && !openingAnimal) {
    act(actors[0], 'request_skill', { payload: { targetIds: ids.slice(5) } });
    act(actors[1], 'request_skill', { payload: { targetId: ids[7] } });
  }
  for (const skill of engine.getPrivateRoom(roomId).current.skills.filter(skill => skill.status === 'pending')) {
    if (openingAnimal) await publicAction(judge, 'resolve_skill', { requestId: skill.id, approved: true });
    else act(judge, 'resolve_skill', { requestId: skill.id, approved: true });
  }
  room = engine.getPrivateRoom(roomId);
  if (pangolin) for (const request of room.current.skills) for (const playerId of request.collaboration?.playerIds ?? [])
    act(actors[ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: request.id });
  if (battleAnimals || pangolin || tavernAnimal || openingAnimal) {
    engine.getPrivateRoom(roomId).settings.godWorkflowVersion = 1;
    const startPayload = pangolin || tavernAnimal || openingAnimal
      ? { skipPregamePlayerIds: pregamePreparation(engine.getPrivateRoom(roomId)).waitingIds } : {};
    if (openingAnimal) await publicAction(judge, 'start_game', startPayload);
    else act(judge, 'start_game', startPayload);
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
      return { seq, gameRound, phase: 'combat', visibility: 'public',
        subjectPlayerId: source.i + 1, observedAt: '2026-11-01T12:00:00Z', ...input,
        evidence: { eventId: `${source.captureId}:${seq}`, source: 'anonymous-semantic-fixture', line: seq, ...input.evidence } };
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
  if (tavernAnimal || openingAnimal === 'fox') {
    for (const source of sources) await send(source, [
      { kind: 'round_changed', gameRound: 5, phase: 'recruit', payload: { round: 5 } },
      { kind: 'player_snapshot', gameRound: 5, phase: 'recruit', payload: { boundary: 'round_start', players } },
      { kind: 'combat_start_protection', gameRound: 5, phase: 'combat', payload: { trigger: 'combat_setup_complete',
        quality: 'complete', localPlayerId: source.i + 1, players: players.map(player => ({ ...player,
          damageCap: 15, immune: false, iceBlock: false })) } },
    ]);
    await runtime.website.drainIngestRoomEvents();
    const tavernAction = publicAction;
    await tavernAction(actors[0], 'request_skill', { payload: { gameRound: 5, effectiveRound: 6 } });
    const declaration = engine.getPrivateRoom(roomId).current.skills.find(skill => skill.playerId === ids[0]
      && skill.roleId === (openingAnimal ? openingRole : tavernAnimal === 'cat' ? 8 : 9));
    assert.ok(declaration, 'the actual animal owner must create the timed declaration');
    if (declaration.status === 'pending') await tavernAction(judge, openingAnimal === 'fox' ? 'resolve_skill' : 'acknowledge_skill',
      { requestId: declaration.id, ...(openingAnimal === 'fox' ? { approved: true } : {}) });
    for (const playerId of engine.getPrivateRoom(roomId).current.skills.find(skill => skill.id === declaration.id).collaboration?.playerIds ?? [])
      await tavernAction(actors[ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: declaration.id });
  }
  return { get runtime() { return runtime; }, get engine() { return engine; }, get db() { return db; },
    websiteOrigin, ingestOrigin, directory, actors, roomId,
    readSnapshot: async snapshotId => {
      const response = await fetch(`${ingestOrigin}/internal/v2/rule-snapshots/${encodeURIComponent(snapshotId)}`,
        { headers: { authorization: `Bearer ${internalToken}` } });
      assert.equal(response.status, 200); return response.json();
    },
    restart: async () => { await runtime.stop(); runtime = await start(); engine = runtime.website.tournamentEngine; },
    ids, sources, send, request: (source, body) => request(ingestOrigin,
    `/ingest/v2/captures/${source.captureId}/frames`, body, source.token),
    room: () => engine.getPrivateRoom(roomId), act, judge };
}
