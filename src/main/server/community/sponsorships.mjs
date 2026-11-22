import { AccountApplicationWorkflow, applicationText } from "#server/accounts/account-applications.mjs";
import { kindCheck, migrateSponsorshipKinds } from "#server/migrations/sponsorship-kinds.mjs";

export const SPONSORSHIP_KINDS = Object.freeze({
  daily_rewards: '日常内战触发条件发放奖金',
  tournament_rewards: '组织赛事发放奖金',
  event_prizes: '赛事奖品与实物赞助',
  community_giveaways: '社区福利与抽奖',
  site_operations: '网站与服务器运营',
  broadcast_content: '直播与内容制作',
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

export class SponsorshipStore {
  constructor(db, { notifications, now = () => Date.now() } = {}) {
    this.db = db;
    db.exec('CREATE TABLE IF NOT EXISTS account_sponsorships (' +
      'sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,' +
      'account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,request_id TEXT NOT NULL,' +
      kindCheck(Object.keys(SPONSORSHIP_KINDS)) + ',' +
      'idea TEXT NOT NULL,budget TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(account_id,request_id));' +
      'CREATE INDEX IF NOT EXISTS account_sponsorships_latest_idx ON account_sponsorships(account_id,sequence DESC);' +
      'CREATE INDEX IF NOT EXISTS account_sponsorships_daily_idx ON account_sponsorships(account_id,created_at);');
    migrateSponsorshipKinds(db, Object.keys(SPONSORSHIP_KINDS));
    this.workflow = new AccountApplicationWorkflow(db, {
      notifications, now, type: 'sponsorship', table: 'account_sponsorships', kind: 'sponsorship',
      prefix: 'sponsorship', title: '新的赞助伙伴意向', fields: ['kind', 'idea', 'budget'], fail,
      formatBody: (account, values, edited) => [
        '申请人战网 ID：' + account.name,
        ...(edited ? ['申请人修改了原申请。'] : []),
        '支持方式：' + SPONSORSHIP_KINDS[values.kind],
        '详细想法：\n' + values.idea,
        '预计预算：' + (values.budget || '暂未填写，待沟通调整'),
        '点击“处理此事”后，可在申请详情中回复沟通。',
      ].join('\n\n'),
    });
  }
  latest(actor) { return this.workflow.latest(actor); }
  get(actor, id) { return this.workflow.get(actor, id); }
  claim(actor, id) { return this.workflow.claim(actor, id); }
  reply(actor, id, payload) { return this.workflow.reply(actor, id, payload); }
  submit(actor, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('赞助意向须为有效表单');
    if (typeof payload.kind !== 'string' || !Object.hasOwn(SPONSORSHIP_KINDS, payload.kind)) fail('请选择支持方式');
    const idea = applicationText(payload.idea, '详细想法', 1500, fail, { multiline: true });
    const budget = applicationText(payload.budget, '预计预算', 100, fail, { optional: true });
    return this.workflow.submit(actor, { kind: payload.kind, idea, budget }, payload.requestId);
  }
}
