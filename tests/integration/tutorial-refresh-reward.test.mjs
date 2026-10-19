import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

const PASSWORD = 'Tutorial-Reward!2026';

async function fixture(t, { enabled = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-tutorial-reward-'));
  let server, account, time = Date.parse('2026-10-19T00:00:00Z'), seed = 29;
  const start = async () => {
    server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
      refreshCoinsEnabled: enabled, refreshCoinOptions: { now: () => time },
      demoOptions: { now: () => time, random: max => {
        seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
        return Math.floor(seed / 4294967296 * max);
      } } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  };
  const request = async (path, { method = 'GET', actor, body, owner = account } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { ...(owner ? { Cookie: `zoo_account=${owner.token}` } : {}),
        ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const registration = await request('/api/auth/register', { method: 'POST', owner: null,
    body: { name: '教程奖励验证#1000', password: PASSWORD, inviteCode: invite.code } });
  assert.equal(registration.status, 201);
  account = { ...registration.body.account, token: decodeURIComponent(/^zoo_account=([^;]+)/.exec(registration.headers.get('set-cookie'))[1]) };
  return { account, request, get server() { return server; }, get db() { return server.accounts.db; },
    advance: (ms = 2000) => { time += ms; },
    wallet: async () => {
      const result = await request('/api/account/refresh-coins');
      assert.equal(result.status, 200); return result.body.wallet;
    },
    restart: async () => { await stop(); await start(); },
  };
}

async function tutorial(f, mode = 'player') {
  const created = await f.request('/api/demo/rooms', { method: 'POST', body: { mode } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { session, room } = created.body, path = `/api/demo/rooms/${room.id}`;
  const resultRoom = response => {
    if (response.status !== 200) throw Object.assign(new Error(response.body.error), { status: response.status });
    return response.body.room;
  };
  const action = async body => resultRoom(await f.request(`${path}/actions`, { method: 'POST', actor: session, body }));
  const read = async () => resultRoom(await f.request(path, { actor: session }));
  await action({ type: 'demo_mode', mode });
  return { session, path, action, read, tick: async (ms = 2000) => { f.advance(ms); return read(); } };
}

async function refreshAnimal(demo, room) {
  room = await demo.tick(7200);
  return demo.action({ type: 'refresh_animal', operationId: `tutorial-reward-refresh-${room.id}`,
    expectedRoleId: room.current.picks[room.demo.viewerPlayerId], revision: room.revision });
}

async function readyAnimal(demo) {
  const room = await demo.tick(2800);
  return demo.action({ type: 'confirm_draw_animal', ready: true,
    expectedRoleId: room.current.picks[room.demo.viewerPlayerId], revision: room.revision });
}

function draftChoices(room, playerId) {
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

// Drive the same manual lessons and server-provided automation as the browser.
// No engine state is patched and no graduation callback is invoked by the test.
async function finish(demo, stopWhen = room => room.phase === 'finished') {
  let room = await demo.read();
  if (room.demo.observer && room.demo.paused) room = await demo.action({ type: 'demo_resume' });
  for (let step = 0; step < 1200; step++) {
    assert.equal(room.demo.error, '', JSON.stringify(room.demo));
    if (stopWhen(room)) return room;
    if (room.demo.observer) { room = await demo.tick(); continue; }
    const operation = room.demo.automation, guide = room.demo.guide;
    if (guide?.kind === 'refresh') {
      room = guide.step === 'refresh' ? await refreshAnimal(demo, room) : await readyAnimal(demo);
      continue;
    }
    if (!operation) { room = await demo.tick(); continue; }
    if (!operation.manual) room = await demo.action({ type: 'demo_auto', automationKey: operation.key });
    else {
      let payload;
      if (guide?.manualDraft && guide.step === 'operate') payload = { type: 'stage_draft', playerId: guide.playerId,
        ...draftChoices(room, guide.playerId), confirmed: true };
      else if (guide?.manualPick && guide.step === 'ready') payload = { type: 'confirm_pick_animal', playerId: guide.playerId,
        draftRound: room.roundNumber, expectedRoleId: room.current.picks[guide.playerId], ready: true };
      else if (guide?.manualPick && guide.step === 'operate') {
        const unavailable = new Set([...Object.values(room.current.picks), ...Object.values(room.current.bans).flat()]);
        payload = { type: 'pick', playerId: guide.playerId, roleId: guide.targetRoleId ?? room.current.picks[guide.playerId]
          ?? Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).find(role => ![8, 9].includes(role) && !unavailable.has(role)) };
      } else if (guide?.kind === 'orientation' && guide.step === 'seats') payload = { type: 'join', seat: 7 };
      else if (guide?.kind === 'orientation' && guide.step === 'fill') payload = { type: 'demo_fill' };
      else if (room.demo.mode === 'judge' && guide?.kind === 'orientation' && guide.step === 'room-setup') payload = { type: 'draw' };
      else if (room.demo.mode === 'judge' && guide?.kind === 'god' && guide.step === 'operate' && room.phase === 'draw') payload = { type: 'choose_god_role', roleId: guide.payload.roleId };
      else if (room.demo.mode === 'judge' && guide?.kind === 'orientation' && guide.step === 'identities-confirm') payload = { type: 'advance' };
      else if (guide?.kind === 'settlement' && guide.step === 'adjustment') payload = { type: 'adjust', playerId: guide.playerId, value: -3, note: '违规一次' };
      else if (['guide', 'bot'].includes(operation.kind)) payload = { type: 'demo_next', guideKey: operation.guideKey || operation.key };
      else payload = operation.payload;
      room = await demo.action({ ...payload, revision: room.revision });
    }
    room = await demo.tick();
  }
  assert.fail(`tutorial stalled: ${JSON.stringify({ phase: room.phase, round: room.roundNumber, demo: room.demo })}`);
}

test('HTTP player tutorial practice uses isolated coins and genuine graduation pays five once across repeats and restart', async t => {
  const f = await fixture(t), demo = await tutorial(f);
  const opening = await f.wallet();
  assert.equal(opening.balance, 3);
  const refresh = await finish(demo, room => room.demo.guide?.kind === 'refresh' && room.demo.guide.step === 'refresh');
  assert.equal(refresh.demo.graduation, null);
  assert.deepEqual(await f.wallet(), opening);
  assert.equal((await f.request('/api/account/refresh-coins/tutorial-reward', { method: 'POST', body: { amount: 500, completed: true } })).status, 404);
  const practiced = await refreshAnimal(demo, refresh);
  assert.equal(practiced.demo.guide.step, 'ready');
  assert.equal(practiced.current.animalRefreshes.length, 1);
  assert.equal(practiced.current.animalRefreshes[0].fromRoleId, refresh.current.picks[refresh.demo.viewerPlayerId]);
  assert.equal(practiced.current.animalRefreshes[0].toRoleId, practiced.current.picks[practiced.demo.viewerPlayerId]);
  assert.equal(practiced.demo.refreshCoins.balance, 1);
  assert.deepEqual(await f.wallet(), opening, 'the simulated refresh must never debit the real wallet');
  const completed = await finish(demo);
  assert.equal(completed.rounds.length, 3);
  const first = completed.demo.graduation;
  assert.equal(first.id, 'player_tutorial');
  assert.deepEqual({ amount: first.refreshCoinReward.amount, balance: first.refreshCoinReward.balance, replayed: first.refreshCoinReward.replayed },
    { amount: 5, balance: 8, replayed: false });
  for (let index = 0; index < 3; index++) assert.deepEqual((await demo.read()).demo.graduation, first);
  assert.equal((await f.wallet()).balance, 8);
  await f.restart();
  assert.equal((await f.wallet()).balance, 8);
  const repeated = await finish(await tutorial(f));
  assert.equal(repeated.demo.graduation.earnedAt, first.earnedAt);
  assert.equal(repeated.demo.graduation.refreshCoinReward.entryId, first.refreshCoinReward.entryId);
  assert.equal(repeated.demo.graduation.refreshCoinReward.replayed, true);
  assert.equal((await f.wallet()).balance, 8);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE kind='tutorial_reward'").get().n, 1);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 0);
});

test('HTTP certificate and reward roll back together and retry only after the finished tutorial is validated again', async t => {
  const f = await fixture(t), demo = await tutorial(f);
  const errors = t.mock.method(console, 'error', () => {});
  f.db.exec(`CREATE TRIGGER tutorial_reward_failure BEFORE INSERT ON account_refresh_coin_ledger
    WHEN NEW.kind = 'tutorial_reward' BEGIN SELECT RAISE(ABORT,'tutorial reward transaction failed'); END`);
  await assert.rejects(finish(demo), { status: 500 });
  assert.equal(errors.mock.callCount(), 1, 'the injected storage failure is reported by the server');
  assert.equal((await f.wallet()).balance, 3);
  assert.equal(f.server.accounts.hasTutorialCompletion(f.account.id, 'player'), false);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_achievements WHERE account_id=? AND tier='player_tutorial'").get(f.account.id).n, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE kind='tutorial_reward'").get().n, 0);
  f.db.exec('DROP TRIGGER tutorial_reward_failure');
  const retried = await demo.read();
  assert.equal(retried.phase, 'finished');
  assert.equal(retried.demo.graduation.refreshCoinReward.replayed, false);
  assert.equal((await f.wallet()).balance, 8);
});

test('historical player certificates receive no backfill but can earn once on a later genuine HTTP tutorial completion', async t => {
  const f = await fixture(t);
  f.server.accounts.grantTutorialAchievement(f.account.id, 'player');
  await f.restart();
  assert.equal((await f.wallet()).balance, 3);
  const graduated = await finish(await tutorial(f));
  assert.equal(graduated.demo.graduation.refreshCoinReward.replayed, false);
  assert.equal((await f.wallet()).balance, 8);
});

test('completed judge, auto and test demonstrations do not issue the player tutorial reward', async t => {
  const f = await fixture(t);
  f.server.accounts.grantTutorialAchievement(f.account.id, 'judge');
  for (const mode of ['judge', 'auto', 'test']) {
    const completed = await finish(await tutorial(f, mode));
    assert.equal(completed.phase, 'finished', mode);
    assert.equal(completed.demo.graduation?.refreshCoinReward, undefined, mode);
    assert.equal((await f.wallet()).balance, 3, mode);
  }
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE kind='tutorial_reward'").get().n, 0);
});

test('feature-off genuine player graduation keeps its certificate and does not create a wallet or reward receipt', async t => {
  const f = await fixture(t, { enabled: false });
  const completed = await finish(await tutorial(f));
  assert.equal(completed.demo.graduation.id, 'player_tutorial');
  assert.equal(completed.demo.graduation.refreshCoinReward, undefined);
  assert.equal((await f.request('/api/account/refresh-coins')).status, 404);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='account_refresh_coin_wallets'").get().n, 0);
});
