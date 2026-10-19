import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-tutorial-version-'));
  let server, account, cookie, versions = { player: 1, judge: 1 }, time = 0;
  const start = async () => {
    server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
      tutorialVersions: () => versions, demoOptions: { now: () => time, random: () => 0 } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
  };
  const stop = async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  };
  const request = async (path, { body, method = body === undefined ? 'GET' : 'POST', actor, ownerCookie = cookie } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { ...(ownerCookie ? { Cookie: ownerCookie } : {}),
        ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const registered = await request('/api/auth/register', { body: {
    name: '裁判版本验证#1000', password: 'Tutorial-Version!2026', inviteCode: invite.code,
  } });
  assert.equal(registered.status, 201);
  account = registered.body.account;
  cookie = registered.headers.getSetCookie().find(value => value.startsWith('zoo_account=')).split(';')[0];
  return { account, request, get server() { return server; }, get cookie() { return cookie; },
    setVersions: value => { versions = value; }, advance: () => { time += 2500; },
    restart: async () => { await stop(); await start(); },
  };
}

test('expired referee certificates revoke HTTP and live session authority while allowing retraining and persisted validated renewal', async t => {
  const f = await fixture(t), accounts = f.server.accounts, id = f.account.id;
  accounts.recordTutorialPass(id, 'judge'); accounts.grantTutorialAchievement(id, 'judge');
  const originalAchievements = accounts.profile(id).achievements;
  const issued = await f.request('/api/session', { body: { role: 'judge' } });
  assert.equal(issued.status, 201);
  const actor = issued.body;
  const live = createAccountHttp({ accounts, engine: f.server.tournamentEngine });
  const liveRequest = { accountToken: decodeURIComponent(f.cookie.slice('zoo_account='.length)), actorToken: actor.token };
  assert.equal(live.live(liveRequest), true);
  f.setVersions({ player: 2, judge: 3 });
  assert.equal((await f.request('/api/auth/me')).body.account.canJudge, true);
  assert.equal((await f.request('/api/session', { actor })).status, 200);
  f.setVersions({ player: 2, judge: 4 });
  const expired = (await f.request('/api/account')).body.account;
  assert.equal(expired.canJudge, false);
  assert.equal(expired.judgeCertificate.expired, true);
  assert.deepEqual(expired.tutorialVersions, { player: 2, judge: 4 });
  assert.equal(expired.tutorialCompletions.judge.version, 1);
  assert.deepEqual(expired.achievements, originalAchievements);
  assert.equal(live.live(liveRequest), false);
  for (const result of [
    await f.request('/api/session', { actor }),
    await f.request('/api/session', { body: { role: 'judge' } }),
    await f.request('/api/rooms', { actor, body: { title: '旧裁判证不能开房' } }),
  ]) {
    assert.equal(result.status, 403);
    assert.equal(result.body.code, 'JUDGE_TUTORIAL_REQUIRED');
  }
  const newInvite = accounts.createInvite(id);
  const newUser = await accounts.register({ name: '首次裁判学员#2000', password: 'Tutorial-Version!2026', inviteCode: newInvite.code });
  const blocked = await f.request('/api/demo/rooms', { ownerCookie: `zoo_account=${newUser.token}`, body: { mode: 'judge' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'JUDGE_PLAYER_ROUNDS_REQUIRED');
  const demo = await f.request('/api/demo/rooms', { body: { mode: 'judge' } });
  assert.equal(demo.status, 201, 'previously certified referees retrain even with zero player history');
  assert.equal((await f.request('/api/auth/me')).body.account.canJudge, false, 'entering lessons is not a pass');
  // The trusted tutorial controller uses these methods after validating a pass.
  // Keep simulator completion outside this focused authorization test.
  accounts.recordTutorialPass(id, 'judge');
  accounts.grantTutorialAchievement(id, 'judge');
  const renewed = (await f.request('/api/auth/me')).body.account;
  assert.equal(renewed.canJudge, true);
  assert.equal(renewed.judgeCertificate.completedVersion, 4);
  assert.equal(renewed.judgeCertificate.expired, false);
  assert.deepEqual(renewed.achievements, originalAchievements);
  assert.equal(live.live(liveRequest), true);
  assert.equal((await f.request('/api/session', { body: { role: 'judge' } })).status, 201);
  await f.restart();
  const restored = (await f.request('/api/account')).body.account;
  assert.equal(restored.canJudge, true);
  assert.deepEqual(restored.tutorialCompletions, renewed.tutorialCompletions);
  assert.deepEqual(restored.achievements, originalAchievements);
});
