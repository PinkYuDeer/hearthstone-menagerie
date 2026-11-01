import { randomUUID } from 'node:crypto';

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REVISION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const COOLDOWN_MS = 60000;
const FIELDS = Object.freeze({ author: '原创作者', optimizer: '最终优化者', revision: '修订作者' });

export class AnimalFeedbackError extends Error {
  constructor(message, status = 400, code = 'ANIMAL_FEEDBACK_INVALID') {
    super(message);
    this.name = 'AnimalFeedbackError';
    this.status = status;
    this.code = code;
  }
}

const fail = (message, status, code) => { throw new AnimalFeedbackError(message, status, code); };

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

const feedback = (row, identities) => ({
  id: row.id, animalId: row.animal_id, field: row.field, message: row.message,
  currentCredit: identities?.projectCatalogText(row.current_credit) ?? row.current_credit,
  reporterName: identities?.project('feedback', row.id, 'author', row.reporter_name).name ?? row.reporter_name, createdAt: row.created_at,
  ...(identities ? { reporterStatus: identities.project('feedback', row.id, 'author', row.reporter_name).status ?? 'active',
    reporterProfileUrl: identities.project('feedback', row.id, 'author', row.reporter_name).profileUrl ?? null } : {}),
  ...(row.field === 'revision' ? {
    revisionId: row.revision_id, revisionVersion: row.revision_version,
    revisionSummary: identities?.projectCatalogText(row.revision_summary) ?? row.revision_summary,
  } : {}),
});

const feedbackTable = name => `CREATE TABLE ${name} (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  reporter_name TEXT NOT NULL,
  animal_id INTEGER NOT NULL CHECK(animal_id BETWEEN 1 AND 28),
  field TEXT NOT NULL CHECK(field IN ('author','optimizer','revision')),
  message TEXT NOT NULL,
  current_credit TEXT NOT NULL,
  revision_id TEXT NOT NULL DEFAULT '',
  revision_version TEXT NOT NULL DEFAULT '',
  revision_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(account_id,request_id)
)`;

function initializeFeedbackTable(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'animal_credit_feedback'").get();
  if (!table) db.exec(feedbackTable('animal_credit_feedback'));
  else {
    const columns = new Set(db.prepare('PRAGMA table_info(animal_credit_feedback)').all().map(row => row.name));
    const revisionColumns = ['revision_id', 'revision_version', 'revision_summary'];
    if (!revisionColumns.every(name => columns.has(name)) || !table.sql.includes("'revision'") || !table.sql.includes('BETWEEN 1 AND 28')) {
      // SQLite cannot widen a CHECK with ALTER COLUMN. Rebuild atomically,
      // retaining row identifiers, retry ownership, explicit indexes/triggers,
      // inbound references and the AUTOINCREMENT high-water mark.
      const definitions = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'animal_credit_feedback' AND type IN ('index','trigger') AND sql IS NOT NULL").all();
      const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'animal_credit_feedback'").get()?.seq ?? 0;
      const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
      if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF');
      let started = false;
      try {
        if (foreignKeys && db.prepare('PRAGMA foreign_keys').get().foreign_keys) throw new Error('署名反馈迁移须在数据库事务外初始化');
        db.exec('BEGIN IMMEDIATE');
        started = true;
        db.exec(feedbackTable('animal_credit_feedback_revision_migration'));
        db.exec(`INSERT INTO animal_credit_feedback_revision_migration(
          sequence,id,account_id,request_id,reporter_name,animal_id,field,message,current_credit,
          revision_id,revision_version,revision_summary,created_at)
          SELECT sequence,id,account_id,request_id,reporter_name,animal_id,field,message,current_credit,
          ${revisionColumns.map(name => columns.has(name) ? name : "''").join(',')},created_at FROM animal_credit_feedback`);
        db.exec('DROP TABLE animal_credit_feedback');
        db.exec('ALTER TABLE animal_credit_feedback_revision_migration RENAME TO animal_credit_feedback');
        for (const definition of definitions) db.exec(definition.sql);
        const migratedSequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'animal_credit_feedback'").get()?.seq ?? 0;
        db.prepare("DELETE FROM sqlite_sequence WHERE name = 'animal_credit_feedback'").run();
        db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)').run('animal_credit_feedback', Math.max(sequence, migratedSequence));
        if (db.prepare('PRAGMA foreign_key_check(animal_credit_feedback)').all().length) throw new Error('署名反馈迁移后外键校验失败');
        db.exec('COMMIT');
      } catch (error) {
        if (started) try { db.exec('ROLLBACK'); } catch { /* preserve the original error */ }
        throw error;
      } finally {
        if (foreignKeys) db.exec('PRAGMA foreign_keys = ON');
      }
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS animal_credit_feedback_account_idx ON animal_credit_feedback(account_id,sequence DESC)');
}

/** Credit reports and their management notices share one SQLite transaction.
 * Client credit text is only a snapshot for context, never an authority to
 * change credits or to choose the account that receives a report. */
export class AnimalFeedbackStore {
  constructor(db, { notifications, now = () => Date.now(), identities = null } = {}) {
    if (!notifications || notifications.db !== db || typeof notifications.canPublish !== 'function' || typeof notifications.create !== 'function') {
      throw new TypeError('署名反馈与通知须使用同一 SQLite 连接');
    }
    this.db = db;
    this.notifications = notifications;
    this.identities = identities;
    this.now = now;
    initializeFeedbackTable(db);
    if (identities) for (const row of db.prepare('SELECT id,account_id,reporter_name,created_at FROM animal_credit_feedback').all()) {
      identities.bind('feedback', row.id, 'author', row.reporter_name, { accountId: row.account_id, at: row.created_at });
    }
    this.account = db.prepare('SELECT id,name FROM accounts WHERE id = ? AND redeemed_invite_id IS NOT NULL');
    this.byId = db.prepare('SELECT * FROM animal_credit_feedback WHERE id = ?');
    this.byRequest = db.prepare('SELECT * FROM animal_credit_feedback WHERE account_id = ? AND request_id = ?');
    this.latest = db.prepare('SELECT created_at FROM animal_credit_feedback WHERE account_id = ? ORDER BY sequence DESC LIMIT 1');
    this.insert = db.prepare(`INSERT INTO animal_credit_feedback(id,account_id,request_id,reporter_name,animal_id,field,message,current_credit,revision_id,revision_version,revision_summary,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`);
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

  get(actor, id) {
    const account = this.#account(actor);
    if (typeof id !== 'string' || !REQUEST_ID.test(id)) fail('反馈不存在', 404);
    const row = this.byId.get(id.toLowerCase());
    if (!row) fail('反馈不存在', 404);
    if (row.account_id !== account.id && !this.notifications.canPublish(account.id)) {
      fail('仅反馈人或管理可以查看署名反馈', 403, 'ANIMAL_FEEDBACK_FORBIDDEN');
    }
    return { feedback: feedback(row, this.identities) };
  }

  submit(actor, animalId, payload = {}) {
    const account = this.#account(actor);
    if (!Number.isSafeInteger(animalId) || animalId < 1 || animalId > 28) fail('动物不存在', 404);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('署名反馈须为有效表单');
    const { field, requestId } = payload;
    if (typeof field !== 'string' || !Object.hasOwn(FIELDS, field)) fail('请选择需要反馈的署名');
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) fail('提交编号无效，请重新打开表单');
    const normalizedId = requestId.toLowerCase();
    const message = text(payload.message, '反馈内容', 1000, { multiline: true });
    const currentCredit = text(payload.currentCredit, '当前署名', 300, { optional: true });
    const revisionId = field === 'revision' ? text(payload.revisionId, '修订编号', 160) : '';
    const revisionVersion = field === 'revision' ? text(payload.revisionVersion, '修订版本', 80) : '';
    const revisionSummary = field === 'revision' ? text(payload.revisionSummary, '修订内容', 600) : '';
    if (field === 'revision' && !REVISION_ID.test(revisionId)) fail('修订编号格式无效');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.byRequest.get(account.id, normalizedId);
      if (prior) {
        if (prior.animal_id !== animalId || prior.field !== field || prior.message !== message || prior.current_credit !== currentCredit
            || prior.revision_id !== revisionId || prior.revision_version !== revisionVersion || prior.revision_summary !== revisionSummary) {
          fail('该提交编号已用于其他内容，请重新提交', 409, 'ANIMAL_FEEDBACK_REQUEST_CONFLICT');
        }
        this.db.exec('COMMIT');
        return { feedback: feedback(prior, this.identities), replayed: true };
      }
      const now = Number(this.now());
      if (!Number.isFinite(now)) throw new Error('Animal feedback clock is invalid');
      const last = this.latest.get(account.id);
      if (last && now - Date.parse(last.created_at) < COOLDOWN_MS) {
        fail('反馈已送达，请等待 60 秒后再提交', 429, 'ANIMAL_FEEDBACK_RATE_LIMIT');
      }
      const recipients = this.managers.all().filter(row => this.notifications.canPublish(row.id));
      if (!recipients.length) fail('暂时没有可接收反馈的管理，请稍后再试', 503, 'ANIMAL_FEEDBACK_NO_MANAGERS');
      const id = randomUUID();
      const saved = this.insert.get(id, account.id, normalizedId, account.name, animalId, field, message, currentCredit,
        revisionId, revisionVersion, revisionSummary, new Date(now).toISOString());
      this.identities?.bind('feedback', id, 'author', account.name, { accountId: account.id, at: saved.created_at });
      for (const recipient of recipients) {
        const notice = this.notifications.create({
          kind: 'animal_credit_feedback', recipientName: recipient.name, title: field === 'revision' ? '新的动物修订署名反馈' : '新的动物署名反馈',
          body: `动物编号：${animalId}\n反馈项目：${FIELDS[field]}\n${field === 'revision' ? `修订版本：${revisionVersion}\n修订编号：${revisionId}\n修订内容：${revisionSummary}\n` : ''}请打开反馈详情查看说明，并联系反馈人核实。`,
          url: `/animal.html?id=${animalId}&feedback=${id}${field === 'revision' ? `&revision=${encodeURIComponent(revisionId)}` : ''}#animal-credit-feedback`, eventKey: `animal-credit-feedback:${id}`,
        });
        if (!notice) throw new Error('Animal credit feedback notification was not saved');
      }
      this.db.exec('COMMIT');
      return { feedback: feedback(saved, this.identities), replayed: false };
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* preserve the original error */ }
      throw error;
    }
  }
}
