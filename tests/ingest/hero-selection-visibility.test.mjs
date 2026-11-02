import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { projectIngestCompanion } from '../../lib/visibility.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const viewer = { playerId: 'p1' };
const preview = (playerId = 'p1', status = 'selected', selected = [{ cardId: 'BG35_HERO_001' }], category = 'hero_selection') => ({
  players: [{ playerId, status, selected, category, candidates: [{ cardId: 'BG35_HERO_001' }] }] });
const formal = () => ({ enabled: true, gameUuid: 'current-game', rosterStatus: { gameRound: 0, players: [
  { playerId: 'p1', health: 30, armor: 5 },
  { playerId: 'p2', heroCardId: 'BG20_HERO_201', heroName: '沃金', health: 17, armor: 6,
    heroPowers: [{ cardId: 'BG20_HERO_201p' }], tavernTier: 1, lesserTrinketDbId: 112397 }
] }, battles: { own: { playerId: 'p1', gameRound: 1 }, other: { playerId: 'p2', gameRound: 1 } } });
const project = (data, selectionPreviews, phase = 'playing', person = viewer) => projectIngestCompanion(data, person, { phase, selectionPreviews });

test('only a confirmed own hero unlocks other players; candidate and other choices stay private', () => {
  const data = formal(), before = structuredClone(data);
  for (const selections of [undefined, preview('p1', 'offered', []), preview('p2'), preview('p1', 'selected', []),
    preview('p1', 'selected', [{ cardId: 'TB_BaconShop_HERO_PH' }]),
    preview('p1', 'selected', [{ cardId: 'BG35_HERO_001' }], 'hero_power')]) {
    const result = project(data, selections);
    assert.equal(result.heroSelectionPending, true);
    assert.deepEqual(result.rosterStatus.players[0], data.rosterStatus.players[0]);
    assert.deepEqual(result.rosterStatus.players[1], { playerId: 'p2' });
    assert.deepEqual(Object.keys(result.battles), ['own']);
    assert.ok((result.selectionPreviews?.players ?? []).every(row => row.playerId === 'p1'));
  }
  const selections = { players: [...preview().players, ...preview('p2').players] };
  const result = project(data, selections);
  assert.equal(result.heroSelectionPending, false);
  assert.deepEqual(result.rosterStatus.players, data.rosterStatus.players);
  assert.deepEqual(result.selectionPreviews.players.map(row => row.playerId), ['p1']);
  assert.deepEqual(data, before, 'projection never redacts the stored source');
  data.rosterStatus.players[0].heroCardId = 'BG35_HERO_001';
  assert.equal(project(data).heroSelectionPending, false, 'accepted roster hero is durable selection proof');
  for (const cardId of ['TB_BaconShop_HERO_PH', 'TB_BaconShop_HERO_KelThuzad']) {
    data.rosterStatus.players[0].heroCardId = cardId;
    assert.equal(project(data).heroSelectionPending, true, 'placeholder and spectator portraits cannot unlock choices');
  }
});

test('judge and completed-round views retain public facts, and pending heroes hide again in a new game', () => {
  const data = formal(); data.selectionPreviews = { players: [...preview().players, ...preview('p2').players] };
  const judge = project(data, undefined, 'playing', { isJudge: true });
  assert.deepEqual(judge.rosterStatus.players, data.rosterStatus.players);
  assert.equal(judge.selectionPreviews.players.length, 2);
  for (const phase of ['postgame', 'settlement', 'finished', undefined]) {
    const result = project(data, undefined, phase);
    assert.deepEqual(result.rosterStatus.players, data.rosterStatus.players);
    assert.equal(result.selectionPreviews.players.length, 1);
  }
  const next = formal();
  assert.equal(project(next, undefined, 'pregame').heroSelectionPending, true);
  assert.deepEqual(project(next, undefined, 'pregame').rosterStatus.players[1], { playerId: 'p2' });
});

test('all four demo perspectives use the own-pick boundary with isolated staged game data', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    let now = 100000;
    const demos = new DemoRooms({ formalCompanionDemo: true, now: () => now, random: max => Math.max(0, max - 1) });
    try {
      const created = demos.create({ accountId: 'hero-visibility-demo' }), entry = demos.rooms.get(created.room.id);
      demos.action(entry.roomId, entry.session.token, { type: 'demo_mode', mode }, 'hero-visibility-demo');
      for (let count = 0; count < 8; count++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const room = entry.engine.getPrivateRoom(entry.roomId), owner = room.players[0].id;
      entry.viewerPlayerId = owner; entry.openingPlayerId = owner;
      if (mode === 'test') entry.observer.view = owner;
      room.phase = 'pregame'; room.current.picks = Object.fromEntries(room.players.map(player => [player.id, 5]));
      room.god.automatic = true;
      entry.engine.action(room.id, entry.session.token, { type: 'start_game', revision: room.revision });
      const before = structuredClone(entry.engine.serialize()), isJudge = ['judge', 'auto'].includes(mode);
      const waiting = demos.snapshot(entry).formalCompanion;
      assert.deepEqual(waiting.rosterStatus.players, [], `${mode} has no preselection public hero/health`);
      if (!isJudge) assert.equal(waiting.heroSelectionPending, true);
      now += 3600;
      const selection = demos.snapshot(entry).formalCompanion;
      assert.ok(selection.selectionPreviews.players.some(row => row.category === 'hero_selection' && row.status === 'selected'));
      if (!isJudge) {
        assert.equal(selection.heroSelectionPending, false, `${mode} own confirmed pick unlocks public heroes`);
        assert.ok(selection.selectionPreviews.players.every(row => row.playerId === owner));
      } else assert.equal(new Set(selection.selectionPreviews.players.map(row => row.playerId)).size, 8);
      now += 11000;
      const playing = demos.snapshot(entry).formalCompanion;
      assert.equal(playing.rosterStatus.players.length, 8);
      assert.ok(playing.rosterStatus.players.every(row => row.heroCardId && Number.isInteger(row.health) && Number.isInteger(row.armor)));
      assert.deepEqual(entry.engine.serialize(), before, `${mode} projections do not mutate the simulated game`);
    } finally { demos.close(); }
  }
});

test('game display-name confirmation evidence is visible only to the owning website seat', () => {
  const data = formal();
  data.gameNames = { p1: { gameName: 'OwnGame#1001', evidenceFactId: 'private-confirm-own' },
    p2: { gameName: 'OtherGame#1002', evidenceFactId: 'private-confirm-other' } };
  const own = project(data);
  assert.equal(own.gameNames.p1.evidenceFactId, 'private-confirm-own');
  assert.deepEqual(own.gameNames.p2, { gameName: 'OtherGame#1002' });
  for (const viewer of [{}, { isJudge: true }, { playerId: 'unknown-seat' }])
    assert.doesNotMatch(JSON.stringify(project(data, undefined, 'playing', viewer).gameNames), /private-confirm/);
});

test('HTTP and player SSE enforce the same own-selection boundary for heartbeat choices', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'hero-selection-visibility-'));
  const internalToken = 'isolated-hero-visibility-token';
  const server = await createServer({ authEnabled: false, mengConfig: null, dataFile: join(directory, 'rooms.json'),
    sqliteFile: join(directory, 'website.sqlite'), ingestOrigin: 'http://127.0.0.1:1', platformInternalToken: internalToken,
    ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0, ssePublishIntervalMs: 0 });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`, controller = new AbortController();
  t.after(async () => {
    controller.abort(); server.closeAllConnections(); await new Promise(done => server.close(done));
    await rm(directory, { recursive: true, force: true });
  });
  const account = (await server.accounts.register({ name: 'HeroOwner#1001', password: 'Isolated!Hero123',
    inviteCode: server.accounts.bootstrapInvite().code })).account;
  const engine = server.tournamentEngine, judge = engine.createSession({ name: 'Hero Judge', role: 'judge' });
  const created = engine.createRoom(judge.token, { title: 'Hero privacy' });
  const sessions = ['HeroOwner#1001', 'OtherHero#1002'].map(name => engine.createSession({ name, role: 'player' }));
  for (const [index, session] of sessions.entries()) engine.action(created.id, session.token,
    { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(created.id).revision });
  const room = engine.getPrivateRoom(created.id); room.phase = 'playing'; room.players[0].accountId = account.id;
  const [own, other] = room.players.map(person => person.id), data = formal();
  data.rosterStatus.players[0].playerId = own; data.rosterStatus.players[1].playerId = other;
  data.battles = {}; room.formalCompanion = data; room.current.formalCompanion = structuredClone(data);
  const readRoom = async token => (await (await fetch(`${origin}/api/rooms/${room.id}?token=${token}`)).json()).room;
  const hidden = projected => {
    for (const value of [projected.formalCompanion, projected.current.formalCompanion]) {
      assert.equal(value.heroSelectionPending, true);
      assert.deepEqual(value.rosterStatus.players.find(person => person.playerId === other), { playerId: other });
    }
  };
  hidden(await readRoom(sessions[0].token));
  assert.equal((await readRoom(judge.token)).formalCompanion.rosterStatus.players[1].heroCardId, 'BG20_HERO_201');
  const response = await fetch(`${origin}/api/rooms/${room.id}/events?token=${sessions[0].token}`, { signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  async function nextRoom() {
    while (!buffered.includes('\n\n')) {
      const chunk = await reader.read(); assert.equal(chunk.done, false); buffered += decoder.decode(chunk.value, { stream: true });
    }
    const boundary = buffered.indexOf('\n\n'), message = buffered.slice(0, boundary); buffered = buffered.slice(boundary + 2);
    return JSON.parse(message.split('\n').find(line => line.startsWith('data: ')).slice(6)).room;
  }
  hidden(await nextRoom());
  const offer = { kind: 'selection_snapshot', eventId: 'hero-offer', sequence: 1, sessionId: 'hero-game', gameRound: 0,
    phase: 'hero_selection', observedAt: new Date().toISOString(), data: { category: 'hero_selection', playerId: 1,
      choiceId: 1, candidates: [{ cardId: 'BG35_HERO_001' }, { cardId: 'BG20_HERO_201' }], selected: [] } };
  async function heartbeat(events) {
    const result = await fetch(`${origin}/internal/ingest/v2/resolve-capture`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${internalToken}` },
      body: JSON.stringify({ deviceAccount: account.id, deviceId: 'hero-device',
        selections: { schema: 1, revision: `hero-${events.length}`, events } }) });
    assert.equal(result.status, 200); assert.equal((await result.json()).webState.playerId, own);
  }
  await heartbeat([offer]); hidden(await nextRoom()); hidden(await readRoom(sessions[0].token));
  const picked = { ...offer, kind: 'selection_picked', eventId: 'hero-picked', sequence: 2,
    data: { ...offer.data, selected: [{ cardId: 'BG35_HERO_001' }] } };
  await heartbeat([offer, picked]);
  for (const result of [await nextRoom(), await readRoom(sessions[0].token)]) {
    for (const value of [result.formalCompanion, result.current.formalCompanion]) {
      assert.equal(value.heroSelectionPending, false);
      assert.deepEqual(value.rosterStatus.players[1], data.rosterStatus.players[1]);
      assert.ok(value.selectionPreviews.players.every(person => person.playerId === own));
    }
    assert.equal(result.formalCompanion.connections[0].connected, true, 'fresh presence is preserved during source reprojection');
  }
  room.roundNumber++; room.current.formalCompanion = structuredClone(data);
  hidden(await readRoom(sessions[0].token));
});
