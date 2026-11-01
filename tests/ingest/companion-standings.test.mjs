import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

test('authenticated companion status includes settlement scores, god and later totals without double counting', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'companion-standings-'));
  const internalToken = 'isolated-companion-standings-token';
  const website = await createServer({ authEnabled: false, mengConfig: null,
    dataFile: join(directory, 'rooms.json'), sqliteFile: join(directory, 'website.sqlite'),
    ingestOrigin: 'http://127.0.0.1:1', platformInternalToken: internalToken,
    ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0 });
  website.listen(0, '127.0.0.1'); await once(website, 'listening');
  const websiteOrigin = `http://127.0.0.1:${website.address().port}`;
  const ingest = await startIngest({ config: { ...loadIngestConfig({
    ZOO_INGEST_INTERNAL_TOKEN: internalToken, ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite'),
    ZOO_INGEST_WEBSITE_URL: websiteOrigin }), host: '127.0.0.1', port: 0 } });
  t.after(async () => {
    website.closeAllConnections(); await new Promise(done => website.close(done));
    await ingest.close(); await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${ingest.server.address().port}`;
  async function post(path, body, token) {
    const response = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert.ok(response.ok, `${path}: ${response.status}`);
    return response.json();
  }
  const owner = (await website.accounts.register({ name: 'Standing#1001', password: 'Isolated!Standings123',
    inviteCode: website.accounts.bootstrapInvite().code })).account;
  const engine = website.tournamentEngine;
  const judge = engine.createSession({ name: 'Standings Judge', role: 'judge' });
  const roomId = engine.createRoom(judge.token, { title: 'Companion settlement standings' }).id;
  const sessions = Array.from({ length: 8 }, (_, index) => engine.createSession({
    name: index === 0 ? owner.name : `Standing#${1001 + index}`, role: 'player' }));
  for (const [index, session] of sessions.entries()) engine.action(roomId, session.token,
    { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(roomId).revision });
  const room = engine.getPrivateRoom(roomId), ids = room.players.map(player => player.id), godId = room.god.id;
  room.players[0].accountId = owner.id;
  room.current.rankings = [...ids]; room.current.god.boundPlayerId = ids[6];
  room.phase = 'playing';
  const pair = await post('/ingest/v2/pairings', {});
  await post('/internal/v2/pairings/confirm', { code: pair.code, accountId: owner.id }, internalToken);
  const { sessionToken } = await post('/ingest/v2/sessions', { deviceToken: pair.deviceToken });
  const status = () => post('/ingest/v2/status', {}, sessionToken);
  const read = async () => {
    const response = await status();
    assert.equal(Object.hasOwn(response.context, 'standings'), false, 'private display stays outside capture context');
    assert.equal(response.companionContext.playerId, ids[0]);
    return response.companionContext;
  };
  const before = await read();
  assert.ok(before.standings.every(row => row.total === 0 && !Object.hasOwn(row, 'roundScore')));

  room.phase = 'settlement';
  const untouched = JSON.stringify({ totals: room.totals, rounds: room.rounds, current: room.current });
  const first = await read();
  assert.equal(first.standingsProvisional, true);
  assert.deepEqual(first.standings.map(row => [row.playerId, row.rank, row.total, row.roundScore]), [
    [ids[0], 1, 9, 9], [ids[1], 2, 7, 7], [ids[2], 3, 6, 6], [ids[3], 4, 5, 5],
    [ids[4], 5, 4, 4], [ids[5], 6, 3, 3], [ids[6], 7, 2, 2], [godId, 7, 2, 2], [ids[7], 9, 1, 1],
  ]);
  assert.equal(JSON.stringify({ totals: room.totals, rounds: room.rounds, current: room.current }), untouched,
    'reading preview does not write scores or recalculate private skill inputs');

  room.current.skillResults = [{ playerId: ids[1], skillScore: 3, trace: [{ label: 'private-score-input' }] }];
  room.current.adjustments[ids[0]] = -1.5;
  const changed = await read();
  assert.deepEqual(changed.standings.slice(0, 2).map(row => [row.playerId, row.total, row.roundScore]),
    [[ids[1], 10, 10], [ids[0], 7.5, 7.5]]);
  assert.equal(JSON.stringify(changed).includes('private-score-input'), false);
  room.current.formalExecutionPenalties = [{ playerId: ids[6], active: true,
    requirement: 'maximum_six_minions', delta: -3, sourceRequestIds: ['isolated-request'] }];
  const penalized = await read();
  assert.deepEqual(penalized.standings.slice(-2).map(row => [row.playerId, row.rank, row.total, row.roundScore]),
    [[ids[6], 8, -1, -1], [godId, 8, -1, -1]], 'the bound player and God include the engine violation penalty');
  room.current.formalExecutionPenalties = [];

  const results = engine.results(room), godResult = engine.godResult(room, results);
  room.rounds.push({ number: 1, results, godResult });
  for (const row of [...results, godResult]) room.totals[row.playerId] = row.finalScore;
  const confirmed = await read();
  assert.equal(confirmed.standingsProvisional, false);
  assert.deepEqual(confirmed.standings, changed.standings, 'archived current round is never added twice');

  room.roundNumber = 2; room.phase = 'playing';
  room.current.skillResults = []; room.current.adjustments = {};
  room.current.rankings = Array(8).fill(null); room.current.god.boundPlayerId = ids[0];
  const next = await read();
  assert.deepEqual(next.standings.map(row => [row.playerId, row.total]), changed.standings.map(row => [row.playerId, row.total]));
  assert.ok(next.standings.every(row => !Object.hasOwn(row, 'roundScore')));
  room.current.rankings = [...ids].reverse(); room.phase = 'settlement';
  room.current.skillResults = [{ playerId: ids[7], skillScore: 2 }];
  room.current.adjustments[ids[0]] = 0.5;
  const second = await read();
  assert.equal(second.standingsProvisional, true);
  assert.deepEqual(second.standings.slice(0, 2).map(row => [row.playerId, row.total, row.roundScore]),
    [[ids[7], 12, 11], [ids[1], 12, 2]], 'equal totals use the highest single-game score');
  assert.deepEqual(second.standings.find(row => row.playerId === ids[0]),
    { playerId: ids[0], name: owner.name, rank: 3, total: 9, roundScore: 1.5 });
  assert.deepEqual(second.standings.find(row => row.playerId === godId),
    { playerId: godId, name: room.god.name, rank: 9, total: 3.5, roundScore: 1.5 });
});
