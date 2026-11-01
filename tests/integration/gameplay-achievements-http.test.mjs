import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { activatePassiveSkills, applySkill, calcSettlement, roleForSkill } from '../../lib/skills.mjs';
import { postgameCombatChecks, postgamePreparation } from '../../lib/postgame.mjs';

const PASSWORD = 'Five-Virtues-Test!2026';
const gameplayIds = account => account.achievements.map(item => item.id).filter(id => id.includes('five_virtues_rooster'));

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-five-virtues-http-'));
  const dataFile = join(directory, 'rooms.json');
  let server;
  async function start() {
    server = await createServer({ dataFile, mengConfig: null, presenceGraceMs: 3600000 });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
  }
  async function stop() { server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function request(path, { user, body } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(user ? { Cookie: user.cookie } : {}), ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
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
  const judge = await register('五德裁判#1000', bootstrap.code);
  server.accounts.grantTutorialAchievement(judge.id, 'judge');
  const identity = await request('/api/session', { user: judge, body: { role: 'judge' } });
  assert.equal(identity.status, 201); judge.token = identity.data.token;
  return { request, judge, get server() { return server; },
    register: name => register(name, server.accounts.createInvite(judge.id, { tier: 'ordinary' }).code),
    profile: async user => (await request('/api/auth/me', { user })).data.account,
    notices: async user => (await request('/api/account/notifications', { user })).data.items.filter(item => item.title.startsWith('获得成就 ·') && item.title.includes('五德鸡')),
    async restart() { await stop(); await start(); } };
}

// Build actual Five Virtues reports and run the production settlement calculator;
// only seating/draft are abbreviated because they are unrelated to earning badges.
function completedGame(h, name, { copied = false, borrowed = false, missingCourage = false } = {}) {
  const engine = h.server.tournamentEngine;
  const owner = engine.createSession({ name, role: 'player' });
  const actors = [owner, ...Array.from({ length: 7 }, (_, index) => engine.createSession({ name: `五德陪练${index}#2000`, role: 'player' }))];
  const id = engine.createRoom(h.judge.token, { title: '五德实战成就', plannedRounds: 1, settings: { postgameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, payload = {}) => engine.action(id, h.judge.token, { type, revision: room().revision, ...payload });
  actors.forEach((actor, index) => engine.action(id, actor.token, { type: 'join', seat: index + 1, revision: room().revision }));
  const ids = room().players.map(player => player.id);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, index === 0 ? borrowed ? 2 : copied ? 7 : 24 : copied && index === 1 ? 24 : 2]));
  room().current.rankings = ids;
  room().current.eliminationRounds = Object.fromEntries(ids.slice(1).map((playerId, index) => [playerId, 20 - index]));
  room().current.eliminationRounds[ids[7]] = 10;
  if (copied) {
    const request = { id: `copy-${id}`, playerId: ids[0], roleId: 7, kind: 'copy', status: 'approved', payload: { mode: 'copy', targetId: ids[1], copiedRoleId: 24 } };
    room().current.skills.push(request); applySkill(room(), request);
  }
  if (borrowed) room().current.god = { ...room().current.god, borrowedRoleId: 24, boundPlayerId: ids[0], boundAtGameRound: 8, effectStartRound: 9, alivePlayerIds: ids };
  activatePassiveSkills(room());
  const skill = room().current.skills.find(request => request.status === 'approved' && request.kind !== 'copy' && request.playerId === ids[0] && roleForSkill(room(), request) === 24 && (request.actorType === 'god') === borrowed);
  assert.ok(skill);
  act('record_combat', { killerId: ids[0], victimId: ids[7], gameRound: 10, alivePlayerIds: ids.slice(0, 7) });
  if (!missingCourage) act('record_skill_battle', { skillRequestId: skill.id, metric: 'courage', gameRound: 9, opponentId: ids[1], selfHealth: 10, opponentHealth: 20, damage: 10 });
  act('finish_game');
  for (const check of postgameCombatChecks(room())) act('submit_postgame_combat_check', { skillRequestId: check.skillRequestId, noTrigger: !check.hasTrigger });
  act('record_skill_battle', { skillRequestId: skill.id, metric: 'armored_win', gameRound: 20, armor: 1 });
  act('prepare_settlement', { skipPostgamePlayerIds: postgamePreparation(room()).waitingIds });
  const trace = calcSettlement(room()).trace.filter(entry => entry.requestId === skill.id && entry.playerId === ids[0]);
  for (const virtue of missingCourage ? ['文', '武', '仁'] : ['文', '武', '勇', '仁']) assert.ok(trace.some(entry => entry.label.includes(`五德·${virtue}`) && entry.delta > 0));
  return { id, owner, act, get room() { return room(); } };
}

async function confirm(h, g, type = 'confirm_settlement') {
  return h.request(`/api/rooms/${g.id}/actions`, { user: h.judge, body: { type, revision: g.room.revision } });
}

test('third confirmed player round grants a saved referee pass at settlement and survives restart', async t => {
  const h = await fixture(t), player = await h.register('旧版裁判学员#3010');
  h.server.accounts.recordTutorialCompletion(player.id, 'judge');
  const history = { id: 'judge-prerequisite-history', phase: 'settlement', players: [{ id: 'legacy-p', name: player.name }],
    rounds: [1, 2].map(number => ({ number, confirmedAt: '2026-10-12T00:00:00Z', picks: { 'legacy-p': 1 },
      results: [{ playerId: 'legacy-p', rank: 4, finalScore: 0 }] })) };
  h.server.accounts.db.prepare('INSERT INTO account_match_history VALUES(?,?)').run(history.id, JSON.stringify(history));
  h.server.accountHistoryIdentities.syncRoom(history);
  assert.equal(h.server.accounts.profile(player.id).canJudge, false);
  const game = completedGame(h, player.name);
  assert.equal(h.server.accounts.profile(player.id).canJudge, false, 'an unconfirmed third game is insufficient');
  assert.equal((await confirm(h, game)).status, 200);
  const certification = h.server.accounts.profile(player.id).achievements.find(item => item.id === 'judge_tutorial');
  assert.ok(certification, 'settlement grants without reopening a tutorial or account page');
  await h.restart();
  assert.deepEqual(h.server.accounts.profile(player.id).achievements.find(item => item.id === 'judge_tutorial'), certification);
  const notices = h.server.accounts.db.prepare("SELECT COUNT(*) AS n FROM account_notifications WHERE account_id=? AND title LIKE '%裁判教程%'").get(player.id);
  assert.equal(notices.n, 1);
});

test('startup reconciles a saved referee pass against already confirmed archived rounds', async t => {
  const h = await fixture(t), player = await h.register('重启恢复裁判#3011');
  h.server.accounts.recordTutorialCompletion(player.id, 'judge');
  const history = { id: 'judge-startup-history', phase: 'finished', players: [{ id: 'p1', name: player.name }],
    rounds: [1, 2, 3].map(number => ({ number, confirmedAt: '2026-10-12T00:00:00Z', picks: { p1: 1 },
      results: [{ playerId: 'p1', rank: 4, finalScore: 0 }] })) };
  h.server.accounts.db.prepare('INSERT INTO account_match_history VALUES(?,?)').run(history.id, JSON.stringify(history));
  assert.equal(h.server.accounts.profile(player.id).canJudge, false);
  await h.restart();
  assert.equal(h.server.accounts.profile(player.id).canJudge, true);
});
function archive(h, g) {
  g.act('confirm_settlement');
  const snapshot = structuredClone(g.room);
  snapshot.phase = 'disbanded';
  h.server.accounts.db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(g.id, JSON.stringify(snapshot));
  delete h.server.tournamentEngine.rooms[g.id];
  return snapshot;
}

test('HTTP confirmed real Five Virtues grants True once; preview, incomplete virtues and repeat confirmation cannot grant', async t => {
  const h = await fixture(t), player = await h.register('真鸡选手#3000');
  const g = completedGame(h, player.name);
  assert.deepEqual(gameplayIds(await h.profile(player)), []);
  assert.equal((await confirm(h, g)).status, 200);
  assert.deepEqual(gameplayIds(await h.profile(player)), ['true_five_virtues_rooster']);
  assert.equal((await h.notices(player)).length, 1);
  assert.equal((await confirm(h, g)).status, 409);
  await h.restart();
  assert.deepEqual(gameplayIds(await h.profile(player)), ['true_five_virtues_rooster']);
  assert.equal((await h.notices(player)).length, 1);
  const incomplete = await h.register('差勇选手#3001');
  assert.equal((await confirm(h, completedGame(h, incomplete.name, { missingCourage: true }))).status, 200);
  assert.deepEqual(gameplayIds(await h.profile(incomplete)), []);
});

test('startup archives backfill Parrot Faux and upgrade True to Divine without duplicate achievement notices', async t => {
  const h = await fixture(t), player = await h.register('双鸡选手#4000');
  assert.equal((await confirm(h, completedGame(h, player.name))).status, 200);
  archive(h, completedGame(h, player.name, { copied: true }));
  assert.deepEqual(gameplayIds(await h.profile(player)), ['true_five_virtues_rooster']);
  await h.restart();
  assert.deepEqual(gameplayIds(await h.profile(player)), ['divine_five_virtues_rooster']);
  const notices = await h.notices(player);
  assert.deepEqual(notices.map(item => item.title).sort(), ['获得成就 · 真·五德鸡', '获得成就 · 神·五德鸡'].sort());
  const ids = notices.map(item => item.id);
  await h.request('/api/account/notifications/read', { user: player, body: { ids } });
  await h.restart();
  assert.deepEqual((await h.notices(player)).map(item => item.id), ids);
  assert.ok((await h.notices(player)).every(item => item.readAt));
});

test('later registration inherits historical True by exact BattleTag; borrowed Faux belongs to the judge and overtime confirms achievements', async t => {
  const h = await fixture(t);
  archive(h, completedGame(h, '后来加入#5000'));
  const unconfirmed = archive(h, completedGame(h, '未确认历史#5003'));
  unconfirmed.rounds[0].confirmedAt = null;
  h.server.accounts.db.prepare('UPDATE account_match_history SET state = ? WHERE room_id = ?').run(JSON.stringify(unconfirmed), unconfirmed.id);
  await h.restart();
  const newcomer = await h.register('后来加入#5000');
  assert.deepEqual(gameplayIds(newcomer), ['true_five_virtues_rooster']);
  assert.equal((await h.notices(newcomer)).length, 1);
  const other = await h.register('后来加入#5001');
  assert.deepEqual(gameplayIds(other), []);
  const unconfirmedOwner = await h.register('未确认历史#5003');
  assert.deepEqual(gameplayIds(unconfirmedOwner), []);
  const bound = await h.register('共生选手#5002');
  const borrowed = completedGame(h, bound.name, { borrowed: true });
  assert.equal((await confirm(h, borrowed, 'add_overtime')).status, 200);
  assert.deepEqual(gameplayIds(await h.profile(h.judge)), ['faux_five_virtues_rooster']);
  assert.deepEqual(gameplayIds(await h.profile(bound)), []);
  assert.equal((await h.notices(h.judge)).length, 1);
});

const DUCKS_ID = 'unlucky_mandarin_ducks';
const ducksAchievement = account => account.achievements.find(item => item.id === DUCKS_ID);
async function ducksNotices(h, user) {
  return (await h.request('/api/account/notifications', { user })).data.items.filter(item => item.title === '获得成就 · 苦命鸳鸯');
}

function completedDucksGame(h, sourceName, partnerName, { sourceRank = 7, partnerRank = 8 } = {}) {
  const engine = h.server.tournamentEngine;
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({
    name: index === 6 ? sourceName : index === 7 ? partnerName : `鸳鸯陪练${index}#6000`, role: 'player',
  }));
  const id = engine.createRoom(h.judge.token, { title: '苦命鸳鸯实战成就', plannedRounds: 1, settings: { postgameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, payload = {}, actor = h.judge) => engine.action(id, actor.token, { type, revision: room().revision, ...payload });
  actors.forEach((actor, index) => act('join', { seat: index + 1 }, actor));
  const ids = room().players.map(player => player.id), sourceId = ids[6], partnerId = ids[7];
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map(playerId => [playerId, playerId === sourceId ? 19 : 2]));
  act('request_skill', { payload: { targetId: partnerId } }, actors[6]);
  const request = room().current.skills.find(item => item.playerId === sourceId && item.roleId === 19);
  assert.equal(request.status, 'approved', 'real scoring declaration is automatically confirmed');
  room().phase = 'playing';
  const rankings = Array(8).fill(null);
  rankings[sourceRank - 1] = sourceId;
  rankings[partnerRank - 1] = partnerId;
  const others = ids.filter(playerId => playerId !== sourceId && playerId !== partnerId);
  for (let index = 0; index < rankings.length; index++) if (!rankings[index]) rankings[index] = others.shift();
  room().current.rankings = rankings;
  room().current.eliminationRounds = Object.fromEntries(rankings.slice(1).map((playerId, index) => [playerId, 20 - index]));
  act('finish_game');
  act('prepare_settlement', { skipPostgamePlayerIds: postgamePreparation(room()).waitingIds });
  const duckBonus = calcSettlement(room()).trace.filter(entry => entry.roleId === 19 && entry.label.includes('苦命鸳鸯：'));
  if (Math.min(sourceRank, partnerRank) === 7 && Math.max(sourceRank, partnerRank) === 8) {
    assert.equal(duckBonus.length, 2);
    assert.deepEqual(new Set(duckBonus.map(entry => entry.playerId)), new Set([sourceId, partnerId]));
    assert.ok(duckBonus.every(entry => entry.delta === 1));
  } else assert.deepEqual(duckBonus, []);
  return { id, act, sourceId, partnerId, get room() { return room(); } };
}

test('real seventh/eighth Ducks settlement awards both partners only after confirmation and never duplicates notifications', async t => {
  const h = await fixture(t), source = await h.register('苦命鸳鸯#6100'), partner = await h.register('绑定对象#6101');
  const g = completedDucksGame(h, source.name, partner.name);
  for (const user of [source, partner]) {
    assert.equal(ducksAchievement(await h.profile(user)), undefined, 'settlement preview cannot award badges');
    assert.deepEqual(await ducksNotices(h, user), []);
  }
  assert.equal((await confirm(h, g)).status, 200);
  const earnedAt = g.room.rounds[0].confirmedAt;
  for (const user of [source, partner]) {
    assert.equal(ducksAchievement(await h.profile(user)).earnedAt, earnedAt);
    assert.equal((await ducksNotices(h, user)).length, 1);
  }
  assert.equal(ducksAchievement(await h.profile(h.judge)), undefined, 'ordinary referee is not a bound player');
  assert.equal((await confirm(h, g)).status, 409);
  assert.equal((await confirm(h, completedDucksGame(h, source.name, partner.name))).status, 200);
  await h.restart();
  for (const user of [source, partner]) {
    assert.equal(ducksAchievement(await h.profile(user)).earnedAt, earnedAt);
    assert.equal((await ducksNotices(h, user)).length, 1);
  }
  const wrongSource = await h.register('第七另配#6102'), wrongPartner = await h.register('第六对象#6103');
  assert.equal((await confirm(h, completedDucksGame(h, wrongSource.name, wrongPartner.name, { partnerRank: 6 }))).status, 200);
  for (const user of [wrongSource, wrongPartner]) assert.equal(ducksAchievement(await h.profile(user)), undefined);
});

test('Ducks archived settlements backfill both partners, inherit exact BattleTags on later registration and exclude unconfirmed history', async t => {
  const h = await fixture(t), source = await h.register('历史鸳鸯#6200');
  const snapshot = archive(h, completedDucksGame(h, source.name, '后来对象#6201'));
  const unconfirmed = archive(h, completedDucksGame(h, '未确认鸳鸯#6202', '未确认对象#6203'));
  delete unconfirmed.rounds[0].confirmedAt;
  h.server.accounts.db.prepare('UPDATE account_match_history SET state = ? WHERE room_id = ?').run(JSON.stringify(unconfirmed), unconfirmed.id);
  assert.equal(ducksAchievement(await h.profile(source)), undefined);
  await h.restart();
  assert.equal(ducksAchievement(await h.profile(source)).earnedAt, snapshot.rounds[0].confirmedAt);
  assert.equal((await ducksNotices(h, source)).length, 1);
  const partner = await h.register('后来对象#6201');
  assert.equal(ducksAchievement(partner).earnedAt, snapshot.rounds[0].confirmedAt);
  assert.equal((await ducksNotices(h, partner)).length, 1);
  for (const name of ['后来对象#6299', '未确认鸳鸯#6202', '未确认对象#6203']) {
    const user = await h.register(name);
    assert.equal(ducksAchievement(user), undefined);
    assert.deepEqual(await ducksNotices(h, user), []);
  }
  await h.restart();
  for (const user of [source, partner]) assert.equal((await ducksNotices(h, user)).length, 1);
});

const FLYING_ID = 'flying_together_mandarin_ducks';
const flyingAchievement = account => account.achievements.find(item => item.id === FLYING_ID);
async function flyingNotices(h, user) {
  return (await h.request('/api/account/notifications', { user })).data.items.filter(item => item.title === '获得成就 · 比翼双飞');
}

test('比翼双飞 awards both first/second partners after confirmation without adding points to the game', async t => {
  const h = await fixture(t), source = await h.register('双飞鸳鸯#6300'), partner = await h.register('双飞对象#6301');
  const g = completedDucksGame(h, source.name, partner.name, { sourceRank:1, partnerRank:2 });
  const before = calcSettlement(g.room);
  const pair = before.results.filter(result => [g.sourceId, g.partnerId].includes(result.playerId));
  const average = pair.reduce((sum, result) => sum + result.baseScore, 0) / 2;
  assert.ok(pair.every(result => result.finalScore === average), 'the existing averaged base is the entire score');
  assert.ok(before.trace.every(entry => !entry.label.includes('比翼双飞')), 'no in-game achievement bonus');
  for (const user of [source, partner]) assert.equal(flyingAchievement(await h.profile(user)), undefined);
  assert.equal((await confirm(h, g)).status, 200);
  const scoring = results => results.map(({ playerId, rank, baseScore, skillScore, adjustment, finalScore, trace }) =>
    ({ playerId, rank, baseScore, skillScore, adjustment, finalScore, trace })).sort((a, b) => a.playerId.localeCompare(b.playerId));
  assert.deepEqual(scoring(g.room.rounds[0].results), scoring(before.results), 'award does not mutate settled scores');
  const earnedAt = g.room.rounds[0].confirmedAt;
  assert.equal((await confirm(h, g)).status, 409);
  assert.equal((await confirm(h, completedDucksGame(h, source.name, partner.name, { sourceRank:2, partnerRank:1 }))).status, 200);
  await h.restart();
  for (const user of [source, partner]) {
    const profile = await h.profile(user);
    assert.equal(flyingAchievement(profile).earnedAt, earnedAt);
    assert.equal(flyingAchievement(profile).count, 2, 'two distinct confirmed games persist through startup replay');
    assert.equal(ducksAchievement(profile), undefined);
    assert.equal((await flyingNotices(h, user)).length, 1);
  }
  assert.equal(flyingAchievement(await h.profile(h.judge)), undefined);
  const wrongSource = await h.register('亚季鸳鸯#6302'), wrongPartner = await h.register('亚季对象#6303');
  assert.equal((await confirm(h, completedDucksGame(h, wrongSource.name, wrongPartner.name, { sourceRank:2, partnerRank:3 }))).status, 200);
  for (const user of [wrongSource, wrongPartner]) assert.equal(flyingAchievement(await h.profile(user)), undefined);
});

test('比翼双飞 backfills archived first/second bindings and later registration inherits the exact BattleTag', async t => {
  const h = await fixture(t), source = await h.register('历史双飞#6400');
  const snapshot = archive(h, completedDucksGame(h, source.name, '后来双飞#6401', { sourceRank:2, partnerRank:1 }));
  const unconfirmed = archive(h, completedDucksGame(h, '未确认双飞#6402', '未确认伴侣#6403', { sourceRank:1, partnerRank:2 }));
  delete unconfirmed.rounds[0].confirmedAt;
  h.server.accounts.db.prepare('UPDATE account_match_history SET state = ? WHERE room_id = ?').run(JSON.stringify(unconfirmed), unconfirmed.id);
  assert.equal(flyingAchievement(await h.profile(source)), undefined);
  await h.restart();
  assert.equal(flyingAchievement(await h.profile(source)).earnedAt, snapshot.rounds[0].confirmedAt);
  const partner = await h.register('后来双飞#6401');
  assert.equal(flyingAchievement(partner).earnedAt, snapshot.rounds[0].confirmedAt);
  for (const name of ['后来双飞#6499', '未确认双飞#6402', '未确认伴侣#6403']) {
    const user = await h.register(name);
    assert.equal(flyingAchievement(user), undefined);
    assert.deepEqual(await flyingNotices(h, user), []);
  }
  await h.restart();
  for (const user of [source, partner]) assert.equal((await flyingNotices(h, user)).length, 1);
});

function appliedAchievementGame(h, name, roleId, sourceRank) {
  const g = completedDucksGame(h, name, '新成就陪练#6509', { sourceRank, partnerRank:sourceRank===1?2:1 });
  const current = g.room.current;
  current.skills = [];
  current.picks = Object.fromEntries(g.room.players.map(player => [player.id, player.id===g.sourceId?roleId:20]));
  const targetId = current.rankings[1];
  if (roleId !== 20) current.skills.push({ id:'applied-ability', roleId, playerId:g.sourceId, kind:'use', status:'approved',
    payload:roleId===17 ? { targetIds:current.rankings.slice(1,4) } : { targetId, ...(roleId===1?{gameRound:20}:{}) },
    ...(roleId===1 ? { executionConfirmed:true } : {}) });
  if (roleId===17) current.combatEvents = current.rankings.slice(1,4).map((victimId,index) => ({
    id:`hunt-${index}`, killerId:g.sourceId, victimId, gameRound:20-index, lethal:true,
  }));
  return g;
}

test('accepted deer, lion and wolf milestones reach HTTP profiles only on confirmed settlements', async t => {
  const h = await fixture(t);
  for (const [roleId, rank, id] of [[4,6,'deer_spirit_guardian'],[1,1,'king_of_forest'],[17,1,'jungle_king_wolf']]) {
    const player = await h.register(`新成就${roleId}#6500`);
    const g = appliedAchievementGame(h, player.name, roleId, rank);
    assert.equal((await h.profile(player)).achievements.some(item=>item.id===id), false);
    const response = await confirm(h,g);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    const earned = (await h.profile(player)).achievements.find(item=>item.id===id);
    assert.equal(earned?.count, 1);
    const notices = (await h.request('/api/account/notifications',{user:player})).data.items;
    assert.equal(notices.filter(item=>item.title.includes(earned.title)).length,1);
  }
});

test('golden miner player report requires a judge, and the anonymous unlock API counts distinct registered people', async t => {
  const h = await fixture(t), player = await h.register('矿工选手#6501');
  const g = appliedAchievementGame(h,player.name,20,6);
  const user = { ...player, token:g.room.players.find(person=>person.id===g.sourceId).sessionToken };
  const action = (body, actor=h.judge) => h.request(`/api/rooms/${g.id}/actions`,{user:actor,body:{...body,revision:g.room.revision}});
  const submitted = await action({type:'report_achievement',coinCap:18},user);
  assert.equal(submitted.status,200,JSON.stringify(submitted.data));
  assert.equal(g.room.current.achievementReports[0].status,'pending');
  assert.equal((await h.profile(player)).achievements.some(item=>item.id==='golden_miner'),false);
  const report = g.room.current.achievementReports[0];
  assert.equal((await action({type:'resolve_achievement_report',reportId:report.id,approved:true,reportRevision:report.revision})).status,200);
  assert.equal((await confirm(h,g)).status,200);
  const before = await h.request('/api/account/achievements',{user:player});
  assert.equal(before.status,200);
  assert.equal(before.data.totalPlayers,2);
  assert.deepEqual(before.data.achievements.find(item=>item.id==='golden_miner'),{id:'golden_miner',unlockedPlayers:1,percentage:50});
  assert.equal(JSON.stringify(before.data).includes(player.name),false);
  assert.equal((await h.request('/api/account/achievements')).status,401);
  const second = appliedAchievementGame(h,player.name,20,6);
  second.room.current.achievementReports=[{id:'second-cap',playerId:second.sourceId,coinCap:19,status:'approved'}];
  assert.equal((await confirm(h,second)).status,200);
  await h.restart();
  assert.equal((await h.profile(player)).achievements.find(item=>item.id==='golden_miner').count,2);
  const after = await h.request('/api/account/achievements',{user:player});
  assert.deepEqual(after.data.achievements.find(item=>item.id==='golden_miner'),before.data.achievements.find(item=>item.id==='golden_miner'));
});

test('being targeted unlocks after a real second confirmed game finishes the BO2', async t => {
  const h = await fixture(t), player = await h.register('被针对选手#6502');
  const g = appliedAchievementGame(h,player.name,20,8);
  g.room.plannedRounds=2;
  const second = structuredClone(g.room.current);
  assert.equal((await confirm(h,g)).status,200);
  assert.equal((await h.profile(player)).achievements.some(item=>item.id==='being_targeted'),false);
  g.room.current=second; g.room.phase='settlement';
  assert.equal((await confirm(h,g)).status,200);
  const achievement=(await h.profile(player)).achievements.find(item=>item.id==='being_targeted');
  assert.equal(achievement?.title,'被...被针对了！');
  assert.equal(achievement?.count,1);
  await h.restart();
  assert.equal((await h.profile(player)).achievements.find(item=>item.id==='being_targeted')?.count,1);
});
