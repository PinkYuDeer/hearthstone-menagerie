import test from 'node:test';
import { RULES_VERSION } from '../../lib/rules-version.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

function game(plannedRounds = 1) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '私密裁判#5201', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `私密选手${index + 1}#5201`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '统计测试的私密赛事名称', plannedRounds }).id;
  for (const [index, actor] of players.entries()) engine.action(id, actor.token, { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(id).revision });
  return { engine, judge, players, room: engine.getPrivateRoom(id) };
}

function archive(room, number, score, version) {
  return {
    number, ...(version == null ? {} : { rulesVersion: version }), confirmedAt: '2026-10-14T00:00:00Z',
    bans: { [room.players[0].id]: [24, 24], [room.players[1].id]: [24] },
    picks: { [room.players[0].id]: 24 },
    results: [{ playerId: room.players[0].id, roleId: 24, finalScore: score }],
  };
}

async function fixture(t, state) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-animal-stats-http-'));
  const dataFile = join(directory, 'rooms.json');
  if (state) await writeFile(dataFile, JSON.stringify(state));
  const server = await createServer({ authEnabled: false, dataFile, persistenceMode: 'legacy', mengConfig: null, presenceGraceMs: 3600000 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  return { server, dbPath: `${dataFile}.sqlite`, origin: `http://127.0.0.1:${server.address().port}` };
}

test('version statistics include settled disbanded archives once and prefer the live stored room over its duplicate archive', async t => {
  const g = game();
  g.room.phase = 'finished';
  g.room.roundNumber = 1;
  g.room.rounds = [archive(g.room, 1, 10, '1012')];
  const { origin, dbPath } = await fixture(t, g.engine.serialize());
  const db = new DatabaseSync(dbPath);
  try {
    const insert = db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)');
    const duplicate = structuredClone(g.room);
    duplicate.rounds[0].rulesVersion = '0930';
    insert.run(duplicate.id, JSON.stringify(duplicate));
    const disbanded = structuredClone(g.room);
    disbanded.id = 'archived-completed-match';
    disbanded.phase = 'disbanded';
    disbanded.rounds[0].rulesVersion = '1013';
    insert.run(disbanded.id, JSON.stringify(disbanded));
  } finally { db.close(); }
  const stats = await (await fetch(origin + '/api/animals/24/stats')).json();
  assert.deepEqual(stats.versions.map(row => [row.version, row.rounds]), [['1012', 1], ['1013', 1]]);
  assert.equal(stats.unversioned.rounds, 0);
});

test('animal statistics API aggregates confirmed real versions without exposing identities or tokens', async t => {
  const g = game();
  g.room.phase = 'finished';
  g.room.roundNumber = 3;
  g.room.rounds = [archive(g.room, 1, 10, '1012'), archive(g.room, 2, 2), { ...archive(g.room, 3, 999, '1013'), confirmedAt: null }];
  g.room.rounds[0].skillTrace = [{ requestId: 'rooster-score', sourceId: g.room.players[0].id, playerId: g.room.players[0].id, roleId: 24, delta: 2 }];
  g.room.rounds[0].results[0].rank = 4;
  // An unconfirmed third-round archive and live preview cannot qualify as a
  // finished-current legacy fallback when no finite current result exists.
  g.room.current = { ...g.room.current, results: [], skillResults: [] };
  const demo = structuredClone(g.room);
  demo.id = 'demo-room'; demo.demo = { mode: 'judge' };
  demo.rounds = [archive(demo, 1, 999, '1013')]; demo.roundNumber = 1;
  g.engine.rooms[demo.id] = demo;
  const { origin } = await fixture(t, g.engine.serialize());
  const response = await fetch(origin + '/api/animals/24/stats');
  assert.equal(response.status, 200);
  const stats = await response.json();
  assert.equal(stats.roleId, 24);
  assert.equal(stats.versions.length, 1);
  assert.equal(stats.versions[0].version, '1012');
  assert.equal(stats.versions[0].bans, 1);
  assert.equal(stats.versions[0].selections, 1);
  assert.equal(stats.versions[0].rounds, 1);
  assert.equal(stats.versions[0].banRounds, 1);
  assert.equal(stats.versions[0].banRate, 100);
  assert.equal(stats.versions[0].selectionRate, 100);
  assert.equal(stats.versions[0].placementSamples, 1);
  assert.equal(stats.versions[0].averagePlacement, 4);
  assert.equal(stats.versions[0].wins, 0);
  assert.equal(stats.versions[0].topFour, 1);
  assert.equal(stats.versions[0].topFourRate, 100);
  assert.deepEqual(stats.versions[0].placementDistribution, [0, 0, 0, 1, 0, 0, 0, 0]);
  assert.equal(stats.versions[0].totalScoreSamples, 1);
  assert.equal(stats.versions[0].averageFinalScore, 10);
  assert.equal(stats.versions[0].scoreSamples, 1);
  assert.equal(stats.versions[0].averageSelfDelta, 2, 'skill impact differs from the final standing score of 10');
  assert.equal(stats.versions[0].averageScore, 2);
  assert.equal(stats.versions[0].averageOpponentCount, 0);
  assert.equal(stats.unversioned.bans, 1);
  assert.equal(stats.unversioned.selections, 1);
  assert.equal(stats.unversioned.scoreSamples, 0);
  assert.equal(stats.unversioned.unknownScoreSamples, 1);
  assert.equal(stats.unversioned.averageSelfDelta, null);
  assert.equal(stats.unversioned.totalScoreSamples, 1);
  assert.equal(stats.unversioned.averageFinalScore, 2);
  assert.equal(stats.unversioned.placementSamples, 0);
  assert.equal(stats.unversioned.averagePlacement, null);
  const output = await (await fetch(origin + '/api/animals/24/stats')).text();
  for (const privateValue of [g.room.title, g.judge.name, g.judge.token, ...g.players.flatMap(player => [player.name, player.token]), 'sessionToken', 'judgeSessionToken']) {
    assert.equal(output.includes(privateValue), false, 'statistics must contain no room identities or credentials');
  }
});

test('animal statistics API rejects nonexistent IDs and unsupported mutation methods', async t => {
  const { origin } = await fixture(t);
  for (const id of [String(ANIMAL_ROLE_COUNT + 1), '0', 'abc', '-1', '24.5']) {
    const response = await fetch(`${origin}/api/animals/${id}/stats`);
    assert.equal(response.status, 404, id);
  }
  const response = await fetch(origin + '/api/animals/24/stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(response.status, 405);
  assert.equal((await fetch(origin + '/api/animals/24/stats')).status, 200);
});

test('animal detail page is served with the animal identifier in the URL', async t => {
  const { origin } = await fixture(t);
  const response = await fetch(origin + '/animal.html?id=24');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(await response.text(), /动物|animal/i);
});

function readyToConfirm(g) {
  const room = g.room;
  room.phase = 'settlement';
  room.current.rankings = room.players.map(player => player.id);
  room.current.picks = Object.fromEntries(room.players.map((player, index) => [player.id, [3, 4, 6, 7, 8, 9, 10, 14][index]]));
  room.current.eliminationRounds = Object.fromEntries(room.players.slice(1).map((player, index) => [player.id, 20 - index]));
}

test('new round rulesVersion survives confirmation and subsequent round creation', () => {
  const g = game(2);
  assert.equal(g.room.current.rulesVersion, RULES_VERSION);
  readyToConfirm(g);
  g.engine.action(g.room.id, g.judge.token, { type: 'confirm_settlement', revision: g.room.revision });
  const completed = g.engine.getPrivateRoom(g.room.id);
  assert.equal(completed.rounds[0].rulesVersion, RULES_VERSION);
  assert.equal(completed.current.rulesVersion, RULES_VERSION);
  assert.equal(completed.roundNumber, 2);
  const restored = new TournamentEngine(g.engine.serialize());
  assert.equal(restored.getPrivateRoom(g.room.id).rounds[0].rulesVersion, RULES_VERSION);
});

test('restoring and confirming an old current keeps its unknown rule version', () => {
  const g = game();
  readyToConfirm(g);
  delete g.room.current.rulesVersion;
  const restored = new TournamentEngine(g.engine.serialize());
  const saved = restored.getPrivateRoom(g.room.id);
  assert.equal(Object.hasOwn(saved.current, 'rulesVersion'), false);
  restored.action(saved.id, g.judge.token, { type: 'confirm_settlement', revision: saved.revision });
  const completed = restored.getPrivateRoom(saved.id);
  assert.equal(completed.rounds[0].rulesVersion, null);
  assert.equal(completed.phase, 'finished');
});
