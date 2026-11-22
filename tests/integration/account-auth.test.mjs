import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

const PASSWORD = 'Only-A-Test!2026';
async function fixture(t, state, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-account-http-'));
  const dataFile = join(directory, 'rooms.json');
  if (state) await writeFile(dataFile, JSON.stringify(state));
  const server = await createServer({ dataFile, mengConfig: null, presenceGraceMs: 3600000, ...options });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  async function request(path, { cookie, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
    const response = await fetch(origin + path, { method, redirect: 'manual', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, headers: response.headers, cookie: response.headers.getSetCookie().find(item => item.startsWith('zoo_account='))?.split(';')[0] };
  }
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  return { server, origin, request, invite, dataFile };
}
async function developer(h, { judge = false } = {}) {
  const result = await h.request('/api/auth/register', { body: { name: '开发者#1234', password: PASSWORD, inviteCode: h.invite.code } });
  assert.equal(result.status, 201);
  // Seed unrelated room/archive fixtures with a previously earned certificate.
  // Graduation itself is exercised through the complete demo HTTP flow below.
  if (judge) h.server.accounts.grantTutorialAchievement(result.data.account.id, 'judge');
  return result;
}

function draftSelection(room, playerId) {
  const unavailable = new Set([
    ...Object.entries(room.current.picks).filter(([id]) => id !== playerId).map(([, role]) => role),
    ...Object.entries(room.current.bans).filter(([id]) => id !== playerId).flatMap(([, roles]) => roles),
  ]);
  const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => !unavailable.has(role));
  const roles = [...(room.current.bans[playerId] ?? [])];
  const roleId = room.current.picks[playerId] ?? available.find(role => ![8, 9].includes(role) && !roles.includes(role));
  const count = room.current.banOrder.indexOf(playerId) + 1;
  for (const role of available) {
    if (roles.length === count) break;
    if (role !== roleId && !roles.includes(role)) roles.push(role);
  }
  return { roleId, roles };
}

async function completeTutorial(h, user, mode, advance) {
  const created = await h.request('/api/demo/rooms', { cookie: user.cookie, method: 'POST' });
  assert.equal(created.status, 201, 'the browser creates tutorials with a bodyless POST');
  const path = `/api/demo/rooms/${created.data.room.id}`;
  const headers = { Authorization: `Bearer ${created.data.session.token}` };
  let room = created.data.room;
  const act = async payload => {
    const result = await h.request(`${path}/actions`, { cookie: user.cookie, headers, body: payload });
    assert.equal(result.status, 200, `${mode} ${room.phase}: ${JSON.stringify(result.data)}`);
    return room = result.data.room;
  };
  await act({ type: 'demo_mode', mode });
  if (room.demo.observer && room.demo.paused) await act({ type: 'demo_resume' });
  for (let step = 0; step < 1400; step++) {
    assert.equal(room.demo.error, '', `${mode}: ${room.phase}`);
    if (room.phase === 'finished') return { room, path, headers };
    const operation = room.demo.automation, guide = room.demo.guide;
    if (operation) {
      if (!operation.manual) await act({ type: 'demo_auto', automationKey: operation.key });
      else if (guide?.manualDraft && guide.step === 'operate') {
        await act({ type: 'stage_draft', playerId: guide.playerId, ...draftSelection(room, guide.playerId), confirmed: true, revision: room.revision });
      } else if (guide?.manualPick && guide.step === 'ready') {
        await act({ type: 'confirm_pick_animal', playerId: guide.playerId,
          draftRound: room.roundNumber, expectedRoleId: room.current.picks[guide.playerId], ready: true, revision: room.revision });
      } else if (guide?.manualPick && guide.step === 'operate') {
        const unavailable = new Set([...Object.values(room.current.picks), ...Object.values(room.current.bans).flat()]);
        const roleId = guide.targetRoleId ?? room.current.picks[guide.playerId]
          ?? Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).find(role => ![8, 9].includes(role) && !unavailable.has(role));
        await act({ type: 'pick', playerId: guide.playerId, roleId, revision: room.revision });
      } else if (guide?.kind === 'orientation' && guide.step === 'seats') await act({ type: 'join', seat: 7, revision: room.revision });
      else if (guide?.kind === 'orientation' && guide.step === 'fill') await act({ type: 'demo_fill' });
      else if (mode === 'judge' && guide?.kind === 'orientation' && guide.step === 'room-setup') await act({ type: 'draw', revision: room.revision });
      else if (mode === 'judge' && guide?.kind === 'god' && guide.step === 'operate' && room.phase === 'draw') {
        await act({ type: 'choose_god_role', roleId: guide.payload.roleId, revision: room.revision });
      } else if (guide?.kind === 'refresh' && guide.step === 'refresh') {
        advance(Math.max(0, (Date.parse(room.animalRefresh?.opensAt || 0) || 0)));
        await act({ type: 'refresh_animal', operationId: `tutorial-refresh-${room.id}-${step}`,
          expectedRoleId: room.current.picks[room.demo.viewerPlayerId], revision: room.revision });
      } else if (guide?.kind === 'refresh' && guide.step === 'ready') {
        advance(Math.max(0, (Date.parse(room.animalRefresh?.opensAt || 0) || 0)));
        await act({ type: 'confirm_draw_animal', expectedRoleId: room.current.picks[room.demo.viewerPlayerId], revision: room.revision });
      } else if (mode === 'judge' && guide?.kind === 'orientation' && guide.step === 'identities-confirm') await act({ type: 'advance', revision: room.revision });
      else if (guide?.kind === 'settlement' && guide.step === 'adjustment') {
        await act({ type: 'adjust', playerId: guide.playerId, value: -3, note: '教程裁判修正练习', revision: room.revision });
      } else if (['guide', 'bot'].includes(operation.kind)) await act({ type: 'demo_next', guideKey: operation.guideKey || operation.key });
      else await act({ ...operation.payload, revision: room.revision });
    }
    advance(2500);
    const polled = await h.request(path, { cookie: user.cookie, headers });
    assert.equal(polled.status, 200);
    room = polled.data.room;
  }
  assert.fail(`${mode} tutorial stalled: ${JSON.stringify({ phase: room.phase, demo: room.demo })}`);
}

test('default service gates all pages, APIs and static assets before loading the inline authentication document', async t => {
  const h = await fixture(t);
  for (const path of ['/', '/manual.html#reflection-rules', '/arena?r=ABC123', '/discussions?topic=x', '/profile', '/meng/']) {
    const response = await h.request(path); assert.equal(response.status, 303, path);
    const redirect = new URL(response.headers.get('location'), h.origin);
    assert.equal(redirect.pathname, '/auth'); assert.ok(redirect.searchParams.get('returnTo').startsWith('/'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const path of ['/assets/forest-entry/loader-poster.webp', '/css/styles.css', '/js/roles.js', '/manual.pdf', '/api/info', '/api/rooms', '/api/discussions', '/api/demo/rooms', '/api/account/stats', '/api/account/animals', '/favicon.ico']) assert.equal((await h.request(path)).status, 401, path);
  const auth = await h.request('/auth?returnTo=%2Farena%3Fr%3DABC123');
  assert.equal(auth.status, 200); assert.match(auth.data, /身份认证/); assert.match(auth.data, /All Rights Reserved/);
  assert.doesNotMatch(auth.data, /<(?:script|img|iframe)\b[^>]*\bsrc\s*=/i);
  assert.doesNotMatch(auth.data, /<link\b[^>]*href\s*=\s*["'](?!data:)/i);
  assert.doesNotMatch(auth.data, /@import|url\(\s*["']?https?:/i);
  assert.match(auth.headers.get('content-security-policy'), /default-src 'none'/);
});

test('short invitation links redirect to the authentication flow with the pasted code', async t => {
  const h = await fixture(t);
  const response = await h.request('/i?=ABC123');
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/auth?redeem=1#invite=ABC123');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const missing = await h.request('/i');
  assert.equal(missing.status, 303);
  assert.equal(missing.headers.get('location'), '/auth?redeem=1');
});

test('a registered identity uses its account name and cannot referee through a legacy bearer without tutorial certification', async t => {
  const h = await fixture(t), dev = await developer(h);
  const player = await h.request('/api/session', { cookie: dev.cookie, body: { role: 'player' } });
  assert.equal(player.status, 201);
  assert.equal(player.data.name, dev.data.account.name);
  assert.equal((await h.request('/api/session', { cookie: dev.cookie, body: { role: 'judge' } })).data.code, 'JUDGE_TUTORIAL_REQUIRED');
  assert.equal((await h.request('/api/session', { cookie: dev.cookie, body: { role: 'player', name: '冒充他人#4321' } })).status, 403);
  const legacy = h.server.tournamentEngine.createSession({ name: dev.data.account.name, role: 'judge' });
  const legacyRoom = h.server.tournamentEngine.createRoom(legacy.token, { title: '旧裁判房间' });
  const headers = { Authorization: `Bearer ${legacy.token}` };
  for (const path of ['/api/session', '/api/rooms', `/api/rooms/${legacyRoom.id}`, `/api/rooms/${legacyRoom.id}/events`]) {
    const blocked = await h.request(path, { cookie: dev.cookie, headers });
    assert.equal(blocked.status, 403, path);
    assert.equal(blocked.data.code, 'JUDGE_TUTORIAL_REQUIRED');
  }
  assert.equal((await h.request('/api/rooms', { cookie: dev.cookie, headers, body: { title: '越权赛事' } })).status, 403);
  assert.equal((await h.request(`/api/rooms/${legacyRoom.id}/actions`, { cookie: dev.cookie, headers, body: { type: 'dissolve_room', revision: legacyRoom.revision } })).status, 403);
  const switched = await h.request('/api/session', { cookie: dev.cookie, headers, body: { role: 'player' } });
  assert.equal(switched.status, 201, 'an uncertified legacy referee can still register as a player');
});

test('tutorial rooms bind their creating account and cannot switch modes or finish early to claim certification', async t => {
  const h = await fixture(t), dev = await developer(h);
  const invite = await h.request('/api/account/invites', { cookie: dev.cookie, body: {} });
  const second = await h.request('/api/auth/register', { body: { name: '另一账户#5566', password: PASSWORD, inviteCode: invite.data.invite.code } });
  const created = await h.request('/api/demo/rooms', { cookie: dev.cookie, body: {} });
  const path = `/api/demo/rooms/${created.data.room.id}`, headers = { Authorization: `Bearer ${created.data.session.token}` };
  assert.equal((await h.request(path, { cookie: second.cookie, headers })).status, 403);
  assert.equal((await h.request(`${path}/actions`, { cookie: second.cookie, headers, body: { type: 'demo_mode', mode: 'judge' } })).status, 403);
  const mode = await h.request(`${path}/actions`, { cookie: dev.cookie, headers, body: { type: 'demo_mode', mode: 'player' } });
  assert.equal(mode.status, 200);
  for (const type of ['settle_match', 'add_overtime']) {
    assert.equal((await h.request(`${path}/actions`, { cookie: dev.cookie, headers, body: { type, revision: mode.data.room.revision } })).status, 409);
  }
  assert.equal((await h.request(`${path}/actions`, { cookie: dev.cookie, headers, body: { type: 'demo_mode', mode: 'judge' } })).status, 403);
  assert.equal((await h.request('/api/account/achievements', { cookie: dev.cookie, body: { id: 'judge_tutorial' } })).status, 404);
  assert.equal((await h.request('/api/auth/me', { cookie: dev.cookie })).data.account.canJudge, false);
});

test('complete player and referee tutorials persist separate graduation certificates and unlock referee identity', async t => {
  let now = 0;
  const h = await fixture(t, null, { demoOptions: { now: () => now, random: () => 0 } }), dev = await developer(h);
  const advance = ms => { now += ms; };
  const player = await completeTutorial(h, dev, 'player', advance);
  assert.equal(player.room.rounds.length, 3);
  assert.equal(player.room.demo.graduation.id, 'player_tutorial');
  let account = (await h.request('/api/auth/me', { cookie: dev.cookie })).data.account;
  assert.equal(account.canJudge, false);
  assert.ok(account.achievements.some(item => item.id === 'player_tutorial'));
  const history = {
    id: 'certification-player-history', phase: 'settlement', title: '真实选手比赛', roundNumber: 3,
    players: [{ id: 'certification-player', name: dev.data.account.name }],
    rounds: [1, 2].map(number => ({ number, confirmedAt: '2026-10-12T00:00:00Z', picks: { 'certification-player': 1 },
      results: [{ playerId: 'certification-player', rank: 4, finalScore: 0 }] })),
  };
  h.server.accounts.db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(history.id, JSON.stringify(history));
  h.server.historyIdentities.syncRoom(history);
  const blocked = await h.request('/api/demo/rooms', { cookie: dev.cookie, body: { mode: 'judge' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'JUDGE_PLAYER_ROUNDS_REQUIRED');
  assert.equal((await h.request('/api/auth/me', { cookie: dev.cookie })).data.account.canJudge, false);
  assert.equal((await h.request('/api/session', { cookie: dev.cookie, body: { role: 'judge' } })).status, 403);
  const progress = (await h.request('/api/account', { cookie: dev.cookie })).data.account.judgeCertification;
  assert.deepEqual(progress, { requiredPlayerRounds: 3, completedPlayerRounds: 2 });
  history.rounds.push({ ...history.rounds[0], number: 3 });
  h.server.accounts.db.prepare('UPDATE account_match_history SET state = ? WHERE room_id = ?').run(JSON.stringify(history), history.id);
  h.server.historyIdentities.syncRoom(history);
  const judge = await completeTutorial(h, dev, 'judge', advance);
  assert.equal(judge.room.rounds.length, 3);
  assert.equal(judge.room.demo.graduation.id, 'judge_tutorial');
  assert.equal(judge.room.demo.graduation.title, '裁判教程毕业认证');
  const original = judge.room.demo.graduation;
  advance(5000);
  assert.deepEqual((await h.request(judge.path, { cookie: dev.cookie, headers: judge.headers })).data.room.demo.graduation, original);
  account = (await h.request('/api/auth/me', { cookie: dev.cookie })).data.account;
  assert.equal(account.canJudge, true);
  h.server.accounts.db.prepare('DELETE FROM account_match_history WHERE room_id = ?').run(history.id);
  assert.equal((await h.request('/api/auth/me', { cookie: dev.cookie })).data.account.canJudge, true, 'existing certification is retained without recalculating the requirement');
  assert.equal(account.achievements.filter(item => item.id.endsWith('_tutorial')).length, 2);
  const actor = await h.request('/api/session', { cookie: dev.cookie, body: { role: 'judge' } });
  assert.equal(actor.status, 201);
  const room = await h.request('/api/rooms', { cookie: dev.cookie, headers: { Authorization: `Bearer ${actor.data.token}` }, body: { title: '毕业后的赛事' } });
  assert.equal(room.status, 201);
});

test('a stored legacy referee tutorial pass unlocks after three real games without reopening its demo', async t => {
  const h = await fixture(t), dev = await developer(h);
  h.server.accounts.recordTutorialCompletion(dev.data.account.id, 'judge');
  const history = { id: 'legacy-tutorial-history', phase: 'settlement', title: '真实对局', roundNumber: 3,
    players: [{ id: 'legacy-player', name: dev.data.account.name }],
    rounds: [1, 2].map(number => ({ number, confirmedAt: '2026-10-12T00:00:00Z', picks: { 'legacy-player': 1 },
      results: [{ playerId: 'legacy-player', rank: 4, finalScore: 0 }] })) };
  h.server.accounts.db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(history.id, JSON.stringify(history));
  h.server.historyIdentities.syncRoom(history);
  assert.equal((await h.request('/api/auth/me', { cookie: dev.cookie })).data.account.canJudge, false);
  history.rounds.push({ ...history.rounds[0], number: 3 });
  h.server.accounts.db.prepare('UPDATE account_match_history SET state=? WHERE room_id=?').run(JSON.stringify(history),history.id);
  h.server.historyIdentities.syncRoom(history);
  const account = (await h.request('/api/auth/me', { cookie: dev.cookie })).data.account;
  assert.equal(account.canJudge, true);
  assert.equal(account.achievements.filter(item => item.id === 'judge_tutorial').length, 1);
  assert.equal((await h.request('/api/session', { cookie: dev.cookie, body: { role: 'judge' } })).status, 201);
  const again = (await h.request('/api/auth/me', { cookie: dev.cookie })).data.account;
  assert.deepEqual(again.achievements, account.achievements);
});

test('ordinary accounts cannot bypass referee prerequisites or access management demo modes', async t => {
  const h = await fixture(t), dev = await developer(h);
  const invite = await h.request('/api/account/invites', { cookie: dev.cookie, body: {} });
  const user = await h.request('/api/auth/register', { body: { name: '教程新手#1234', password: PASSWORD, inviteCode: invite.data.invite.code } });
  const me = (await h.request('/api/auth/me', { cookie: user.cookie })).data.account;
  assert.equal(me.canUseDemoRooms, false);
  assert.deepEqual(me.judgeCertification, { requiredPlayerRounds: 3, completedPlayerRounds: 0 });
  const created = await h.request('/api/demo/rooms', { cookie: user.cookie, method: 'POST' });
  assert.equal(created.status, 201, 'the browser creates tutorials with a bodyless POST');
  const path = `/api/demo/rooms/${created.data.room.id}/actions`;
  const headers = { Authorization: `Bearer ${created.data.session.token}` };
  for (const mode of ['judge', 'test', 'auto']) {
    const denied = await h.request(path, { cookie: user.cookie, headers, body: { type: 'demo_mode', mode } });
    assert.equal(denied.status, 403, mode);
    assert.equal(denied.data.code, mode === 'judge' ? 'JUDGE_PLAYER_ROUNDS_REQUIRED' : 'DEMO_MANAGEMENT_REQUIRED');
  }
  assert.equal((await h.request(path, { cookie: user.cookie, headers, body: { type: 'demo_mode', mode: 'player' } })).status, 200);
  h.server.accounts.grantTutorialAchievement(user.data.account.id, 'judge');
  assert.equal((await h.request('/api/auth/me', { cookie: user.cookie })).data.account.canUseDemoRooms, false, 'referee certification is not management authority');
  for (const mode of ['auto', 'test']) {
    assert.equal((await h.request('/api/demo/rooms', { cookie: user.cookie, body: { mode } })).status, 403);
  }
  assert.equal((await h.request('/api/auth/me', { cookie: dev.cookie })).data.account.canUseDemoRooms, true);
});

test('automatic and test observation complete without awarding tutorial certificates', async t => {
  let now = 0;
  const h = await fixture(t, null, { demoOptions: { now: () => now, random: () => 0 } }), dev = await developer(h);
  for (const mode of ['auto', 'test']) {
    const complete = await completeTutorial(h, dev, mode, ms => { now += ms; });
    assert.equal(complete.room.demo.graduation, null);
  }
  const account = (await h.request('/api/auth/me', { cookie: dev.cookie })).data.account;
  assert.equal(account.canJudge, false);
  assert.equal(account.achievements.some(item => item.id.endsWith('_tutorial')), false);
});

test('invite registration, passwords and HttpOnly session unlock pages and preserve the room destination', async t => {
  const h = await fixture(t), dev = await developer(h);
  assert.match(dev.headers.get('set-cookie'), /HttpOnly/); assert.match(dev.headers.get('set-cookie'), /SameSite=Lax/);
  assert.equal(dev.data.account.inviteTier, 'developer'); assert.equal(dev.data.account.remaining, null);
  assert.equal(JSON.stringify(dev.data).includes(PASSWORD), false); assert.equal(Object.hasOwn(dev.data, 'token'), false);
  for (const path of ['/', '/profile', '/arena?r=ABC123', '/discussions', '/css/styles.css']) assert.equal((await h.request(path, { cookie: dev.cookie })).status, 200, path);
  const returned = await h.request('/auth?returnTo=%2Farena%3Fr%3DABC123', { cookie: dev.cookie });
  assert.equal(returned.status, 303); assert.equal(returned.headers.get('location'), '/arena?r=ABC123');
  assert.equal((await h.request('/auth?returnTo=//evil.example', { cookie: dev.cookie })).headers.get('location'), '/');
  assert.equal((await h.request('/api/auth/login', { body: { name: dev.data.account.name, password: 'Wrong-Password2026' } })).status, 401);
  assert.equal((await h.request('/api/auth/login', { body: { name: dev.data.account.name, password: PASSWORD } })).status, 200);
});

test('ordinary accounts can redeem permission upgrades; children cannot distribute and quotas/expiry are server enforced', async t => {
  const h = await fixture(t), dev = await developer(h);
  const invite = (await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'ordinary' } })).data.invite;
  const user = await h.request('/api/auth/register', { body: { name: '普通玩家#1000', password: PASSWORD, inviteCode: invite.code } });
  assert.equal(user.status, 201); assert.equal(user.data.account.canInvite, false);
  assert.equal((await h.request('/api/account/invites', { cookie: user.cookie, body: {} })).status, 403);
  const upgrade = (await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'beta' } })).data.invite;
  const upgraded = await h.request('/api/account/redeem', { cookie: user.cookie, body: { inviteCode: upgrade.code } });
  assert.equal(upgraded.status, 200); assert.equal(upgraded.data.account.remaining, 2);
  for (let index = 0; index < 2; index++) {
    const child = await h.request('/api/account/invites', { cookie: user.cookie, body: { tier: 'ordinary', expiresAt: null } });
    assert.equal(child.status, 201); assert.ok(Date.parse(child.data.invite.expiresAt) - Date.now() < 7 * 86400000 + 1000);
  }
  assert.equal((await h.request('/api/account/invites', { cookie: user.cookie, body: {} })).status, 403);
  assert.equal((await h.request('/api/account/invites', { cookie: user.cookie, body: { tier: 'developer' } })).status, 403);
  assert.equal((await h.request('/api/auth/register', { body: { name: '重复兑换#1234', password: PASSWORD, inviteCode: invite.code } })).status, 400);
});

test('management accounts redeem sponsor and beta identities through their existing cookie and spend the combined quota', async t => {
  const h = await fixture(t), dev = await developer(h);
  const invitation = async tier => {
    const result = await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier } });
    assert.equal(result.status, 201);
    return result.data.invite;
  };
  const management = await invitation('management');
  const member = await h.request('/api/auth/register', { body: { name: '多重身份#1234', password: PASSWORD, inviteCode: management.code } });
  assert.equal(member.status, 201);
  for (let count = 0; count < 8; count++) {
    assert.equal((await h.request('/api/account/invites', { cookie: member.cookie, body: {} })).status, 201);
  }
  assert.equal((await h.request('/api/account/invites', { cookie: member.cookie, body: {} })).status, 403);
  for (const [tier, limit] of [['sponsor', 13], ['beta', 15]]) {
    const invite = await invitation(tier);
    const redeemed = await h.request('/api/account/redeem', { cookie: member.cookie, body: { inviteCode: invite.code } });
    assert.equal(redeemed.status, 200);
    assert.equal(redeemed.data.account.inviteTier, 'management');
    assert.equal(redeemed.data.account.inviteLimit, limit);
    assert.equal(redeemed.data.account.issued, 8);
    assert.equal(redeemed.data.account.remaining, limit - 8);
  }
  const profile = await h.request('/api/account', { cookie: member.cookie });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.account.inviteLimit, 15);
  assert.deepEqual(new Set(profile.data.account.achievements.map(item => item.id)), new Set(['management', 'sponsor', 'beta']));
  const duplicate = await invitation('sponsor');
  const rejected = await h.request('/api/account/redeem', { cookie: member.cookie, body: { inviteCode: duplicate.code } });
  assert.equal(rejected.status, 409);
  const issued = await h.request('/api/account', { cookie: dev.cookie });
  assert.equal(issued.data.invites.find(item => item.id === duplicate.id).status, 'active');
  for (let count = 8; count < 15; count++) {
    assert.equal((await h.request('/api/account/invites', { cookie: member.cookie, body: {} })).status, 201);
  }
  assert.equal((await h.request('/api/account/invites', { cookie: member.cookie, body: {} })).status, 403);
  const developerInvite = await invitation('developer');
  const upgraded = await h.request('/api/account/redeem', { cookie: member.cookie, body: { inviteCode: developerInvite.code } });
  assert.equal(upgraded.status, 200);
  assert.equal(upgraded.data.account.inviteTier, 'developer');
  assert.equal(upgraded.data.account.inviteLimit, null);
  assert.equal(upgraded.data.account.remaining, null);
  assert.equal(upgraded.data.account.issued, 15);
  assert.deepEqual(new Set(upgraded.data.account.achievements.map(item => item.id)), new Set(['management', 'sponsor', 'beta', 'developer']));
  assert.equal((await h.request('/api/account/invites', { cookie: member.cookie, body: { tier: 'management' } })).status, 201);
});

test('distinct zoo promoter codes each grant 100 ordinary invitations and share one messenger achievement', async t => {
  const h = await fixture(t), dev = await developer(h);
  const issue = async (tier = 'zoo_promoter') => {
    const result = await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier } });
    assert.equal(result.status, 201);
    return result.data.invite;
  };
  const first = await issue();
  assert.equal(first.label, '动物园宣发');
  const member = await h.request('/api/auth/register', {
    body: { name: '宣发园长#1700', password: PASSWORD, inviteCode: first.code },
  });
  assert.equal(member.status, 201);
  const { cookie } = member;
  const id = member.data.account.id;
  const redeem = invite => h.request('/api/account/redeem', { cookie, body: { inviteCode: invite.code } });
  const revoke = invite => h.request(`/api/account/invites/${invite.id}/revoke`, { cookie: dev.cookie, body: {} });
  const profile = () => h.server.accounts.profile(id);
  assert.equal(profile().inviteTier, 'zoo_promoter');
  assert.equal(profile().remaining, 100);
  const [messenger] = member.data.account.achievements;
  assert.equal(messenger.id, 'zoo_promoter');
  assert.equal(messenger.title, '动物园信使');
  assert.equal((await h.request('/api/account/invites', { cookie, body: { tier: 'zoo_promoter' } })).status, 403);
  for (let i = 0; i < 100; i++) assert.equal(h.server.accounts.createInvite(id).tier, 'ordinary');
  assert.equal((await h.request('/api/account/invites', { cookie, body: {} })).data.code, 'INVITE_QUOTA');

  const second = await issue();
  const attempts = await Promise.all([redeem(second), redeem(second)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 400]);
  assert.equal(profile().inviteLimit, 200);
  assert.equal(profile().remaining, 100);
  assert.deepEqual(profile().quotaSources, [{ id: 'zoo_promoter', label: '动物园宣发', count: 2, amount: 200 }]);
  assert.deepEqual(profile().achievements, [messenger]);
  const holders = () => h.server.accounts.achievementStats().achievements.find(item => item.id === 'zoo_promoter').unlockedPlayers;
  assert.equal(holders(), 1);
  h.server.accounts.setAchievementVisibility(id, 'zoo_promoter', true);
  assert.deepEqual(h.server.accounts.publicProfile(member.data.account.name).achievements, []);
  assert.equal(holders(), 1);
  h.server.accounts.reconcileAchievementNotifications(id);
  const notices = (await h.request('/api/account/notifications', { cookie })).data.items;
  assert.equal(notices.filter(item => item.title === '获得成就 · 动物园信使').length, 1);
  for (let i = 0; i < 100; i++) h.server.accounts.createInvite(id);
  assert.equal((await h.request('/api/account/invites', { cookie, body: {} })).data.code, 'INVITE_QUOTA');

  assert.equal((await redeem(await issue('sponsor'))).data.account.inviteLimit, 205);
  assert.equal((await revoke(first)).status, 200);
  assert.equal((await revoke(first)).status, 200);
  assert.equal(profile().inviteLimit, 105);
  assert.equal(profile().remaining, 0);
  assert.equal(profile().inviteTier, 'zoo_promoter');
  assert.deepEqual(profile().achievements.find(item => item.id === 'zoo_promoter'), messenger);
  assert.equal((await revoke(second)).status, 200);
  assert.equal(profile().inviteLimit, 5);
  assert.equal(holders(), 0);
  assert.equal(profile().inviteTier, 'sponsor');
  assert.deepEqual(profile().achievements.map(item => item.id), ['sponsor']);
  assert.equal((await redeem(first)).status, 400);
});

test('friendship invitations are exclusive to their issuer, grant five child invites and stack without an achievement', async t => {
  const h = await fixture(t);
  const owner = await h.request('/api/auth/register', { body: { name: 'PinkYuDeer#5929', password: PASSWORD, inviteCode: h.invite.code } });
  assert.equal(owner.status, 201);
  assert.equal(owner.data.account.canIssueFriendship, true);
  const invitation = async tier => {
    const result = await h.request('/api/account/invites', { cookie: owner.cookie, body: { tier } });
    assert.equal(result.status, 201);
    return result.data.invite;
  };
  const otherDevInvite = await invitation('developer');
  const otherDev = await h.request('/api/auth/register', { body: { name: '其他开发者#1234', password: PASSWORD, inviteCode: otherDevInvite.code } });
  assert.equal(otherDev.status, 201);
  assert.equal(otherDev.data.account.canIssueFriendship, false);
  assert.equal((await h.request('/api/account/invites', { cookie: otherDev.cookie, body: { tier: 'friendship' } })).status, 403);
  const friendship = await invitation('friendship');
  assert.equal(friendship.tier, 'friendship');
  assert.equal(friendship.label, '友情');
  const member = await h.request('/api/auth/register', { body: { name: '友情玩家#1234', password: PASSWORD, inviteCode: friendship.code } });
  assert.equal(member.status, 201);
  assert.equal(member.data.account.inviteTier, 'ordinary');
  assert.equal(member.data.account.inviteLimit, 5);
  assert.equal(member.data.account.hasFriendshipInvite, true);
  assert.deepEqual(member.data.account.achievements, []);
  assert.equal((await h.request('/api/account/invites', { cookie: member.cookie, body: { tier: 'friendship' } })).status, 403);
  let child;
  for (let count = 0; count < 5; count++) {
    const result = await h.request('/api/account/invites', { cookie: member.cookie, body: {} });
    assert.equal(result.status, 201);
    assert.equal(result.data.invite.tier, 'ordinary');
    child = result.data.invite;
  }
  assert.equal((await h.request('/api/account/invites', { cookie: member.cookie, body: {} })).status, 403);
  const childUser = await h.request('/api/auth/register', { body: { name: '友情子玩家#1234', password: PASSWORD, inviteCode: child.code } });
  assert.equal(childUser.status, 201);
  assert.equal(childUser.data.account.inviteLimit, 0);
  assert.equal(childUser.data.account.hasFriendshipInvite, false);
  const additional = await invitation('friendship');
  const increased = await h.request('/api/account/redeem', { cookie: member.cookie, body: { inviteCode: additional.code } });
  assert.equal(increased.status, 200);
  assert.equal(increased.data.account.inviteLimit, 10);
  assert.equal(increased.data.account.remaining, 5);
  assert.equal(increased.data.account.friendshipInviteCount, 2);
  assert.deepEqual(increased.data.account.achievements, []);
  assert.equal((await h.request('/api/account/redeem', { cookie: member.cookie, body: { inviteCode: additional.code } })).status, 400);
  const ownerProfile = await h.request('/api/account', { cookie: owner.cookie });
  assert.equal(ownerProfile.data.invites.find(item => item.id === additional.id).status, 'redeemed');
  const beta = await invitation('beta');
  const stacked = await h.request('/api/account/redeem', { cookie: member.cookie, body: { inviteCode: beta.code } });
  assert.equal(stacked.status, 200);
  assert.equal(stacked.data.account.inviteLimit, 12);
  assert.equal(stacked.data.account.remaining, 7);
  assert.deepEqual(stacked.data.account.achievements.map(item => item.id), ['beta']);
});

test('authenticated accounts cannot forge another tournament identity, use another bearer or mutate through a foreign origin', async t => {
  const h = await fixture(t), dev = await developer(h, { judge: true });
  const own = await h.request('/api/session', { cookie: dev.cookie, body: { name: dev.data.account.name, role: 'judge' } });
  assert.equal(own.status, 201);
  assert.equal((await h.request('/api/session', { cookie: dev.cookie, body: { name: '其他选手#1234', role: 'judge' } })).status, 403);
  const other = h.server.tournamentEngine.createSession({ name: '其他选手#1234', role: 'judge' });
  assert.equal((await h.request('/api/rooms', { cookie: dev.cookie, headers: { Authorization: `Bearer ${other.token}` } })).status, 403);
  assert.equal((await h.request('/api/account/invites', { cookie: dev.cookie, body: {}, headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await h.request('/api/auth/login', { body: { name: dev.data.account.name, password: PASSWORD }, headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('forgotten passwords require the bound invitation and revoke old cookies; logout cannot restore the old session', async t => {
  const h = await fixture(t), dev = await developer(h);
  assert.equal((await h.request('/api/auth/recover', { body: { name: dev.data.account.name, inviteCode: 'incorrect', password: 'New-Test-Password2026' } })).status, 403);
  const reset = await h.request('/api/auth/recover', { body: { name: dev.data.account.name, inviteCode: h.invite.code, password: 'New-Test-Password2026' } });
  assert.equal(reset.status, 200); assert.equal((await h.request('/profile', { cookie: dev.cookie })).status, 303);
  assert.equal((await h.request('/api/auth/logout', { cookie: reset.cookie, body: {} })).status, 200);
  assert.equal((await h.request('/profile', { cookie: reset.cookie })).status, 303);
});

test('legacy cookies cannot log in; invitation registration with the same BattleTag retains seats and discussion ownership', async t => {
  const engine = new TournamentEngine(), old = engine.createSession({ name: '原选手#1234', role: 'player' });
  const oldJudge = engine.createSession({ name: '原裁判#5678', role: 'judge' });
  const originalRoom = engine.createRoom(oldJudge.token, { title: '原有赛事', plannedRounds: 3 });
  engine.action(originalRoom.id, old.token, { type: 'join', seat: 1, revision: originalRoom.revision });
  const originalPlayerId = engine.getPrivateRoom(originalRoom.id).players[0].id;
  const h = await fixture(t, engine.serialize()), legacyCookie = `zoo_discussion_token=${old.token}`;
  const migratedAccountId = h.server.accounts.findByName(old.name).id;
  const topicPayload = { kind: 'new', title: '驼鹿', animalName: '林间腾跃', body: '这是认证升级前留下的动物议题。' };
  const seedDb = new DatabaseSync(`${h.dataFile}.sqlite`);
  let topic, comment;
  try {
    const discussions = new DiscussionStore(seedDb);
    topic = discussions.create(old, topicPayload);
    comment = discussions.addComment(topic.id, old, { body: '这是认证升级前留下的评论。' }).comments[0];
  } finally { seedDb.close(); }
  const blocked = await h.request('/profile', { cookie: legacyCookie });
  assert.equal(blocked.status, 303); assert.equal(blocked.cookie, undefined);
  const me = await h.request('/api/auth/me', { cookie: legacyCookie });
  assert.equal(me.status, 200); assert.equal(me.data.account, null); assert.equal(me.cookie, undefined);
  assert.equal((await h.request('/api/session', { headers: { Authorization: `Bearer ${old.token}` } })).status, 401);
  assert.equal((await h.request(`/api/discussions/${topic.id}`, { cookie: legacyCookie, headers: { Authorization: `Bearer ${old.token}` } })).status, 401);
  assert.equal((await h.request('/api/auth/login', { body: { name: old.name, password: PASSWORD } })).status, 401);
  assert.equal((await h.request('/api/auth/register', { body: { name: old.name, password: PASSWORD, inviteCode: 'invalid' } })).status, 400);
  const dev = await developer(h);
  const invitation = await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'ordinary' } });
  assert.equal(invitation.status, 201);
  const claimed = await h.request('/api/auth/register', { body: { name: old.name, password: PASSWORD, inviteCode: invitation.data.invite.code } });
  assert.equal(claimed.status, 201);
  assert.equal(claimed.data.account.id, migratedAccountId);
  assert.equal(claimed.data.account.name, old.name);
  assert.equal(claimed.data.account.passwordSetupRequired, false);
  assert.equal(claimed.data.account.recoveryInviteBound, true);
  const restored = await h.request('/api/session', { cookie: claimed.cookie, body: { name: old.name, role: 'player' } });
  assert.equal(restored.status, 201); assert.notEqual(restored.data.token, old.token);
  const actorHeaders = { Authorization: `Bearer ${restored.data.token}` };
  const rejoined = await h.request(`/api/rooms/${originalRoom.id}/actions`, { cookie: claimed.cookie, headers: actorHeaders, body: { type: 'join', seat: 1, revision: h.server.tournamentEngine.getPrivateRoom(originalRoom.id).revision } });
  assert.equal(rejoined.status, 200);
  assert.equal(rejoined.data.room.players[0].id, originalPlayerId);
  assert.equal(rejoined.data.room.players[0].name, old.name);
  const inherited = await h.request(`/api/discussions/${topic.id}`, { cookie: claimed.cookie, headers: actorHeaders });
  assert.equal(inherited.status, 200);
  assert.equal(inherited.data.discussion.canEdit, true);
  assert.equal(inherited.data.discussion.author.name, old.name);
  assert.equal(inherited.data.discussion.comments[0].canEdit, true);
  const updated = await h.request(`/api/discussions/${topic.id}`, { cookie: claimed.cookie, headers: actorHeaders, method: 'PATCH', body: { ...topicPayload, body: '通过邀请码重新认证后更新原有议题。', revision: topic.revision } });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.discussion.id, topic.id);
  assert.equal(updated.data.discussion.author.name, old.name);
  assert.equal(updated.data.discussion.body, '通过邀请码重新认证后更新原有议题。');
  const updatedComment = await h.request(`/api/discussions/${topic.id}/comments/${comment.id}`, { cookie: claimed.cookie, headers: actorHeaders, method: 'PATCH', body: { body: '通过邀请码重新认证后更新原有评论。', revision: comment.revision } });
  assert.equal(updatedComment.status, 200);
  assert.equal(updatedComment.data.discussion.comments[0].body, '通过邀请码重新认证后更新原有评论。');
  const outsider = await h.request('/api/session', { cookie: dev.cookie, body: { role: 'player' } });
  assert.equal(outsider.status, 201);
  assert.equal((await h.request(`/api/discussions/${topic.id}`, { cookie: dev.cookie, headers: { Authorization: `Bearer ${outsider.data.token}` }, method: 'PATCH', body: { ...topicPayload, revision: updated.data.discussion.revision } })).status, 403);
  assert.equal((await h.request('/profile', { cookie: legacyCookie })).status, 303);
  assert.equal((await h.request('/api/auth/me', { cookie: legacyCookie })).data.account, null);
  assert.equal((await h.request('/api/auth/login', { body: { name: old.name, password: PASSWORD } })).status, 200);
  assert.equal((await h.request('/api/auth/logout', { cookie: claimed.cookie, body: {} })).status, 200);
  assert.equal((await h.request('/profile', { cookie: legacyCookie })).status, 303);
});

test('dissolving a room archives personal confirmed results and excludes private unfinished gameplay', async t => {
  const h = await fixture(t), dev = await developer(h, { judge: true });
  const judge = await h.request('/api/session', { cookie: dev.cookie, body: { name: dev.data.account.name, role: 'judge' } });
  assert.equal(judge.status, 201);
  const judgeHeaders = { Authorization: `Bearer ${judge.data.token}` };
  const created = await h.request('/api/rooms', { cookie: dev.cookie, headers: judgeHeaders, body: { title: '归档统计回归赛事', plannedRounds: 3 } });
  assert.equal(created.status, 201);
  const roomId = created.data.room.id;
  const invitation = await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'ordinary' } });
  assert.equal(invitation.status, 201);
  const user = await h.request('/api/auth/register', { body: { name: '统计选手#5678', password: PASSWORD, inviteCode: invitation.data.invite.code } });
  assert.equal(user.status, 201);
  const player = await h.request('/api/session', { cookie: user.cookie, body: { name: user.data.account.name, role: 'player' } });
  assert.equal(player.status, 201);
  const seated = await h.request(`/api/rooms/${roomId}/actions`, { cookie: user.cookie, headers: { Authorization: `Bearer ${player.data.token}` }, body: { type: 'join', seat: 1, revision: created.data.room.revision } });
  assert.equal(seated.status, 200);
  const liveRoom = h.server.tournamentEngine.getPrivateRoom(roomId);
  const playerId = liveRoom.players[0].id;
  const otherId = 'private-other-player';
  liveRoom.players.push({ id: otherId, name: '他人#9999', number: 2, seat: 2, sessionToken: 'private-other-session' });
  liveRoom.phase = 'playing'; liveRoom.roundNumber = 3;
  liveRoom.rounds = [
    { number: 1, confirmedAt: '2026-10-12T10:00:00Z', picks: { [playerId]: 21, [otherId]: 12 }, results: [
      { playerId, rank: 1, baseScore: 9, skillScore: 2, adjustment: -0.5, finalScore: 10.5, trace: [{ playerId, roleId: 21, effectRound: 7, label: '刺猬·反甲', delta: 2 }, { playerId: otherId, roleId: 12, label: '他人反弹私有明细', delta: 5 }] },
      { playerId: otherId, rank: 2, baseScore: 7, skillScore: 0, adjustment: 0, finalScore: 7, trace: [{ playerId: otherId, label: '另一人的积分明细', delta: 1 }] },
    ] },
    { number: 2, confirmedAt: '2026-10-12T11:00:00Z', picks: { [playerId]: 23, [otherId]: 22 }, results: [
      { playerId, rank: 3, baseScore: 3, skillScore: 2, adjustment: 0.5, finalScore: 5.5, trace: [{ playerId, roleId: 23, effectRound: 9, label: '猫头鹰·梦呓', delta: 2 }] },
      { playerId: otherId, rank: 1, baseScore: 9, skillScore: 0, adjustment: 0, finalScore: 9, trace: [] },
    ] },
  ];
  liveRoom.current.picks = { [playerId]: 25, [otherId]: 12 };
  liveRoom.current.skills = [{ id: 'private-current-skill', playerId: otherId, roleId: 12, payload: { targetId: playerId }, summary: '当前局尚未揭晓的秘密' }];
  liveRoom.current.skillResults = [{ playerId, finalScore: 999 }];
  h.server.historyIdentities.syncRoom(liveRoom);
  const before = await h.request('/api/account/stats', { cookie: user.cookie });
  assert.equal(before.status, 200);
  assert.deepEqual(before.data.summary, { tournaments: 1, rounds: 2, wins: 1, totalScore: 16, averageScore: 8 });
  assert.equal(Object.hasOwn(before.data, 'animals'), false);
  assert.deepEqual(before.data.matches[0].animals.map(animal => animal.name), ['刺猬', '猫头鹰']);
  const animalBefore = await h.request('/api/account/animals?name=他人%239999', { cookie: user.cookie });
  assert.equal(animalBefore.status, 200);
  assert.deepEqual(animalBefore.data.animals.map(animal => ({ name: animal.name, uses: animal.uses, wins: animal.wins, totalScore: animal.totalScore, averageScore: animal.averageScore })), [
    { name: '刺猬', uses: 1, wins: 1, totalScore: 10.5, averageScore: 10.5 },
    { name: '猫头鹰', uses: 1, wins: 0, totalScore: 5.5, averageScore: 5.5 },
  ]);
  for (const animal of animalBefore.data.animals) {
    const match = animal.matches[0];
    assert.equal(match.roomId, roomId);
    assert.equal(match.rounds, 1);
    assert.equal(match.totalScore, animal.totalScore);
    assert.deepEqual(match.animals, [{ roleId: animal.roleId, name: animal.name }]);
    assert.ok(match.details.every(detail => detail.roleId === animal.roleId));
  }
  const dissolved = await h.request(`/api/rooms/${roomId}/actions`, { cookie: dev.cookie, headers: judgeHeaders, body: { type: 'dissolve_room', revision: liveRoom.revision, voidMatchConfirmed: true } });
  assert.equal(dissolved.status, 200);
  assert.deepEqual(dissolved.data, { deleted: true, roomId });
  assert.equal(Object.hasOwn(h.server.tournamentEngine.rooms, roomId), false);
  assert.equal((await h.request(`/api/rooms/${roomId}`, { cookie: user.cookie })).status, 404);
  const after = await h.request('/api/account/stats', { cookie: user.cookie });
  assert.equal(after.status, 200);
  assert.deepEqual(after.data.summary, before.data.summary);
  assert.equal(Object.hasOwn(after.data, 'animals'), false);
  assert.deepEqual(after.data.matches[0], { ...before.data.matches[0], status: 'disbanded' });
  assert.equal(after.data.matches[0].joinCode, created.data.room.joinCode);
  assert.deepEqual(after.data.matches[0].details.map(detail => detail.finalScore), [10.5, 5.5]);
  assert.deepEqual(after.data.matches[0].details[0].skillDetails, [{ roleId: 21, label: '刺猬·反甲', delta: 2, effectRound: 7 }]);
  const serialized = JSON.stringify(after.data);
  for (const secret of ['private-current-skill', '当前局尚未揭晓的秘密', 'private-other-session', '他人反弹私有明细', '另一人的积分明细', '999']) assert.equal(serialized.includes(secret), false, secret);
  const animalAfter = await h.request('/api/account/animals', { cookie: user.cookie });
  assert.deepEqual(animalAfter.data.animals, animalBefore.data.animals.map(animal => ({ ...animal, matches: animal.matches.map(match => ({ ...match, status: 'disbanded' })) })));
  for (const secret of ['private-current-skill', '当前局尚未揭晓的秘密', 'private-other-session', '他人反弹私有明细', '另一人的积分明细', '999']) assert.equal(JSON.stringify(animalAfter.data).includes(secret), false, secret);
  const nonparticipant = await h.request('/api/account/stats', { cookie: dev.cookie });
  assert.equal(nonparticipant.status, 200);
  assert.equal(nonparticipant.data.summary.rounds, 0);
  assert.equal(nonparticipant.data.summary.totalScore, 0);
  assert.deepEqual(nonparticipant.data.matches, [], 'unscored referee participation is hidden by default');
  const allParticipation = await h.request('/api/account/stats?score=all', { cookie: dev.cookie });
  assert.equal(allParticipation.status, 200);
  assert.deepEqual(allParticipation.data.summary, nonparticipant.data.summary);
  assert.deepEqual(allParticipation.data.matches[0].details, []);
  const noAnimals = await h.request('/api/account/animals?name=统计选手%235678', { cookie: dev.cookie });
  assert.equal(noAnimals.status, 200);
  assert.deepEqual(noAnimals.data, { animals: [] });
});
