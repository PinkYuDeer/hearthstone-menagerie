import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { RefreshCoinStore } from '../../lib/refresh-coins.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';

const ROOT = '/api/account/refresh-coins';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  let time = Date.parse('2026-10-17T15:59:59.999Z');
  const accounts = new AccountStore(db, { now: () => time });
  const coins = new RefreshCoinStore(db, { now: () => time });
  const seed = (id, tier = 'ordinary', registered = true) => {
    db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,
      redeemed_invite_id,created_at,updated_at) VALUES(?,?,'hash','secret',?,?,?,?)`)
      .run(id, `${id}#1234`, tier, registered ? `invite-${id}` : null, new Date(time).toISOString(), new Date(time).toISOString());
    return { id, name: `${id}#1234`, inviteTier: tier, canJudge: true, hasJudgeCertification: true };
  };
  const developer = seed('developer', 'developer');
  const code = (actor, key, extra = {}) => coins.createCode(actor, { amount: 5, reason: `兑换 ${key}`,
    expiresAt: '2026-10-20T00:00:00+08:00', idempotencyKey: key, ...extra }).code;
  const grant = (actor, key, extra = {}) => coins.grantAll(actor,
    { amount: 2, reason: `直接 ${key}`, idempotencyKey: key, ...extra }).grant;
  const snapshots = () => ['account_refresh_coin_wallets', 'account_refresh_coin_ledger',
    'account_refresh_coin_grants', 'account_refresh_coin_codes', 'account_refresh_coin_redemptions']
    .map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  return { db, accounts, coins, seed, developer, code, grant, snapshots,
    setTime: value => { time = Date.parse(value); } };
}

test('my distribution pages unify direct grants and codes, retain same-time ordering and never expose another issuer', t => {
  const f = fixture(t), other = f.seed('other-developer', 'developer'), player = f.seed('player');
  f.seed('unregistered', 'ordinary', false);
  f.grant(other, 'foreign-grant', { reason: '不可见的私人发放' });
  f.code(other, 'foreign-code', { reason: '不可见的私人兑换' });
  const direct = [];
  const codes = [];
  for (let index = 0; index < 7; index++) {
    direct.push(f.grant(f.developer, `batch-${index}`));
    codes.push(f.code(f.developer, `code-${index}`));
  }
  f.coins.redeemCode(player.id, { code: codes[0].code });
  f.coins.redeemCode(f.developer.id, { code: codes[0].code });
  const before = f.snapshots(), pages = [1, 2, 3].map(page => f.coins.distributionPage(f.developer, { page, pageSize: 5 }));
  assert.deepEqual(pages.map(page => [page.total, page.pageCount, page.page, page.pageSize]),
    [[14, 3, 1, 5], [14, 3, 2, 5], [14, 3, 3, 5]]);
  const rows = pages.flatMap(page => page.distributions);
  assert.deepEqual(rows.map(row => row.id), [...direct, ...codes].map(row => row.id).sort().reverse());
  assert.equal(new Set(rows.map(row => row.id)).size, 14);
  assert.ok(rows.every(row => row.actorAccountId === f.developer.id));
  assert.equal(pages[0].eligibleAccountCount, 3);
  const redeemed = rows.find(row => row.id === codes[0].id);
  assert.equal(redeemed.redemptionCount, 2);
  assert.equal(redeemed.totalIssued, 10);
  assert.equal(redeemed.recipientCount, null);
  assert.equal(redeemed.status, 'active');
  const completed = rows.find(row => row.id === direct[0].id);
  assert.equal(completed.recipientCount, 3);
  assert.equal(completed.totalIssued, 6);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.code, null);
  assert.equal(f.coins.distributionPage(f.developer, { page: '999', pageSize: '5' }).page, 3);
  assert.deepEqual(f.snapshots(), before, 'history reads must leave all coin tables unchanged');
});

test('distribution search is literal, searches codes and paragraph reasons, and filters live expiry at the exact boundary', t => {
  const f = fixture(t);
  const direct = f.grant(f.developer, 'reason-search', { reason: '活动 100%_补给\n感谢参与' });
  const code = f.code(f.developer, 'boundary-code', { expiresAt: '2026-10-18T00:00:00+08:00' });
  assert.deepEqual(f.coins.distributionPage(f.developer, { search: '100%_' }).distributions.map(row => row.id), [direct.id]);
  assert.equal(f.coins.distributionPage(f.developer, { search: '感谢参与' }).total, 1);
  assert.deepEqual(f.coins.distributionPage(f.developer, { search: code.code.replaceAll('-', '').toLowerCase() }).distributions.map(row => row.id), [code.id]);
  assert.equal(f.coins.distributionPage(f.developer, { mode: 'direct', status: 'active' }).total, 0);
  assert.equal(f.coins.distributionPage(f.developer, { mode: 'code', status: 'active' }).total, 1);
  f.setTime('2026-10-17T16:00:00.000Z');
  const expired = f.coins.distributionPage(f.developer, { status: 'expired' });
  assert.deepEqual(expired.distributions.map(row => row.id), [code.id]);
  assert.equal(f.coins.distributionPage(f.developer, { status: 'active' }).total, 0);
  const empty = f.coins.distributionPage(f.developer, { search: '不存在', page: 999 });
  assert.deepEqual([empty.total, empty.pageCount, empty.page, empty.distributions], [0, 1, 1, []]);
});

test('distribution queries reject invalid pages, filters and searches; current stored developer authority controls both reports', t => {
  const f = fixture(t), player = f.seed('player');
  const before = f.snapshots();
  for (const options of [{ page: 0 }, { page: '01' }, { page: '1.5' }, { page: Number.MAX_SAFE_INTEGER + 1 },
    { pageSize: '0' }, { pageSize: 101 }, { pageSize: null }, { mode: '' }, { mode: 'grant' },
    { status: 'redeemed' }, { search: 'a'.repeat(101) }, { search: '隐藏\u200b字符' }, { search: '换\n行' }, { search: null }]) {
    assert.throws(() => f.coins.distributionPage(f.developer, options), { status: 400 }, JSON.stringify(options));
  }
  for (const actor of [player, { ...player, inviteTier: 'developer' }]) {
    assert.throws(() => f.coins.distributionPage(actor), { status: 403 });
    assert.throws(() => f.coins.statistics(actor), { status: 403 });
  }
  assert.throws(() => f.coins.statistics(null), { status: 401 });
  f.db.prepare("UPDATE accounts SET invite_tier='ordinary' WHERE id=?").run(f.developer.id);
  assert.throws(() => f.coins.distributionPage(f.developer), { status: 403 });
  assert.throws(() => f.coins.statistics(f.developer), { status: 403 });
  assert.deepEqual(f.snapshots(), before);
});

test('global statistics reconcile actual supply across all credit sources and signed expenses without counting code face value', t => {
  const f = fixture(t), player = f.seed('player'), historical = f.seed('historical');
  f.seed('unregistered', 'ordinary', false);
  f.coins.initializeRegistration(player.id); // +3 on Beijing Oct 17.
  f.coins.consume(player.id, { amount: 3, idempotencyKey: 'room-refresh-1', reason: '首局动物刷新', metadata: { roomId: 'room-one' } }); // -3 +1 protection.
  f.coins.consume(player.id, { idempotencyKey: 'gift-refresh', reason: '首局动物刷新', metadata: { roomId: 'room-one' } }); // -1; daily protection already used.
  f.grant(f.developer, 'direct', { amount: 2 }); // +6.
  f.code(f.developer, 'unclaimed', { amount: 100 }); // Not income.
  const claimed = f.code(f.developer, 'claimed', { amount: 5 });
  f.coins.redeemCode(player.id, { code: claimed.code }); // +5.
  f.coins.redeemCode(player.id, { code: claimed.code }); // Replay adds nothing.
  f.setTime('2026-10-17T16:00:00.000Z');
  f.coins.checkIn(player.id); // +1 Beijing Oct 18.
  f.accounts.recordTutorialCompletion(player.id, 'player');
  f.accounts.grantTutorialAchievement(player.id, 'player');
  f.coins.rewardPlayerTutorial(player.id); // +5.
  f.coins.consume(player.id, { amount: 2, idempotencyKey: 'room-refresh-2', reason: '首局动物刷新', metadata: { roomId: 'room-two' } }); // -2.
  f.coins.consume(historical.id, { idempotencyKey: 'other-consume', reason: '其他消耗' }); // -1, no room metadata.
  f.coins.consume(f.developer.id, { idempotencyKey: 'dev-refresh', reason: '首局动物刷新', metadata: { roomId: 'room-two' } }); // -1.
  f.seed('registered-without-wallet');
  const before = f.snapshots(), result = f.coins.statistics(f.developer);
  assert.deepEqual(result.supply, { outstandingBalance: 13, totalCredited: 21, totalSpent: 8, netIssued: 13 });
  assert.deepEqual(result.accounts, { registered: 4, holders: 3, spenders: 3, wallets: 3, averageBalance: 13 / 4 });
  assert.deepEqual(result.usage, { rerollCount: 4, rerollSpent: 7, uniqueRooms: 2, uniqueUsers: 2 });
  assert.equal(result.businessDay, '2026-10-18');
  assert.equal(result.timeZone, 'Asia/Shanghai');
  assert.equal(Object.hasOwn(result, 'window'), false, 'omitting days preserves the legacy response shape');
  assert.deepEqual(f.coins.statistics(f.developer, {}), result);
  assert.deepEqual(f.coins.statistics(f.developer, { days: undefined }), result);
  assert.deepEqual(result.today, { day: '2026-10-18', income: 6, expense: 4, net: 2 });
  assert.equal(result.recentDays.length, 7);
  assert.deepEqual(result.recentDays[0], { day: '2026-10-12', income: 0, expense: 0, net: 0 });
  assert.deepEqual(result.recentDays.at(-2), { day: '2026-10-17', income: 15, expense: 4, net: 11 });
  assert.deepEqual(result.sources.map(row => [row.kind, row.amount]), [['registration', 3], ['tutorial_reward', 5],
    ['check_in', 1], ['bankruptcy_protection', 1], ['developer_grant', 6], ['code_redemption', 5]]);
  assert.deepEqual(result.sources.find(row => row.kind === 'developer_grant'), { kind: 'developer_grant', amount: 6, entryCount: 3, accountCount: 3 });
  assert.deepEqual(result.distribution, { directGrantCount: 1, directCredited: 6, codeCount: 2, activeCodeCount: 2,
    redemptionCount: 1, codeCredited: 5, codeFaceValue: 105, activeCodePotential: 415 });
  assert.deepEqual(f.snapshots(), before, 'statistics must not grant, restore, bootstrap or rewrite coin data');
  f.setTime('2026-10-20T00:00:00+08:00');
  const expired = f.coins.statistics(f.developer);
  assert.equal(expired.distribution.activeCodeCount, 0);
  assert.equal(expired.distribution.activeCodePotential, 0);
  assert.equal(expired.distribution.codeCredited, 5, 'expiry cannot remove previously issued coins');
  assert.deepEqual(expired.supply, result.supply, 'reporting after a new protection day remains read-only');
  assert.deepEqual(f.snapshots(), before);
});

test('empty global statistics include unused registered accounts, zero source rows and seven Beijing dates without bootstrapping wallets', t => {
  const f = fixture(t);
  f.seed('unused');
  const before = f.snapshots(), result = f.coins.statistics(f.developer);
  assert.deepEqual(result.supply, { outstandingBalance: 0, totalCredited: 0, totalSpent: 0, netIssued: 0 });
  assert.deepEqual(result.accounts, { registered: 2, holders: 0, spenders: 0, wallets: 0, averageBalance: 0 });
  assert.equal(result.sources.length, 6);
  assert.ok(result.sources.every(row => row.amount === 0 && row.entryCount === 0 && row.accountCount === 0));
  assert.ok(result.recentDays.every(row => row.income === 0 && row.expense === 0 && row.net === 0));
  for (const days of [7, 30, 90]) {
    const scoped = f.coins.statistics(f.developer, { days });
    assert.equal(scoped.window.days, days);
    assert.equal(scoped.window.startDay, scoped.recentDays[0].day);
    assert.equal(scoped.window.endDay, '2026-10-17');
    assert.equal(scoped.window.endAt, scoped.asOf);
    assert.equal(scoped.recentDays.length, days);
    assert.deepEqual(scoped.supply, result.supply);
    assert.deepEqual(scoped.accounts, result.accounts);
    assert.deepEqual(scoped.usage, { rerollCount: 0, rerollSpent: 0, uniqueRooms: 0, uniqueUsers: 0 });
    assert.deepEqual(scoped.distribution, { directGrantCount: 0, directCredited: 0, codeCount: 0, activeCodeCount: 0,
      redemptionCount: 0, codeCredited: 0, codeFaceValue: 0, activeCodePotential: 0 });
    assert.deepEqual(scoped.sources, result.sources);
    assert.ok(scoped.recentDays.every(row => row.income === 0 && row.expense === 0 && row.net === 0));
  }
  assert.deepEqual(f.snapshots(), before);
});

test('7/30/90-day statistics filter each event timestamp, normalize ISO offsets and exclude future receipts while retaining current wallets', t => {
  const f = fixture(t), player = f.seed('player'), oldOnly = f.seed('old-only');
  const now = '2026-10-21T08:00:00.250Z';
  const slots = [
    ['before-90', '2026-07-23T15:59:59.999Z'], ['start-90', '2026-07-23T16:00:00.000Z'],
    ['before-30', '2026-09-21T15:59:59.999Z'], ['start-30', '2026-09-21T16:00:00.000Z'],
    ['before-7', '2026-10-14T15:59:59.999Z'], ['start-7', '2026-10-14T16:00:00.000Z'],
    ['now', now], ['future-ms', '2026-10-21T08:00:00.251Z'], ['future-day', '2026-10-21T16:00:00.000Z'],
  ];
  const codes = new Map();
  for (const [key, at] of slots) {
    f.setTime(at);
    f.grant(f.developer, `grant-${key}`);
    const code = f.code(f.developer, `code-${key}`, { expiresAt: '2027-01-01T00:00:00.000Z' });
    codes.set(key, code);
    f.coins.redeemCode(player.id, { code: code.code });
    const outside = key === 'before-90' || key.startsWith('future');
    f.coins.consume(outside ? oldOnly.id : player.id, { idempotencyKey: `reroll-${key}`, reason: '动物刷新', metadata: { roomId: `room-${key}` } });
    f.coins.consume(f.developer.id, { idempotencyKey: `other-${key}`, reason: '其他消耗' });
  }
  // An older code redeemed in the period is still period income, whereas an
  // in-period code's future redemption cannot reduce its current potential.
  f.setTime(now);
  f.coins.redeemCode(oldOnly.id, { code: codes.get('before-90').code });
  f.setTime('2026-10-21T08:00:00.251Z');
  f.coins.redeemCode(oldOnly.id, { code: codes.get('start-7').code });
  f.db.prepare('UPDATE account_refresh_coin_codes SET expires_at=? WHERE id=?').run(now, codes.get('now').id);
  f.db.prepare('UPDATE account_refresh_coin_codes SET expires_at=? WHERE id=?')
    .run('2026-10-21T16:00:00.251+08:00', codes.get('start-7').id);
  // Exercise timezone offsets, absent fractions and exact millisecond bounds
  // in every timestamp-filtered table, including dates before each start.
  for (const [index, [, at]] of slots.entries()) {
    const local = new Date(Date.parse(at) + 8 * 3600000).toISOString().replace('Z', '+08:00');
    const stamp = index % 2 ? local.replace('.000+08:00', '+08:00') : local;
    for (const table of ['account_refresh_coin_ledger', 'account_refresh_coin_grants', 'account_refresh_coin_codes', 'account_refresh_coin_redemptions']) {
      f.db.prepare(`UPDATE ${table} SET created_at=? WHERE created_at=?`).run(stamp, at);
    }
  }
  f.setTime(now);
  const before = f.snapshots();
  f.db.exec('PRAGMA query_only = ON');
  for (const [days, startDay, startAt, groups] of [
    [7, '2026-10-15', '2026-10-14T16:00:00.000Z', 2],
    [30, '2026-09-22', '2026-09-21T16:00:00.000Z', 4],
    [90, '2026-07-24', '2026-07-23T16:00:00.000Z', 6],
  ]) {
    const result = f.coins.statistics(f.developer, { days });
    assert.deepEqual(result.window, { days, startDay, endDay: '2026-10-21', startAt, endAt: now });
    assert.equal(result.recentDays.length, days);
    assert.deepEqual(result.supply, { outstandingBalance: 91, totalCredited: groups * 11 + 5, totalSpent: groups * 2, netIssued: groups * 9 + 5 });
    assert.deepEqual(result.accounts, { registered: 3, holders: 3, spenders: 2, wallets: 3, averageBalance: 91 / 3 });
    assert.deepEqual(result.usage, { rerollCount: groups, rerollSpent: groups, uniqueRooms: groups, uniqueUsers: 1 });
    assert.deepEqual(result.distribution, { directGrantCount: groups, directCredited: groups * 6,
      codeCount: groups, activeCodeCount: groups - 1, redemptionCount: groups + 1, codeCredited: groups * 5 + 5,
      codeFaceValue: groups * 5, activeCodePotential: (groups - 1) * 10 });
    assert.deepEqual(result.sources.filter(row => row.amount), [
      { kind: 'developer_grant', amount: groups * 6, entryCount: groups * 3, accountCount: 3 },
      { kind: 'code_redemption', amount: groups * 5 + 5, entryCount: groups + 1, accountCount: 2 },
    ]);
    assert.deepEqual(result.recentDays[0], { day: startDay, income: 11, expense: 2, net: 9 });
    assert.deepEqual(result.today, { day: '2026-10-21', income: 16, expense: 2, net: 14 });
    assert.equal(result.recentDays.reduce((total, row) => total + row.income, 0), result.supply.totalCredited);
    assert.equal(result.recentDays.reduce((total, row) => total + row.expense, 0), result.supply.totalSpent);
    assert.deepEqual(f.coins.statistics(f.developer, { days: String(days) }), result);
  }
  assert.deepEqual(f.snapshots(), before, 'all scoped reports must also work on a read-only database connection');
});

test('scoped statistics change Beijing today exactly at UTC+8 midnight without issuing bankruptcy protection', t => {
  const f = fixture(t), player = f.seed('player');
  f.coins.initializeRegistration(player.id);
  f.coins.consume(player.id, { amount: 3, idempotencyKey: 'last', reason: '动物刷新', metadata: { roomId: 'before-midnight' } });
  f.coins.consume(player.id, { idempotencyKey: 'gift', reason: '动物刷新', metadata: { roomId: 'before-midnight' } });
  const before = f.snapshots(), justBefore = f.coins.statistics(f.developer, { days: 7 });
  assert.deepEqual(justBefore.today, { day: '2026-10-17', income: 4, expense: 4, net: 0 });
  assert.equal(justBefore.window.endAt, '2026-10-17T15:59:59.999Z');
  f.setTime('2026-10-17T16:00:00.000Z');
  f.db.exec('PRAGMA query_only = ON');
  const atMidnight = f.coins.statistics(f.developer, { days: 7 });
  assert.deepEqual(atMidnight.window, { days: 7, startDay: '2026-10-12', endDay: '2026-10-18',
    startAt: '2026-10-11T16:00:00.000Z', endAt: '2026-10-17T16:00:00.000Z' });
  assert.deepEqual(atMidnight.today, { day: '2026-10-18', income: 0, expense: 0, net: 0 });
  assert.deepEqual(atMidnight.recentDays.at(-2), justBefore.today);
  assert.deepEqual(atMidnight.supply, justBefore.supply);
  assert.deepEqual(f.snapshots(), before, 'a new Beijing protection day is only observed, never restored');
});

test('scoped statistics validate ranges after stored authorization and allow management to read without developer grant rights', t => {
  const f = fixture(t), player = f.seed('player'), manager = f.seed('manager', 'management');
  const before = f.snapshots();
  for (const days of [null, 0, 1, 6, 8, 29, 31, 89, 91, 7.1, NaN, Infinity, '07', ' 7', '7 ', '', true, [], {}]) {
    assert.throws(() => f.coins.statistics(f.developer, { days }), { status: 400, code: 'REFRESH_COINS_STATISTICS_DAYS_INVALID' });
  }
  for (const actor of [player, { ...player, inviteTier: 'management' }, { ...player, inviteTier: 'developer' }]) {
    assert.throws(() => f.coins.statistics(actor, { days: 7 }), { status: 403 });
    assert.throws(() => f.coins.statistics(actor, { days: 8 }), { status: 403 });
  }
  assert.throws(() => f.coins.statistics(null, { days: 7 }), { status: 401 });
  assert.equal(f.coins.statistics(manager, { days: 30 }).window.days, 30);
  assert.throws(() => f.coins.distributionPage(manager), { status: 403 });
  f.db.prepare("UPDATE accounts SET invite_tier='ordinary' WHERE id=?").run(manager.id);
  assert.throws(() => f.coins.statistics(manager, { days: 30 }), { status: 403 });
  assert.deepEqual(f.snapshots(), before);
});

test('report HTTP routes are developer-only, no-store, method-safe and read-only even for a bankrupt authenticated developer', async t => {
  const f = fixture(t), player = f.seed('player');
  f.coins.initializeRegistration(f.developer.id);
  f.coins.consume(f.developer.id, { amount: 3, idempotencyKey: 'last', reason: '测试' });
  f.coins.consume(f.developer.id, { idempotencyKey: 'gift', reason: '测试' });
  f.setTime('2026-10-17T16:00:00.000Z'); // The next ordinary authentication would restore one.
  const identities = new Map([[f.developer.id, f.developer], [player.id, player]]);
  const http = createAccountHttp({ accounts: { authenticate: token => identities.get(token) ?? null }, engine: {}, refreshCoins: f.coins,
    bodyJson: async request => request.payload, json: (response, status, body) => { response.status = status; response.body = body; } });
  const invoke = async (path, { account = f.developer, method = 'GET', payload } = {}) => {
    const request = { url: path, method, payload, headers: { cookie: account ? `zoo_account=${account.id}` : '', 'content-type': 'application/json', host: 'localhost' } };
    const response = { headers: {}, setHeader(key, value) { this.headers[key.toLowerCase()] = value; } };
    request.account = await http.authenticate(request);
    await http.handle(request, response, new URL(path, 'http://localhost'));
    return response;
  };
  const before = f.snapshots();
  for (const path of [`${ROOT}/statistics`, `${ROOT}/distributions`]) {
    const result = await invoke(path);
    assert.equal(result.status, 200);
    assert.equal(result.headers['cache-control'], 'private, no-store');
    await assert.rejects(invoke(path, { account: null }), { status: 401 });
    await assert.rejects(invoke(path, { account: player }), { status: 403 });
  }
  const own = await invoke(`${ROOT}/distributions?accountId=${player.id}&page=1&pageSize=3`);
  assert.equal(own.body.pageSize, 3);
  assert.equal(own.body.eligibleAccountCount, 2);
  await assert.rejects(invoke(`${ROOT}/distributions?pageSize=101`), { status: 400 });
  assert.deepEqual(f.snapshots(), before, 'report authentication also skips automatic daily restoration');
  // POST method checks happen before report execution; an ordinary authenticated
  // mutation may independently reconcile protection, so use a positive wallet.
  f.coins.checkIn(f.developer.id);
  for (const path of [`${ROOT}/statistics`, `${ROOT}/distributions`]) await assert.rejects(invoke(path, { method: 'POST', payload: {} }), { status: 405 });
});

test('grant and code HTTP mutations reject stale account IDs before creating batches or codes', async t => {
  const f = fixture(t);
  const http = createAccountHttp({ accounts: {}, engine: {}, refreshCoins: f.coins,
    bodyJson: async request => request.payload, json: (response, status, body) => { response.status = status; response.body = body; } });
  const invoke = async (route, expectedAccountId) => {
    const request = { account: f.developer, method: 'POST', headers: { host: 'localhost', 'content-type': 'application/json' },
      payload: { amount: 2, reason: '有账户保护的发放', idempotencyKey: route, expiresAt: '2026-10-20T00:00:00+08:00', expectedAccountId } };
    const response = { setHeader() {} };
    await http.handle(request, response, new URL(`${ROOT}/${route}`, 'http://localhost'));
    return response;
  };
  const before = f.snapshots();
  for (const route of ['grants', 'codes']) await assert.rejects(invoke(route, 'stale-account'), { status: 409, code: 'ACCOUNT_CHANGED' });
  assert.deepEqual(f.snapshots(), before);
  assert.equal((await invoke('grants', f.developer.id)).status, 201);
  assert.equal((await invoke('codes', f.developer.id)).status, 201);
});

test('distribution and statistics GETs reject a switched account before reading reports or writing coin state', async t => {
  const f = fixture(t), switched = f.seed('switched-developer', 'developer');
  f.coins.initializeRegistration(switched.id);
  f.coins.consume(switched.id, { amount: 3, idempotencyKey: 'last', reason: '测试' });
  f.coins.consume(switched.id, { idempotencyKey: 'gift', reason: '测试' });
  f.setTime('2026-10-17T16:00:00.000Z'); // Authentication must not mint protection.
  let reports = 0, responses = 0;
  const reportsStore = {
    restoreBankruptcyProtection: accountId => f.coins.restoreBankruptcyProtection(accountId),
    distributionPage: (...args) => { reports++; return f.coins.distributionPage(...args); },
    statistics: (...args) => { reports++; return f.coins.statistics(...args); },
  };
  const http = createAccountHttp({ accounts: { authenticate: () => switched }, engine: {}, refreshCoins: reportsStore,
    json: (response, status, body) => { responses++; response.status = status; response.body = body; } });
  const invoke = async path => {
    const request = { url: path, method: 'GET', headers: { cookie: `zoo_account=${switched.id}` } };
    const response = { setHeader() {} };
    request.account = await http.authenticate(request);
    await http.handle(request, response, new URL(path, 'http://localhost'));
    return response;
  };
  const before = f.snapshots();
  for (const route of ['distributions', 'statistics']) {
    await assert.rejects(invoke(`${ROOT}/${route}?expectedAccountId=${f.developer.id}`), {
      status: 409, code: 'ACCOUNT_CHANGED', message: '登录账户已变更，请返回自己的个人主页后发放',
    });
    await assert.rejects(invoke(`${ROOT}/${route}?expectedAccountId=`), { status: 409, code: 'ACCOUNT_CHANGED' });
  }
  assert.equal(reports, 0, 'a stale profile must not execute either report');
  assert.equal(responses, 0, 'a stale profile must receive no report payload');
  assert.deepEqual(f.snapshots(), before);
  for (const route of ['distributions', 'statistics']) {
    assert.equal((await invoke(`${ROOT}/${route}?expectedAccountId=${switched.id}`)).status, 200);
    assert.equal((await invoke(`${ROOT}/${route}`)).status, 200, 'omitted expected account preserves legacy compatibility');
  }
  assert.equal(reports, 4);
  assert.deepEqual(f.snapshots(), before, 'valid report requests also remain read-only');
});
