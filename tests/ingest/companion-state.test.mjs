import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { readAnimalCatalogSeed } from '../../lib/animal-catalog.mjs';
import { createIngestCompanionPresence, projectIngestCompanionContext } from '../../lib/ingest-companion-state.mjs';
import { resolveIngestCapture } from '../../lib/ingest-authority.mjs';
import { createServer } from '../../server.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const account = { id: 'account-1', name: 'Player#1001' };
const seed = await readAnimalCatalogSeed(new URL('../../dist/js/roles.js', import.meta.url));
const catalog = { get: id => ({ version: seed.globals.ZOO_VERSION ?? '1013', animal: seed.roles.find(role => role.id === id) }) };
const fixture = () => ({ id: 'room-1', phase: 'playing', roundNumber: 4, revision: 9,
  players: [{ id: 'p1', seat: 1, name: account.name, accountId: account.id, membership: 'active' },
    { id: 'p2', seat: 2, name: 'Other#1002', accountId: 'account-2', membership: 'active' }],
  current: { rulesVersion: '1013', picks: { p1: 9, p2: 25 }, skills: [], rankings: [] } });

test('context keys match the existing frozen browser mapping and reject unavailable historical catalog text', async () => {
  const source = await readFile(new URL('../../dist/js/tournament/animal-identity.js', import.meta.url), 'utf8');
  const browser = {};
  runInNewContext(source.replace(/^import[^\n]+\n/, '').replaceAll('export ', '') + '\nglobalThis.keyForRole=animalKeyForRole;', browser);
  const room = fixture(), rooms = { [room.id]: room }, resolution = resolveIngestCapture({ rooms, account });
  for (const role of seed.roles) {
    room.current.picks.p1 = role.id;
    assert.equal(projectIngestCompanionContext({ rooms, account, resolution, catalog }).animalKey, browser.keyForRole(role.id, '1013'));
  }
  room.current.rulesVersion = '1012'; room.current.picks.p1 = 9;
  assert.equal(browser.keyForRole(9, '1012'), 'rabbit');
  const historical = projectIngestCompanionContext({ rooms, account, resolution, catalog });
  assert.equal(historical.animalKey, null); assert.equal(historical.skillDescription, null);
});

test('private context uses the authenticated owner and current versioned animal without public leakage', () => {
  const room = fixture(), rooms = { [room.id]: room };
  const resolution = resolveIngestCapture({ rooms, account, capture: { context: { animalKey: 'lion', playerId: 'p2' } } });
  const context = projectIngestCompanionContext({ rooms, account, resolution, catalog });
  assert.equal(context.accountId, account.id); assert.equal(context.playerId, 'p1');
  assert.equal(context.animalKey, 'rabbit'); assert.equal(context.animalName, '兔子');
  assert.equal(context.roundNumber, 4); assert.match(context.skillDescription, /升级酒馆/);
  assert.equal(Object.hasOwn(resolution.context, 'animalKey'), false);
  assert.equal(JSON.stringify(context).includes('flamingo'), false);
  assert.equal(projectIngestCompanionContext({ rooms, account: { id: 'wrong', name: account.name }, resolution, catalog }), null);
  const ambiguousRooms = { ...rooms, second: { ...room, id: 'second' } };
  const ambiguous = resolveIngestCapture({ rooms: ambiguousRooms, account });
  assert.equal(ambiguous.webState.state, 'ambiguous_room');
  assert.equal(projectIngestCompanionContext({ rooms: ambiguousRooms, account, resolution: ambiguous, catalog }), null);
  room.current.rulesVersion = 'future-unmapped';
  assert.equal(projectIngestCompanionContext({ rooms, account, resolution, catalog }).animalKey, null);
  room.current.rulesVersion = '1013'; room.phase = 'postgame';
  const ended = projectIngestCompanionContext({ rooms, account, resolution, catalog });
  assert.equal(ended.animalKey, null); assert.equal(ended.skillDescription, null);
  room.phase = 'finished';
  assert.equal(projectIngestCompanionContext({ rooms, account, resolution, catalog }), null);
});

test('an approved parrot copy displays the copied ability while retaining the assigned animal', () => {
  const room = fixture(), rooms = { [room.id]: room }, resolution = resolveIngestCapture({ rooms, account });
  room.current.picks.p1 = 7; room.current.picks.p2 = 9;
  const copy = { id: 'approved-copy-id', playerId: 'p1', roleId: 7, kind: 'copy', status: 'approved',
    payload: { targetId: 'p2', copiedRoleId: 25 } };
  room.current.skills = [copy];
  let context = projectIngestCompanionContext({ rooms, account, resolution, catalog });
  assert.equal(context.animalKey, 'parrot'); assert.equal(context.animalName, '鹦鹉');
  assert.equal(context.effectiveAnimalKey, 'flamingo'); assert.equal(context.skillName, '操纵');
  delete copy.payload.copiedRoleId;
  context = projectIngestCompanionContext({ rooms, account, resolution, catalog });
  assert.equal(context.effectiveAnimalKey, 'rabbit'); assert.equal(context.skillName, '必升');
  copy.status = 'pending';
  assert.equal(projectIngestCompanionContext({ rooms, account, resolution, catalog }).effectiveAnimalKey, 'parrot');
});

test('presence combines devices, expires at TTL and emits only online/offline/membership edges', () => {
  let time = 1000;
  const room = fixture(), rooms = { [room.id]: room };
  const presence = createIngestCompanionPresence({ rooms: () => rooms, now: () => time, ttlMs: 20 });
  const resolution = resolveIngestCapture({ rooms, account });
  const heartbeat = deviceId => presence.record({ deviceId, account, resolution });
  assert.deepEqual(heartbeat('a'), [room.id]); assert.deepEqual(heartbeat('a'), [room.id]);
  presence.acknowledge(room.id, presence.version(room.id)); assert.deepEqual(heartbeat('a'), []);
  assert.deepEqual(heartbeat('b'), []);
  time += 19; assert.deepEqual(presence.expire(), []);
  heartbeat('b'); time += 1; assert.deepEqual(presence.expire(), []);
  assert.equal(presence.connections(room.id)[0].connected, true);
  time += 19; assert.deepEqual(presence.expire(), [room.id]);
  assert.deepEqual(presence.connections(room.id), [{ playerId: 'p1', verified: true, connected: false }]);
  presence.acknowledge(room.id, presence.version(room.id));
  assert.deepEqual(presence.expire(), []); assert.deepEqual(heartbeat('a'), [room.id]);
  const second = { ...fixture(), id: 'room-2' }; rooms[second.id] = second;
  assert.deepEqual(presence.record({ deviceId: 'a', account,
    resolution: { webState: { state: 'in_room', roomId: second.id, playerId: 'p1' } } }), [room.id, second.id]);
  assert.equal(presence.connections(room.id)[0].connected, false);
  assert.equal(presence.connections(second.id)[0].connected, true);
  room.players[0].accountId = 'different-owner';
  assert.deepEqual(presence.connections(room.id), []);
});

test('a stale presence acknowledgement cannot clear a later concurrent edge', () => {
  let time = 1000;
  const room = fixture(), rooms = { [room.id]: room };
  const presence = createIngestCompanionPresence({ rooms: () => rooms, now: () => time, ttlMs: 20 });
  const heartbeat = () => presence.record({ deviceId: 'a', account, resolution: resolveIngestCapture({ rooms, account }) });
  heartbeat(); const onlineVersion = presence.version(room.id);
  time += 20; presence.expire(); const offlineVersion = presence.version(room.id);
  assert.notEqual(onlineVersion, offlineVersion);
  presence.acknowledge(room.id, onlineVersion); assert.equal(presence.version(room.id), offlineVersion);
  heartbeat(); const reconnectedVersion = presence.version(room.id);
  presence.acknowledge(room.id, offlineVersion); assert.equal(presence.version(room.id), reconnectedVersion);
  presence.acknowledge(room.id, reconnectedVersion); assert.deepEqual(heartbeat(), []);
});

test('real authenticated v2 status supplies own animal and publishes presence edges through website SSE', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'ingest-companion-state-'));
  const token = 'isolated-ingest-companion-context-token'; let time = Date.now(), websiteDb;
  const website = await createServer({ authEnabled: false, mengConfig: null,
    dataFile: join(directory, 'rooms.json'), sqliteFile: join(directory, 'website.sqlite'),
    ingestOrigin: 'http://127.0.0.1:1', platformInternalToken: token, ingestRoomEventPollMs: 0,
    ssePublishIntervalMs: 0, ingestCompanionNow: () => time, ingestCompanionPollMs: 0,
    extension: context => { websiteDb = context.db; } });
  website.listen(0, '127.0.0.1'); await once(website, 'listening');
  const origin = `http://127.0.0.1:${website.address().port}`;
  const ingest = await startIngest({ config: { ...loadIngestConfig({
    ZOO_INGEST_INTERNAL_TOKEN: token, ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite'),
    ZOO_INGEST_WEBSITE_URL: origin }), host: '127.0.0.1', port: 0 } });
  const ingestOrigin = `http://127.0.0.1:${ingest.server.address().port}`;
  const controller = new AbortController();
  t.after(async () => {
    controller.abort(); website.closeAllConnections(); await new Promise(done => website.close(done));
    await ingest.close(); await rm(directory, { recursive: true, force: true });
  });
  const invitation = website.accounts.bootstrapInvite();
  const owner = (await website.accounts.register({ name: account.name, password: 'Isolated!Companion123', inviteCode: invitation.code })).account;
  const other = (await website.accounts.register({ name: 'Other#1002', password: 'Isolated!Companion123',
    inviteCode: website.accounts.createInvite(owner.id, { tier: 'ordinary' }).code })).account;
  const engine = website.tournamentEngine;
  const judge = engine.createSession({ name: 'Companion Judge', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Companion context' });
  const sessions = [owner, other].map(person => engine.createSession({ name: person.name, role: 'player' }));
  for (const [index, session] of sessions.entries()) engine.action(room.id, session.token,
    { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(room.id).revision });
  let current = engine.getPrivateRoom(room.id); current.phase = 'playing';
  current.players[0].accountId = owner.id; current.players[1].accountId = other.id;
  current.current.picks = { [current.players[0].id]: 9, [current.players[1].id]: 25 };
  const stream = await fetch(`${origin}/api/rooms/${room.id}/events?token=${judge.token}`, { signal: controller.signal });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  async function nextRoom() {
    while (!buffered.includes('\n\n')) { const chunk = await reader.read(); assert.equal(chunk.done, false); buffered += decoder.decode(chunk.value, { stream: true }); }
    const boundary = buffered.indexOf('\n\n'), message = buffered.slice(0, boundary); buffered = buffered.slice(boundary + 2);
    return JSON.parse(message.split('\n').find(line => line.startsWith('data: ')).slice(6)).room;
  }
  const initial = await nextRoom();
  async function post(path, body, auth, target = ingestOrigin) {
    const response = await fetch(target + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  async function login(person) {
    const pair = await post('/ingest/v2/pairings', {});
    assert.equal((await post('/internal/v2/pairings/confirm', { code: pair.body.code, accountId: person.id }, token)).status, 200);
    return (await post('/ingest/v2/sessions', { deviceToken: pair.body.deviceToken })).body.sessionToken;
  }
  assert.equal((await post('/internal/ingest/v2/resolve-capture', { deviceAccount: owner.id, deviceId: 'spoof' }, null, origin)).status, 401);
  assert.equal(current.revision, initial.revision);
  const session = await login(owner);
  const pendingOnline = nextRoom();
  websiteDb.exec(`CREATE TRIGGER reject_companion_presence BEFORE INSERT ON rooms
    BEGIN SELECT RAISE(ABORT, 'forced_companion_commit_failure'); END`);
  assert.equal((await post('/ingest/v2/status', {}, session)).status, 503);
  current = engine.getPrivateRoom(room.id); assert.equal(current.revision, initial.revision);
  assert.equal(await Promise.race([pendingOnline, new Promise(done => setTimeout(() => done(null), 100))]), null);
  websiteDb.exec('DROP TRIGGER reject_companion_presence');
  const status = await post('/ingest/v2/status', {}, session);
  assert.equal(status.status, 200); assert.equal(status.body.companionContext.animalKey, 'rabbit');
  assert.equal(status.body.companionContext.accountId, owner.id);
  assert.equal(status.body.companionContext.playerId, current.players[0].id);
  assert.equal(Object.hasOwn(status.body.context, 'companionContext'), false);
  const online = await pendingOnline;
  assert.deepEqual(online.formalCompanion.connections, [{ playerId: current.players[0].id, verified: true, connected: true }]);
  assert.equal(JSON.stringify(online.formalCompanion).includes('animalKey'), false);
  assert.ok(online.revision > initial.revision);
  const capture = await post('/ingest/v2/captures', { captureId: 'companion-private-capture', gameUuid: 'isolated-game', context: {
    gameUuid: 'isolated-game', localRole: 'player', localPlayerId: 1 } }, session);
  assert.equal(capture.status, 201); assert.equal(capture.body.companionContext.animalKey, 'rabbit');
  const persisted = JSON.stringify({ room: ingest.store.getRoomContext(room.id), capture: ingest.store.getCapture('companion-private-capture'),
    events: ingest.store.readRoomEvents({ cursor: 0, limit: 100 }) });
  assert.equal(persisted.includes('animalKey'), false); assert.equal(persisted.includes('companionContext'), false);
  for (let i = 0; i < 3; i++) assert.equal((await post('/ingest/v2/status', {}, session)).status, 200);
  assert.equal(current.revision, online.revision);
  const otherStatus = await post('/ingest/v2/status', {}, await login(other));
  assert.equal(otherStatus.body.companionContext.animalKey, 'flamingo');
  const both = await nextRoom(); assert.equal(both.formalCompanion.connections.length, 2);
  // The lobby party roster rides the same authenticated heartbeat. Account ids
  // stay on the server; the judge stream carries the Duos rating.
  const party = { schema: 1, observedAt: '2026-10-27T00:00:00Z', source: 'hearthmirror_party', revision: 'party-rev-1', members: [
    { slot: 0, status: 'leader', readied: false, self: true, accountHi: '144115211015832391', accountLo: '987650001',
      name: 'Player', battleTag: account.name, duosRating: null },
    { slot: 1, status: 'joined', readied: false, self: false, accountHi: '144115211015832391', accountLo: '987650002',
      name: 'Stranger', battleTag: null, duosRating: 6236 }] };
  const partyStatus = await post('/ingest/v2/status', { party }, session);
  assert.equal(partyStatus.status, 200); assert.equal(partyStatus.body.partyRevision, 'party-rev-1');
  const withParty = await nextRoom();
  assert.deepEqual(withParty.formalCompanion.party.members.map(member => [member.status, member.name, member.fullTag, member.playerId, member.duosRating]),
    [['leader', account.name, true, current.players[0].id, null], ['joined', 'Stranger', false, null, 6236]]);
  assert.equal(JSON.stringify(withParty).includes('98765000'), false);
  // Unchanged rosters are omitted: the heartbeat keeps the roster and its echo.
  const omitted = await post('/ingest/v2/status', {}, session);
  assert.equal(omitted.status, 200); assert.equal(omitted.body.partyRevision, 'party-rev-1');
  assert.equal(current.revision, withParty.revision);
  const matchmaking = { stage: 'matching', revision: 'match-rev-1', observedAt: new Date(time).toISOString(), attemptId: 'isolated-attempt' };
  const matchingStatus = await post('/ingest/v2/status', { matchmaking }, session);
  assert.equal(matchingStatus.body.matchmakingRevision, 'match-rev-1');
  const matching = await nextRoom();
  assert.deepEqual(matching.formalCompanion.matchmaking, { stage: 'matching', roomId: room.id, roundNumber: current.roundNumber });
  assert.deepEqual(matching.formalCompanion.liveStage, { stage: 'matching', since: matchmaking.observedAt });
  const matchingOmitted = await post('/ingest/v2/status', {}, session);
  assert.equal(matchingOmitted.body.matchmakingRevision, 'match-rev-1'); assert.equal(current.revision, matching.revision);
  const selections = { schema: 1, revision: 'selection-rev-1', events: [{ kind: 'selection_snapshot',
    eventId: 'isolated-choice-1', sequence: 1, sessionId: 'isolated-session', gameRound: 0, phase: 'hero_selection',
    observedAt: new Date(time).toISOString(), data: { category: 'hero_selection', playerId: 1, choiceId: 1,
      candidates: [{ cardId: 'BG20_HERO_201' }, { cardId: 'BG35_HERO_001' }], selected: [] } }] };
  const selectionStatus = await post('/ingest/v2/status', { selections }, session);
  assert.equal(selectionStatus.status, 200); assert.equal(selectionStatus.body.selectionsRevision, 'selection-rev-1');
  const withSelections = await nextRoom();
  assert.equal(withSelections.formalCompanion.enabled, true);
  assert.equal(withSelections.formalCompanion.matchmaking, undefined);
  assert.deepEqual(withSelections.formalCompanion.liveStage, { stage: 'hero_selection', since: selections.events[0].observedAt });
  assert.deepEqual(withSelections.formalCompanion.selectionPreviews.players.map(p => p.playerId), [current.players[0].id]);
  const readRoom = async token => (await (await fetch(`${origin}/api/rooms/${room.id}?token=${token}`)).json()).room;
  const own = await readRoom(sessions[0].token), remote = await readRoom(sessions[1].token);
  assert.deepEqual(own.formalCompanion.selectionPreviews.players.map(p => p.playerId), [current.players[0].id]);
  assert.deepEqual(remote.formalCompanion.selectionPreviews.players, []);
  assert.deepEqual(remote.formalCompanion.liveStage, own.formalCompanion.liveStage);
  const unchanged = await post('/ingest/v2/status', {}, session);
  assert.equal(unchanged.body.selectionsRevision, 'selection-rev-1'); assert.equal(current.revision, withSelections.revision);
  time += 19_999; await website.expireIngestCompanionPresence(); assert.equal(current.revision, withSelections.revision);
  time += 1; await website.expireIngestCompanionPresence();
  const offline = await nextRoom(); assert.ok(offline.formalCompanion.connections.every(connection => !connection.connected));
  assert.equal(offline.formalCompanion.selectionPreviews, undefined);
  assert.equal(offline.formalCompanion.matchmaking, undefined);
  assert.equal(offline.formalCompanion.liveStage.stage, 'waiting_start');
  const disconnectedRevision = current.revision; await website.expireIngestCompanionPresence(); assert.equal(current.revision, disconnectedRevision);
  await post('/ingest/v2/status', {}, session); const reconnected = await nextRoom();
  assert.equal(reconnected.formalCompanion.connections.find(connection => connection.playerId === current.players[0].id).connected, true);
  current.phase = 'postgame';
  assert.equal((await post('/ingest/v2/status', {}, session)).body.companionContext.animalKey, null);
  current.phase = 'finished';
  const finished = await post('/ingest/v2/status', {}, session);
  assert.equal(finished.body.webState.state, 'paired_idle'); assert.equal(finished.body.companionContext, null);
  current.phase = 'playing';
  const second = engine.createRoom(judge.token, { title: 'Ambiguous room' });
  const secondRoom = engine.getPrivateRoom(second.id);
  secondRoom.players = [{ ...current.players[0], id: 'same-account-other-room' }];
  const ambiguousStatus = await post('/ingest/v2/status', {}, session);
  assert.equal(ambiguousStatus.status, 200); assert.equal(ambiguousStatus.body.webState.state, 'ambiguous_room');
  assert.equal(ambiguousStatus.body.companionContext, null); assert.equal(ambiguousStatus.body.context, undefined);
});
