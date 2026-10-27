import { randomBytes, randomUUID } from 'node:crypto';
import { SKIN_CATALOG } from './account-skins.mjs';

const fail = (message, status = 400, code = 'SKIN_CODE_INVALID') => { throw Object.assign(new Error(message), {status,code}); };
const skins = () => SKIN_CATALOG.filter(skin => skin.id !== 'default');
function plain(value, label, max, multiline = false) {
  if (multiline && typeof value === 'string') value = value.replace(/\r\n?/g,'\n');
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > max
    || (multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\p{Cf}/u : /[\x00-\x1f\x7f]|\p{Cf}/u).test(value)) fail(`${label}须为1–${max}个字符的文本`);
  return value.trim();
}
function expiry(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value)) || +match[2] < 1 || +match[2] > 12 || +match[3] < 1
    || +match[3] > new Date(Date.UTC(+match[1],+match[2],0)).getUTCDate() || +match[4] > 23 || +match[5] > 59 || +(match[6] || 0) > 59) fail('请填写带时区的有效兑换截止时间');
  return new Date(value).toISOString();
}
const integer = (value, label, max = Number.MAX_SAFE_INTEGER) => {
  const number = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 1 || number > max) fail(`${label}须为1–${max}的整数`);
  return number;
};

export function initializeSkinCodesSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS account_skin_codes (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE,
    actor_account_id TEXT NOT NULL REFERENCES accounts(id), actor_name TEXT NOT NULL,
    skin_id TEXT NOT NULL CHECK(skin_id='starry-god'), reason TEXT NOT NULL,
    expires_at TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS account_skin_redemptions (
    id TEXT NOT NULL UNIQUE, code_id TEXT NOT NULL REFERENCES account_skin_codes(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    unlocked_at TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(code_id,account_id));
  CREATE INDEX IF NOT EXISTS account_skin_codes_actor_idx ON account_skin_codes(actor_account_id,created_at DESC,id DESC);
  CREATE INDEX IF NOT EXISTS account_skin_redemptions_account_idx ON account_skin_redemptions(account_id,created_at DESC);`);
}

export class SkinCodeStore {
  constructor(db, {skins: skinStore, now = () => Date.now()} = {}) {
    this.db = db; this.skins = skinStore; this.now = now;
    initializeSkinCodesSchema(db);
  }
  #transaction(action) {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? 'SAVEPOINT skin_code_operation' : 'BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec(nested ? 'RELEASE skin_code_operation' : 'COMMIT'); return result;
    } catch (error) {
      this.db.exec(nested ? 'ROLLBACK TO skin_code_operation; RELEASE skin_code_operation' : 'ROLLBACK'); throw error;
    }
  }
  #account(id) {
    const row = typeof id === 'string' && this.db.prepare('SELECT id,name,invite_tier FROM accounts WHERE id=? AND redeemed_invite_id IS NOT NULL').get(id);
    if (!row) fail('请先完成账户注册并登录',401,'AUTH_REQUIRED');
    return row;
  }
  #developer(actor) {
    const account = this.#account(actor?.id);
    const owned = account.invite_tier === 'developer' || this.db.prepare("SELECT 1 FROM account_achievements WHERE account_id=? AND tier='developer'").get(account.id);
    const grants = this.db.prepare(`SELECT COUNT(*) total,COALESCE(SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END),0) active
      FROM account_invites WHERE redeemed_by=? AND tier='developer' AND grant_tier IS NULL`).get(account.id);
    if (!owned || grants.total && !grants.active) fail('只有网站开发者可以发放或查看皮肤发放记录',403,'SKIN_CODES_GRANT_FORBIDDEN');
    return account;
  }
  #code(row, at = this.now()) {
    return {id:row.id,code:row.code,actorAccountId:row.actor_account_id,actorName:row.actor_name,
      skinId:row.skin_id,skinTitle:SKIN_CATALOG.find(skin => skin.id === row.skin_id)?.title || row.skin_id,
      reason:row.reason,createdAt:row.created_at,expiresAt:row.expires_at,
      redemptionCount:row.redemption_count ?? this.db.prepare('SELECT COUNT(*) n FROM account_skin_redemptions WHERE code_id=?').get(row.id).n,
      status:Date.parse(row.expires_at) > at ? 'active' : 'expired'};
  }
  createCode(actor, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('皮肤兑换码信息须为对象');
    const skin = skins().find(skin => skin.id === payload.skinId);
    if (!skin) fail('请选择可发放的皮肤');
    const reason = plain(payload.reason,'发放理由',500,true), key = plain(payload.idempotencyKey,'操作标识',160), expiresAt = expiry(payload.expiresAt);
    return this.#transaction(() => {
      const developer = this.#developer(actor), prior = this.db.prepare('SELECT * FROM account_skin_codes WHERE idempotency_key=?').get(key);
      if (prior) {
        if (prior.actor_account_id !== developer.id || prior.skin_id !== skin.id || prior.reason !== reason || prior.expires_at !== expiresAt) fail('该操作标识已用于不同的皮肤兑换码',409,'SKIN_CODES_IDEMPOTENCY_CONFLICT');
        return {code:this.#code(prior),replayed:true};
      }
      const time = this.now();
      if (Date.parse(expiresAt) <= time) fail('兑换码截止时间必须晚于当前时间');
      const id = randomUUID(), code = `ZSK-${randomBytes(12).toString('hex').toUpperCase()}`;
      this.db.prepare(`INSERT INTO account_skin_codes(id,code,actor_account_id,actor_name,skin_id,reason,expires_at,idempotency_key,created_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(id,code,developer.id,developer.name,skin.id,reason,expiresAt,key,new Date(time).toISOString());
      return {code:this.#code(this.db.prepare('SELECT * FROM account_skin_codes WHERE id=?').get(id),time),replayed:false};
    });
  }
  distributions(actor, {search = '',status = 'all',skinId = 'all',sort = 'createdAt',order = 'desc',page = 1,pageSize = 10} = {}) {
    const developer = this.#developer(actor), requestedPage = integer(page,'发放记录页码'), size = integer(pageSize,'每页记录数量',100);
    if (typeof search !== 'string' || [...search.trim()].length > 100 || /[\x00-\x1f\x7f]|\p{Cf}/u.test(search)) fail('搜索内容须为不超过100个字符的文本');
    if (!['all','active','expired'].includes(status)) fail('请选择有效的发放状态');
    if (skinId !== 'all' && !skins().some(skin => skin.id === skinId)) fail('请选择有效的皮肤筛选');
    const sorting = {createdAt:'created_at',expiresAt:'expires_at',redemptionCount:'redemption_count',skinTitle:'skin_title'};
    if (!Object.hasOwn(sorting,sort) || !['asc','desc'].includes(order)) fail('请选择有效的排序方式');
    const asOf = new Date(this.now()).toISOString(), query = search.trim();
    // Restrict the issuer inside the source query before filters or pagination.
    const cte = `WITH history AS (SELECT c.*,CASE WHEN c.skin_id='starry-god' THEN '星空之神' ELSE c.skin_id END skin_title,
      CASE WHEN c.expires_at>? THEN 'active' ELSE 'expired' END status,COUNT(r.account_id) redemption_count
      FROM account_skin_codes c LEFT JOIN account_skin_redemptions r ON r.code_id=c.id WHERE c.actor_account_id=? GROUP BY c.id)`;
    const condition = ` WHERE (?='all' OR status=?) AND (?='all' OR skin_id=?) AND (?='' OR instr(lower(reason),lower(?))>0
      OR instr(lower(replace(code,'-','')),lower(replace(?,'-','')))>0 OR instr(lower(skin_title),lower(?))>0)`;
    const values = [asOf,developer.id,status,status,skinId,skinId,query,query,query,query];
    const total = this.db.prepare(`${cte} SELECT COUNT(*) n FROM history${condition}`).get(...values).n;
    const pageCount = Math.max(1,Math.ceil(total / size)), currentPage = Math.min(requestedPage,pageCount);
    const rows = this.db.prepare(`${cte} SELECT * FROM history${condition} ORDER BY ${sorting[sort]} ${order.toUpperCase()},id ${order.toUpperCase()} LIMIT ? OFFSET ?`)
      .all(...values,size,(currentPage-1)*size);
    return {distributions:rows.map(row => this.#code(row,Date.parse(asOf))),total,page:currentPage,pageCount,pageSize:size,
      skins:skins(),search:query,status,skinId,sort,order,asOf,timeZone:'Asia/Shanghai'};
  }
  redeemCode(accountId, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.code !== 'string' || payload.code.length > 80) fail('请填写有效的皮肤兑换码');
    const code = payload.code.toUpperCase().replace(/[ -]/g,'');
    if (!/^ZSK[A-F0-9]{24}$/.test(code)) fail('皮肤兑换码格式无效');
    return this.#transaction(() => {
      this.#account(accountId);
      const row = this.db.prepare('SELECT * FROM account_skin_codes WHERE code=?').get(`ZSK-${code.slice(3)}`);
      if (!row) fail('皮肤兑换码不存在',404,'SKIN_CODE_NOT_FOUND');
      const receipt = prior => ({skinId:row.skin_id,skinTitle:SKIN_CATALOG.find(skin => skin.id === row.skin_id)?.title || row.skin_id,
        unlockedAt:prior.unlocked_at,alreadyOwned:false,redemptionId:prior.id,codeId:row.id});
      const prior = this.db.prepare('SELECT * FROM account_skin_redemptions WHERE code_id=? AND account_id=?').get(row.id,accountId);
      if (prior) return {...receipt(prior),replayed:true};
      const time = this.now(), stamp = new Date(time).toISOString();
      if (Date.parse(row.expires_at) <= time) fail('这枚皮肤兑换码已过期',410,'SKIN_CODE_EXPIRED');
      if (this.db.prepare('SELECT 1 FROM account_skin_grants WHERE account_id=? AND skin_id=?').get(accountId,row.skin_id)) fail('已拥有该皮肤，无需兑换',409,'SKIN_ALREADY_OWNED');
      if (this.skins) this.skins.grant(accountId,'redemption-code',stamp);
      else this.db.prepare('INSERT INTO account_skin_grants(account_id,skin_id,source,unlocked_at) VALUES(?,?,?,?)').run(accountId,row.skin_id,'redemption-code',stamp);
      const id = randomUUID();
      this.db.prepare('INSERT INTO account_skin_redemptions(id,code_id,account_id,unlocked_at,created_at) VALUES(?,?,?,?,?)').run(id,row.id,accountId,stamp,stamp);
      return {...receipt({id,unlocked_at:stamp}),replayed:false};
    });
  }
}
