import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const PASSWORD = 'Privacy-HTTP-Test!2026';
const PUBLIC = { hideStats: false, hideAchievements: false, hideGodBureau: false };
const publicPath = (suffix, user) => `/api/profile${suffix}?name=${encodeURIComponent(user.account.name)}`;

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-profile-privacy-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const viewer = await server.accounts.register({ name: '隐私查看者#1234', password: PASSWORD, inviteCode: invite.code });
  const targetInvite = server.accounts.createInvite(viewer.account.id, { tier: 'sponsor' });
  const target = await server.accounts.register({ name: '隐私选手#5678', password: PASSWORD, inviteCode: targetInvite.code });
  server.accounts.grantTutorialAchievement(target.account.id, 'judge');
  const history = {
    id: 'privacy-history', title: '隐私赛事', phase: 'finished', roundNumber: 1,
    players: [{ id: 'target', name: target.account.name }],
    rounds: [{ number: 1, confirmedAt: '2026-10-13T00:00:00Z', picks: { target: 1 }, results: [
      { playerId: 'target', rank: 1, baseScore: 4, skillScore: 2, finalScore: 6 },
    ] }],
  };
  server.accounts.db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(history.id, JSON.stringify(history));
  server.accountHistoryIdentities.syncRoom(history);
  async function request(path, { user = viewer, method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(origin + path, {
      method, headers: { ...(user ? { Cookie: `zoo_account=${user.token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}), redirect: 'manual',
    });
    return { status: response.status, headers: response.headers, data: await response.json() };
  }
  return { server, viewer, target, request };
}

test('each privacy toggle controls only its public section and owner-only statistics remain available', async t => {
  const h = await fixture(t);
  const save = settings => h.request('/api/account/privacy', { user: h.target, method: 'POST', body: settings });
  const initial = await h.request(publicPath('/stats', h.target));
  assert.equal(initial.data.summary.totalScore, 6);
  let saved = await save({ hideStats: true, hideAchievements: false });
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get('cache-control'), 'private, no-store');
  assert.ok(saved.data.account.achievements.some(item => item.id === 'judge_tutorial'));
  let profile = await h.request(publicPath('', h.target));
  assert.ok(profile.data.account.achievements.length > 0);
  for (const user of [h.viewer, h.target]) {
    const stats = await h.request(publicPath('/stats', h.target), { user });
    assert.deepEqual(stats.data, { hidden: true });
    assert.equal(stats.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal((await h.request('/api/account/stats', { user: h.target })).data.summary.totalScore, 6);
  assert.equal((await h.request('/api/account/animals', { user: h.target })).data.animals[0].roleId, 1);
  saved = await save({ hideStats: false, hideAchievements: true });
  assert.equal(saved.status, 200);
  profile = await h.request(publicPath('', h.target));
  assert.deepEqual(Object.keys(profile.data.account).sort(), ['achievements', 'canJudge', 'createdAt', 'hasJudgeCertification', 'id', 'judgeCertificate', 'name', 'privacy', 'tutorialCompletions', 'tutorialVersions']);
  assert.deepEqual(profile.data.account.achievements, saved.data.account.achievements.filter(item => item.id === 'judge_tutorial'));
  assert.doesNotMatch(JSON.stringify(profile.data), /inviteLabel|collaborationStats|赞助者|赞助/);
  assert.equal((await h.request(publicPath('/stats', h.target))).data.summary.totalScore, 6);
  const own = await h.request('/api/account', { user: h.target });
  assert.equal(own.data.account.canJudge, true);
  assert.ok(own.data.account.achievements.some(item => item.id === 'sponsor'));
  assert.equal((await h.request('/api/auth/me', { user: h.target })).data.account.canJudge, true);
  await save(PUBLIC);
  assert.ok((await h.request(publicPath('', h.target))).data.account.achievements.length > 0);
});

test('privacy updates require a same-site authenticated JSON POST with booleans and affect only the caller', async t => {
  const h = await fixture(t);
  const payload = { hideStats: true, hideAchievements: true };
  const update = options => h.request('/api/account/privacy', { method: 'POST', body: payload, ...options });
  assert.equal((await update({ user: null })).status, 401);
  assert.equal((await update({ headers: { Origin: 'https://outside.example' } })).status, 403);
  assert.equal((await update({ headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await update({ headers: { 'Content-Type': 'text/plain' } })).status, 415);
  for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal((await h.request('/api/account/privacy', { method, ...(method !== 'GET' ? { body: payload } : {}) })).status, 405);
  }
  for (const body of [null, [], {}, { hideStats: true }, { hideStats: 'true', hideAchievements: false }]) {
    assert.equal((await update({ body })).status, 400);
  }
  assert.deepEqual(h.server.accounts.profile(h.viewer.account.id).privacy, PUBLIC);
  const saved = await update({ body: { ...payload, accountId: h.target.account.id, name: h.target.account.name } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.account.name, h.viewer.account.name);
  assert.deepEqual(h.server.accounts.profile(h.target.account.id).privacy, PUBLIC);
  assert.deepEqual(h.server.accounts.profile(h.viewer.account.id).privacy, { ...payload, hideGodBureau: false });
});

test('bureau privacy hides the caller from listing and search immediately while profiles and qualifications remain available', async t => {
  const h = await fixture(t);
  const directory = query => h.request('/api/god-bureau' + (query || ''));
  const initial = await directory();
  assert.equal(initial.data.judges.length, 1);
  assert.equal(initial.data.judges[0].name, h.target.account.name);
  const save = hideGodBureau => h.request('/api/account/privacy', { user: h.target, method: 'POST',
    body: { hideStats: false, hideAchievements: false, hideGodBureau } });
  const saved = await save(true);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.account.privacy.hideGodBureau, true);
  assert.equal(saved.data.account.canJudge, true);
  assert.equal((await h.request('/api/auth/me', { user: h.target })).data.account.privacy.hideGodBureau, true);
  const hidden = await directory();
  assert.deepEqual(hidden.data.judges, []);
  assert.equal(hidden.data.pagination.totalItems, 0);
  assert.equal(hidden.data.summary.qualifiedJudges, 0);
  const search = await directory('?search=' + encodeURIComponent(h.target.account.name));
  assert.deepEqual(search.data.judges, []);
  const publicProfile = await h.request(publicPath('', h.target));
  assert.equal(publicProfile.status, 200);
  assert.ok(publicProfile.data.account.achievements.some(item => item.id === 'judge_tutorial'));
  assert.equal(Object.hasOwn(publicProfile.data.account.privacy, 'hideGodBureau'), false);
  assert.equal((await h.request(publicPath('/stats', h.target))).data.summary.totalScore, 6);
  assert.equal((await h.request('/api/account', { user: h.target })).data.account.divineOffice.license, saved.data.account.divineOffice.license);
  assert.equal((await save(false)).status, 200);
  const restored = await directory();
  assert.equal(restored.data.judges[0].name, h.target.account.name);
  assert.deepEqual(restored.data.summary, initial.data.summary);
});

test('bureau privacy rejects non-boolean values and legacy privacy updates retain the directory preference', async t => {
  const h = await fixture(t);
  const save = body => h.request('/api/account/privacy', { user: h.target, method: 'POST', body });
  const settings = { hideStats: false, hideAchievements: false, hideGodBureau: true };
  assert.equal((await save(settings)).status, 200);
  for (const hideGodBureau of [null, 0, 1, 'true', 'false', [], {}]) {
    assert.equal((await save({ ...settings, hideGodBureau })).status, 400);
    assert.equal(h.server.accounts.profile(h.target.account.id).privacy.hideGodBureau, true);
  }
  const legacy = await save({ hideStats: true, hideAchievements: false });
  assert.equal(legacy.status, 200);
  assert.deepEqual(legacy.data.account.privacy, { hideStats: true, hideAchievements: false, hideGodBureau: true });
  assert.deepEqual((await h.request('/api/god-bureau')).data.judges, []);
});
