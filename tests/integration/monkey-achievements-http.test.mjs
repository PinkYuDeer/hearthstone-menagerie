import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { calcSettlement, roleForSkill } from '../../lib/skills.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

const PASSWORD = 'Monkey-Achievements-Test!2026';
const GREAT_SAGE = 'great_sage_monkey';
const STONE_MONKEY = 'stone_monkey';
const ids = account => account.achievements.map(item => item.id)
  .filter(id => id === GREAT_SAGE || id === STONE_MONKEY).sort();

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-monkey-achievements-http-'));
  const dataFile = join(directory, 'rooms.json');
  let server;
  async function start() {
    server = await createServer({ dataFile, mengConfig: null, presenceGraceMs: 3600000 });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  async function stop() {
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function request(path, { user, body } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(user ? { Cookie: user.cookie } : {}),
        ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json(),
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await request('/api/auth/register', { body: { name, password: PASSWORD, inviteCode } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return { ...result.data.account, cookie: result.cookie };
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const judge = await register('猴子裁判#7100', bootstrap.code);
  server.accounts.grantTutorialAchievement(judge.id, 'judge');
  const identity = await request('/api/session', { user: judge, body: { role: 'judge' } });
  assert.equal(identity.status, 201, JSON.stringify(identity.data));
  judge.token = identity.data.token;
  return {
    request, judge, get server() { return server; },
    register: name => register(name, server.accounts.createInvite(judge.id, { tier: 'ordinary' }).code),
    profile: async user => (await request('/api/auth/me', { user })).data.account,
    notices: async user => (await request('/api/account/notifications', { user })).data.items
      .filter(item => ['获得成就 · 齐天大圣', '获得成就 · 山中石猴'].includes(item.title)),
    async restart() { await stop(); await start(); },
  };
}

// Keep the original winner/last declarations as real historical compatibility
// cases. Both scoring and the immutable snapshot use the production code.
function completedGame(h, name, { outcome = 'all-correct', copied = false, borrowed = false, declared = true } = {}) {
  const engine = h.server.tournamentEngine;
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({
    name: index === 0 ? name : `猴子陪练${index}#7200`, role: 'player',
  }));
  const id = engine.createRoom(h.judge.token, {
    title: '猴子实战成就', plannedRounds: 1, settings: { postgameConfirmationVersion: 1 },
  }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, payload = {}, actor = h.judge) => engine.action(id, actor.token, {
    type, revision: room().revision, ...payload,
  });
  actors.forEach((actor, index) => act('join', { seat: index + 1 }, actor));
  const playerIds = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(playerIds.map((playerId, index) => [playerId,
    index === 0 ? borrowed ? 1 : copied ? 7 : 14 : copied && index === 1 ? 14 : 1,
  ]));
  if (borrowed) act('choose_god_role', { roleId: copied ? 7 : 14 });
  const declare = payload => act(borrowed ? 'request_god_skill' : 'request_skill', { payload }, borrowed ? h.judge : actors[0]);
  if (copied) {
    declare({ mode: 'copy', targetId: playerIds[1] });
    const copy = room().current.skills.at(-1);
    if (copy.status === 'pending') act('resolve_skill', { requestId: copy.id, approved: true });
    assert.equal(copy.status, 'approved');
  }
  let skill;
  if (declared) {
    declare({ ...(copied ? { mode: 'use' } : {}),
      winnerId: outcome === 'all-incorrect' ? playerIds[1] : playerIds[0],
      lastId: outcome === 'all-correct' ? playerIds[7] : playerIds[6],
    });
    skill = room().current.skills.at(-1);
    if (skill.status === 'pending') act('resolve_skill', { requestId: skill.id, approved: true });
    assert.equal(skill.status, 'approved');
    assert.equal(roleForSkill(room(), skill), 14);
  }
  room().phase = 'playing';
  if (borrowed) act('bind_god', { gameRound: 8, playerId: playerIds[0] });
  room().current.rankings = [...playerIds];
  room().current.eliminationRounds = Object.fromEntries(playerIds.slice(1).map((playerId, index) => [playerId, 20 - index]));
  act('finish_game');
  act('prepare_settlement', { skipPostgamePlayerIds: postgamePreparation(room()).waitingIds });
  const trace = calcSettlement(room()).trace.filter(entry => entry.roleId === 14);
  assert.equal(trace.length, declared ? 2 : 0);
  if (declared) {
    assert.ok(trace.every(entry => entry.requestId === skill.id && entry.sourceId === playerIds[0]));
    assert.equal(trace.filter(entry => !entry.label.includes('未猜中')).length,
      outcome === 'all-correct' ? 2 : outcome === 'all-incorrect' ? 0 : 1);
  }
  return { id, act, actor: actors[0], copyTargetName: actors[1].name, get room() { return room(); } };
}

async function confirm(h, g, type = 'confirm_settlement') {
  return h.request(`/api/rooms/${g.id}/actions`, { user: h.judge, body: { type, revision: g.room.revision } });
}

function archive(h, g, update = () => {}) {
  g.act('confirm_settlement');
  const snapshot = structuredClone(g.room);
  snapshot.phase = 'disbanded';
  update(snapshot);
  h.server.accounts.db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)')
    .run(g.id, JSON.stringify(snapshot));
  delete h.server.tournamentEngine.rooms[g.id];
  return snapshot;
}

test('confirmed Monkey guesses grant both independent badges; preview, mixed guesses and no declaration grant none', async t => {
  const h = await fixture(t), player = await h.register('大圣与石猴#7300');
  const allCorrect = completedGame(h, player.name);
  assert.deepEqual(ids(await h.profile(player)), []);
  assert.deepEqual(await h.notices(player), []);
  assert.equal((await confirm(h, allCorrect)).status, 200);
  const firstEarnedAt = allCorrect.room.rounds[0].confirmedAt;
  assert.deepEqual(ids(await h.profile(player)), [GREAT_SAGE]);
  assert.equal((await h.notices(player)).length, 1);
  assert.equal((await confirm(h, allCorrect)).status, 409);
  assert.equal((await confirm(h, completedGame(h, player.name))).status, 200);
  assert.equal((await confirm(h, completedGame(h, player.name, { outcome: 'all-incorrect' }))).status, 200);
  await h.restart();
  const account = await h.profile(player);
  assert.deepEqual(ids(account), [GREAT_SAGE, STONE_MONKEY]);
  assert.equal(account.achievements.find(item => item.id === GREAT_SAGE).earnedAt, firstEarnedAt);
  const notices = await h.notices(player);
  assert.deepEqual(notices.map(item => item.title).sort(), ['获得成就 · 山中石猴', '获得成就 · 齐天大圣'].sort());
  assert.ok(notices.every(item => item.url === '/profile#achievements'));
  for (const [name, options] of [['半猜中#7301', { outcome: 'mixed' }], ['未竞猜#7302', { declared: false }]]) {
    const other = await h.register(name);
    assert.equal((await confirm(h, completedGame(h, other.name, options))).status, 200);
    assert.deepEqual(ids(await h.profile(other)), []);
    assert.deepEqual(await h.notices(other), []);
  }
});

test('Parrot copied Monkey achievement belongs to the actual predictor, not the copied native Monkey', async t => {
  const h = await fixture(t), parrot = await h.register('复制大圣#7400'), native = await h.register('猴子陪练1#7200');
  const g = completedGame(h, parrot.name, { copied: true });
  assert.deepEqual(ids(await h.profile(parrot)), []);
  assert.equal(g.copyTargetName, native.name);
  assert.equal((await confirm(h, g)).status, 200);
  assert.deepEqual(ids(await h.profile(parrot)), [GREAT_SAGE]);
  assert.deepEqual(ids(await h.profile(native)), []);
  assert.deepEqual(ids(await h.profile(h.judge)), []);
  assert.equal((await h.notices(parrot)).length, 1);
  assert.deepEqual(await h.notices(native), []);
  await h.restart();
  assert.deepEqual(ids(await h.profile(parrot)), [GREAT_SAGE]);
  assert.equal((await h.notices(parrot)).length, 1);
});

test('God borrowed Monkey and copied Monkey credit the historical judge, including overtime and startup backfill', async t => {
  const h = await fixture(t), host = await h.register('共生猴子对象#7500'), laterJudge = await h.register('后来接班#7501');
  const borrowed = completedGame(h, host.name, { borrowed: true });
  assert.equal((await confirm(h, borrowed, 'add_overtime')).status, 200);
  assert.deepEqual(ids(await h.profile(h.judge)), [GREAT_SAGE]);
  assert.deepEqual(ids(await h.profile(host)), []);
  const snapshot = archive(h, completedGame(h, host.name, { borrowed: true, copied: true, outcome: 'all-incorrect' }), room => {
    room.judgeName = laterJudge.name;
    room.god.name = laterJudge.name;
  });
  assert.equal(snapshot.rounds[0].godResult.judgeName, h.judge.name);
  assert.deepEqual(ids(await h.profile(h.judge)), [GREAT_SAGE], 'archival write alone does not issue a badge');
  await h.restart();
  assert.deepEqual(ids(await h.profile(h.judge)), [GREAT_SAGE, STONE_MONKEY]);
  for (const user of [host, laterJudge]) {
    assert.deepEqual(ids(await h.profile(user)), []);
    assert.deepEqual(await h.notices(user), []);
  }
  const noticeIds = (await h.notices(h.judge)).map(item => item.id);
  assert.equal(noticeIds.length, 2);
  await h.restart();
  assert.deepEqual((await h.notices(h.judge)).map(item => item.id), noticeIds);
});

test('archived Monkey achievements backfill exact BattleTags after registration, exclude unconfirmed rounds and keep read notices', async t => {
  const h = await fixture(t), player = await h.register('历史大圣#7600');
  const allCorrect = archive(h, completedGame(h, player.name));
  const allIncorrect = archive(h, completedGame(h, '后来石猴#7601', { outcome: 'all-incorrect' }));
  archive(h, completedGame(h, '未确认石猴#7602', { outcome: 'all-incorrect' }), room => {
    delete room.rounds[0].confirmedAt;
  });
  assert.deepEqual(ids(await h.profile(player)), []);
  await h.restart();
  assert.equal((await h.profile(player)).achievements.find(item => item.id === GREAT_SAGE).earnedAt,
    allCorrect.rounds[0].confirmedAt);
  const newcomer = await h.register('后来石猴#7601');
  assert.deepEqual(ids(newcomer), [STONE_MONKEY]);
  assert.equal(newcomer.achievements.find(item => item.id === STONE_MONKEY).earnedAt, allIncorrect.rounds[0].confirmedAt);
  for (const name of ['后来石猴#7699', '未确认石猴#7602']) {
    const user = await h.register(name);
    assert.deepEqual(ids(user), []);
    assert.deepEqual(await h.notices(user), []);
  }
  const before = await h.notices(newcomer);
  assert.equal(before.length, 1);
  assert.equal((await h.request('/api/account/notifications/read', { user: newcomer, body: { ids: before.map(item => item.id) } })).status, 200);
  await h.restart();
  const after = await h.notices(newcomer);
  assert.deepEqual(after.map(item => item.id), before.map(item => item.id));
  assert.ok(after.every(item => item.readAt));
  assert.equal((await h.notices(player)).length, 1);
});
