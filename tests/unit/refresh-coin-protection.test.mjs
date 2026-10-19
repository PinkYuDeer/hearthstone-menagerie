import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { RefreshCoinStore } from '../../lib/refresh-coins.mjs';

function fixture(t, initialTime = '2026-10-19T00:00:00+08:00') {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  let time = Date.parse(initialTime);
  new AccountStore(db);
  const now = () => time;
  const notifications = new NotificationStore(db, { now });
  const coins = new RefreshCoinStore(db, { now, notifications });
  const seed = (id, { tier = 'ordinary', registered = true } = {}) => {
    db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,redeemed_invite_id,created_at,updated_at)
      VALUES(?,?,'hash','secret',?,?,?,?)`).run(id, `${id}#1234`, tier, registered ? `invite-${id}` : null,
        new Date(time).toISOString(), new Date(time).toISOString());
    return id;
  };
  const spend = (accountId, key, amount = 1, store = coins) => store.consume(accountId,
    { amount, idempotencyKey: key, reason: '动物刷新测试' });
  const rawBalance = id => db.prepare('SELECT balance FROM account_refresh_coin_wallets WHERE account_id=?').get(id)?.balance;
  const gifts = id => db.prepare(`SELECT * FROM account_refresh_coin_ledger
    WHERE account_id=? AND kind='bankruptcy_protection' ORDER BY rowid`).all(id);
  return { db, now, notifications, coins, seed, spend, rawBalance, gifts,
    setTime: value => { time = Date.parse(value); } };
}

test('the last coin grants one immediately with a ledger receipt and a single persistent notification', t => {
  const f = fixture(t), id = f.seed('last-coin');
  f.coins.initializeRegistration(id);
  const first = f.spend(id, 'last', 3);
  assert.equal(first.balance, 1);
  assert.equal(first.bankruptcyProtection.amount, 1);
  assert.deepEqual(f.coins.wallet(id).ledger.map(row => [row.kind, row.amount, row.balanceAfter]),
    [['bankruptcy_protection', 1, 1], ['consume', -3, 0], ['registration', 3, 3]]);
  const protection = f.coins.wallet(id).bankruptcyProtection;
  assert.deepEqual(protection, { day: '2026-10-19', weekStart: '2026-10-19',
    nextDailyResetAt: '2026-10-19T16:00:00.000Z', nextResetAt: '2026-10-25T16:00:00.000Z',
    timeZone: 'Asia/Shanghai', amount: 1, dailyLimit: 1, usedToday: true, weeklyLimit: 5, weeklyUsed: 1 });
  const notices = f.notifications.list(id);
  assert.equal(notices.unreadCount, 1);
  assert.equal(notices.items[0].kind, 'refresh_coin_protection');
  assert.equal(notices.items[0].title, '破产保护 · +1 刷新币');
  assert.match(notices.items[0].body, /每天最多 1 枚、每周最多 5 枚/);
  assert.equal(notices.items[0].url, '/refresh-coins#coin-ledger-panel');
  f.notifications.markRead(id, { all: true });
  const restarted = new RefreshCoinStore(f.db, { now: f.now, notifications: f.notifications });
  assert.equal(f.spend(id, 'last', 3, restarted).replayed, true);
  assert.equal(restarted.restoreEmptyWallets(), 0);
  assert.equal(f.gifts(id).length, 1);
  assert.equal(f.notifications.list(id).items.length, 1);
  assert.equal(f.notifications.summary(id).unreadCount, 0);
  assert.equal(f.spend(id, 'use-gift').balance, 0);
  assert.equal(restarted.wallet(id).balance, 0, 'same-day depletion does not grant again');
  assert.throws(() => f.spend(id, 'no-more-today'), { code: 'REFRESH_COINS_INSUFFICIENT' });
});

test('all registered identity tiers have independent protection; unregistered and never-spent accounts do not claim', t => {
  const f = fixture(t);
  for (const tier of ['ordinary', 'beta', 'sponsor', 'management', 'developer']) {
    const id = f.seed(tier, { tier });
    f.coins.initializeRegistration(id);
    assert.equal(f.spend(id, 'empty', 3).balance, 1, tier);
    assert.equal(f.gifts(id).length, 1, tier);
  }
  const historical = f.seed('historical'), unregistered = f.seed('unregistered', { registered: false });
  assert.equal(f.coins.wallet(historical).balance, 0);
  assert.equal(f.rawBalance(historical), undefined, 'reading an unused account does not initialize its wallet');
  assert.throws(() => f.coins.restoreBankruptcyProtection(unregistered), { status: 401 });
  assert.throws(() => f.coins.wallet(unregistered), { status: 401 });
  assert.equal(f.coins.restoreEmptyWallets(), 0);
});

test('five Beijing days exhaust the weekly cap and it resets only at Monday midnight', t => {
  const f = fixture(t), id = f.seed('weekly-limit');
  f.coins.initializeRegistration(id);
  for (let day = 19; day <= 23; day++) {
    f.setTime(`2026-10-${day}T00:00:00+08:00`);
    if (day === 19) f.spend(id, 'opening-spend', 3);
    const wallet = f.coins.wallet(id);
    assert.equal(wallet.balance, 1);
    assert.equal(wallet.bankruptcyProtection.weeklyUsed, day - 18);
    assert.equal(wallet.bankruptcyProtection.usedToday, true);
    assert.equal(f.spend(id, `spend-day-${day}`).balance, 0);
  }
  for (const value of ['2026-10-24T00:00:00+08:00', '2026-10-25T23:59:59.999+08:00']) {
    f.setTime(value);
    const wallet = f.coins.wallet(id);
    assert.equal(wallet.balance, 0);
    assert.equal(wallet.bankruptcyProtection.usedToday, false);
    assert.equal(wallet.bankruptcyProtection.weeklyUsed, 5);
    assert.equal(f.coins.restoreEmptyWallets(), 0);
    assert.throws(() => f.spend(id, `blocked-${value}`), { code: 'REFRESH_COINS_INSUFFICIENT' });
  }
  f.setTime('2026-10-26T00:00:00+08:00');
  const reset = f.coins.wallet(id);
  assert.equal(reset.balance, 1);
  assert.equal(reset.bankruptcyProtection.weekStart, '2026-10-26');
  assert.equal(reset.bankruptcyProtection.weeklyUsed, 1);
  assert.equal(f.gifts(id).length, 6);
});

test('Beijing midnight grants only the current day and never accumulates missed daily gifts', t => {
  const f = fixture(t, '2026-10-19T23:59:59.999+08:00'), id = f.seed('daily-boundary');
  f.coins.initializeRegistration(id);
  f.spend(id, 'empty', 3);
  f.spend(id, 'empty-gift');
  assert.equal(f.coins.wallet(id).balance, 0);
  f.setTime('2026-10-20T00:00:00+08:00');
  assert.equal(f.coins.wallet(id).balance, 1);
  assert.equal(f.gifts(id)[1].business_day, '2026-10-20');
  f.setTime('2026-10-23T00:00:00+08:00');
  assert.equal(f.coins.wallet(id).balance, 1, 'positive balances do not receive daily gifts');
  assert.equal(f.gifts(id).length, 2);
  assert.equal(f.spend(id, 'empty-after-missed-days').balance, 1);
  assert.equal(f.gifts(id).length, 3, 'only one gift for the current day');
  assert.equal(f.gifts(id)[2].business_day, '2026-10-23');
});

test('startup restoration fills exhausted spent wallets only, once per eligible day', t => {
  const f = fixture(t), spent = f.seed('spent'), positive = f.seed('positive');
  f.coins.initializeRegistration(spent);
  f.coins.initializeRegistration(positive);
  f.spend(spent, 'empty', 3);
  f.spend(spent, 'empty-gift');
  f.setTime('2026-10-20T00:00:00+08:00');
  assert.equal(f.coins.restoreEmptyWallets(), 1);
  assert.equal(f.rawBalance(spent), 1);
  assert.equal(f.rawBalance(positive), 3);
  assert.equal(f.coins.restoreEmptyWallets(), 0);
  assert.equal(f.notifications.list(spent).items.length, 2);
});

test('an existing five-coin protection receipt consumes the new weekly quota without rewriting history', t => {
  const f = fixture(t), id = f.seed('previous-policy');
  f.coins.initializeRegistration(id);
  f.db.prepare(`INSERT INTO account_refresh_coin_ledger
    (id,account_id,kind,amount,balance_after,idempotency_key,reason,created_at)
    VALUES('old-consume',?,'consume',-3,0,'consume:old-spend','旧消费',?)`)
    .run(id, new Date(f.now()).toISOString());
  f.db.prepare(`INSERT INTO account_refresh_coin_ledger
    (id,account_id,kind,amount,balance_after,idempotency_key,reason,business_day,created_at)
    VALUES('old-protection',?,'bankruptcy_protection',5,5,'bankruptcy:2026-10-19','旧保护','2026-10-19',?)`)
    .run(id, new Date(f.now()).toISOString());
  f.db.prepare('UPDATE account_refresh_coin_wallets SET balance=5 WHERE account_id=?').run(id);
  f.spend(id, 'spent-previous-policy', 5);
  f.setTime('2026-10-20T00:00:00+08:00');
  const wallet = f.coins.wallet(id);
  assert.equal(wallet.balance, 0);
  assert.equal(wallet.bankruptcyProtection.weeklyUsed, 5);
  assert.equal(wallet.bankruptcyProtection.usedToday, false);
  assert.equal(f.gifts(id)[0].amount, 5, 'previous receipts stay unchanged');
  f.setTime('2026-10-26T00:00:00+08:00');
  assert.equal(f.coins.wallet(id).balance, 1);
});

for (const failure of ['ledger', 'notification']) test(`${failure} failure rolls back the debit, gift and notice together`, t => {
  const f = fixture(t), id = f.seed(`atomic-${failure}`);
  f.coins.initializeRegistration(id);
  const target = failure === 'ledger' ? 'account_refresh_coin_ledger' : 'account_notifications';
  const condition = failure === 'ledger' ? "NEW.kind='bankruptcy_protection'" : "NEW.kind='refresh_coin_protection'";
  f.db.exec(`CREATE TRIGGER fail_protection BEFORE INSERT ON ${target}
    WHEN ${condition} BEGIN SELECT RAISE(ABORT,'protection failure'); END`);
  assert.throws(() => f.spend(id, 'last', 3), /protection failure/);
  assert.equal(f.rawBalance(id), 3);
  assert.equal(f.coins.wallet(id).ledger.length, 1);
  assert.equal(f.notifications.list(id).items.length, 0);
  f.db.exec('DROP TRIGGER fail_protection');
  assert.equal(f.spend(id, 'last', 3).replayed, false);
  assert.equal(f.rawBalance(id), 1);
  assert.equal(f.gifts(id).length, 1);
  assert.equal(f.notifications.list(id).items.length, 1);
});

test('outer room rollback owns the debit, gift, notice and daily quota', t => {
  const f = fixture(t), id = f.seed('outer-transaction');
  f.coins.initializeRegistration(id);
  f.db.exec('BEGIN IMMEDIATE');
  assert.equal(f.spend(id, 'last', 3).balance, 1);
  assert.equal(f.notifications.summary(id).unreadCount, 1);
  f.db.exec('ROLLBACK');
  assert.equal(f.rawBalance(id), 3);
  assert.equal(f.gifts(id).length, 0);
  assert.equal(f.notifications.summary(id).unreadCount, 0);
  assert.equal(f.coins.wallet(id).bankruptcyProtection.usedToday, false);
  assert.equal(f.spend(id, 'last', 3).replayed, false);
  assert.equal(f.rawBalance(id), 1);
});

test('room balance predictions include the current gift without granting or consuming a quota', t => {
  const f = fixture(t), id = f.seed('prediction');
  f.coins.initializeRegistration(id);
  f.spend(id, 'leave-one', 2);
  const changed = () => f.db.prepare('SELECT total_changes() AS n').get().n;
  const before = changed();
  assert.equal(f.coins.availableBalance(id), 1);
  assert.equal(f.coins.balanceAfterConsumption(id), 1);
  assert.equal(changed(), before);
  f.spend(id, 'trigger-protection');
  assert.equal(f.coins.balanceAfterConsumption(id), 0, 'already-used daily protection cannot preserve readiness again');
  f.spend(id, 'empty-gift');
  f.setTime('2026-10-20T00:00:00+08:00');
  const depleted = changed();
  assert.equal(f.coins.availableBalance(id), 1, 'a judge can draw before the depleted player authenticates');
  assert.equal(f.coins.balanceAfterConsumption(id), 0, 'consuming the pre-debit gift must not grant twice');
  assert.equal(f.rawBalance(id), 0);
  assert.equal(changed(), depleted);
  assert.equal(f.spend(id, 'spend-new-day').balance, 0);
  assert.equal(f.gifts(id).length, 2);
});

test('an operation shares its business date across awaits while the next operation sees midnight', async t => {
  const f = fixture(t, '2026-10-19T23:59:59.999+08:00'), id = f.seed('midnight-operation');
  f.coins.initializeRegistration(id);
  f.spend(id, 'trigger-gift', 3);
  await f.coins.withOperationTime(async () => {
    assert.equal(f.coins.balanceAfterConsumption(id), 0);
    await Promise.resolve();
    f.setTime('2026-10-20T00:00:00+08:00');
    assert.equal(f.spend(id, 'last').balance, 0);
    assert.equal(f.coins.wallet(id).bankruptcyProtection.day, '2026-10-19');
    assert.equal(f.gifts(id).length, 1);
  });
  assert.equal(f.coins.wallet(id).balance, 1);
  assert.equal(f.gifts(id).length, 2);
  assert.equal(f.gifts(id)[1].business_day, '2026-10-20');
});

test('the immediately previous ledger schema upgrades without losing rows, inbound FKs, triggers or indexes', t => {
  const f = fixture(t), id = f.seed('migration');
  f.coins.initializeRegistration(id);
  const rows = f.db.prepare('SELECT rowid,* FROM account_refresh_coin_ledger ORDER BY rowid').all();
  const previousSql = f.db.prepare("SELECT sql FROM sqlite_master WHERE name='account_refresh_coin_ledger'").get().sql
    .replace(",'bankruptcy_protection'", '');
  f.db.exec(`CREATE TEMP TABLE saved_ledger AS SELECT rowid AS saved_rowid,* FROM account_refresh_coin_ledger;
    DROP TABLE account_refresh_coin_ledger;`);
  f.db.exec(previousSql);
  f.db.exec(`INSERT INTO account_refresh_coin_ledger(rowid,id,account_id,kind,amount,balance_after,idempotency_key,reason,metadata_json,business_day,grant_id,created_at)
    SELECT * FROM saved_ledger; DROP TABLE saved_ledger;
    CREATE INDEX custom_coin_reason_idx ON account_refresh_coin_ledger(reason);
    CREATE TABLE coin_receipts(entry_id TEXT REFERENCES account_refresh_coin_ledger(id) ON DELETE CASCADE);
    CREATE TABLE coin_audit(entry_id TEXT);
    CREATE TRIGGER custom_coin_audit AFTER INSERT ON account_refresh_coin_ledger BEGIN
      INSERT INTO coin_audit(entry_id) VALUES(NEW.id); END;`);
  f.db.prepare('INSERT INTO coin_receipts(entry_id) VALUES(?)').run(rows[0].id);
  const upgraded = new RefreshCoinStore(f.db, { now: f.now, notifications: f.notifications });
  assert.deepEqual(f.db.prepare('SELECT rowid,* FROM account_refresh_coin_ledger ORDER BY rowid').all(), rows);
  assert.equal(f.db.prepare('SELECT entry_id FROM coin_receipts').get().entry_id, rows[0].id);
  assert.ok(f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='custom_coin_reason_idx'").get());
  assert.equal(f.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(f.spend(id, 'upgraded-last', 3, upgraded).balance, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM coin_audit').get().n, 2);
  assert.equal(f.gifts(id).length, 1);
  assert.throws(() => f.db.prepare(`INSERT INTO account_refresh_coin_ledger
    (id,account_id,kind,amount,balance_after,idempotency_key,reason,business_day,created_at)
    VALUES('duplicate',?,'bankruptcy_protection',1,2,'another-key','invalid','2026-10-19','now')`).run(id), /UNIQUE/);
});

test('Beijing daily boundaries are independent of the host timezone', () => {
  const accountUrl = new URL('../../lib/accounts.mjs', import.meta.url).href;
  const coinsUrl = new URL('../../lib/refresh-coins.mjs', import.meta.url).href;
  const source = `
    import { DatabaseSync } from 'node:sqlite';
    import { AccountStore } from ${JSON.stringify(accountUrl)};
    import { RefreshCoinStore } from ${JSON.stringify(coinsUrl)};
    const db = new DatabaseSync(':memory:');
    new AccountStore(db);
    db.exec("INSERT INTO accounts(id,name,password_hash,management_password_hash,redeemed_invite_id,created_at,updated_at) VALUES('a','tz#1234','hash','secret','i','now','now')");
    let time = Date.parse('2026-10-19T15:59:59.999Z');
    const coins = new RefreshCoinStore(db,{now:()=>time});
    coins.initializeRegistration('a');
    coins.consume('a',{amount:3,idempotencyKey:'empty',reason:'test'});
    coins.consume('a',{idempotencyKey:'use-gift',reason:'test'});
    const before=coins.wallet('a');
    time++;
    const after=coins.wallet('a');
    console.log(JSON.stringify([before.balance,before.bankruptcyProtection.day,
      after.balance,after.bankruptcyProtection.day,after.bankruptcyProtection.nextDailyResetAt]));
    db.close();
  `;
  for (const timezone of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      encoding: 'utf8', env: { ...process.env, TZ: timezone }, timeout: 15000,
    });
    assert.equal(result.status, 0, `${timezone}: ${result.stderr || result.error}`);
    assert.deepEqual(JSON.parse(result.stdout), [0, '2026-10-19', 1, '2026-10-20', '2026-10-20T16:00:00.000Z']);
  }
});
