import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const encoded = values => values.map(value => encodeURIComponent(String(value))).join('/');

test('sealed ingest room events commit with their cursor and publish through the formal SSE route', async t => {
  const work = process.platform === 'win32' ? workPath('tests') : process.env.TMPDIR || '/tmp';
  await mkdir(work, { recursive: true });
  const directory = await mkdtemp(join(work, 'website-ingest-events-'));
  const token = 'website-ingest-events-token';
  let events = [], requestedCursors = [];
  const ingest = createHttpServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    assert.equal(url.pathname, '/internal/v2/events');
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    const cursor = Number(url.searchParams.get('cursor'));
    requestedCursors.push(cursor);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(events.filter(event => event.cursor > cursor)));
  });
  ingest.listen(0, '127.0.0.1'); await once(ingest, 'listening');
  const sqliteFile = join(directory, 'rooms.sqlite');
  const server = await createServer({ authEnabled: false, mengConfig: null,
    dataFile: join(directory, 'rooms.json'), sqliteFile, platformInternalToken: token,
    ingestOrigin: `http://127.0.0.1:${ingest.address().port}`, ingestRoomEventPollMs: 0,
    ssePublishIntervalMs: 0 });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const controller = new AbortController();
  t.after(async () => {
    controller.abort(); server.closeAllConnections(); await new Promise(done => server.close(done));
    ingest.closeAllConnections(); await new Promise(done => ingest.close(done));
    await rm(directory, { recursive: true, force: true });
  });

  const engine = server.tournamentEngine;
  const judge = engine.createSession({ name: 'Ingest Judge', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Ingest SSE' });
  for (let seat = 1; seat <= 8; seat++) {
    const player = engine.createSession({ name: `Player${seat}#${1000 + seat}`, role: 'player' });
    engine.action(room.id, player.token, { type: 'join', seat, revision: engine.getPrivateRoom(room.id).revision });
  }
  engine.getPrivateRoom(room.id).phase = 'playing';
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/rooms/${room.id}/events?token=${judge.token}`,
    { signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  async function nextRoom() {
    while (!buffered.includes('\n\n')) {
      const chunk = await reader.read(); assert.equal(chunk.done, false);
      buffered += decoder.decode(chunk.value, { stream: true });
    }
    const boundary = buffered.indexOf('\n\n'), message = buffered.slice(0, boundary);
    buffered = buffered.slice(boundary + 2);
    return JSON.parse(message.split('\n').find(line => line.startsWith('data: ')).slice(6)).room;
  }
  const initial = await nextRoom();
  const current = engine.getPrivateRoom(room.id), gameUuid = 'game-sse-1', round = current.roundNumber;
  const base = { roomId: room.id, contextRevision: current.revision, sealId: 'seal-1' };
  events = [
    { ...base, cursor: 1, roomRev: 1, eventId: 'event-health',
      key: encoded([room.id, round, gameUuid, 3, 'player.health_observed', current.players[0].id]), value: 17, evidence: [] },
    { ...base, cursor: 2, roomRev: 2, eventId: 'event-placement',
      key: encoded([room.id, round, gameUuid, 'game', 'placement.final', current.players[0].id]), value: 2, evidence: [] },
    { ...base, cursor: 3, roomRev: 3, eventId: 'event-elimination',
      key: encoded([room.id, round, gameUuid, 'game', 'elimination.round', current.players[0].id]), value: 9, evidence: [] },
  ];
  const playerId = current.players[0].id;

  assert.deepEqual(await server.drainIngestRoomEvents(), { cursor: 3, processed: 3 });
  const update = await nextRoom();
  assert.ok(update.revision > initial.revision);
  assert.equal(update.formalCompanion.ingest, undefined, 'browser SSE excludes the internal cursor and event provenance');
  assert.equal(engine.getPrivateRoom(room.id).formalCompanion.ingest.cursor, 3);
  assert.deepEqual(update.formalCompanion.rosterStatus.players.find(player => player.playerId === playerId),
    { playerId, gameRank: 2, eliminated: true, health: 17, eliminationRound: 9 });
  assert.equal(engine.getPrivateRoom(room.id).current.rankings[1], playerId);
  assert.equal(engine.getPrivateRoom(room.id).current.eliminationRounds[playerId], 9);
  assert.deepEqual(requestedCursors, [0, 3]);

  const db = new DatabaseSync(sqliteFile, { readOnly: true });
  assert.equal(db.prepare('SELECT cursor FROM ingest_room_event_consumers WHERE name=?')
    .get('website-room-projection-v1').cursor, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count, 3);
  db.close();
  assert.deepEqual(await server.drainIngestRoomEvents(), { cursor: 3, processed: 0 });
  assert.equal(requestedCursors.at(-1), 3);

  const revisionBeforeReplay = engine.getPrivateRoom(room.id).revision;
  events.push({ ...events[0], cursor: 4 });
  assert.deepEqual(await server.drainIngestRoomEvents(), { cursor: 4, processed: 1 });
  assert.equal(engine.getPrivateRoom(room.id).revision, revisionBeforeReplay);
  const replayDb = new DatabaseSync(sqliteFile, { readOnly: true });
  assert.equal(replayDb.prepare('SELECT cursor FROM ingest_room_event_consumers WHERE name=?')
    .get('website-room-projection-v1').cursor, 4);
  assert.equal(replayDb.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count, 3);
  replayDb.close();

  const observedAt = '2026-10-28T01:04:00Z', endedAt = '2026-10-28T01:10:00Z';
  events.push({ ...base, cursor: 5, roomRev: 4, eventId: 'confirmed-hero',
    key: encoded([room.id, round, gameUuid, 4, 'player.hero', playerId]),
    value: 'BG31_HERO_005_SKIN_A', evidence: [{ observedAt }] });
  assert.deepEqual(await server.drainIngestRoomEvents(), { cursor: 5, processed: 1 });
  const playing = await nextRoom();
  assert.equal(playing.formalCompanion.rosterStatus.players.find(player => player.playerId === playerId).heroCardId,
    'BG31_HERO_005_SKIN_A');
  assert.deepEqual(playing.formalCompanion.liveStage, { stage: 'in_game', gameRound: 4, since: observedAt });
  events.push({ ...base, cursor: 6, roomRev: 5, eventId: 'local-game-ended',
    key: encoded([room.id, round, gameUuid, 'game', 'game.ended', playerId]),
    value: { ended: true }, evidence: [{ observedAt: endedAt }] },
  { ...base, cursor: 7, roomRev: 6, eventId: 'local-final-outcome',
    key: encoded([room.id, round, gameUuid, 'game', 'player.ended', playerId, 'final_placement']),
    value: { ended: true, placement: 2 }, evidence: [{ observedAt: endedAt }] });
  const rankings = [...engine.getPrivateRoom(room.id).current.rankings];
  assert.deepEqual(await server.drainIngestRoomEvents(), { cursor: 7, processed: 2 });
  const ended = await nextRoom();
  assert.deepEqual(ended.formalCompanion.gameOver, { at: endedAt, localPlayerId: playerId, placement: 2 });
  assert.deepEqual(ended.formalCompanion.liveStage, { stage: 'game_over', since: endedAt });
  assert.equal(ended.formalCompanion.rosterStatus.gameRound, 4);
  assert.deepEqual(engine.getPrivateRoom(room.id).current.rankings, rankings, 'preview facts do not apply ranking actions');
  assert.equal(ended.phase, 'playing');
  const read = await fetch(`http://127.0.0.1:${server.address().port}/api/rooms/${room.id}?token=${judge.token}`);
  assert.equal(read.status, 200);
  const snapshot = (await read.json()).room;
  assert.deepEqual(snapshot.formalCompanion.gameOver, ended.formalCompanion.gameOver);
  assert.deepEqual(snapshot.formalCompanion.liveStage, ended.formalCompanion.liveStage);
});

test('invalid private facts and SQLite commit failures change neither room, cursor, applications, nor SSE', async t => {
  const work = process.platform === 'win32' ? workPath('tests') : process.env.TMPDIR || '/tmp';
  await mkdir(work, { recursive: true });
  const directory = await mkdtemp(join(work, 'website-ingest-rollback-'));
  const token = 'website-ingest-rollback-token'; let events = [], db;
  const ingest = createHttpServer((request, response) => {
    const cursor = Number(new URL(request.url, 'http://localhost').searchParams.get('cursor'));
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(events.filter(event => event.cursor > cursor)));
  });
  ingest.listen(0, '127.0.0.1'); await once(ingest, 'listening');
  const sqliteFile = join(directory, 'rooms.sqlite');
  const server = await createServer({ authEnabled: false, mengConfig: null,
    dataFile: join(directory, 'rooms.json'), sqliteFile, platformInternalToken: token,
    ingestOrigin: `http://127.0.0.1:${ingest.address().port}`, ingestRoomEventPollMs: 0,
    ssePublishIntervalMs: 0, extension: context => { db = context.db; } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const controller = new AbortController();
  t.after(async () => {
    controller.abort(); server.closeAllConnections(); await new Promise(done => server.close(done));
    ingest.closeAllConnections(); await new Promise(done => ingest.close(done));
    await rm(directory, { recursive: true, force: true });
  });
  const engine = server.tournamentEngine;
  const judge = engine.createSession({ name: 'Rollback Judge', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Rollback room' });
  const player = engine.createSession({ name: 'Rollback Player#1000', role: 'player' });
  engine.action(room.id, player.token, { type: 'join', seat: 1, revision: engine.getPrivateRoom(room.id).revision });
  engine.getPrivateRoom(room.id).phase = 'playing';
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/rooms/${room.id}/events?token=${judge.token}`,
    { signal: controller.signal });
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  async function nextRoom() {
    while (!buffered.includes('\n\n')) {
      const chunk = await reader.read(); if (chunk.done) return null;
      buffered += decoder.decode(chunk.value, { stream: true });
    }
    const boundary = buffered.indexOf('\n\n'), message = buffered.slice(0, boundary);
    buffered = buffered.slice(boundary + 2);
    const data = message.split('\n').find(line => line.startsWith('data: '));
    return data ? JSON.parse(data.slice(6)).room : nextRoom();
  }
  const initial = await nextRoom(), before = structuredClone(engine.getPrivateRoom(room.id));
  const pendingSseUpdate = nextRoom();
  const noUpdate = () => Promise.race([pendingSseUpdate,
    new Promise(resolve => setTimeout(() => resolve(null), 150))]);
  const base = { roomId: room.id, contextRevision: before.revision, roomRev: 1, sealId: 'rollback-seal' };
  events = [{ ...base, cursor: 1, eventId: 'private-event',
    key: encoded([room.id, before.roundNumber, 'rollback-game', 1, 'animal.selection', before.players[0].id]),
    value: { secret: true }, evidence: [] }];
  await assert.rejects(server.drainIngestRoomEvents(), /invalid_ingest_room_event_key/);
  assert.deepEqual(engine.getPrivateRoom(room.id), before); assert.equal(await noUpdate(), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_consumers').get().count, 0);

  events = [{ ...base, cursor: 1, eventId: 'commit-failure',
    key: encoded([room.id, before.roundNumber, 'rollback-game', 1, 'player.health_observed', before.players[0].id]),
    value: 19, evidence: [] }];
  db.exec(`CREATE TRIGGER reject_ingest_application BEFORE INSERT ON ingest_room_event_applications
    BEGIN SELECT RAISE(ABORT, 'forced_ingest_commit_failure'); END`);
  await assert.rejects(server.drainIngestRoomEvents(), /forced_ingest_commit_failure/);
  assert.deepEqual(engine.getPrivateRoom(room.id), before); assert.equal(await noUpdate(), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_consumers').get().count, 0);
  assert.equal(initial.revision, before.revision);
});

test('a source-level isolation review passes the cursor without becoming a room fact', () => {
  const room = { id: 'room-s', roundNumber: 1, revision: 5, phase: 'playing',
    players: [{ id: 'p1', seat: 1, name: 'Seat#1001', membership: 'active' }] };
  const engine = { rooms: { [room.id]: room } };
  const base = { roomId: room.id, contextRevision: 5, roomRev: 1, sealId: 'source-seal', evidence: [] };
  applyIngestRoomEvents(engine, [
    { ...base, cursor: 1, eventId: 'source-review', key: 'review/source/capture-old',
      value: { reason: 'game_uuid_mismatch', sourceId: 'capture-old' } },
    { ...base, cursor: 2, eventId: 'health', key: encoded([room.id, 1, 'game-a', 2, 'player.health_observed', 'p1']), value: 21 }]);
  assert.equal(room.formalCompanion.rosterStatus.players.find(player => player.playerId === 'p1').health, 21);
  assert.equal(room.formalCompanion.reviews, undefined);
});
