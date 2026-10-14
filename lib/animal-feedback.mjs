import { randomUUID } from 'node:crypto';

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COOLDOWN_MS = 60000;
const FIELDS = Object.freeze({ author: '原创作者', optimizer: '最终优化者' });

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

const feedback = row => ({
  id: row.id, animalId: row.animal_id, field: row.field, message: row.message,
  currentCredit: row.current_credit, reporterName: row.reporter_name, createdAt: row.created_at,
});

/** Credit reports and their management notices share one SQLite transaction.
 * Client credit text is only a snapshot for context, never an authority to
 * change credits or to choose the account that receives a report. */
export class AnimalFeedbackStore {
  constructor(db, { notifications, now = () => Date.now() } = {}) {
    if (!notifications || notifications.db !== db || typeof notifications.canPublish !== 'function' || typeof notifications.create !== 'function') {
      throw new TypeError('署名反馈与通知须使用同一 SQLite 连接');
    }
    this.db = db;
    this.notifications = notifications;
    this.now = now;
    db.exec(`
      CREATE TABLE IF NOT EXISTS animal_credit_feedback (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL,
        reporter_name TEXT NOT NULL,
        animal_id INTEGER NOT NULL CHECK(animal_id BETWEEN 1 AND 27),
        field TEXT NOT NULL CHECK(field IN ('author','optimizer')),
        message TEXT NOT NULL,
        current_credit TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(account_id,request_id)
      );
      CREATE INDEX IF NOT EXISTS animal_credit_feedback_account_idx ON animal_credit_feedback(account_id,sequence DESC);
    `);
    this.account = db.prepare('SELECT id,name FROM accounts WHERE id = ? AND redeemed_invite_id IS NOT NULL');
    this.byId = db.prepare('SELECT * FROM animal_credit_feedback WHERE id = ?');
    this.byRequest = db.prepare('SELECT * FROM animal_credit_feedback WHERE account_id = ? AND request_id = ?');
    this.latest = db.prepare('SELECT created_at FROM animal_credit_feedback WHERE account_id = ? ORDER BY sequence DESC LIMIT 1');
    this.insert = db.prepare(`INSERT INTO animal_credit_feedback(id,account_id,request_id,reporter_name,animal_id,field,message,current_credit,created_at)
      VALUES(?,?,?,?,?,?,?,?,?) RETURNING *`);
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
    return { feedback: feedback(row) };
  }

  submit(actor, animalId, payload = {}) {
    const account = this.#account(actor);
    if (!Number.isSafeInteger(animalId) || animalId < 1 || animalId > 27) fail('动物不存在', 404);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('署名反馈须为有效表单');
    const { field, requestId } = payload;
    if (typeof field !== 'string' || !Object.hasOwn(FIELDS, field)) fail('请选择需要反馈的署名');
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) fail('提交编号无效，请重新打开表单');
    const normalizedId = requestId.toLowerCase();
    const message = text(payload.message, '反馈内容', 1000, { multiline: true });
    const currentCredit = text(payload.currentCredit, '当前署名', 300, { optional: true });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.byRequest.get(account.id, normalizedId);
      if (prior) {
        if (prior.animal_id !== animalId || prior.field !== field || prior.message !== message || prior.current_credit !== currentCredit) {
          fail('该提交编号已用于其他内容，请重新提交', 409, 'ANIMAL_FEEDBACK_REQUEST_CONFLICT');
        }
        this.db.exec('COMMIT');
        return { feedback: feedback(prior), replayed: true };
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
      const saved = this.insert.get(id, account.id, normalizedId, account.name, animalId, field, message, currentCredit, new Date(now).toISOString());
      for (const recipient of recipients) {
        const notice = this.notifications.create({
          kind: 'animal_credit_feedback', recipientName: recipient.name, title: '新的动物署名反馈',
          body: `动物编号：${animalId}\n反馈项目：${FIELDS[field]}\n请打开反馈详情查看说明，并联系反馈人核实。`,
          url: `/animal.html?id=${animalId}&feedback=${id}#animal-credit-feedback`, eventKey: `animal-credit-feedback:${id}`,
        });
        if (!notice) throw new Error('Animal credit feedback notification was not saved');
      }
      this.db.exec('COMMIT');
      return { feedback: feedback(saved), replayed: false };
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* preserve the original error */ }
      throw error;
    }
  }
}
