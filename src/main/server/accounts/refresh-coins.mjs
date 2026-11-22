import { canViewGardenAnalytics } from './garden-analytics.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

export const REFRESH_COIN_TIME_ZONE = 'Asia/Shanghai';
export const REFRESH_COIN_REGISTRATION_AMOUNT = 3;
export const REFRESH_COIN_DAILY_AMOUNT = 1;
export const REFRESH_COIN_TUTORIAL_AMOUNT = 5;
export const REFRESH_COIN_BANKRUPTCY_AMOUNT = 1;
export const REFRESH_COIN_BANKRUPTCY_WEEKLY_LIMIT = 5;
const DAY = 86400000;
const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
const MAX_AMOUNT = 1000000;

export class RefreshCoinError extends Error {
  constructor(message, status = 400, code = 'REFRESH_COINS_INVALID') {
    super(message);
    this.name = 'RefreshCoinError';
    this.status = status;
    this.code = code;
  }
}

const fail = (message, status, code) => { throw new RefreshCoinError(message, status, code); };
function plainText(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > max || /[\x00-\x1f\x7f]|\p{Cf}/u.test(value)) {
    fail(`${label}须为 1–${max} 个字符，且不能含控制字符`);
  }
  return value.trim();
}
function amountOf(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_AMOUNT) fail(`刷新币数量须为 1–${MAX_AMOUNT} 的整数`);
  return value;
}
function grantReason(value) {
  if (typeof value !== 'string') fail('发放理由须为 1–500 个字符');
  const result = value.replace(/\r\n?/g, '\n').trim();
  if (!result || [...result].length > 500 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\p{Cf}/u.test(result)) {
    fail('发放理由须为 1–500 个字符，且不能含控制字符');
  }
  return result;
}
function metadataOf(value) {
  if (value === undefined || value === null) return '{}';
  if (typeof value !== 'object' || Array.isArray(value)) fail('刷新币操作信息须为对象');
  const seen = new Set();
  const ordered = input => {
    if (input === null || typeof input === 'string' || typeof input === 'boolean') return input;
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (typeof input !== 'object' || seen.has(input)) fail('刷新币操作信息须为有效 JSON');
    seen.add(input);
    let output;
    if (Array.isArray(input)) output = input.map(ordered);
    else {
      if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) fail('刷新币操作信息须为有效 JSON');
      output = Object.fromEntries(Object.keys(input).sort().map(key => [key, ordered(input[key])]));
    }
    seen.delete(input);
    return output;
  };
  const result = JSON.stringify(ordered(value));
  if (result.length > 8000) fail('刷新币操作信息过长');
  return result;
}

function expiryOf(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  const time = match ? Date.parse(value) : NaN;
  if (!match || !Number.isFinite(time) || +match[2] < 1 || +match[2] > 12 || +match[3] < 1
    || +match[3] > new Date(Date.UTC(+match[1], +match[2], 0)).getUTCDate()
    || +match[4] > 23 || +match[5] > 59 || +match[6] > 59) fail('请填写有效的兑换码截止时间');
  return new Date(time).toISOString();
}

function redemptionCode(value) {
  const text = plainText(value, '兑换码', 80).toUpperCase().replace(/[ -]/g, '');
  if (!/^ZRC[A-F0-9]{24}$/.test(text)) fail('刷新币兑换码不存在', 404, 'REFRESH_COINS_CODE_NOT_FOUND');
  return `ZRC-${text.slice(3)}`;
}

function bankruptcyWeek(time) {
  const local = new Date(time + BEIJING_OFFSET);
  const monday = Math.floor((time + BEIJING_OFFSET) / DAY) * DAY - ((local.getUTCDay() + 6) % 7) * DAY;
  return { day: local.toISOString().slice(0, 10), weekStart: new Date(monday).toISOString().slice(0, 10),
    nextDailyResetAt: new Date(Math.floor((time + BEIJING_OFFSET) / DAY) * DAY + DAY - BEIJING_OFFSET).toISOString(),
    nextResetAt: new Date(monday + 7 * DAY - BEIJING_OFFSET).toISOString() };
}

/** The wallet shares the account/room SQLite connection. Mutations join an
 * existing transaction through a savepoint, so room persistence and payment
 * can commit or roll back together. Construct after AccountStore's schema. */
export class RefreshCoinStore {
  #operationTime = new AsyncLocalStorage();

  constructor(db, { now = () => Date.now(), canCheckIn = () => true, notifications = null } = {}) {
    if (typeof now !== 'function' || typeof canCheckIn !== 'function') throw new TypeError('刷新币时钟和签到资格须为函数');
    this.db = db;
    this.now = now;
    this.canCheckIn = canCheckIn;
    this.notifications = notifications;
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_refresh_coin_wallets (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0),
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_refresh_coin_grants (
        id TEXT PRIMARY KEY,
        actor_account_id TEXT NOT NULL REFERENCES accounts(id),
        actor_name TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK(amount > 0),
        reason TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        recipient_count INTEGER NOT NULL CHECK(recipient_count >= 0),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_refresh_coin_ledger (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('registration','check_in','developer_grant','consume','code_redemption','tutorial_reward','bankruptcy_protection')),
        amount INTEGER NOT NULL CHECK(amount <> 0),
        balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
        idempotency_key TEXT NOT NULL,
        reason TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        business_day TEXT,
        grant_id TEXT REFERENCES account_refresh_coin_grants(id),
        created_at TEXT NOT NULL,
        UNIQUE(account_id,idempotency_key)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS account_refresh_coin_daily_idx
        ON account_refresh_coin_ledger(account_id,business_day) WHERE kind = 'check_in';
      CREATE INDEX IF NOT EXISTS account_refresh_coin_ledger_account_idx
        ON account_refresh_coin_ledger(account_id,created_at DESC,id);
      CREATE INDEX IF NOT EXISTS account_refresh_coin_grants_time_idx
        ON account_refresh_coin_grants(created_at DESC,id);
      CREATE INDEX IF NOT EXISTS account_refresh_coin_grants_actor_idx
        ON account_refresh_coin_grants(actor_account_id,created_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS account_refresh_coin_ledger_time_idx
        ON account_refresh_coin_ledger(created_at);
    `);
    // SQLite cannot extend a CHECK constraint in place. Rebuild only the old
    // ledger, preserving rowids, indexes, triggers and inbound foreign keys.
    const ledgerSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='account_refresh_coin_ledger'").get().sql;
    const missingKinds = ['code_redemption', 'tutorial_reward', 'bankruptcy_protection'].filter(kind => !ledgerSql.includes(`'${kind}'`));
    if (missingKinds.length) {
      const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
      // Disabling FK enforcement outside the transaction prevents DROP TABLE
      // from cascading into another table that references existing ledger IDs.
      if (foreignKeys && db.isTransaction) throw new Error('Refresh coin ledger upgrade must run before opening a transaction');
      if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF');
      try {
        this.#transaction(() => {
          const objects = db.prepare(`SELECT sql FROM sqlite_master WHERE tbl_name='account_refresh_coin_ledger'
            AND type IN ('index','trigger') AND sql IS NOT NULL`).all();
          db.exec(ledgerSql.replace(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`\[]?account_refresh_coin_ledger["`\]]?/i,
            'CREATE TABLE account_refresh_coin_ledger_next').replace("'consume'", `'consume',${missingKinds.map(kind => `'${kind}'`).join(',')}`));
          const columns = 'id,account_id,kind,amount,balance_after,idempotency_key,reason,metadata_json,business_day,grant_id,created_at';
          db.exec(`INSERT INTO account_refresh_coin_ledger_next(rowid,${columns})
            SELECT rowid,${columns} FROM account_refresh_coin_ledger;
            DROP TABLE account_refresh_coin_ledger;
            ALTER TABLE account_refresh_coin_ledger_next RENAME TO account_refresh_coin_ledger;`);
          for (const object of objects) db.exec(object.sql);
          if (db.prepare('PRAGMA foreign_key_check(account_refresh_coin_ledger)').all().length) throw new Error('Refresh coin ledger upgrade failed foreign key validation');
        });
      } finally { if (foreignKeys) db.exec('PRAGMA foreign_keys = ON'); }
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS account_refresh_coin_bankruptcy_idx
        ON account_refresh_coin_ledger(account_id,business_day) WHERE kind = 'bankruptcy_protection';
      CREATE TABLE IF NOT EXISTS account_refresh_coin_codes (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        actor_account_id TEXT NOT NULL REFERENCES accounts(id),
        actor_name TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK(amount > 0),
        reason TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS account_refresh_coin_codes_time_idx
        ON account_refresh_coin_codes(created_at DESC,id);
      CREATE INDEX IF NOT EXISTS account_refresh_coin_codes_actor_idx
        ON account_refresh_coin_codes(actor_account_id,created_at DESC,id DESC);
      CREATE TABLE IF NOT EXISTS account_refresh_coin_redemptions (
        code_id TEXT NOT NULL REFERENCES account_refresh_coin_codes(id),
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        entry_id TEXT NOT NULL UNIQUE,
        balance_before INTEGER NOT NULL CHECK(balance_before >= 0),
        created_at TEXT NOT NULL,
        PRIMARY KEY(code_id,account_id)
      );
    `);
  }

  #time() {
    const value = Number(this.#operationTime.getStore() ?? this.now());
    if (!Number.isFinite(value) || !Number.isFinite(new Date(value).getTime())) throw new Error('Refresh coin clock is invalid');
    return value;
  }

  // Prediction, debit and the response share a Beijing business date even if
  // an HTTP action crosses midnight. Async contexts keep room queues isolated.
  withOperationTime(work) {
    return this.#operationTime.run(this.#time(), work);
  }

  #transaction(work) {
    const nested = this.db.isTransaction;
    const savepoint = `refresh_coins_${randomUUID().replaceAll('-', '')}`;
    this.db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
      return result;
    } catch (error) {
      if (nested) this.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`);
      else this.db.exec('ROLLBACK');
      throw error;
    }
  }

  #account(accountId) {
    // Match AccountStore.authenticate: a bound invitation is a registered
    // account, including legacy accounts still waiting to set a password.
    const account = typeof accountId === 'string' && this.db.prepare(`SELECT id,name,invite_tier FROM accounts
      WHERE id = ? AND redeemed_invite_id IS NOT NULL`).get(accountId);
    if (!account) fail('请先完成账户注册并登录', 401, 'AUTH_REQUIRED');
    return account;
  }

  #developer(actor) {
    const account = this.#account(actor?.id);
    const owned = account.invite_tier === 'developer' || this.db.prepare(`SELECT 1 FROM account_achievements
      WHERE account_id = ? AND tier = 'developer'`).get(account.id);
    const grants = this.db.prepare(`SELECT COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END),0) AS active
      FROM account_invites WHERE redeemed_by = ? AND tier = 'developer' AND grant_tier IS NULL`).get(account.id);
    if (!owned || grants.total && !grants.active) fail('只有网站开发者可以发放或查看刷新币发放记录', 403, 'REFRESH_COINS_GRANT_FORBIDDEN');
    return account;
  }

  #balance(accountId) {
    return this.db.prepare('SELECT balance FROM account_refresh_coin_wallets WHERE account_id = ?').get(accountId)?.balance ?? 0;
  }

  #bankruptcy(accountId, time) {
    const week = bankruptcyWeek(time);
    const weekEnd = new Date(Date.parse(week.nextResetAt) + BEIJING_OFFSET).toISOString().slice(0, 10);
    const usage = this.db.prepare(`SELECT COALESCE(SUM(amount),0) AS weekly_used,
      MAX(CASE WHEN business_day = ? THEN 1 ELSE 0 END) AS used_today FROM account_refresh_coin_ledger
      WHERE account_id = ? AND kind = 'bankruptcy_protection' AND business_day >= ? AND business_day < ?`)
      .get(week.day, accountId, week.weekStart, weekEnd);
    return { ...week, timeZone: REFRESH_COIN_TIME_ZONE, amount: REFRESH_COIN_BANKRUPTCY_AMOUNT,
      dailyLimit: REFRESH_COIN_BANKRUPTCY_AMOUNT, usedToday: Boolean(usage.used_today),
      weeklyLimit: REFRESH_COIN_BANKRUPTCY_WEEKLY_LIMIT, weeklyUsed: usage.weekly_used };
  }

  #canRestore(accountId, time) {
    // An absent historical wallet has never been spent; it is not bankrupt.
    const wallet = this.db.prepare('SELECT balance FROM account_refresh_coin_wallets WHERE account_id = ?').get(accountId);
    if (wallet?.balance !== 0) return false;
    const protection = this.#bankruptcy(accountId, time);
    return !protection.usedToday && protection.weeklyUsed < protection.weeklyLimit
      && Boolean(this.db.prepare("SELECT 1 FROM account_refresh_coin_ledger WHERE account_id = ? AND kind = 'consume' LIMIT 1").get(accountId));
  }

  #restoreBankruptcy(account, time) {
    if (!this.#canRestore(account.id, time)) return null;
    const { day } = bankruptcyWeek(time);
    const result = this.#apply(account.id, { kind: 'bankruptcy_protection', amount: REFRESH_COIN_BANKRUPTCY_AMOUNT,
      idempotencyKey: `bankruptcy:${day}`, reason: '刷新币用尽，触发每日破产保护', day, time });
    this.notifications?.create({ kind: 'refresh_coin_protection', recipientName: account.name,
      title: `破产保护 · +${REFRESH_COIN_BANKRUPTCY_AMOUNT} 刷新币`,
      body: `刷新币已用尽，系统已赠送 ${REFRESH_COIN_BANKRUPTCY_AMOUNT} 枚。每天最多 1 枚、每周最多 5 枚；北京时间每日 00:00 重置日额度，周一 00:00 重置周额度。`,
      url: '/refresh-coins#coin-ledger-panel', eventKey: `refresh_coin_protection:${day}` });
    return result;
  }

  restoreBankruptcyProtection(accountId) {
    const account = this.#account(accountId), time = this.#time();
    // Positive balances and exhausted daily/weekly quotas stay read-only on polls.
    if (!this.#canRestore(account.id, time)) return null;
    return this.#transaction(() => this.#restoreBankruptcy(account, time));
  }

  restoreEmptyWallets() {
    const accounts = this.db.prepare(`SELECT a.id FROM accounts a JOIN account_refresh_coin_wallets w ON w.account_id = a.id
      WHERE a.redeemed_invite_id IS NOT NULL AND w.balance = 0`).all();
    let restored = 0;
    for (const account of accounts) if (this.restoreBankruptcyProtection(account.id)) restored++;
    return restored;
  }

  // Another player may start a draw before this account next authenticates.
  // Count available protection without writing during room projections.
  availableBalance(accountId) {
    this.#account(accountId);
    const balance = this.#balance(accountId);
    return balance === 0 && this.#canRestore(accountId, this.#time()) ? REFRESH_COIN_BANKRUPTCY_AMOUNT : balance;
  }

  // Room staging happens before the debit commits. Predict the final balance
  // without granting coins, so a protected last coin does not force readiness.
  balanceAfterConsumption(accountId, amount = 1) {
    this.#account(accountId);
    const time = this.#time(), restoredBefore = this.#canRestore(accountId, time);
    const remaining = this.#balance(accountId) + (restoredBefore ? REFRESH_COIN_BANKRUPTCY_AMOUNT : 0) - amountOf(amount);
    const protection = remaining === 0 && !restoredBefore ? this.#bankruptcy(accountId, time) : null;
    return protection && !protection.usedToday && protection.weeklyUsed < protection.weeklyLimit ? protection.amount : remaining;
  }

  #daily(accountId, time) {
    const day = new Date(time + BEIJING_OFFSET).toISOString().slice(0, 10);
    return { day, timeZone: REFRESH_COIN_TIME_ZONE, amount: REFRESH_COIN_DAILY_AMOUNT,
      eligible: this.canCheckIn(accountId) === true,
      checkedIn: Boolean(this.db.prepare(`SELECT 1 FROM account_refresh_coin_ledger
        WHERE account_id = ? AND kind = 'check_in' AND business_day = ?`).get(accountId, day)),
      nextResetAt: new Date(Math.floor((time + BEIJING_OFFSET) / DAY) * DAY + DAY - BEIJING_OFFSET).toISOString() };
  }

  wallet(accountId) {
    this.#account(accountId);
    this.restoreBankruptcyProtection(accountId);
    const ledger = this.db.prepare(`SELECT * FROM account_refresh_coin_ledger
      WHERE account_id = ? ORDER BY created_at DESC,rowid DESC LIMIT 20`).all(accountId).map(row => this.#ledgerEntry(row));
    const time = this.#time();
    return { balance: this.#balance(accountId), daily: this.#daily(accountId, time),
      bankruptcyProtection: this.#bankruptcy(accountId, time), ledger };
  }

  #ledgerEntry(row) {
    return {
      id: row.id, kind: row.kind, amount: row.amount, delta: row.amount, balanceAfter: row.balance_after,
      reason: row.reason, metadata: JSON.parse(row.metadata_json), businessDay: row.business_day,
      grantId: row.grant_id, createdAt: row.created_at,
    };
  }

  ledgerPage(accountId, { page = 1, filter = 'all' } = {}) {
    this.#account(accountId);
    const requestedPage = typeof page === 'string' && /^[1-9]\d*$/.test(page) ? Number(page) : page;
    if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) fail('收支记录页码须为正整数');
    if (!['all', 'income', 'expense'].includes(filter)) fail('请选择全部、收益或消耗记录');
    const condition = filter === 'income' ? ' AND amount > 0' : filter === 'expense' ? ' AND amount < 0' : '';
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM account_refresh_coin_ledger
      WHERE account_id = ?${condition}`).get(accountId).n;
    const pageSize = 20, pageCount = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(requestedPage, pageCount);
    const ledger = this.db.prepare(`SELECT * FROM account_refresh_coin_ledger
      WHERE account_id = ?${condition} ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?`)
      .all(accountId, pageSize, (currentPage - 1) * pageSize).map(row => this.#ledgerEntry(row));
    return { ledger, total, page: currentPage, pageSize, pageCount, filter };
  }

  #apply(accountId, { kind, amount, idempotencyKey, reason, metadataJson = '{}', day = null, grantId = null, time }) {
    const prior = this.db.prepare('SELECT * FROM account_refresh_coin_ledger WHERE account_id = ? AND idempotency_key = ?').get(accountId, idempotencyKey);
    if (prior) {
      if (prior.kind !== kind || prior.amount !== amount || prior.reason !== reason || prior.metadata_json !== metadataJson
        || prior.business_day !== day || prior.grant_id !== grantId) {
        fail('该操作标识已用于不同的刷新币操作', 409, 'REFRESH_COINS_IDEMPOTENCY_CONFLICT');
      }
      return { entryId: prior.id, amount: prior.amount, balance: this.#balance(accountId), replayed: true };
    }
    const balance = this.#balance(accountId) + amount;
    if (balance < 0) fail('刷新币不足', 409, 'REFRESH_COINS_INSUFFICIENT');
    if (!Number.isSafeInteger(balance)) fail('刷新币余额超出可处理范围', 409, 'REFRESH_COINS_BALANCE_LIMIT');
    const stamp = new Date(time).toISOString(), id = randomUUID();
    this.db.prepare(`INSERT INTO account_refresh_coin_wallets(account_id,balance,updated_at) VALUES(?,?,?)
      ON CONFLICT(account_id) DO UPDATE SET balance = excluded.balance,updated_at = excluded.updated_at`).run(accountId, balance, stamp);
    this.db.prepare(`INSERT INTO account_refresh_coin_ledger
      (id,account_id,kind,amount,balance_after,idempotency_key,reason,metadata_json,business_day,grant_id,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, accountId, kind, amount, balance, idempotencyKey, reason, metadataJson, day, grantId, stamp);
    return { entryId: id, amount, balance, replayed: false };
  }

  /** Call only for a newly completed registration, inside its transaction.
   * Historical accounts intentionally receive no automatic opening credit. */
  initializeRegistration(accountId) {
    return this.#transaction(() => {
      this.#account(accountId);
      return this.#apply(accountId, { kind: 'registration', amount: REFRESH_COIN_REGISTRATION_AMOUNT,
        idempotencyKey: 'registration', reason: '新人注册赠送', time: this.#time() });
    });
  }

  /** Only the validated player-tutorial graduation callback may call this,
   * in the same transaction as its completion record and certificate. There
   * is deliberately no HTTP claim endpoint or caller-selected reward amount. */
  rewardPlayerTutorial(accountId) {
    return this.#transaction(() => {
      this.#account(accountId);
      const completed = this.db.prepare(`SELECT 1 FROM account_tutorial_completions t
        JOIN account_achievements a ON a.account_id = t.account_id AND a.tier = 'player_tutorial'
        WHERE t.account_id = ? AND t.mode = 'player'`).get(accountId);
      if (!completed) fail('请先完成新手教程并取得毕业认证', 409, 'REFRESH_COINS_TUTORIAL_INCOMPLETE');
      return this.#apply(accountId, { kind: 'tutorial_reward', amount: REFRESH_COIN_TUTORIAL_AMOUNT,
        idempotencyKey: 'tutorial_reward:player', reason: '新手教程首次毕业赠送', time: this.#time() });
    });
  }

  checkIn(accountId) {
    return this.#transaction(() => {
      this.#account(accountId);
      const time = this.#time(), daily = this.#daily(accountId, time);
      if (!daily.eligible) fail('当前账户尚不具备议事厅签到资格', 403, 'REFRESH_COINS_CHECK_IN_FORBIDDEN');
      const result = this.#apply(accountId, { kind: 'check_in', amount: REFRESH_COIN_DAILY_AMOUNT,
        idempotencyKey: `check_in:${daily.day}`, reason: '议事厅每日签到', day: daily.day, time });
      return { ...result, daily: { ...daily, checkedIn: true } };
    });
  }

  consume(accountId, { amount = 1, idempotencyKey, reason, metadata } = {}) {
    const quantity = amountOf(amount), key = plainText(idempotencyKey, '操作标识', 160);
    const description = plainText(reason, '消费原因', 200), metadataJson = metadataOf(metadata);
    return this.#transaction(() => {
      const account = this.#account(accountId), time = this.#time();
      const operation = { kind: 'consume', amount: -quantity,
        idempotencyKey: `consume:${key}`, reason: description, metadataJson, time };
      if (this.db.prepare('SELECT 1 FROM account_refresh_coin_ledger WHERE account_id = ? AND idempotency_key = ?').get(accountId, operation.idempotencyKey)) {
        return this.#apply(accountId, operation);
      }
      this.#restoreBankruptcy(account, time);
      const result = this.#apply(accountId, operation);
      const protection = this.#restoreBankruptcy(account, time);
      return { ...result, balance: this.#balance(accountId), ...(protection ? { bankruptcyProtection: protection } : {}) };
    });
  }

  #actorName(row) {
    // Keep the audit snapshot and ownership immutable. Released BattleTags
    // never let a later account reveal a former issuer's hidden signature.
    const account = this.db.prepare('SELECT status,hide_signature FROM accounts WHERE id=?').get(row.actor_account_id);
    return account?.status === 'deleted' && account.hide_signature ? '已注销账号' : row.actor_name;
  }

  #grant(row) {
    return { id: row.id, actorAccountId: row.actor_account_id, actorName: this.#actorName(row),
      amount: row.amount, reason: row.reason, idempotencyKey: row.idempotency_key,
      recipientCount: row.recipient_count, createdAt: row.created_at };
  }

  listGrants(actor, { limit = 50 } = {}) {
    this.#developer(actor);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('记录数量须为 1–100 的整数');
    const eligibleAccountCount = this.db.prepare(`SELECT COUNT(*) AS count FROM accounts
      WHERE redeemed_invite_id IS NOT NULL`).get().count;
    return { grants: this.db.prepare('SELECT * FROM account_refresh_coin_grants ORDER BY created_at DESC,id DESC LIMIT ?').all(limit).map(row => this.#grant(row)), eligibleAccountCount };
  }

  #code(row) {
    return { id: row.id, code: row.code, actorAccountId: row.actor_account_id, actorName: this.#actorName(row),
      amount: row.amount, reason: row.reason, expiresAt: row.expires_at, createdAt: row.created_at,
      redemptionCount: this.db.prepare('SELECT COUNT(*) AS n FROM account_refresh_coin_redemptions WHERE code_id=?').get(row.id).n };
  }

  listCodes(actor, { limit = 50 } = {}) {
    this.#developer(actor);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('记录数量须为 1–100 的整数');
    return { codes: this.db.prepare('SELECT * FROM account_refresh_coin_codes ORDER BY created_at DESC,rowid DESC LIMIT ?')
      .all(limit).map(row => this.#code(row)) };
  }

  distributionPage(actor, { search = '', mode = 'all', status = 'all', page = 1, pageSize = 10 } = {}) {
    const developer = this.#developer(actor);
    const integer = (value, label, max = Number.MAX_SAFE_INTEGER) => {
      const number = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
      if (!Number.isSafeInteger(number) || number < 1 || number > max) fail(`${label}须为 1–${max} 的整数`);
      return number;
    };
    const requestedPage = integer(page, '发放记录页码'), size = integer(pageSize, '每页记录数量', 100);
    if (typeof search !== 'string' || [...search.trim()].length > 100 || /[\x00-\x1f\x7f]|\p{Cf}/u.test(search)) fail('搜索内容须为不超过 100 个字符的文本');
    if (!['all', 'direct', 'code'].includes(mode)) fail('请选择全部、直接发放或兑换码');
    if (!['all', 'completed', 'active', 'expired'].includes(status)) fail('请选择有效的发放状态');
    const query = search.trim(), asOf = new Date(this.#time()).toISOString();
    // The issuer restriction lives in both UNION branches. Caller-supplied
    // account IDs can never widen "my distributions" to another developer.
    const history = `WITH distributions AS (
      SELECT id,'direct' AS mode,amount,reason,actor_account_id,actor_name,created_at,
        'completed' AS status,recipient_count,0 AS redemption_count,
        amount * recipient_count AS total_issued,NULL AS expires_at,NULL AS code
      FROM account_refresh_coin_grants WHERE actor_account_id = ?
      UNION ALL
      SELECT c.id,'code' AS mode,c.amount,c.reason,c.actor_account_id,c.actor_name,c.created_at,
        CASE WHEN c.expires_at > ? THEN 'active' ELSE 'expired' END AS status,
        NULL AS recipient_count,COUNT(r.account_id) AS redemption_count,
        c.amount * COUNT(r.account_id) AS total_issued,c.expires_at,c.code
      FROM account_refresh_coin_codes c LEFT JOIN account_refresh_coin_redemptions r ON r.code_id = c.id
      WHERE c.actor_account_id = ? GROUP BY c.id
    )`;
    const condition = ` WHERE (? = 'all' OR mode = ?) AND (? = 'all' OR status = ?)
      AND (? = '' OR instr(lower(reason),lower(?)) > 0
        OR instr(lower(replace(COALESCE(code,''),'-','')),lower(replace(?,'-',''))) > 0)`;
    const parameters = [developer.id, asOf, developer.id, mode, mode, status, status, query, query, query];
    const total = this.db.prepare(`${history} SELECT COUNT(*) AS n FROM distributions${condition}`).get(...parameters).n;
    const pageCount = Math.max(1, Math.ceil(total / size)), currentPage = Math.min(requestedPage, pageCount);
    const rows = this.db.prepare(`${history} SELECT * FROM distributions${condition}
      ORDER BY created_at DESC,id DESC,mode DESC LIMIT ? OFFSET ?`).all(...parameters, size, (currentPage - 1) * size);
    const eligibleAccountCount = this.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE redeemed_invite_id IS NOT NULL').get().n;
    return { distributions: rows.map(row => ({ id: row.id, mode: row.mode, amount: row.amount, reason: row.reason,
      actorAccountId: row.actor_account_id, actorName: this.#actorName(row), createdAt: row.created_at, status: row.status,
      recipientCount: row.recipient_count, redemptionCount: row.redemption_count, totalIssued: row.total_issued,
      expiresAt: row.expires_at, code: row.code })),
      total, page: currentPage, pageSize: size, pageCount, search: query, mode, status,
      eligibleAccountCount, asOf, timeZone: REFRESH_COIN_TIME_ZONE };
  }

  statistics(actor, { days, asOf: capturedTime } = {}) {
    const account = this.#account(actor?.id);
    if (!canViewGardenAnalytics(this.db, account)) fail('仅小酒馆管理、网站开发者和动物园议长可查看刷新币统计', 403, 'REFRESH_COINS_STATISTICS_FORBIDDEN');
    if (days !== undefined && ![7, 30, 90, '7', '30', '90'].includes(days)) {
      fail('统计天数须为 7、30 或 90', 400, 'REFRESH_COINS_STATISTICS_DAYS_INVALID');
    }
    if (days !== undefined) days = Number(days);
    // This is deliberately a raw read of committed receipts and wallets.
    // wallet() and restoreBankruptcyProtection() may create a daily credit.
    const time = capturedTime === undefined ? this.#time() : capturedTime;
    if (!Number.isFinite(time) || !Number.isFinite(new Date(time).getTime())) throw new TypeError('刷新币统计时钟无效');
    const asOf = new Date(time).toISOString();
    const dayStart = Math.floor((time + BEIJING_OFFSET) / DAY) * DAY - BEIJING_OFFSET;
    const businessDay = new Date(dayStart + BEIJING_OFFSET).toISOString().slice(0, 10);
    const trendDays = days ?? 7, firstDay = dayStart - (trendDays - 1) * DAY;
    const window = days === undefined ? null : { days,
      startDay: new Date(firstDay + BEIJING_OFFSET).toISOString().slice(0, 10), endDay: businessDay,
      startAt: new Date(firstDay).toISOString(), endAt: asOf };
    // ISO timestamps may carry an offset or omit fractional seconds. Compare
    // instants rather than their text, including the start and captured now.
    const rangeFilter = column => window ? ` AND julianday(${column}) >= julianday(?) AND julianday(${column}) <= julianday(?)` : '';
    const rangeParameters = window ? [window.startAt, window.endAt] : [];
    const totals = this.db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END),0) AS credited,
      COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END),0) AS spent,
      COUNT(DISTINCT CASE WHEN amount < 0 THEN account_id END) AS spenders
      FROM account_refresh_coin_ledger WHERE 1=1${rangeFilter('created_at')}`).get(...rangeParameters);
    const wallets = this.db.prepare(`SELECT COALESCE(SUM(balance),0) AS balance,COUNT(*) AS wallets,
      COALESCE(SUM(CASE WHEN balance > 0 THEN 1 ELSE 0 END),0) AS holders FROM account_refresh_coin_wallets`).get();
    const registered = this.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE redeemed_invite_id IS NOT NULL').get().n;
    const incomeKinds = ['registration', 'tutorial_reward', 'check_in', 'bankruptcy_protection', 'developer_grant', 'code_redemption'];
    const sourceRows = new Map(this.db.prepare(`SELECT kind,SUM(amount) AS amount,COUNT(*) AS entry_count,
      COUNT(DISTINCT account_id) AS account_count FROM account_refresh_coin_ledger WHERE amount > 0${rangeFilter('created_at')} GROUP BY kind`)
      .all(...rangeParameters).map(row => [row.kind, row]));
    const sourceKinds = [...incomeKinds, ...[...sourceRows.keys()].filter(kind => !incomeKinds.includes(kind))];
    const sources = sourceKinds.map(kind => ({ kind, amount: sourceRows.get(kind)?.amount ?? 0,
      entryCount: sourceRows.get(kind)?.entry_count ?? 0, accountCount: sourceRows.get(kind)?.account_count ?? 0 }));
    // A reroll is the room-backed consume receipt written by server.mjs.
    // Other future consumption remains in totalSpent without inflating usage.
    const usage = this.db.prepare(`WITH rerolls AS (
      SELECT account_id,amount,CASE WHEN json_valid(metadata_json) THEN json_extract(metadata_json,'$.roomId') END AS room_id
      FROM account_refresh_coin_ledger WHERE kind = 'consume' AND amount < 0${rangeFilter('created_at')}
    ) SELECT COUNT(*) AS reroll_count,COALESCE(SUM(-amount),0) AS reroll_spent,
      COUNT(DISTINCT room_id) AS rooms,COUNT(DISTINCT account_id) AS users
      FROM rerolls WHERE typeof(room_id) = 'text' AND length(trim(room_id)) > 0`).get(...rangeParameters);
    const trendFilter = window ? `1=1${rangeFilter('created_at')}` : 'created_at >= ? AND created_at < ?';
    const trendParameters = window ? rangeParameters : [new Date(firstDay).toISOString(), new Date(dayStart + DAY).toISOString()];
    const dayRows = new Map(this.db.prepare(`SELECT date(created_at,'+8 hours') AS day,
      COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END),0) AS income,
      COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END),0) AS expense
      FROM account_refresh_coin_ledger WHERE ${trendFilter} GROUP BY day`)
      .all(...trendParameters).map(row => [row.day, row]));
    const recentDays = Array.from({ length: trendDays }, (_, index) => {
      const day = new Date(firstDay + index * DAY + BEIJING_OFFSET).toISOString().slice(0, 10);
      const row = dayRows.get(day), income = row?.income ?? 0, expense = row?.expense ?? 0;
      return { day, income, expense, net: income - expense };
    });
    const activeCode = column => window ? `julianday(${column}) > julianday(?)` : `${column} > ?`;
    const codes = this.db.prepare(`SELECT COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN ${activeCode('expires_at')} THEN 1 ELSE 0 END),0) AS active,
      COALESCE(SUM(amount),0) AS face_value FROM account_refresh_coin_codes WHERE 1=1${rangeFilter('created_at')}`)
      .get(asOf, ...rangeParameters);
    const directGrantCount = this.db.prepare(`SELECT COUNT(*) AS n FROM account_refresh_coin_grants WHERE 1=1${rangeFilter('created_at')}`)
      .get(...rangeParameters).n;
    const redemptionCount = this.db.prepare(`SELECT COUNT(*) AS n FROM account_refresh_coin_redemptions WHERE 1=1${rangeFilter('created_at')}`)
      .get(...rangeParameters).n;
    const unclaimed = this.db.prepare(`SELECT COALESCE(SUM(c.amount * (? - (
      SELECT COUNT(*) FROM account_refresh_coin_redemptions r JOIN accounts a ON a.id = r.account_id
      WHERE r.code_id = c.id AND a.redeemed_invite_id IS NOT NULL${window ? ' AND julianday(r.created_at) <= julianday(?)' : ''}))),0) AS amount
      FROM account_refresh_coin_codes c WHERE ${activeCode('c.expires_at')}${rangeFilter('c.created_at')}`)
      .get(registered, ...(window ? [asOf] : []), asOf, ...rangeParameters).amount;
    return { asOf, timeZone: REFRESH_COIN_TIME_ZONE, businessDay, ...(window ? { window } : {}),
      supply: { outstandingBalance: wallets.balance, totalCredited: totals.credited, totalSpent: totals.spent,
        netIssued: totals.credited - totals.spent },
      accounts: { registered, holders: wallets.holders, spenders: totals.spenders, wallets: wallets.wallets,
        // Zero-wallet historical accounts are included in the denominator.
        averageBalance: registered ? wallets.balance / registered : 0 },
      usage: { rerollCount: usage.reroll_count, rerollSpent: usage.reroll_spent, uniqueRooms: usage.rooms, uniqueUsers: usage.users },
      today: { ...recentDays.at(-1) }, sources, recentDays,
      distribution: { directGrantCount, directCredited: sourceRows.get('developer_grant')?.amount ?? 0,
        codeCount: codes.count, activeCodeCount: codes.active, redemptionCount,
        codeCredited: sourceRows.get('code_redemption')?.amount ?? 0,
        // Code counts/face value use creation time; redemptions/credits use
        // receipt time. Active potential uses current registered accounts and
        // unexpired codes created in the window, when a window was requested.
        codeFaceValue: codes.face_value, activeCodePotential: unclaimed } };
  }

  createCode(actor, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('兑换码信息须为对象');
    const quantity = amountOf(payload.amount), description = grantReason(payload.reason);
    const key = plainText(payload.idempotencyKey, '操作标识', 160), expiresAt = expiryOf(payload.expiresAt);
    return this.#transaction(() => {
      const developer = this.#developer(actor);
      const prior = this.db.prepare('SELECT * FROM account_refresh_coin_codes WHERE idempotency_key=?').get(key);
      if (prior) {
        if (prior.actor_account_id !== developer.id || prior.amount !== quantity || prior.reason !== description || prior.expires_at !== expiresAt) {
          fail('该操作标识已用于不同的兑换码', 409, 'REFRESH_COINS_IDEMPOTENCY_CONFLICT');
        }
        return { code: this.#code(prior), replayed: true };
      }
      const time = this.#time();
      if (Date.parse(expiresAt) <= time) fail('兑换码截止时间必须晚于当前时间');
      const id = randomUUID(), code = `ZRC-${randomBytes(12).toString('hex').toUpperCase()}`;
      this.db.prepare(`INSERT INTO account_refresh_coin_codes
        (id,code,actor_account_id,actor_name,amount,reason,expires_at,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(id, code, developer.id, developer.name, quantity, description, expiresAt, key, new Date(time).toISOString());
      return { code: this.#code(this.db.prepare('SELECT * FROM account_refresh_coin_codes WHERE id=?').get(id)), replayed: false };
    });
  }

  redeemCode(accountId, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('请填写刷新币兑换码');
    const code = redemptionCode(payload.code);
    return this.#transaction(() => {
      this.#account(accountId);
      const row = this.db.prepare('SELECT * FROM account_refresh_coin_codes WHERE code=?').get(code);
      if (!row) fail('刷新币兑换码不存在', 404, 'REFRESH_COINS_CODE_NOT_FOUND');
      const prior = this.db.prepare('SELECT * FROM account_refresh_coin_redemptions WHERE code_id=? AND account_id=?').get(row.id, accountId);
      // Replaying a successful claim must also work after expiry or spending.
      if (prior) return { entryId: prior.entry_id, amount: row.amount, balanceBefore: prior.balance_before,
        balance: this.#balance(accountId), replayed: true };
      const time = this.#time();
      if (Date.parse(row.expires_at) <= time) fail('这枚刷新币兑换码已过期', 410, 'REFRESH_COINS_CODE_EXPIRED');
      const balanceBefore = this.#balance(accountId);
      const result = this.#apply(accountId, { kind: 'code_redemption', amount: row.amount,
        idempotencyKey: `code:${row.id}`, reason: row.reason, metadataJson: metadataOf({ codeId: row.id }), time });
      this.db.prepare(`INSERT INTO account_refresh_coin_redemptions(code_id,account_id,entry_id,balance_before,created_at)
        VALUES(?,?,?,?,?)`).run(row.id, accountId, result.entryId, balanceBefore, new Date(time).toISOString());
      return { ...result, balanceBefore };
    });
  }

  grantAll(actor, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('发放信息须为对象');
    const { amount, reason, idempotencyKey } = payload;
    const quantity = amountOf(amount), description = grantReason(reason);
    const key = plainText(idempotencyKey, '操作标识', 160);
    return this.#transaction(() => {
      const developer = this.#developer(actor);
      const prior = this.db.prepare('SELECT * FROM account_refresh_coin_grants WHERE idempotency_key = ?').get(key);
      if (prior) {
        if (prior.actor_account_id !== developer.id || prior.amount !== quantity || prior.reason !== description) {
          fail('该操作标识已用于不同的刷新币发放', 409, 'REFRESH_COINS_IDEMPOTENCY_CONFLICT');
        }
        return { grant: this.#grant(prior), replayed: true };
      }
      const recipients = this.db.prepare('SELECT id,name FROM accounts WHERE redeemed_invite_id IS NOT NULL ORDER BY id').all();
      const time = this.#time(), id = randomUUID();
      this.db.prepare(`INSERT INTO account_refresh_coin_grants
        (id,actor_account_id,actor_name,amount,reason,idempotency_key,recipient_count,created_at) VALUES(?,?,?,?,?,?,?,?)`)
        .run(id, developer.id, developer.name, quantity, description, key, recipients.length, new Date(time).toISOString());
      for (const recipient of recipients) {
        this.#apply(recipient.id, { kind: 'developer_grant', amount: quantity,
          idempotencyKey: `grant:${id}`, reason: description, grantId: id, time });
        // NotificationStore shares this connection: a failed notice rolls back
        // the entire grant, and a replay returns before creating any notices.
        this.notifications?.create({
          kind: 'refresh_coin_grant', recipientName: recipient.name,
          title: `刷新币到账 · +${quantity}`,
          body: `已收到 ${quantity} 枚刷新币。\n发放理由：${description}`,
          url: '/refresh-coins#coin-ledger-panel', eventKey: `refresh_coin_grant:${id}`,
        });
      }
      return { grant: this.#grant(this.db.prepare('SELECT * FROM account_refresh_coin_grants WHERE id = ?').get(id)), replayed: false };
    });
  }
}
