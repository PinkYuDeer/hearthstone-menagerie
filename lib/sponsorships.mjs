import { randomUUID } from 'node:crypto';

const DAY = 86400000;
const MAX_SUBMISSIONS_PER_DAY = 5;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SPONSORSHIP_KINDS = Object.freeze({
  daily_rewards: '日常比赛触发条件发放奖金',
  tournament_rewards: '比赛发放奖金',
  other: '其他',
});

export class SponsorshipError extends Error {
  constructor(message, status = 400, code = 'SPONSORSHIP_INVALID') {
    super(message);
    this.name = 'SponsorshipError';
    this.status = status;
    this.code = code;
  }
}

const fail = (message, status, code) => { throw new SponsorshipError(message, status, code); };

function text(value, label, max, { optional = false, multiline = false } = {}) {
  if (optional && (value === undefined || value === null)) return '';
  if (typeof value !== 'string') fail(`${label}须填写文字`);
  const checked = value.trim();
  if (!checked && !optional) fail(`${label}不能为空`);
  if ([...checked].length > max) fail(`${label}不能超过 ${max} 个字符`);
  const controls = multiline ? /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]|\p{Cf}/u : /[\x00-\x1F\x7F]|\p{Cf}/u;
  if (controls.test(checked)) fail(`${label}不能包含控制字符`);
  return checked;
}

function application(row) {
  return row ? {
    id: row.id, kind: row.kind, idea: row.idea, budget: row.budget, createdAt: row.created_at,
  } : null;
}

/** Save each sponsorship intention and its management notifications on the
 * existing SQLite connection, so a failed notification never leaves a false
 * success. An account-owned request ID makes network retries safe. */
export class SponsorshipStore {
  constructor(db, { notifications, now = () => Date.now() } = {}) {
    if (!notifications || notifications.db !== db || typeof notifications.canPublish !== 'function' || typeof notifications.create !== 'function') {
      throw new TypeError('赞助申请与通知须使用同一 SQLite 连接');
    }
    this.db = db;
    this.notifications = notifications;
    this.now = now;
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_sponsorships (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('daily_rewards','tournament_rewards','other')),
        idea TEXT NOT NULL,
        budget TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(account_id,request_id)
      );
      CREATE INDEX IF NOT EXISTS account_sponsorships_latest_idx ON account_sponsorships(account_id,sequence DESC);
      CREATE INDEX IF NOT EXISTS account_sponsorships_daily_idx ON account_sponsorships(account_id,created_at);
    `);
    this.account = db.prepare('SELECT id,name FROM accounts WHERE id = ? AND redeemed_invite_id IS NOT NULL');
    this.byRequest = db.prepare('SELECT * FROM account_sponsorships WHERE account_id = ? AND request_id = ?');
    this.newest = db.prepare('SELECT * FROM account_sponsorships WHERE account_id = ? ORDER BY sequence DESC LIMIT 1');
    this.dailyCount = db.prepare('SELECT COUNT(*) AS count FROM account_sponsorships WHERE account_id = ? AND created_at > ?');
    this.insert = db.prepare(`INSERT INTO account_sponsorships(id,account_id,request_id,kind,idea,budget,created_at)
      VALUES(?,?,?,?,?,?,?) RETURNING *`);
    this.managers = db.prepare(`SELECT id,name FROM accounts WHERE redeemed_invite_id IS NOT NULL
      AND (invite_tier IN ('developer','management') OR EXISTS (
        SELECT 1 FROM account_achievements WHERE account_id = accounts.id AND tier IN ('developer','management')
      )) ORDER BY id`);
  }

  #account(actor) {
    const row = typeof actor?.id === 'string' && this.account.get(actor.id);
    if (!row) fail('请先通过邀请码验证账户', 401, 'AUTH_REQUIRED');
    return row;
  }

  latest(actor) {
    const account = this.#account(actor);
    return { application: application(this.newest.get(account.id)) };
  }

  submit(actor, payload = {}) {
    const account = this.#account(actor);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('赞助意向须为有效表单');
    const { kind, requestId } = payload;
    if (typeof kind !== 'string' || !Object.hasOwn(SPONSORSHIP_KINDS, kind)) fail('请选择支持方式');
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) fail('提交编号无效，请重新打开表单');
    const normalizedId = requestId.toLowerCase();
    const idea = text(payload.idea, '详细想法', 1500, { multiline: true });
    const budget = text(payload.budget, '预计预算', 100, { optional: true });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.byRequest.get(account.id, normalizedId);
      if (prior) {
        if (prior.kind !== kind || prior.idea !== idea || prior.budget !== budget) {
          fail('该提交编号已用于其他内容，请重新提交', 409, 'SPONSORSHIP_REQUEST_CONFLICT');
        }
        this.db.exec('COMMIT');
        return { application: application(prior), replayed: true };
      }
      const now = Number(this.now());
      if (!Number.isFinite(now)) throw new Error('Sponsorship clock is invalid');
      const createdAt = new Date(now).toISOString();
      if (this.dailyCount.get(account.id, new Date(now - DAY).toISOString()).count >= MAX_SUBMISSIONS_PER_DAY) {
        fail('24 小时内最多提交 5 次赞助意向，请等待管理回复', 429, 'SPONSORSHIP_RATE_LIMIT');
      }
      const recipients = this.managers.all().filter(row => this.notifications.canPublish(row.id));
      if (!recipients.length) fail('暂时没有可接收申请的管理，请稍后再试', 503, 'SPONSORSHIP_NO_MANAGERS');
      const id = randomUUID();
      const saved = this.insert.get(id, account.id, normalizedId, kind, idea, budget, createdAt);
      const body = [
        `申请人战网 ID：${account.name}`,
        `支持方式：${SPONSORSHIP_KINDS[kind]}`,
        `详细想法：\n${idea}`,
        `预计预算：${budget || '暂未填写，待沟通调整'}`,
        `请使用小铃铛的系统通知，向 ${account.name} 回复沟通。`,
      ].join('\n\n');
      for (const recipient of recipients) {
        const notice = this.notifications.create({
          kind: 'sponsorship', recipientName: recipient.name, title: '新的赞助伙伴意向', body,
          url: `/p/${encodeURIComponent(account.name)}#achievements`, eventKey: `sponsorship:${id}`,
        });
        if (!notice) throw new Error('Sponsorship notification was not saved');
      }
      this.db.exec('COMMIT');
      return { application: application(saved), replayed: false };
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* preserve the original error */ }
      throw error;
    }
  }
}
