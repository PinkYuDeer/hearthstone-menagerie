import { randomUUID } from 'node:crypto';

const DAY = 86400000;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function applicationText(value, label, max, fail, { optional = false, multiline = false } = {}) {
  if (optional && (value === undefined || value === null)) return '';
  if (typeof value !== 'string') fail(`${label}须填写文字`);
  const checked = value.trim();
  if (!checked && !optional) fail(`${label}不能为空`);
  if ([...checked].length > max) fail(`${label}不能超过 ${max} 个字符`);
  const controls = multiline ? /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]|\p{Cf}/u : /[\x00-\x1F\x7F]|\p{Cf}/u;
  if (controls.test(checked)) fail(`${label}不能包含控制字符`);
  return checked;
}

/** Shared private application workflow. Existing per-type tables remain the
 * source of truth; migration consolidates old submissions without sending mail. */
export class AccountApplicationWorkflow {
  constructor(db, { notifications, now = () => Date.now(), type, table, kind, prefix, title, fields, fail, formatBody }) {
    if (!notifications || notifications.db !== db || typeof notifications.canPublish !== 'function' || typeof notifications.create !== 'function') {
      throw new TypeError('申请与通知须使用同一 SQLite 连接');
    }
    Object.assign(this, { db, notifications, now, type, table, kind, prefix, title, fields, fail, formatBody });
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_application_requests (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        application_type TEXT NOT NULL,
        action TEXT NOT NULL,
        request_id TEXT NOT NULL,
        application_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        changed INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        PRIMARY KEY(account_id,application_type,action,request_id)
      );
      CREATE INDEX IF NOT EXISTS account_application_requests_daily_idx
        ON account_application_requests(account_id,application_type,action,created_at);
      CREATE TABLE IF NOT EXISTS account_application_aliases (
        application_type TEXT NOT NULL,
        old_id TEXT NOT NULL,
        application_id TEXT NOT NULL,
        PRIMARY KEY(application_type,old_id)
      );
      CREATE TABLE IF NOT EXISTS account_application_replies (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        application_type TEXT NOT NULL,
        application_id TEXT NOT NULL,
        author_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        author_role TEXT NOT NULL CHECK(author_role IN ('applicant','management')),
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS account_application_replies_thread_idx
        ON account_application_replies(application_type,application_id,sequence);
    `);
    this.#migrate();
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_delete_thread AFTER DELETE ON ${table} BEGIN
      DELETE FROM account_application_requests WHERE application_type = '${type}' AND application_id = OLD.id;
      DELETE FROM account_application_replies WHERE application_type = '${type}' AND application_id = OLD.id;
      DELETE FROM account_application_aliases WHERE application_type = '${type}' AND application_id = OLD.id;
    END;`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_delete_notices AFTER DELETE ON ${table} BEGIN
      DELETE FROM account_notifications WHERE kind='${kind}' AND
        (event_key='${prefix}:' || OLD.id OR substr(event_key,1,length('${prefix}:' || OLD.id || ':'))='${prefix}:' || OLD.id || ':');
    END;`);
    notifications.registerApplicationKind(kind, (accountId, id) => this.notificationMeta(accountId, id));
  }

  #migrate() {
    const { db, table, fields, type, prefix, kind } = this;
    const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
    const migrations = [
      ['updated_at', "TEXT NOT NULL DEFAULT ''"], ['revision', 'INTEGER NOT NULL DEFAULT 1'],
      ['claimed_by', 'TEXT REFERENCES accounts(id) ON DELETE SET NULL'], ['claimed_at', 'TEXT'],
    ];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [name, sql] of migrations) if (!columns.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sql}`);
      db.exec(`UPDATE ${table} SET updated_at = created_at WHERE updated_at = ''`);
      const groups = new Map();
      for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY sequence DESC`).all()) {
        if (!groups.has(row.account_id)) groups.set(row.account_id, []);
        groups.get(row.account_id).push(row);
      }
      const alias = db.prepare('INSERT OR IGNORE INTO account_application_aliases(application_type,old_id,application_id) VALUES(?,?,?)');
      const request = db.prepare(`INSERT OR IGNORE INTO account_application_requests
        (account_id,application_type,action,request_id,application_id,payload_json,created_at) VALUES(?,?,'submit',?,?,?,?)`);
      for (const rows of groups.values()) {
        const latest = rows[0];
        for (const row of rows) {
          alias.run(type, row.id, latest.id);
          request.run(row.account_id, type, row.request_id.toLowerCase(), latest.id,
            JSON.stringify(Object.fromEntries(fields.map(field => [field, row[field]]))), row.created_at);
          const notices = db.prepare('SELECT id,event_key FROM account_notifications WHERE kind = ? AND (event_key = ? OR substr(event_key,1,?) = ?)')
            .all(kind, `${prefix}:${row.id}`, `${prefix}:${row.id}:`.length, `${prefix}:${row.id}:`);
          for (const notice of notices) {
            if (row.id !== latest.id) db.prepare('UPDATE account_notifications SET event_key = ? WHERE id = ?')
              .run(`${prefix}:${latest.id}:legacy:${notice.id}`, notice.id);
            db.prepare('UPDATE account_notifications SET url = ? WHERE id = ?')
              .run(this.#url(latest), notice.id);
          }
          if (row.id !== latest.id) db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
        }
        if (rows.length > 1) db.prepare(`UPDATE ${table} SET created_at = ? WHERE id = ?`)
          .run(rows.at(-1).created_at, latest.id);
        const key = `${prefix}:${latest.id}`;
        const unread = db.prepare(`SELECT id,account_id FROM account_notifications WHERE kind = ? AND read_at IS NULL
          AND (event_key = ? OR substr(event_key,1,?) = ?) ORDER BY id DESC`).all(kind, key, key.length + 1, `${key}:`);
        const seen = new Set();
        for (const notice of unread) {
          if (seen.has(notice.account_id)) db.prepare('DELETE FROM account_notifications WHERE id = ?').run(notice.id);
          else seen.add(notice.account_id);
        }
      }
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${table}_account_idx ON ${table}(account_id)`);
      db.exec('COMMIT');
    } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
  }

  #account(actor) {
    const row = typeof actor?.id === 'string' && this.db.prepare('SELECT id,name FROM accounts WHERE id = ? AND redeemed_invite_id IS NOT NULL').get(actor.id);
    if (!row) this.fail('请先通过邀请码验证账户', 401, 'AUTH_REQUIRED');
    return row;
  }

  #stamp() {
    const now = Number(this.now());
    if (!Number.isFinite(now)) throw new Error('Application clock is invalid');
    return new Date(now).toISOString();
  }

  #row(id) {
    if (typeof id !== 'string') return null;
    const canonical = this.db.prepare('SELECT application_id FROM account_application_aliases WHERE application_type = ? AND old_id = ?').get(this.type, id)?.application_id || id;
    return this.db.prepare(`SELECT * FROM ${this.table} WHERE id = ? AND EXISTS
      (SELECT 1 FROM accounts WHERE accounts.id=${this.table}.account_id AND redeemed_invite_id IS NOT NULL)`).get(canonical);
  }

  #access(account, row) {
    if (!row) this.fail('申请不存在', 404, 'APPLICATION_NOT_FOUND');
    if (row.account_id !== account.id && !this.notifications.canPublish(account.id)) this.fail('没有查看此申请的权限', 403, 'APPLICATION_FORBIDDEN');
  }

  #view(row, account) {
    if (!row) return null;
    const applicantName = this.db.prepare('SELECT name FROM accounts WHERE id = ?').get(row.account_id)?.name || '';
    const claimedBy = row.claimed_by && this.db.prepare('SELECT name FROM accounts WHERE id = ?').get(row.claimed_by);
    const activeClaim = !!claimedBy && this.notifications.canPublish(row.claimed_by);
    const isApplicant = row.account_id === account.id;
    const canClaim = this.notifications.canPublish(account.id) && !activeClaim;
    const canReply = activeClaim && (isApplicant || account.id === row.claimed_by && this.notifications.canPublish(account.id));
    const replies = this.db.prepare(`SELECT reply.*,accounts.name AS author_name FROM account_application_replies AS reply
      JOIN accounts ON accounts.id = reply.author_id WHERE application_type = ? AND application_id = ? ORDER BY sequence`)
      .all(this.type, row.id).map(reply => ({ id: reply.id, authorName: reply.author_name, authorRole: reply.author_role, body: reply.body, createdAt: reply.created_at }));
    return { id: row.id, type: this.type, ...Object.fromEntries(this.fields.map(field => [field, row[field]])), applicantName,
      createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
      status: activeClaim ? 'claimed' : 'pending', claimedBy: activeClaim ? { name: claimedBy.name } : null,
      claimedAt: activeClaim ? row.claimed_at : null, isApplicant, canClaim, canReply, replies };
  }

  #requestId(value) {
    if (typeof value !== 'string' || !REQUEST_ID.test(value)) this.fail('提交编号无效，请重新打开表单');
    return value.toLowerCase();
  }

  #replay(account, action, requestId, payload) {
    const prior = this.db.prepare(`SELECT * FROM account_application_requests WHERE account_id = ? AND application_type = ? AND action = ? AND request_id = ?`)
      .get(account.id, this.type, action, requestId);
    if (!prior) return null;
    if (prior.payload_json !== JSON.stringify(payload)) this.fail('该提交编号已用于其他内容，请重新提交', 409, 'APPLICATION_REQUEST_CONFLICT');
    const row = this.#row(prior.application_id);
    this.#access(account, row);
    return { application: this.#view(row, account), replayed: true, created: false };
  }

  #record(account, action, requestId, row, payload, stamp, changed = true) {
    this.db.prepare(`INSERT INTO account_application_requests(account_id,application_type,action,request_id,application_id,payload_json,changed,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(account.id, this.type, action, requestId, row.id, JSON.stringify(payload), changed ? 1 : 0, stamp);
  }

  #managers(row) {
    if (row.claimed_by && this.notifications.canPublish(row.claimed_by)) {
      return [this.db.prepare('SELECT id,name FROM accounts WHERE id = ?').get(row.claimed_by)];
    }
    return this.db.prepare(`SELECT id,name FROM accounts WHERE redeemed_invite_id IS NOT NULL
      AND (invite_tier IN ('developer','management') OR EXISTS (
        SELECT 1 FROM account_achievements WHERE account_id = accounts.id AND tier IN ('developer','management')
      )) ORDER BY id`).all().filter(account => this.notifications.canPublish(account.id));
  }

  #url(row) { return `/profile?application=${encodeURIComponent(row.id)}&applicationType=${this.type}#achievements`; }

  #notice(account, row, title, body, stamp) {
    const key = `${this.prefix}:${row.id}`;
    const prior = this.db.prepare(`SELECT id FROM account_notifications WHERE account_id = ? AND kind = ? AND read_at IS NULL
      AND (event_key = ? OR substr(event_key,1,?) = ?) ORDER BY id DESC LIMIT 1`).get(account.id, this.kind, key, key.length + 1, `${key}:`);
    if (prior) {
      this.db.prepare('UPDATE account_notifications SET title = ?,body = ?,url = ?,created_at = ? WHERE id = ?')
        .run(title, body, this.#url(row), stamp, prior.id);
    } else if (!this.notifications.create({ kind: this.kind, recipientName: account.name, title, body,
      url: this.#url(row), eventKey: `${key}:${randomUUID()}` })) throw new Error('Application notification was not saved');
  }

  latest(actor) {
    const account = this.#account(actor), row = this.db.prepare(`SELECT * FROM ${this.table} WHERE account_id = ?`).get(account.id);
    return { application: this.#view(row, account) };
  }

  get(actor, id) {
    const account = this.#account(actor), row = this.#row(id);
    this.#access(account, row);
    return { application: this.#view(row, account) };
  }

  notificationMeta(accountId, id) {
    const row = this.#row(id), account = this.db.prepare('SELECT id,name FROM accounts WHERE id = ? AND redeemed_invite_id IS NOT NULL').get(accountId);
    if (!row || !account || row.account_id !== account.id && !this.notifications.canPublish(account.id)) return null;
    const claimed = row.claimed_by && this.notifications.canPublish(row.claimed_by)
      ? this.db.prepare('SELECT name FROM accounts WHERE id = ?').get(row.claimed_by) : null;
    return { type: this.type, id: row.id, status: claimed ? 'claimed' : 'pending',
      claimedBy: claimed ? { name: claimed.name } : null, canClaim: !claimed && this.notifications.canPublish(account.id) };
  }

  submit(actor, values, rawRequestId) {
    const account = this.#account(actor), requestId = this.#requestId(rawRequestId);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.#replay(account, 'submit', requestId, values);
      if (prior) { this.db.exec('COMMIT'); return prior; }
      const old = this.db.prepare(`SELECT * FROM ${this.table} WHERE account_id = ?`).get(account.id);
      const changed = !old || this.fields.some(field => old[field] !== values[field]);
      const stamp = this.#stamp();
      if (this.db.prepare(`SELECT COUNT(*) AS count FROM account_application_requests WHERE account_id = ? AND application_type = ?
        AND action = 'submit' AND created_at > ?`).get(account.id, this.type, new Date(Date.parse(stamp) - DAY).toISOString()).count >= 5) {
        this.fail('24 小时内最多提交或修改 5 次申请，请等待管理回复', 429, 'APPLICATION_RATE_LIMIT');
      }
      let row = old;
      if (changed) {
        const recipients = this.#managers(old || {});
        if (!recipients.length) this.fail('暂时没有可接收申请的管理，请稍后再试', 503, 'APPLICATION_NO_MANAGERS');
        if (old) row = this.db.prepare(`UPDATE ${this.table} SET ${this.fields.map(field => `${field} = ?`).join(',')},updated_at = ?,revision = revision + 1,
          claimed_by = ?,claimed_at = ? WHERE id = ? RETURNING *`).get(...this.fields.map(field => values[field]), stamp,
          old.claimed_by && this.notifications.canPublish(old.claimed_by) ? old.claimed_by : null,
          old.claimed_by && this.notifications.canPublish(old.claimed_by) ? old.claimed_at : null, old.id);
        else row = this.db.prepare(`INSERT INTO ${this.table}(id,account_id,request_id,${this.fields.join(',')},created_at,updated_at)
          VALUES(?,?,?,${this.fields.map(() => '?').join(',')},?,?) RETURNING *`).get(randomUUID(), account.id, requestId,
          ...this.fields.map(field => values[field]), stamp, stamp);
        const body = this.formatBody(account, values, !!old);
        for (const recipient of recipients) this.#notice(recipient, row, old ? `${this.title} · 已更新` : this.title, body, stamp);
      }
      this.#record(account, 'submit', requestId, row, values, stamp, changed);
      this.db.exec('COMMIT');
      return { application: this.#view(row, account), replayed: false, created: !old };
    } catch (error) { try { this.db.exec('ROLLBACK'); } catch {} throw error; }
  }

  claim(actor, id) {
    const account = this.#account(actor);
    if (!this.notifications.canPublish(account.id)) this.fail('仅管理可以处理申请', 403, 'APPLICATION_CLAIM_FORBIDDEN');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.#row(id);
      this.#access(account, row);
      if (row.claimed_by && row.claimed_by !== account.id && this.notifications.canPublish(row.claimed_by)) {
        this.fail('已有其他管理处理此申请，请刷新通知', 409, 'APPLICATION_ALREADY_CLAIMED');
      }
      const claimed = row.claimed_by === account.id ? row : this.db.prepare(`UPDATE ${this.table} SET claimed_by = ?,claimed_at = ? WHERE id = ? RETURNING *`)
        .get(account.id, this.#stamp(), row.id);
      const key = `${this.prefix}:${row.id}`;
      this.db.prepare(`DELETE FROM account_notifications WHERE kind = ? AND (event_key = ? OR substr(event_key,1,?) = ?)
        AND account_id NOT IN (?,?)`).run(this.kind, key, key.length + 1, `${key}:`, account.id, row.account_id);
      this.db.prepare(`UPDATE account_notifications SET read_at = COALESCE(read_at,?) WHERE kind = ? AND account_id = ?
        AND (event_key = ? OR substr(event_key,1,?) = ?)`).run(this.#stamp(), this.kind, account.id, key, key.length + 1, `${key}:`);
      this.db.exec('COMMIT');
      return { application: this.#view(claimed, account) };
    } catch (error) { try { this.db.exec('ROLLBACK'); } catch {} throw error; }
  }

  reply(actor, id, payload = {}) {
    const account = this.#account(actor);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) this.fail('回复须为有效表单');
    const requestId = this.#requestId(payload.requestId);
    const body = applicationText(payload.body, '回复', 1500, this.fail, { multiline: true });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.#row(id);
      this.#access(account, row);
      const replay = this.#replay(account, 'reply', requestId, { id: row.id, body });
      if (replay) { this.db.exec('COMMIT'); return replay; }
      const view = this.#view(row, account);
      if (!view.canReply) this.fail('请等待管理处理申请；仅申请人和处理管理可以回复', 403, 'APPLICATION_REPLY_FORBIDDEN');
      const stamp = this.#stamp(), authorRole = row.account_id === account.id ? 'applicant' : 'management';
      if (this.db.prepare(`SELECT COUNT(*) AS count FROM account_application_requests WHERE account_id = ? AND application_type = ?
        AND action = 'reply' AND created_at > ?`).get(account.id, this.type, new Date(Date.parse(stamp) - DAY).toISOString()).count >= 30) {
        this.fail('24 小时内最多回复 30 次，请等待对方回复', 429, 'APPLICATION_REPLY_RATE_LIMIT');
      }
      this.db.prepare(`INSERT INTO account_application_replies(id,application_type,application_id,author_id,author_role,body,created_at)
        VALUES(?,?,?,?,?,?,?)`).run(randomUUID(), this.type, row.id, account.id, authorRole, body, stamp);
      this.db.prepare(`UPDATE ${this.table} SET updated_at = ? WHERE id = ?`).run(stamp, row.id);
      const recipient = this.db.prepare('SELECT id,name FROM accounts WHERE id = ? AND redeemed_invite_id IS NOT NULL')
        .get(authorRole === 'applicant' ? row.claimed_by : row.account_id);
      if (!recipient) this.fail('回复接收者暂时不可用，请稍后再试', 503, 'APPLICATION_RECIPIENT_UNAVAILABLE');
      this.#notice(recipient, row, authorRole === 'management' ? '管理回复了您的申请' : '申请人回复了您',
        `申请人战网 ID：${view.applicantName}\n\n${account.name}：\n${body}`, stamp);
      this.#record(account, 'reply', requestId, row, { id: row.id, body }, stamp);
      this.db.exec('COMMIT');
      return { application: this.#view(this.#row(row.id), account), replayed: false };
    } catch (error) { try { this.db.exec('ROLLBACK'); } catch {} throw error; }
  }
}
