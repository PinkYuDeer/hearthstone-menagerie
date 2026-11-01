import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const PASSWORD = 'Public-Profile-Test!2026';
const VIEWER_NAME = '查看者#1234';
const TARGET_NAME = '其他选手#5678';
const pathFor = (suffix = '', name = TARGET_NAME) => `/api/profile${suffix}?name=${encodeURIComponent(name)}`;

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-public-profile-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const viewer = await server.accounts.register({ name: VIEWER_NAME, password: PASSWORD, inviteCode: invite.code });
  const targetInvite = server.accounts.createInvite(viewer.account.id, { tier: 'sponsor' });
  const target = await server.accounts.register({ name: TARGET_NAME, password: PASSWORD, inviteCode: targetInvite.code });
  const cookie = `zoo_account=${viewer.token}`;
  async function request(path, { authenticated = true, method = 'GET', body } = {}) {
    const response = await fetch(origin + path, {
      method, headers: { ...(authenticated ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'manual',
    });
    return { status: response.status, headers: response.headers, data: await response.json() };
  }
  return { server, viewer, target, targetInvite, request };
}

test('public profiles require a logged-in account and never expose invitation or account security data', async t => {
  const h = await fixture(t);
  h.server.accounts.grantTutorialAchievement(h.target.account.id, 'player');
  h.server.accounts.recordDiscussionRewards([{ kind: 'topic_author', sourceId: 'public-profile-topic', topicId: 'public-profile-topic', title: '新动物', name: TARGET_NAME }]);
  for (const suffix of ['', '/stats', '/animals']) {
    const denied = await h.request(pathFor(suffix), { authenticated: false });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  }
  const response = await h.request(pathFor());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(response.data), ['account']);
  assert.deepEqual(Object.keys(response.data.account).sort(), ['achievements', 'canJudge', 'createdAt', 'hasJudgeCertification', 'id', 'inviteLabel', 'judgeCertificate', 'name', 'privacy', 'tutorialCompletions', 'tutorialVersions']);
  assert.deepEqual(response.data.account.privacy, { hideStats: false, hideAchievements: false });
  assert.equal(response.data.account.name, TARGET_NAME);
  assert.equal(response.data.account.id, h.target.account.id, 'the permanent public profile ID is part of the public identity');
  assert.equal(response.data.account.inviteLabel, '赞助');
  assert.ok(response.data.account.achievements.some(item => item.id === 'player_tutorial'));
  const creator = response.data.account.achievements.find(item => item.id === 'co_creator');
  assert.equal(creator.topicAdoptionCount, 1);
  assert.equal(creator.commentAdoptionCount, 0);
  const serialized = JSON.stringify(response.data);
  for (const field of ['password', 'recoveryInviteBound', 'inviteLimit', 'remaining', 'quotaSources', 'issued', 'canInvite', 'token', 'collaborationStats', 'judgeCertification']) {
    assert.ok(!serialized.includes(field), field);
  }
  for (const secret of [h.targetInvite.code, h.target.token]) assert.ok(!serialized.includes(secret));
  const own = await h.request('/api/account');
  assert.equal(own.data.account.name, VIEWER_NAME, 'viewing another profile does not change the logged-in identity');
  assert.ok(Object.hasOwn(own.data.account, 'inviteLimit'), 'account-owner data remains available only through its existing endpoint');
});

test('owner and public achievement summaries expose current God service progress independently of hidden stats', async t => {
  const h = await fixture(t), accounts = h.server.accounts;
  const name = h.viewer.account.name, achievementId = 'god_service_junior';
  accounts.grantGodService(Array.from({ length: 7 }, (_, index) => ({ name,
    roomId: `profile-service-${index}`, round: 1, role: index % 2 ? 'auxiliary' : 'god',
    earnedAt: `2026-10-12T00:0${index}:00Z`,
  })));
  accounts.updatePrivacy(h.viewer.account.id, { hideStats: true, hideAchievements: false });
  const progress = account => account.achievements.find(item => item.id === achievementId)?.completedTournaments;
  for (const path of ['/api/account', '/api/account?achievementView=summary',
    pathFor('', name), pathFor('', name) + '&achievementView=summary']) {
    const response = await h.request(path);
    assert.equal(response.status, 200, path);
    assert.equal(progress(response.data.account), 7, path);
    if (path.includes('achievementView=summary')) {
      assert.equal(response.data.account.medals.find(item => item.id === achievementId).completedTournaments, 7, path);
    }
  }
  assert.deepEqual((await h.request(pathFor('/stats', name))).data, { hidden: true });

  accounts.setAchievementVisibility(h.viewer.account.id, achievementId, true);
  const hidden = await h.request(pathFor('', name) + '&achievementView=summary');
  assert.equal(progress(hidden.data.account), undefined);
  assert.doesNotMatch(JSON.stringify(hidden.data.account), /completedTournaments/);
  assert.equal(progress((await h.request('/api/account?achievementView=summary')).data.account), 7);
});

test('public match summaries use confirmed scores and disclose neither match history nor used animals', async t => {
  const h = await fixture(t);
  const history = {
    id: 'public-profile-history', joinCode: 'TEST01', title: '已确认履历', phase: 'playing', roundNumber: 2,
    createdAt: '2026-10-12T00:00:00Z', judgeName: VIEWER_NAME,
    players: [{ id: 'target', name: TARGET_NAME }, { id: 'viewer', name: VIEWER_NAME }],
    rounds: [{ number: 1, confirmedAt: '2026-10-12T00:10:00Z', picks: { target: 1, viewer: 2 }, results: [
      { playerId: 'target', rank: 1, baseScore: 4, skillScore: 2, finalScore: 6, trace: [
        { playerId: 'target', roleId: 1, label: '公开技能积分', delta: 2, privateNote: '秘密明细字段' },
        { playerId: 'viewer', roleId: 2, label: '他人技能明细', delta: 3 },
      ] },
      { playerId: 'viewer', rank: 2, finalScore: 9 },
    ] }, { number: 2, picks: { target: 3 }, results: [{ playerId: 'target', rank: 1, finalScore: 999 }] }],
    current: { picks: { target: 3 }, skillRegistrations: [{ details: '尚未公开的本局申报' }] },
  };
  h.server.accounts.db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(history.id, JSON.stringify(history));
  h.server.accountHistoryIdentities.syncRoom(history);
  const stats = await h.request(pathFor('/stats'));
  assert.equal(stats.status, 200);
  assert.equal(stats.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(stats.data.summary, { tournaments: 1, rounds: 1, wins: 1, totalScore: 6, averageScore: 6 });
  assert.deepEqual(Object.keys(stats.data), ['summary', 'roleSummaries']);
  assert.deepEqual(Object.keys(stats.data.roleSummaries), ['player', 'god']);
  assert.equal(stats.data.roleSummaries.player.rounds, 1);
  assert.doesNotMatch(JSON.stringify(stats.data), /matches|animals|roomId|joinCode|skillDetails|秘密明细字段|他人技能明细|尚未公开的本局申报|999|skillRegistrations|privateNote/);
  assert.equal((await h.request(pathFor('/animals'))).status, 404, 'other accounts have no used-animal endpoint');
  const ownStats = await h.request('/api/account/stats');
  assert.equal(ownStats.data.summary.totalScore, 9);
  assert.equal(ownStats.data.matches[0].details[0].finalScore, 9, 'the account owner keeps its match details');
  const ownAnimals = await h.request('/api/account/animals');
  assert.equal(ownAnimals.status, 200);
  assert.equal(ownAnimals.data.animals[0].roleId, 2);
});

test('hiding achievements keeps tutorial certifications public while hiding identity badges and other achievements', async t => {
  const h = await fixture(t);
  for (const role of ['player', 'judge']) h.server.accounts.grantTutorialAchievement(h.target.account.id, role);
  h.server.accounts.recordDiscussionRewards([{ kind: 'topic_author', sourceId: 'hidden-profile-topic', topicId: 'hidden-profile-topic', title: '隐藏成就', name: TARGET_NAME }]);
  const owner = h.server.accounts.updatePrivacy(h.target.account.id, { hideStats: true, hideAchievements: true });
  assert.ok(owner.achievements.some(item => item.id === 'co_creator'));
  assert.ok(owner.achievements.some(item => item.id === 'sponsor'));
  assert.equal(owner.canJudge, true);
  const response = await h.request(pathFor());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(response.data.account).sort(), ['achievements', 'canJudge', 'createdAt', 'hasJudgeCertification', 'id', 'judgeCertificate', 'name', 'privacy', 'tutorialCompletions', 'tutorialVersions']);
  const certifications = owner.achievements.filter(item => ['player_tutorial', 'judge_tutorial'].includes(item.id));
  assert.deepEqual(response.data.account.achievements, certifications);
  for (const certification of response.data.account.achievements) {
    assert.deepEqual(Object.keys(certification).sort(), ['earnedAt', 'id', 'title']);
  }
  const stats = await h.request(pathFor('/stats'));
  assert.deepEqual(stats.data, { hidden: true }, 'certification visibility does not override hidden statistics');
});

test('public profile endpoints are read-only and missing profiles have a clear error rather than falling back to the viewer', async t => {
  const h = await fixture(t);
  for (const suffix of ['', '/stats']) {
    const missing = await h.request(pathFor(suffix, '尚未加入#9999'));
    assert.equal(missing.status, 404);
    assert.match(missing.data.error, /尚未建立个人主页/);
    for (const method of ['POST', 'PATCH', 'DELETE']) {
      const denied = await h.request(pathFor(suffix), { method, body: { name: VIEWER_NAME } });
      assert.equal(denied.status, 405);
      assert.equal(denied.headers.get('allow'), 'GET');
    }
  }
  assert.equal((await h.request('/api/profile')).status, 400);
  assert.equal((await h.request('/api/profile/password?name=' + encodeURIComponent(TARGET_NAME))).status, 404);
  const canonical = await h.request(pathFor('', ` ${TARGET_NAME} `));
  assert.equal(canonical.data.account.name, TARGET_NAME);
  assert.equal((await h.request(pathFor('/stats', VIEWER_NAME))).data.summary.rounds, 0);
});

test('existing legacy profiles remain viewable without relaxing their invitation-bound login requirement', async t => {
  const h = await fixture(t);
  const legacyName = '旧赛事选手#4242';
  const legacy = await h.server.accounts.bindLegacy(legacyName, ['legacy-public-profile-token']);
  assert.equal(legacy.recoveryInviteBound, false);
  assert.equal((await h.request(pathFor('', legacyName))).data.account.name, legacyName);
  assert.equal((await h.request(pathFor('/stats', legacyName))).status, 200);
  const login = await h.request('/api/auth/login', { authenticated: false, method: 'POST', body: { name: legacyName, password: PASSWORD } });
  assert.equal(login.status, 401);
  assert.match(login.data.error, /密码/);
});
