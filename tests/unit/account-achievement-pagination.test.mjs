import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';
import { GAMEPLAY_ACHIEVEMENTS } from '../../lib/gameplay-achievements.mjs';

const PASSWORD = 'Achievement-Paging-Test!2026';
const GAMEPLAY_IDS = Object.keys(GAMEPLAY_ACHIEVEMENTS);
const SUPPRESSED_IDS = new Set(['true_five_virtues_rooster', 'faux_five_virtues_rooster',
  ...(GAMEPLAY_IDS.includes('million_pounds') ? ['golden_miner'] : [])]);
const DISPLAY_IDS = GAMEPLAY_IDS.filter(id => !SUPPRESSED_IDS.has(id));
const HIDDEN_ID = 'divine_five_virtues_rooster';

async function fixture(t, { allEarned = true } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db, { now: () => Date.parse('2026-10-15T00:00:00Z') });
  const user = await accounts.register({ name: '成就分页园长#1234', password: PASSWORD, inviteCode: accounts.bootstrapInvite().code });
  for (const role of ['player', 'judge']) accounts.grantTutorialAchievement(user.account.id, role);
  if (allEarned) {
    const insert = db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)');
    // Reverse unlock order makes canonical page order observably different
    // from the existing profile's chronological ledger order.
    GAMEPLAY_IDS.forEach((id, index) => insert.run(user.account.id, id, new Date(Date.parse('2026-10-14T00:00:00Z') - index * 1000).toISOString()));
    for (const tier of ['founder', 'tavern_founder', 'management', 'sponsor', 'beta']) insert.run(user.account.id, tier, '2026-10-13T00:00:00.000Z');
    accounts.recordDiscussionRewards([{ kind: 'topic_author', sourceId: 'paging-topic', topicId: 'paging-topic', title: '成就分页', name: user.account.name }]);
    const event = db.prepare('INSERT INTO account_achievement_events(account_id,tier,event_key,earned_at) VALUES(?,?,?,?)');
    for (const key of ['first', 'second']) event.run(user.account.id, HIDDEN_ID, key, '2026-10-14T00:00:00.000Z');
  }
  let result;
  const http = createAccountHttp({
    accounts, engine: {}, staticDirectory: '.', bodyJson: async request => request.payload,
    json(response, status, payload) { result = { status, payload }; },
  });
  async function request(path, { method = 'GET', authenticated = true, payload } = {}) {
    const headers = {};
    const response = { setHeader(key, value) { headers[key] = value; } };
    const req = { method, headers: { host: 'localhost', 'content-type': 'application/json' },
      socket: { remoteAddress: '127.0.0.1' }, payload,
      ...(authenticated ? { account: accounts.profile(user.account.id) } : {}) };
    try {
      assert.equal(await http.handle(req, response, new URL(path, 'http://localhost')), true);
      return { ...result, headers };
    } catch (error) { return { status: error.status, code: error.code, headers }; }
  }
  const publicPath = (suffix = '', query = '') => `/api/profile${suffix}?name=${encodeURIComponent(user.account.name)}${query}`;
  return { db, accounts, user, request, publicPath };
}

test('summary opt-in keeps editable identities and tutorials, caps ranked medals, and omits gameplay cards', async t => {
  const h = await fixture(t);
  const before = h.accounts.profile(h.user.account.id);
  const expectedNonGameplay = before.achievements.filter(item => !Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.id));
  const full = await h.request('/api/account');
  assert.deepEqual(full.payload.account, before, 'default account response keeps its existing shape');
  assert.equal(Object.hasOwn(full.payload.account, 'medals'), false);
  for (const path of ['/api/account?achievementView=summary', '/api/auth/me?achievementView=summary', h.publicPath('', '&achievementView=summary')]) {
    const response = await h.request(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers['Cache-Control'], 'private, no-store');
    const account = response.payload.account;
    assert.deepEqual(account.achievements, expectedNonGameplay);
    assert.equal(account.gameplayAchievementTotal, DISPLAY_IDS.length);
    assert.equal(account.medals.length, 15);
    assert.deepEqual(account.medals.slice(0, 9).map(item => item.id), [
      'founder', 'tavern_founder', 'developer', 'management', 'sponsor', 'co_creator', 'beta', 'player_tutorial', 'judge_tutorial',
    ]);
    assert.ok(account.medals.slice(9).every(item => Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.id)));
    assert.ok(account.achievements.every(item => !Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.id)));
  }
  assert.deepEqual((await h.request('/api/auth/me')).payload.account, before);
  assert.deepEqual((await h.request(h.publicPath())).payload.account, h.accounts.publicProfile(h.user.account.name));
  assert.deepEqual((await h.request('/api/auth/me?achievementView=summary', { authenticated: false })).payload, { account: null, enabled: true });
});

test('gameplay pages contain only earned cards in canonical order with upgrades suppressed and a fixed size of six', async t => {
  const h = await fixture(t);
  const first = await h.request('/api/account/gameplay-achievements?pageSize=10000');
  assert.equal(first.status, 200);
  assert.equal(first.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(Object.keys(first.payload).sort(), ['achievements', 'page', 'pageCount', 'pageSize', 'total']);
  assert.deepEqual(first.payload.achievements.map(item => item.id), DISPLAY_IDS.slice(0, 6));
  assert.equal(first.payload.total, DISPLAY_IDS.length);
  assert.equal(first.payload.page, 1);
  assert.equal(first.payload.pageSize, 6);
  assert.equal(first.payload.pageCount, Math.ceil(DISPLAY_IDS.length / 6));
  assert.equal(first.payload.achievements.find(item => item.id === HIDDEN_ID).count, 2);
  const last = await h.request('/api/account/gameplay-achievements?page=9007199254740991');
  assert.equal(last.payload.page, Math.ceil(DISPLAY_IDS.length / 6), 'a safe page past the end is clamped');
  assert.deepEqual(last.payload.achievements.map(item => item.id), DISPLAY_IDS.slice((Math.ceil(DISPLAY_IDS.length / 6) - 1) * 6));
  const ownSerialized = JSON.stringify(first.payload);
  assert.doesNotMatch(ownSerialized, /developer|judge_tutorial|player_tutorial|co_creator|true_five_virtues_rooster|faux_five_virtues_rooster/);
  for (const id of SUPPRESSED_IDS) assert.ok(!first.payload.achievements.some(item => item.id === id));
  const publicPage = await h.request(h.publicPath('/gameplay-achievements'));
  assert.deepEqual(publicPage.payload, first.payload);
});

test('hidden gameplay stays editable for the owner while public pages and summary totals disclose only visible achievements', async t => {
  const h = await fixture(t);
  h.accounts.setAchievementVisibility(h.user.account.id, HIDDEN_ID, true);
  h.accounts.setAchievementVisibility(h.user.account.id, 'developer', true);
  const own = await h.request('/api/account?achievementView=summary');
  assert.ok(own.payload.account.privacy.hiddenAchievementIds.includes(HIDDEN_ID));
  assert.ok(own.payload.account.achievements.some(item => item.id === 'developer'));
  assert.equal(own.payload.account.gameplayAchievementTotal, DISPLAY_IDS.length);
  assert.ok(!own.payload.account.medals.some(item => [HIDDEN_ID, 'developer'].includes(item.id)));
  const ownPage = await h.request('/api/account/gameplay-achievements');
  assert.ok(ownPage.payload.achievements.some(item => item.id === HIDDEN_ID));
  const publicPage = await h.request(h.publicPath('/gameplay-achievements'));
  assert.deepEqual(publicPage.payload.achievements.map(item => item.id), DISPLAY_IDS.filter(id => id !== HIDDEN_ID).slice(0, 6));
  assert.equal(publicPage.payload.total, DISPLAY_IDS.length - 1);
  assert.equal(publicPage.payload.pageCount, Math.ceil((DISPLAY_IDS.length - 1) / 6));
  const publicSummary = await h.request(h.publicPath('', '&achievementView=summary'));
  assert.equal(publicSummary.payload.account.gameplayAchievementTotal, DISPLAY_IDS.length - 1);
  assert.equal(Object.hasOwn(publicSummary.payload.account, 'inviteLabel'), false);
  assert.equal(publicSummary.payload.account.id, h.user.account.id, 'the stable public profile identity is independent of private achievement data');
  assert.ok(!JSON.stringify(publicPage.payload).includes(h.user.account.id));
  for (const response of [publicPage, publicSummary]) {
    const serialized = JSON.stringify(response.payload);
    assert.ok(!serialized.includes(HIDDEN_ID));
    assert.doesNotMatch(serialized, /hiddenAchievementIds|recoveryInviteBound|inviteLimit|passwordSetupRequired|quotaSources/);
    assert.ok(!serialized.includes(h.user.token));
  }
  const restored = await h.request('/api/account/achievements/visibility?achievementView=summary', {
    method: 'POST', payload: { achievementId: HIDDEN_ID, hidden: false },
  });
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.payload.account.privacy.hiddenAchievementIds, ['developer']);
  assert.ok(restored.payload.account.achievements.every(item => !Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.id)));
  assert.equal((await h.request(h.publicPath('/gameplay-achievements'))).payload.total, DISPLAY_IDS.length);
});

test('global public achievement privacy hides every gameplay result and count while certifications stay public', async t => {
  const h = await fixture(t);
  h.accounts.updatePrivacy(h.user.account.id, { hideStats: false, hideAchievements: true });
  for (const id of ['player_tutorial', 'judge_tutorial']) {
    const rejected = await h.request('/api/account/achievements/visibility?achievementView=summary', {
      method: 'POST', payload: { achievementId: id, hidden: true },
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.code, 'ACHIEVEMENT_ALWAYS_PUBLIC');
    const restored = await h.request('/api/account/achievements/visibility?achievementView=summary', {
      method: 'POST', payload: { achievementId: id, hidden: false },
    });
    assert.equal(restored.status, 200);
    assert.ok(restored.payload.account.achievements.some(item => item.id === id));
    assert.ok(restored.payload.account.medals.some(item => item.id === id));
  }
  const publicPage = await h.request(h.publicPath('/gameplay-achievements', '&page=999'));
  assert.deepEqual(publicPage.payload, { achievements: [], total: 0, page: 1, pageSize: 6, pageCount: 1 });
  const publicSummary = (await h.request(h.publicPath('', '&achievementView=summary'))).payload.account;
  assert.deepEqual(publicSummary.achievements.map(item => item.id), ['judge_tutorial', 'player_tutorial']);
  assert.deepEqual(publicSummary.medals, [...publicSummary.achievements].reverse());
  assert.equal(publicSummary.gameplayAchievementTotal, 0);
  assert.ok(!Object.hasOwn(publicSummary, 'inviteLabel'));
  const ownPage = await h.request('/api/account/gameplay-achievements');
  assert.equal(ownPage.payload.total, DISPLAY_IDS.length);
  assert.equal((await h.request('/api/account?achievementView=summary')).payload.account.canJudge, true);
});

test('new accounts disclose no unearned cards and empty pages remain well formed', async t => {
  const h = await fixture(t, { allEarned: false });
  for (const path of ['/api/account/gameplay-achievements?page=10', h.publicPath('/gameplay-achievements', '&page=10')]) {
    assert.deepEqual((await h.request(path)).payload, { achievements: [], total: 0, page: 1, pageSize: 6, pageCount: 1 });
  }
  const summary = (await h.request('/api/account?achievementView=summary')).payload.account;
  assert.equal(summary.gameplayAchievementTotal, 0);
  assert.ok(summary.medals.every(item => !Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.id)));
});

test('gameplay page routes validate positive safe integers, require authentication, and reject mutations', async t => {
  const h = await fixture(t);
  for (const page of ['', '0', '-1', '1.5', 'NaN', 'Infinity', '1e2', '01', '9007199254740992', ' 1', '1\n']) {
    for (const path of [`/api/account/gameplay-achievements?page=${encodeURIComponent(page)}`, h.publicPath('/gameplay-achievements', '&page=' + encodeURIComponent(page))]) {
      const response = await h.request(path);
      assert.equal(response.status, 400, path);
      assert.equal(response.headers['Cache-Control'], 'private, no-store');
    }
  }
  for (const path of ['/api/account/gameplay-achievements', h.publicPath('/gameplay-achievements')]) {
    const denied = await h.request(path, { authenticated: false });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers['Cache-Control'], 'private, no-store');
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) {
      const response = await h.request(path, { method });
      assert.equal(response.status, 405, `${method} ${path}`);
      assert.equal(response.headers.Allow, 'GET');
    }
  }
  assert.equal((await h.request('/api/auth/me', { method: 'POST' })).status, 405);
  assert.equal((await h.request('/api/profile/gameplay-achievements')).status, 400);
  assert.equal((await h.request('/api/profile/gameplay-achievements?name=' + encodeURIComponent('不存在#4321'))).status, 404);
  const stats = await h.request('/api/account/achievements');
  assert.deepEqual(stats.payload, h.accounts.achievementStats(), 'the existing global statistics endpoint is unchanged');
});
