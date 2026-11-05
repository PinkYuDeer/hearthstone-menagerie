import { AccountApplicationWorkflow, applicationText } from "./account-applications.mjs";

export class ManagementApplicationError extends Error {
  constructor(message, status = 400, code = 'MANAGEMENT_APPLICATION_INVALID') {
    super(message);
    this.name = 'ManagementApplicationError';
    this.status = status;
    this.code = code;
  }
}
const fail = (message, status, code) => { throw new ManagementApplicationError(message, status, code); };

export class ManagementApplicationStore {
  constructor(db, { notifications, now = () => Date.now() } = {}) {
    this.db = db;
    db.exec('CREATE TABLE IF NOT EXISTS account_management_applications (' +
      'sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,' +
      'account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,request_id TEXT NOT NULL,' +
      'idea TEXT NOT NULL,availability TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(account_id,request_id));' +
      'CREATE INDEX IF NOT EXISTS account_management_applications_latest_idx ON account_management_applications(account_id,sequence DESC);' +
      'CREATE INDEX IF NOT EXISTS account_management_applications_daily_idx ON account_management_applications(account_id,created_at);');
    this.workflow = new AccountApplicationWorkflow(db, {
      notifications, now, type: 'management', table: 'account_management_applications', kind: 'management_application',
      prefix: 'management-application', title: '新的小酒馆管理申请', fields: ['idea', 'availability'], fail,
      formatBody: (account, values, edited) => [
        '申请人战网 ID：' + account.name,
        edited ? '申请人修改了原申请。' : '申请人希望参与小酒馆建设。',
        '想参与的事务与想法：\n' + values.idea,
        '可参与的时间：' + (values.availability || '暂未填写，待沟通确认'),
        '点击“处理此事”后，可在申请详情中回复沟通。',
      ].join('\n\n'),
    });
  }
  latest(actor) { return this.workflow.latest(actor); }
  get(actor, id) { return this.workflow.get(actor, id); }
  claim(actor, id) { return this.workflow.claim(actor, id); }
  reply(actor, id, payload) { return this.workflow.reply(actor, id, payload); }
  submit(actor, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('管理申请须为有效表单');
    const idea = applicationText(payload.idea, '想参与的事务与想法', 1500, fail, { multiline: true });
    const availability = applicationText(payload.availability, '可参与的时间', 100, fail, { optional: true });
    return this.workflow.submit(actor, { idea, availability }, payload.requestId);
  }
}
