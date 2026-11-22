import { randomUUID } from 'node:crypto';
import { cleanBattleTag } from "#server/accounts/battletag.mjs";

const MAX_PAGE = 100;
const MAX_READ_IDS = 100;
const MAX_RECIPIENTS = 100;
const PRIVILEGED_TIERS = ['developer', 'management'];

export class NotificationError extends Error {
  constructor(message, status = 400, code = 'NOTIFICATION_INVALID') {
    super(message);
    this.name = 'NotificationError';
    this.status = status;
    this.code = code;
  }
}

const fail = (message, status, code) => { throw new NotificationError(message, status, code); };

function plainText(value, label, max, { optional = false, multiline = false } = {}) {
  if (optional && (value === undefined || value === null)) return null;
  if (typeof value !== 'string') fail(`${label}必须是文字`);
  const result = value.trim();
  if (!result && !optional) fail(`${label}不能为空`);
  if ([...result].length > max) fail(`${label}不能超过 ${max} 个字符`);
  const controls = multiline ? /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]|\p{Cf}/u : /[\x00-\x1F\x7F]|\p{Cf}/u;
  if (controls.test(result)) fail(`${label}不能含控制字符`);
  return result || null;
}

function localUrl(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 1000 || value !== value.trim()) fail('通知链接无效');
  let decoded;
  try { decoded = decodeURIComponent(value); } catch { fail('通知链接无效'); }
  if (!/^\/(?!\/)/.test(value) || !/^\/(?!\/)/.test(decoded)
    || /[\\\p{Cc}\p{Cf}]/u.test(value) || /[\\\p{Cc}\p{Cf}]/u.test(decoded)) {
    fail('通知只能链接至本站页面');
  }
  const origin = 'https://notifications.invalid';
  try {
    if (new URL(value, origin).origin !== origin) fail('通知只能链接至本站页面');
  } catch (error) {
    if (error instanceof NotificationError) throw error;
    fail('通知链接无效');
  }
  return value;
}

function battleTag(value, required = false) {
  try { return cleanBattleTag(value).normalize('NFC'); }
  catch {
    if (required) fail('收件人须为完整战网 ID（名称#数字）');
    return null;
  }
}

function positiveId(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) fail(`${label}须为正整数`);
  return value;
}

// Normalize at both write and read boundaries so historical notifications use
// the same wording without rewriting the notification archive.
// Application text includes BattleTags and quoted ideas that must stay verbatim.
const notificationText = (value, kind) => ['sponsorship', 'management_application', 'refresh_coin_grant'].includes(kind) ? value : value.replace(/你/g, '您');

function item(row) {
  return row ? {
    id: row.id, kind: row.kind, title: notificationText(row.title, row.kind), body: notificationText(row.body, row.kind),
    url: row.url, createdAt: row.created_at, readAt: row.read_at,
  } : null;
}

/** Notifications share the existing SQLite connection. Individual creates do
 * not start a transaction, so discussion mutations can atomically save their
 * notifications using the enclosing discussion transaction. */
export class NotificationStore {
  constructor(db, { now = () => Date.now(), projectText = value => value } = {}) {
    this.db = db;
    this.now = now;
    this.projectText = projectText;
    this.applicationKinds = new Map();
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        url TEXT,
        event_key TEXT,
        created_at TEXT NOT NULL,
        read_at TEXT,
        UNIQUE(account_id,event_key)
      );
      CREATE INDEX IF NOT EXISTS account_notifications_account_idx ON account_notifications(account_id,id DESC);
      CREATE INDEX IF NOT EXISTS account_notifications_unread_idx ON account_notifications(account_id,id DESC) WHERE read_at IS NULL;
    `);
    this.byName = db.prepare('SELECT id FROM accounts WHERE name = ? AND redeemed_invite_id IS NOT NULL');
    this.unread = db.prepare('SELECT COUNT(*) AS count FROM account_notifications WHERE account_id = ? AND read_at IS NULL');
    this.insert = db.prepare(`INSERT INTO account_notifications(account_id,kind,title,body,url,event_key,created_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(account_id,event_key) DO NOTHING RETURNING *`);
  }

  #stamp() {
    const time = Number(this.now());
    if (!Number.isFinite(time)) throw new Error('Notification clock is invalid');
    return new Date(time).toISOString();
  }

  registerApplicationKind(kind, resolver) {
    this.applicationKinds.set(kind, resolver);
  }

  #item(row) {
    const notice = item(row);
    if (!notice) return null;
    notice.title = this.projectText(notice.title, row);
    notice.body = this.projectText(notice.body, row);
    const resolver = this.applicationKinds.get(row.kind);
    const id = row.event_key?.split(':')[1];
    const application = resolver && id && resolver(row.account_id, id);
    return application ? { ...notice, application } : notice;
  }

  canPublish(accountId) {
    if (typeof accountId !== 'string' || !accountId) return false;
    const row = this.db.prepare('SELECT id,invite_tier FROM accounts WHERE id = ? AND redeemed_invite_id IS NOT NULL').get(accountId);
    if (!row) return false;
    const tiers = new Set([row.invite_tier, ...this.db.prepare(`SELECT tier FROM account_achievements
      WHERE account_id = ? AND tier IN ('developer','management')`).all(row.id).map(achievement => achievement.tier)]);
    // Match account identity revocation: a recorded tier stops granting rights
    // once all redeemed invitations for that tier have been revoked.
    const grants = this.db.prepare(`SELECT tier,COUNT(*) AS total,
      SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) AS active
      FROM account_invites WHERE redeemed_by = ? AND grant_tier IS NULL
      AND tier IN ('developer','management') GROUP BY tier`).all(row.id);
    return PRIVILEGED_TIERS.some(tier => tiers.has(tier) && !grants.some(grant => grant.tier === tier && !grant.active));
  }

  searchRecipients(account, query) {
    if (!account?.id) fail('请先登录', 401, 'AUTH_REQUIRED');
    if (!this.canPublish(account.id)) fail('仅网站开发者或小酒馆管理可以搜索通知收件人', 403, 'NOTIFICATION_PUBLISH_FORBIDDEN');
    const checkedQuery = plainText(query, '搜索内容', 100).normalize('NFC');
    const pattern = `%${checkedQuery.replace(/[\\%_]/g, character => `\\${character}`)}%`;
    const recipients = this.db.prepare(`SELECT name FROM accounts WHERE redeemed_invite_id IS NOT NULL
      AND name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 10`).all(pattern);
    return { recipients: recipients.map(row => ({ name: row.name })) };
  }

  create({ kind, recipientName, recipientAccountId, title, body, url, eventKey, dedupePrefix } = {}) {
    if (typeof kind !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(kind)) fail('通知类型无效');
    const checkedTitle = notificationText(plainText(title, '标题', 80), kind);
    const checkedBody = notificationText(plainText(body, '通知正文', 2000, { multiline: true }), kind);
    const checkedUrl = localUrl(url);
    const checkedKey = plainText(eventKey, '事件标识', 200, { optional: true });
    const checkedPrefix = plainText(dedupePrefix, '补发事件标识', 200, { optional: true });
    const name = battleTag(recipientName);
    const recipient = recipientAccountId
      ? this.db.prepare('SELECT id FROM accounts WHERE id=? AND redeemed_invite_id IS NOT NULL').get(recipientAccountId)
      : name && this.byName.get(name);
    if (!recipient) return null;
    if (checkedPrefix && this.db.prepare(`SELECT 1 FROM account_notifications
      WHERE account_id = ? AND substr(event_key,1,?) = ? LIMIT 1`).get(recipient.id, [...checkedPrefix].length, checkedPrefix)) return null;
    return this.#item(this.insert.get(recipient.id, kind, checkedTitle, checkedBody, checkedUrl, checkedKey, this.#stamp()));
  }

  summary(accountId) {
    return { unreadCount: this.unread.get(accountId ?? '').count };
  }

  list(accountId, { before, limit = 20, status = 'all' } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) fail(`每页数量须为 1–${MAX_PAGE} 的整数`);
    if (status !== 'all' && status !== 'unread') fail('通知状态须为全部或未读');
    if (before !== undefined && before !== null) positiveId(before, '分页游标');
    const unreadClause = status === 'unread' ? ' AND read_at IS NULL' : '';
    const rows = before === undefined || before === null
      ? this.db.prepare(`SELECT * FROM account_notifications WHERE account_id = ?${unreadClause} ORDER BY id DESC LIMIT ?`).all(accountId ?? '', limit + 1)
      : this.db.prepare(`SELECT * FROM account_notifications WHERE account_id = ?${unreadClause} AND id < ? ORDER BY id DESC LIMIT ?`).all(accountId ?? '', before, limit + 1);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(row => this.#item(row));
    return { items, ...this.summary(accountId), hasMore, nextCursor: hasMore ? items.at(-1).id : null };
  }

  markRead(accountId, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('已读请求无效');
    const { ids, all } = payload;
    if (all === true && ids !== undefined) fail('不能同时指定全部已读和通知编号');
    if (all !== undefined && all !== true && all !== false) fail('全部已读参数无效');
    if (all === true) {
      this.db.prepare('UPDATE account_notifications SET read_at = ? WHERE account_id = ? AND read_at IS NULL').run(this.#stamp(), accountId ?? '');
    } else {
      if (!Array.isArray(ids) || ids.length > MAX_READ_IDS) fail(`须提供最多 ${MAX_READ_IDS} 个通知编号`);
      ids.forEach(id => positiveId(id, '通知编号'));
      const unique = [...new Set(ids)];
      if (unique.length) this.db.prepare(`UPDATE account_notifications SET read_at = ? WHERE account_id = ?
        AND read_at IS NULL AND id IN (${unique.map(() => '?').join(',')})`).run(this.#stamp(), accountId ?? '', ...unique);
    }
    return this.summary(accountId);
  }

  publish(account, payload = {}) {
    if (!account?.id) fail('请先登录', 401, 'AUTH_REQUIRED');
    if (!this.canPublish(account.id)) fail('仅网站开发者或小酒馆管理可以发布系统通知', 403, 'NOTIFICATION_PUBLISH_FORBIDDEN');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('系统通知请求无效');
    const { title, body, recipientName, recipientNames } = payload;
    const checkedTitle = notificationText(plainText(title, '标题', 80));
    const checkedBody = notificationText(plainText(body, '通知正文', 2000, { multiline: true }));
    let names = null;
    if (Object.hasOwn(payload, 'recipientNames')) {
      if (Object.hasOwn(payload, 'recipientName')) fail('不能同时指定单个和多个收件人');
      if (!Array.isArray(recipientNames) || !recipientNames.length || recipientNames.length > MAX_RECIPIENTS) {
        fail(`须指定 1–${MAX_RECIPIENTS} 个收件人`);
      }
      names = [...new Set(recipientNames.map(value => battleTag(value, true)))];
    } else if (recipientName !== undefined && recipientName !== null && recipientName !== '') {
      names = [battleTag(recipientName, true)];
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.canPublish(account.id)) fail('仅网站开发者或小酒馆管理可以发布系统通知', 403, 'NOTIFICATION_PUBLISH_FORBIDDEN');
      if (names?.some(name => !this.byName.get(name))) fail('收件人尚未邀请加入网站', 404, 'NOTIFICATION_RECIPIENT_NOT_FOUND');
      const sql = `INSERT INTO account_notifications(account_id,kind,title,body,event_key,created_at)
        SELECT id,'system',?,?,?,? FROM accounts WHERE redeemed_invite_id IS NOT NULL${names ? ` AND name IN (${names.map(() => '?').join(',')})` : ''}`;
      const args = [checkedTitle, checkedBody, `system:${randomUUID()}`, this.#stamp()];
      if (names) args.push(...names);
      const result = this.db.prepare(sql).run(...args);
      this.db.exec('COMMIT');
      return { sent: result.changes };
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* preserve the original error */ }
      throw error;
    }
  }
}
