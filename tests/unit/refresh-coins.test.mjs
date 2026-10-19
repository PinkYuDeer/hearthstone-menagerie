import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { RefreshCoinStore } from '../../lib/refresh-coins.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';

const PASSWORD = '刷新币测试密码-12345';
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  let time = Date.parse('2026-10-17T15:59:59.999Z'), coins;
  const accounts = new AccountStore(db, { now: () => time,
    onRegistration: id => coins.initializeRegistration(id) });
  const notifications = new NotificationStore(db, { now: () => time });
  coins = new RefreshCoinStore(db, { now: () => time, notifications });
  const seed = (id, { tier = 'ordinary', registered = true, setup = false } = {}) => {
    db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,
      redeemed_invite_id,password_setup_required,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(id, `${id}#1234`, 'hash', 'secret', tier, registered ? `invite-${id}` : null, setup ? 1 : 0,
        new Date(time).toISOString(), new Date(time).toISOString());
    return { id, name: `${id}#1234`, inviteTier: tier };
  };
  return { db, coins, accounts, notifications, seed, setTime: value => { time = Date.parse(value); } };
}

test('grant notifications follow actual recipients and remain unique across replay and restart', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' }), player = f.seed('player');
  f.seed('legacy', { registered: false });
  const payload = { amount: 7, reason: '版本补给\r\n感谢你参与', idempotencyKey: 'notified-grant' };
  const first = f.coins.grantAll(developer, payload);
  for (const recipient of [developer, player]) {
    const { items, unreadCount } = f.notifications.list(recipient.id);
    assert.equal(unreadCount, 1);
    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'refresh_coin_grant');
    assert.equal(items[0].title, '刷新币到账 · +7');
    assert.equal(items[0].body, '已收到 7 枚刷新币。\n发放理由：版本补给\n感谢你参与');
    assert.equal(items[0].url, '/refresh-coins#coin-ledger-panel');
  }
  assert.equal(f.notifications.list('legacy').items.length, 0);
  f.seed('late');
  f.notifications.markRead(player.id, { all: true });
  const restarted = new RefreshCoinStore(f.db, { notifications: new NotificationStore(f.db) });
  assert.equal(restarted.grantAll(developer, payload).grant.id, first.grant.id);
  assert.equal(f.notifications.summary(player.id).unreadCount, 0, 'replay must not reset read status');
  assert.equal(f.notifications.list(player.id).items.length, 1);
  assert.equal(f.notifications.list('late').items.length, 0);
  restarted.grantAll(developer, { ...payload, idempotencyKey: 'another-grant' });
  assert.equal(f.notifications.list(player.id).items.length, 2, 'a distinct batch receives its own notice');
  f.db.close();
});

test('notification failure rolls back all recipient balances, ledger entries and notices', () => {
  const f = fixture(), developer = f.seed('a-developer', { tier: 'developer' });
  f.seed('z-player');
  f.db.exec(`CREATE TRIGGER fail_grant_notice BEFORE INSERT ON account_notifications
    WHEN NEW.account_id = 'z-player' BEGIN SELECT RAISE(ABORT, 'notice failure'); END;`);
  const payload = { amount: 2, reason: '事务测试', idempotencyKey: 'atomic-notices' };
  assert.throws(() => f.coins.grantAll(developer, payload), /notice failure/);
  for (const table of ['account_refresh_coin_grants', 'account_refresh_coin_wallets', 'account_refresh_coin_ledger', 'account_notifications']) {
    assert.equal(f.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  f.db.exec('DROP TRIGGER fail_grant_notice');
  assert.equal(f.coins.grantAll(developer, payload).grant.recipientCount, 2);
  assert.equal(f.notifications.summary('z-player').unreadCount, 1);
  assert.equal(f.coins.wallet('z-player').balance, 2);
  f.db.close();
});

test('new registrations and newly registered legacy names receive exactly three; historical accounts stay at zero', async () => {
  const f = fixture();
  f.seed('historical');
  assert.equal(f.coins.wallet('historical').balance, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_wallets').get().n, 0);
  const invite = f.accounts.bootstrapInvite();
  const developer = await f.accounts.register({ name: '开发者#1000', password: PASSWORD, inviteCode: invite.code });
  assert.equal(f.coins.wallet(developer.account.id).balance, 3);
  assert.equal(f.coins.initializeRegistration(developer.account.id).replayed, true);
  assert.equal(f.coins.wallet(developer.account.id).balance, 3);
  const legacy = await f.accounts.bindLegacy('旧名字#1001', ['legacy-session']);
  assert.throws(() => f.coins.wallet(legacy.id), { status: 401 });
  const ordinary = f.accounts.createInvite(developer.account.id, { tier: 'ordinary' });
  const registered = await f.accounts.register({ name: legacy.name, password: PASSWORD, inviteCode: ordinary.code });
  assert.equal(registered.account.id, legacy.id);
  assert.equal(f.coins.wallet(legacy.id).balance, 3);
  assert.equal(f.coins.wallet('historical').balance, 0);
  assert.equal(new RefreshCoinStore(f.db).wallet('historical').balance, 0);
});

test('registration extension failure rolls back account, invite redemption and opening coins together', async () => {
  const f = fixture(), invite = f.accounts.bootstrapInvite();
  f.accounts.onRegistration = id => { f.coins.initializeRegistration(id); throw new Error('wallet extension failure'); };
  await assert.rejects(f.accounts.register({ name: '回滚#1000', password: PASSWORD, inviteCode: invite.code }), /wallet extension failure/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_ledger').get().n, 0);
  assert.equal(f.db.prepare('SELECT redeemed_by FROM account_invites WHERE id = ?').get(invite.id).redeemed_by, null);
});

test('a validated player tutorial grants five once per account across repeated graduation and store restart', () => {
  const f = fixture(), player = f.seed('tutorial-player'), historical = f.seed('tutorial-historical');
  const complete = (account, coins = f.coins) => {
    f.accounts.recordTutorialCompletion(account.id, 'player');
    f.accounts.grantTutorialAchievement(account.id, 'player');
    return coins.rewardPlayerTutorial(account.id);
  };
  f.coins.initializeRegistration(player.id);
  const first = complete(player);
  assert.deepEqual({ amount: first.amount, balance: first.balance, replayed: first.replayed }, { amount: 5, balance: 8, replayed: false });
  assert.equal(complete(player).entryId, first.entryId);
  f.coins.consume(player.id, { amount: 8, idempotencyKey: 'tutorial-reward-spent', reason: '测试刷新' });
  const restarted = new RefreshCoinStore(f.db);
  const replay = complete(player, restarted);
  assert.deepEqual(replay, { entryId: first.entryId, amount: 5, balance: 1, replayed: true });
  assert.equal(restarted.wallet(player.id).ledger.filter(row => row.kind === 'tutorial_reward').length, 1);
  assert.equal(restarted.wallet(player.id).ledger.find(row => row.kind === 'tutorial_reward').reason, '新手教程首次毕业赠送');
  f.accounts.grantTutorialAchievement(historical.id, 'player');
  assert.equal(new RefreshCoinStore(f.db).wallet(historical.id).balance, 0, 'an existing certificate must not automatically backfill coins');
  assert.equal(complete(historical, restarted).balance, 5, 'a certified historical account can earn its first reward on a later real completion');
  f.db.close();
});

test('unregistered, incomplete and judge-only tutorials cannot claim the fixed player reward', () => {
  const f = fixture(), player = f.seed('tutorial-incomplete'), judge = f.seed('tutorial-judge');
  f.seed('tutorial-unregistered', { registered: false });
  assert.throws(() => f.coins.rewardPlayerTutorial('tutorial-unregistered'), { status: 401 });
  assert.throws(() => f.coins.rewardPlayerTutorial(player.id), { code: 'REFRESH_COINS_TUTORIAL_INCOMPLETE' });
  f.accounts.recordTutorialCompletion(player.id, 'player');
  assert.throws(() => f.coins.rewardPlayerTutorial(player.id), { code: 'REFRESH_COINS_TUTORIAL_INCOMPLETE' });
  f.accounts.recordTutorialCompletion(judge.id, 'judge');
  f.accounts.grantTutorialAchievement(judge.id, 'judge');
  assert.throws(() => f.coins.rewardPlayerTutorial(judge.id), { code: 'REFRESH_COINS_TUTORIAL_INCOMPLETE' });
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_wallets').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_ledger').get().n, 0);
  f.db.close();
});

test('tutorial completion, certificate and coins commit or roll back in their enclosing graduation transaction', () => {
  const f = fixture(), player = f.seed('tutorial-atomic');
  const graduate = () => {
    f.db.exec('BEGIN IMMEDIATE');
    try {
      f.accounts.recordTutorialCompletion(player.id, 'player');
      f.accounts.grantTutorialAchievement(player.id, 'player');
      const reward = f.coins.rewardPlayerTutorial(player.id);
      f.db.exec('COMMIT');
      return reward;
    } catch (error) { f.db.exec('ROLLBACK'); throw error; }
  };
  f.db.exec(`CREATE TRIGGER tutorial_reward_abort BEFORE INSERT ON account_refresh_coin_ledger
    WHEN NEW.kind = 'tutorial_reward' BEGIN SELECT RAISE(ABORT,'tutorial reward failure'); END`);
  assert.throws(graduate, /tutorial reward failure/);
  assert.equal(f.accounts.hasTutorialCompletion(player.id, 'player'), false);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_achievements WHERE tier='player_tutorial'").get().n, 0);
  assert.equal(f.coins.wallet(player.id).balance, 0);
  assert.equal(f.coins.wallet(player.id).ledger.length, 0);
  f.db.exec('DROP TRIGGER tutorial_reward_abort');
  assert.equal(graduate().replayed, false);
  assert.equal(graduate().replayed, true);
  assert.equal(f.coins.wallet(player.id).balance, 5);
  f.db.close();
});

test('daily check-in is once per account per Beijing day and resets exactly at Beijing midnight', () => {
  const f = fixture(), a = f.seed('a'), b = f.seed('b');
  const wallet = f.coins.wallet(a.id);
  assert.deepEqual(wallet.daily, { day: '2026-10-17', timeZone: 'Asia/Shanghai', amount: 1,
    eligible: true, checkedIn: false, nextResetAt: '2026-10-17T16:00:00.000Z' });
  assert.equal(f.coins.checkIn(a.id).balance, 1);
  assert.equal(f.coins.checkIn(a.id).replayed, true);
  assert.equal(new RefreshCoinStore(f.db, { now: () => Date.parse('2026-10-17T15:59:59.999Z') }).checkIn(a.id).replayed, true);
  assert.equal(f.coins.checkIn(b.id).balance, 1);
  f.setTime('2026-10-17T16:00:00.000Z');
  assert.equal(f.coins.wallet(a.id).daily.checkedIn, false);
  assert.equal(f.coins.checkIn(a.id).balance, 2);
  assert.equal(f.coins.wallet(a.id).daily.day, '2026-10-18');
  assert.equal(f.coins.wallet(b.id).balance, 1);
  assert.throws(() => f.db.prepare(`INSERT INTO account_refresh_coin_ledger
    (id,account_id,kind,amount,balance_after,idempotency_key,reason,business_day,created_at)
    VALUES('duplicate',?,'check_in',1,3,'other-key','invalid','2026-10-18','now')`).run(a.id), /UNIQUE/);
});

test('grant batch includes invitation-bound legacy accounts, excludes unregistered names, and replays the original recipient snapshot', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' });
  const player = f.seed('player');
  f.seed('legacy', { registered: false });
  f.seed('pending', { setup: true });
  const payload = { amount: 5, reason: '节日活动补给', idempotencyKey: 'festival-grant' };
  const first = f.coins.grantAll(developer, payload);
  assert.equal(first.grant.recipientCount, 3);
  assert.equal(first.grant.actorName, developer.name);
  assert.equal(f.coins.wallet(developer.id).balance, 5);
  assert.equal(f.coins.wallet(player.id).balance, 5);
  assert.equal(f.coins.wallet('pending').balance, 5, 'a bound legacy invitation is registered even before password setup');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_wallets').get().n, 3);
  const late = f.seed('late');
  const replay = f.coins.grantAll(developer, payload);
  assert.equal(replay.replayed, true);
  assert.equal(replay.grant.recipientCount, 3);
  assert.equal(f.coins.wallet(late.id).balance, 0);
  assert.equal(f.coins.listGrants(developer).eligibleAccountCount, 4);
  assert.equal(f.coins.listGrants(developer).grants.length, 1);
  assert.throws(() => f.coins.grantAll(developer, { ...payload, amount: 6 }), { status: 409, code: 'REFRESH_COINS_IDEMPOTENCY_CONFLICT' });
  assert.throws(() => f.coins.grantAll(developer, { ...payload, reason: '另一理由' }), { status: 409 });
  assert.equal(f.coins.wallet(player.id).ledger[0].reason, payload.reason);
});

test('grant authority comes from current account identities, rejects spoofed actors and revoked developer invites', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' }), player = f.seed('player');
  const payload = { amount: 2, reason: '测试发放', idempotencyKey: 'permission-check' };
  assert.throws(() => f.coins.grantAll({ ...player, inviteTier: 'developer' }, payload), { status: 403 });
  assert.throws(() => f.coins.listGrants(player), { status: 403 });
  f.db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,redeemed_by,created_at,revoked_at)
    VALUES('dev-grant','CODE','digest','developer',?,'now','now')`).run(developer.id);
  assert.throws(() => f.coins.grantAll(developer, payload), { status: 403 });
  f.db.prepare("UPDATE account_invites SET revoked_at = NULL WHERE id = 'dev-grant'").run();
  assert.equal(f.coins.grantAll(developer, payload).grant.recipientCount, 2);
});

test('global coin codes can be claimed by many registered accounts once each, with replay after expiry and spending', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' }), a = f.seed('a'), b = f.seed('b');
  f.seed('unregistered', { registered: false });
  const payload = { amount: 6, reason: '周末补给', expiresAt: '2026-10-18T16:00:00Z', idempotencyKey: 'weekend-code' };
  const created = f.coins.createCode(developer, payload);
  assert.equal(created.replayed, false);
  assert.match(created.code.code, /^ZRC-[A-F0-9]{24}$/);
  assert.equal(created.code.redemptionCount, 0);
  assert.equal(f.coins.wallet(a.id).balance, 0, 'creation alone never credits any wallet');
  const claim = f.coins.redeemCode(a.id, { code: created.code.code.toLowerCase().replace('-', ' ') });
  assert.deepEqual([claim.amount, claim.balanceBefore, claim.balance, claim.replayed], [6, 0, 6, false]);
  assert.equal(f.coins.redeemCode(b.id, { code: created.code.code }).balance, 6);
  assert.equal(f.coins.listCodes(developer).codes[0].redemptionCount, 2);
  assert.equal(f.coins.wallet(a.id).ledger[0].kind, 'code_redemption');
  f.coins.consume(a.id, { amount: 2, idempotencyKey: 'spent', reason: '刷新动物' });
  f.setTime('2026-10-18T16:00:00Z');
  const restarted = new RefreshCoinStore(f.db, { now: () => Date.parse('2026-10-18T16:00:00Z') });
  const replay = restarted.redeemCode(a.id, { code: created.code.code });
  assert.deepEqual([replay.entryId, replay.balanceBefore, replay.balance, replay.replayed], [claim.entryId, 0, 4, true]);
  assert.equal(restarted.createCode(developer, payload).code.id, created.code.id, 'creation retry also survives expiry');
  const late = f.seed('late');
  assert.throws(() => restarted.redeemCode(late.id, { code: created.code.code }), { status: 410 });
  assert.throws(() => restarted.redeemCode('unregistered', { code: created.code.code }), { status: 401 });
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_redemptions').get().n, 2);
});

test('coin code permissions, malformed expiry, unknown codes and creation idempotency protect balances', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' }), a = f.seed('a');
  const payload = { amount: 2, reason: '测试', expiresAt: '2026-10-19T00:00:00+08:00', idempotencyKey: 'code-test' };
  assert.throws(() => f.coins.createCode({ ...a, inviteTier: 'developer' }, payload), { status: 403 });
  assert.throws(() => f.coins.listCodes(a), { status: 403 });
  for (const expiresAt of [null, 'tomorrow', '2026-02-30T12:00:00Z', '2026-10-18T24:00:00Z', '2026-10-17T15:59:59.999Z']) {
    assert.throws(() => f.coins.createCode(developer, { ...payload, expiresAt }), { status: 400 });
  }
  const created = f.coins.createCode(developer, payload);
  assert.equal(created.code.expiresAt, '2026-10-18T16:00:00.000Z');
  assert.equal(f.coins.createCode(developer, { ...payload, expiresAt: created.code.expiresAt }).replayed, true);
  for (const change of [{ amount: 3 }, { reason: '另一理由' }, { expiresAt: '2026-11-01T00:00:00Z' }]) {
    assert.throws(() => f.coins.createCode(developer, { ...payload, ...change }), { status: 409 });
  }
  assert.throws(() => f.coins.redeemCode(a.id, { code: 'ZRC-000000000000000000000000' }), { status: 404 });
  assert.throws(() => f.coins.redeemCode(a.id, { code: 'invalid' }), { status: 404 });
  f.db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,redeemed_by,created_at,revoked_at)
    VALUES('dev-grant','CODE','digest','developer',?,'now','now')`).run(developer.id);
  assert.throws(() => f.coins.createCode(developer, { ...payload, idempotencyKey: 'revoked' }), { status: 403 });
});

test('coin redemption and wallet credit roll back together on claim failure or outer rollback', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' }), a = f.seed('a');
  const { code } = f.coins.createCode(developer, { amount: 5, reason: '事务', expiresAt: '2026-11-01T00:00:00Z', idempotencyKey: 'atomic-code' });
  f.db.exec(`CREATE TRIGGER coin_claim_abort BEFORE INSERT ON account_refresh_coin_redemptions
    BEGIN SELECT RAISE(ABORT,'claim failure'); END`);
  assert.throws(() => f.coins.redeemCode(a.id, { code: code.code }), /claim failure/);
  assert.equal(f.coins.wallet(a.id).balance, 0);
  assert.equal(f.coins.wallet(a.id).ledger.length, 0);
  f.db.exec('DROP TRIGGER coin_claim_abort; BEGIN IMMEDIATE');
  assert.equal(f.coins.redeemCode(a.id, { code: code.code }).balance, 5);
  f.db.exec('ROLLBACK');
  assert.equal(f.coins.listCodes(developer).codes[0].redemptionCount, 0);
  assert.equal(f.coins.redeemCode(a.id, { code: code.code }).replayed, false);
  assert.equal(f.coins.wallet(a.id).balance, 5);
});

test('old ledger constraint upgrades without losing wallet, audit rows, row order, indexes or triggers', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' }), a = f.seed('a');
  f.coins.initializeRegistration(a.id);
  f.coins.checkIn(a.id);
  f.coins.grantAll(developer, { amount: 2, reason: '旧账本补给', idempotencyKey: 'old-grant' });
  f.coins.consume(a.id, { idempotencyKey: 'old-consume', reason: '旧版刷新' });
  const wallet = f.coins.wallet(a.id);
  const rows = f.db.prepare('SELECT rowid,* FROM account_refresh_coin_ledger ORDER BY rowid').all();
  const oldSql = f.db.prepare("SELECT sql FROM sqlite_master WHERE name='account_refresh_coin_ledger'").get().sql
    .replace(",'code_redemption'", '').replace(",'tutorial_reward'", '').replace(",'bankruptcy_protection'", '');
  f.db.exec(`CREATE TEMP TABLE saved_ledger AS SELECT rowid AS saved_rowid,* FROM account_refresh_coin_ledger;
    DROP TABLE account_refresh_coin_ledger;`);
  f.db.exec(oldSql);
  f.db.exec(`INSERT INTO account_refresh_coin_ledger(rowid,id,account_id,kind,amount,balance_after,idempotency_key,reason,metadata_json,business_day,grant_id,created_at)
    SELECT * FROM saved_ledger; DROP TABLE saved_ledger;
    CREATE TABLE ledger_insert_audit(id TEXT);
    CREATE TRIGGER old_ledger_audit AFTER INSERT ON account_refresh_coin_ledger BEGIN
      INSERT INTO ledger_insert_audit(id) VALUES(NEW.id); END;`);
  const upgraded = new RefreshCoinStore(f.db, { now: () => Date.parse('2026-10-17T15:59:59.999Z') });
  assert.deepEqual(upgraded.wallet(a.id), wallet);
  assert.deepEqual(f.db.prepare('SELECT rowid,* FROM account_refresh_coin_ledger ORDER BY rowid').all(), rows);
  assert.equal(upgraded.checkIn(a.id).replayed, true);
  const { code } = upgraded.createCode(developer, { amount: 2, reason: '新码', expiresAt: '2026-11-01T00:00:00Z', idempotencyKey: 'new-code' });
  const claim = upgraded.redeemCode(a.id, { code: code.code });
  assert.equal(f.db.prepare('SELECT id FROM ledger_insert_audit').get().id, claim.entryId);
  f.accounts.recordTutorialCompletion(a.id, 'player');
  f.accounts.grantTutorialAchievement(a.id, 'player');
  assert.equal(upgraded.rewardPlayerTutorial(a.id).amount, 5);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.throws(() => f.db.prepare(`INSERT INTO account_refresh_coin_ledger
    (id,account_id,kind,amount,balance_after,idempotency_key,reason,business_day,created_at)
    VALUES('duplicate',?,'check_in',1,100,'another','invalid','2026-10-17','now')`).run(a.id), /UNIQUE/);
});

test('code-era ledger upgrades preserve inbound foreign keys, custom indexes and rowids on a quoted table name', () => {
  const f = fixture(), player = f.seed('tutorial-migration');
  f.coins.initializeRegistration(player.id);
  const wallet = f.coins.wallet(player.id);
  const rows = f.db.prepare('SELECT rowid,* FROM account_refresh_coin_ledger ORDER BY rowid').all();
  const oldSql = f.db.prepare("SELECT sql FROM sqlite_master WHERE name='account_refresh_coin_ledger'").get().sql
    .replace(",'tutorial_reward'", '').replace(",'bankruptcy_protection'", '').replace('CREATE TABLE account_refresh_coin_ledger', 'CREATE TABLE "account_refresh_coin_ledger"');
  f.db.exec(`CREATE TEMP TABLE saved_ledger AS SELECT rowid AS saved_rowid,* FROM account_refresh_coin_ledger;
    DROP TABLE account_refresh_coin_ledger;`);
  f.db.exec(oldSql);
  f.db.exec(`INSERT INTO account_refresh_coin_ledger(rowid,id,account_id,kind,amount,balance_after,idempotency_key,reason,metadata_json,business_day,grant_id,created_at)
    SELECT * FROM saved_ledger; DROP TABLE saved_ledger;
    CREATE INDEX legacy_coin_reason_idx ON account_refresh_coin_ledger(reason) WHERE amount > 0;
    CREATE TABLE legacy_coin_receipts(entry_id TEXT REFERENCES account_refresh_coin_ledger(id) ON DELETE CASCADE);`);
  f.db.prepare('INSERT INTO legacy_coin_receipts(entry_id) VALUES(?)').run(rows[0].id);
  const indexes = f.db.prepare("SELECT sql FROM sqlite_master WHERE name='legacy_coin_reason_idx'").get().sql;
  const upgraded = new RefreshCoinStore(f.db, { now: () => Date.parse('2026-10-17T15:59:59.999Z') });
  assert.deepEqual(upgraded.wallet(player.id), wallet);
  assert.deepEqual(f.db.prepare('SELECT rowid,* FROM account_refresh_coin_ledger ORDER BY rowid').all(), rows);
  assert.equal(f.db.prepare('SELECT entry_id FROM legacy_coin_receipts').get().entry_id, rows[0].id);
  assert.equal(f.db.prepare("SELECT sql FROM sqlite_master WHERE name='legacy_coin_reason_idx'").get().sql, indexes);
  assert.equal(f.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  f.accounts.recordTutorialCompletion(player.id, 'player');
  f.accounts.grantTutorialAchievement(player.id, 'player');
  assert.equal(upgraded.rewardPlayerTutorial(player.id).balance, 8);
  assert.equal(new RefreshCoinStore(f.db).rewardPlayerTutorial(player.id).replayed, true);
  assert.throws(() => f.db.prepare('INSERT INTO legacy_coin_receipts(entry_id) VALUES(?)').run('nonexistent'), /FOREIGN KEY/);
  f.db.close();
});

test('grant reasons accept paragraphs and tabs with canonical newlines while rejecting invisible controls', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' });
  const payload = { amount: 1, reason: '新版本补给\r\n感谢大家\t参与', idempotencyKey: 'multiline-reason' };
  const result = f.coins.grantAll(developer, payload);
  assert.equal(result.grant.reason, '新版本补给\n感谢大家\t参与');
  assert.equal(f.coins.grantAll(developer, { ...payload, reason: '新版本补给\n感谢大家\t参与' }).replayed, true);
  for (const reason of ['测试\u0008理由', '测试\u000b理由', '测试\u200b理由']) {
    assert.throws(() => f.coins.grantAll(developer, { ...payload, reason, idempotencyKey: 'invalid-reason' }), { status: 400 });
  }
  assert.throws(() => f.coins.consume(developer.id, { idempotencyKey: 'multiline-consume', reason: '消费\n理由' }), { status: 400 });
});

test('batch failure rolls back all wallet credits and its audit batch, allowing a clean retry', () => {
  const f = fixture(), developer = f.seed('a-developer', { tier: 'developer' });
  f.seed('z-player');
  f.db.exec(`CREATE TRIGGER refresh_coin_test_abort BEFORE INSERT ON account_refresh_coin_ledger
    WHEN NEW.account_id = 'z-player' BEGIN SELECT RAISE(ABORT,'simulated recipient failure'); END`);
  const payload = { amount: 8, reason: '事务测试', idempotencyKey: 'atomic-grant' };
  assert.throws(() => f.coins.grantAll(developer, payload), /simulated recipient failure/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_wallets').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_grants').get().n, 0);
  f.db.exec('DROP TRIGGER refresh_coin_test_abort');
  assert.equal(f.coins.grantAll(developer, payload).grant.recipientCount, 2);
});

test('consumption is balance checked and idempotent across restarts with canonical metadata', () => {
  const f = fixture(), account = f.seed('player');
  f.coins.initializeRegistration(account.id);
  const payload = { amount: 1, reason: 'first_round_animal_refresh', idempotencyKey: 'room-operation-1', metadata: { roomId: 'room-1', roundNumber: 1 } };
  assert.equal(f.coins.consume(account.id, payload).balance, 2);
  const restarted = new RefreshCoinStore(f.db);
  assert.equal(restarted.consume(account.id, { ...payload, metadata: { roundNumber: 1, roomId: 'room-1' } }).replayed, true);
  assert.equal(f.coins.wallet(account.id).balance, 2);
  assert.throws(() => restarted.consume(account.id, { ...payload, metadata: { roomId: 'room-2', roundNumber: 1 } }), { status: 409, code: 'REFRESH_COINS_IDEMPOTENCY_CONFLICT' });
  assert.throws(() => restarted.consume(account.id, { ...payload, amount: 2 }), { status: 409 });
  assert.equal(f.coins.consume(account.id, { ...payload, amount: 2, idempotencyKey: 'room-operation-2' }).balance, 1);
  assert.equal(f.coins.consume(account.id, { ...payload, idempotencyKey: 'room-operation-3' }).balance, 0);
  assert.equal(f.coins.consume(account.id, payload).replayed, true, 'successful old operations replay even when current balance is zero');
  assert.throws(() => f.coins.consume(account.id, { ...payload, idempotencyKey: 'room-operation-4' }), { status: 409, code: 'REFRESH_COINS_INSUFFICIENT' });
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE kind = 'consume'").get().n, 3);
});

test('external room transaction owns the final wallet commit and rollback', () => {
  const f = fixture(), account = f.seed('player');
  f.coins.initializeRegistration(account.id);
  const payload = { idempotencyKey: 'room-operation', reason: 'first_round_animal_refresh' };
  f.db.exec('BEGIN IMMEDIATE');
  f.coins.consume(account.id, payload);
  assert.equal(f.coins.wallet(account.id).balance, 2);
  f.db.exec('ROLLBACK');
  assert.equal(f.coins.wallet(account.id).balance, 3);
  f.db.exec('BEGIN IMMEDIATE');
  assert.equal(f.coins.consume(account.id, payload).replayed, false);
  assert.throws(() => f.coins.consume(account.id, { ...payload, amount: 3, idempotencyKey: 'insufficient' }), { code: 'REFRESH_COINS_INSUFFICIENT' });
  assert.equal(f.db.isTransaction, true, 'failed nested payment must leave the outer transaction usable');
  f.db.exec('COMMIT');
  assert.equal(f.coins.wallet(account.id).balance, 2);
});

test('wallet history is capped, shows newest first and preserves grant reasons', () => {
  const f = fixture(), account = f.seed('player');
  for (let day = 1; day <= 25; day++) {
    f.setTime(`2026-10-${String(day).padStart(2, '0')}T12:00:00Z`);
    f.coins.checkIn(account.id);
  }
  const wallet = f.coins.wallet(account.id);
  assert.equal(wallet.balance, 25);
  assert.equal(wallet.ledger.length, 20);
  assert.equal(wallet.ledger[0].businessDay, '2026-10-25');
  assert.equal(wallet.ledger.at(-1).businessDay, '2026-10-06');
  assert.equal(wallet.ledger[0].balanceAfter, 25);
});

test('malformed quantities, reasons and operation metadata cannot mutate balances', () => {
  const f = fixture(), developer = f.seed('developer', { tier: 'developer' });
  for (const amount of [0, -1, 1.2, '2', NaN, Infinity, 1000001]) {
    assert.throws(() => f.coins.grantAll(developer, { amount, reason: '测试', idempotencyKey: 'bad-amount' }), { status: 400 });
  }
  for (const reason of ['', '\n', '含\u0000字符', 'a'.repeat(501)]) {
    assert.throws(() => f.coins.grantAll(developer, { amount: 1, reason, idempotencyKey: 'bad-reason' }), { status: 400 });
  }
  const circular = {}; circular.value = circular;
  assert.throws(() => f.coins.consume(developer.id, { reason: 'refresh', idempotencyKey: 'bad-json', metadata: circular }), { status: 400 });
  assert.throws(() => f.coins.grantAll(developer, null), { status: 400 });
  assert.equal(f.coins.wallet(developer.id).balance, 0);
});

test('omitting the store keeps the HTTP feature disabled and auth projections advertise its actual availability', async () => {
  const f = fixture(), player = f.seed('player');
  let projection;
  const accountStub = { authenticate: () => ({ ...player, canJudge: true, hasJudgeCertification: true }) };
  const disabled = createAccountHttp({ accounts: accountStub, engine: {}, json() {} });
  const enabled = createAccountHttp({ accounts: accountStub, engine: {}, refreshCoins: f.coins, json() {} });
  const req = () => ({ method: 'GET', url: '/api/auth/me', headers: {}, account: player });
  projection = await disabled.authenticate(req());
  assert.equal(projection.refreshCoinsEnabled, false);
  projection = await enabled.authenticate(req());
  assert.equal(projection.refreshCoinsEnabled, true);
  const response = { setHeader() {} };
  for (const path of ['', '/check-in', '/grants']) {
    await assert.rejects(disabled.handle(req(), response, new URL(`http://localhost/api/account/refresh-coins${path}`)), { status: 404, code: 'REFRESH_COINS_DISABLED' });
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_ledger').get().n, 0);
});

test('wallet and check-in HTTP endpoints reuse account authentication, methods, origin and JSON protections', async () => {
  const f = fixture(), player = f.seed('player'), developer = f.seed('developer', { tier: 'developer' });
  let result;
  const http = createAccountHttp({ accounts: f.accounts, engine: {}, refreshCoins: f.coins,
    json: (response, status, payload) => { result = { status, payload }; }, bodyJson: async req => req.payload });
  const headers = {}, response = { setHeader: (key, value) => { headers[key] = value; } };
  const req = (method, account = player, payload = {}) => ({ method, account, payload,
    headers: { host: 'localhost', 'content-type': 'application/json', origin: 'http://localhost' }, socket: { remoteAddress: '127.0.0.1' } });
  const route = suffix => new URL(`http://localhost/api/account/refresh-coins${suffix}`);
  await assert.rejects(http.handle(req('GET', null), response, route('')), { status: 401 });
  await http.handle(req('GET'), response, route(''));
  assert.equal(result.payload.wallet.balance, 0);
  assert.equal(headers['Cache-Control'], 'private, no-store');
  await assert.rejects(http.handle(req('GET'), response, route('/check-in')), { status: 405 });
  const crossOrigin = req('POST'); crossOrigin.headers.origin = 'http://attacker.example';
  await assert.rejects(http.handle(crossOrigin, response, route('/check-in')), { status: 403 });
  const noJson = req('POST'); noJson.headers['content-type'] = 'text/plain';
  await assert.rejects(http.handle(noJson, response, route('/check-in')), { status: 415 });
  await http.handle(req('POST'), response, route('/check-in'));
  assert.equal(result.payload.wallet.balance, 1);
  assert.equal(result.payload.wallet.daily.checkedIn, true);
  await assert.rejects(http.handle(req('GET'), response, route('/grants')), { status: 403 });
  await assert.rejects(http.handle(req('POST', player, { amount: 2, reason: '测试', idempotencyKey: 'http-grant' }), response, route('/grants')), { status: 403 });
  const payload = { amount: 2, reason: '网站活动', idempotencyKey: 'http-grant' };
  await http.handle(req('POST', developer, payload), response, route('/grants'));
  assert.equal(result.status, 201);
  assert.equal(result.payload.grant.recipientCount, 2);
  await http.handle(req('POST', developer, payload), response, route('/grants'));
  assert.equal(result.status, 200);
  assert.equal(result.payload.replayed, true);
  await http.handle(req('GET', developer), response, route('/grants'));
  assert.equal(result.payload.eligibleAccountCount, 2);
  assert.equal(result.payload.grants[0].reason, payload.reason);
});

test('ledger pagination reads every matching entry once with stable same-time order and keeps accounts isolated', () => {
  const f = fixture(), developer = f.seed('ledger-developer', { tier: 'developer' }), player = f.seed('ledger-player'), other = f.seed('ledger-other');
  f.coins.initializeRegistration(player.id);
  for (let index = 0; index < 24; index++) {
    f.coins.grantAll(developer, { amount: 1, reason: `补给 ${index}`, idempotencyKey: `ledger-grant-${index}` });
    f.coins.consume(player.id, { reason: `私有刷新 ${index}`, idempotencyKey: `ledger-consume-${index}` });
  }
  const expected = f.db.prepare('SELECT id FROM account_refresh_coin_ledger WHERE account_id=? ORDER BY created_at DESC,rowid DESC').all(player.id).map(row => row.id);
  const pages = [1, 2, 3].map(page => f.coins.ledgerPage(player.id, { page }));
  assert.deepEqual(pages.map(page => page.ledger.length), [20, 20, 9]);
  assert.deepEqual(pages.flatMap(page => page.ledger.map(entry => entry.id)), expected);
  assert.equal(new Set(expected).size, 49);
  assert.deepEqual([pages[0].total, pages[0].page, pages[0].pageSize, pages[0].pageCount, pages[0].filter], [49, 1, 20, 3, 'all']);
  assert.equal(f.coins.ledgerPage(player.id, { page: '999' }).page, 3);
  for (const [filter, total, sign] of [['income', 25, 1], ['expense', 24, -1]]) {
    const first = f.coins.ledgerPage(player.id, { filter }), second = f.coins.ledgerPage(player.id, { filter, page: 2 });
    assert.equal(first.total, total); assert.equal(first.pageCount, 2);
    const entries = [...first.ledger, ...second.ledger];
    assert.equal(entries.length, total); assert.ok(entries.every(entry => Math.sign(entry.delta) === sign));
    assert.equal(new Set(entries.map(entry => entry.id)).size, total);
  }
  assert.deepEqual(f.coins.ledgerPage(other.id, { filter: 'expense', page: 99 }), {
    ledger: [], total: 0, page: 1, pageSize: 20, pageCount: 1, filter: 'expense',
  });
  assert.equal(f.coins.ledgerPage(other.id).total, 24);
  const wallet = f.coins.wallet(player.id);
  assert.deepEqual(Object.keys(wallet), ['balance', 'daily', 'bankruptcyProtection', 'ledger']);
  assert.equal(wallet.ledger.length, 20);
  assert.deepEqual(wallet.ledger, pages[0].ledger, 'the existing wallet endpoint keeps its twenty recent rows');
  f.db.close();
});

test('ledger pagination validates untrusted page and filter input without creating wallet or ledger rows', () => {
  const f = fixture(), player = f.seed('ledger-empty');
  for (const page of [0, -1, 1.5, '', '0', '01', '+1', '1.0', '1e2', ' 1 ', Number.MAX_SAFE_INTEGER + 1, '9007199254740992', null, true]) {
    assert.throws(() => f.coins.ledgerPage(player.id, { page }), { status: 400 });
  }
  for (const filter of ['', 'INCOME', 'consume', 'amount > 0', null, ['all']]) {
    assert.throws(() => f.coins.ledgerPage(player.id, { filter }), { status: 400 });
  }
  assert.throws(() => f.coins.ledgerPage('missing'), { status: 401 });
  assert.equal(f.coins.ledgerPage(player.id, { page: '1' }).total, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_wallets').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_ledger').get().n, 0);
  f.db.close();
});
