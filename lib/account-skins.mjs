// Skins are account assets; an equipped cosmetic never depends on display-name matching in the browser.
export const SKIN_CATALOG = Object.freeze([
  Object.freeze({ id: 'default', title: '默认皮肤' }),
  Object.freeze({ id: 'starry-god', title: '星空之神' }),
]);
const LEGACY_OWNERS = ['四维#51547', '唛唛唛朴#5320', '天道啊啊啊#5541', '闪亮培根#5713'];
const MIGRATION = 'starry-god-20261027';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));

// Expand only the source constraint. Keep stored grants, rowids, dependent
// foreign keys and custom indexes/triggers intact; startup snapshots precede it.
export function migrateSkinGrantSources(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='account_skin_grants'").get()?.sql;
  if (!sql || sql.includes("'redemption-code'")) return;
  if (db.isTransaction) throw new Error('Skin grant source migration must run before opening a transaction');
  const source = /\bsource\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*source\s+IN\s*\(([^)]*)\)\s*\)/i;
  if (!source.test(sql)) throw new Error('Unsupported skin grant source constraint');
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  if (foreignKeys) db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const objects = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='account_skin_grants' AND type IN ('index','trigger') AND sql IS NOT NULL").all();
      const next = sql.replace(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`\[]?account_skin_grants["`\]]?/i,'CREATE TABLE account_skin_grants_next')
        .replace(source, (_match, values) => `source TEXT NOT NULL CHECK(source IN (${values},'redemption-code'))`);
      db.exec(next);
      const columns = db.prepare('PRAGMA table_info(account_skin_grants)').all().map(row => '"' + row.name.replaceAll('"','""') + '"').join(',');
      db.exec(`INSERT INTO account_skin_grants_next(rowid,${columns}) SELECT rowid,${columns} FROM account_skin_grants;
        DROP TABLE account_skin_grants; ALTER TABLE account_skin_grants_next RENAME TO account_skin_grants;`);
      for (const object of objects) db.exec(object.sql);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Skin grant migration failed foreign key validation');
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { if (foreignKeys) db.exec('PRAGMA foreign_keys=ON'); }
}

export function skinMigrationPlan(db) {
  const complete = hasTable(db, 'account_skin_migrations') && Boolean(db.prepare('SELECT 1 FROM account_skin_migrations WHERE id=?').get(MIGRATION));
  const legacy = complete ? [] : LEGACY_OWNERS.flatMap(name => {
    const row = db.prepare('SELECT id,name FROM accounts WHERE name=?').get(name);
    return row ? [{ accountId: row.id, name: row.name, source: 'legacy-gift', equip: true }] : [];
  });
  // Match the account identity ledger: fully revoked invitation grants do not confer an identity.
  const sponsors = db.prepare(`SELECT a.id,a.name,COALESCE(h.earned_at,a.created_at) AS earned_at FROM accounts a
    LEFT JOIN account_achievements h ON h.account_id=a.id AND h.tier='sponsor'
    WHERE a.status='active' AND (a.invite_tier='sponsor' OR h.account_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM account_invites i WHERE i.redeemed_by=a.id AND i.tier='sponsor'
        AND i.grant_tier IS NULL AND NOT EXISTS (SELECT 1 FROM account_invites active
          WHERE active.redeemed_by=a.id AND active.tier='sponsor' AND active.grant_tier IS NULL AND active.revoked_at IS NULL))
    ORDER BY a.id`).all().filter(row => !hasTable(db, 'account_skin_grants') || !db.prepare(
      'SELECT 1 FROM account_skin_grants WHERE account_id=? AND skin_id=?').get(row.id, 'starry-god'))
    .map(row => ({ accountId: row.id, name: row.name, source: 'sponsor', earnedAt: row.earned_at, equip: false }));
  return { migration: MIGRATION, complete: Boolean(complete), legacy, sponsors };
}

export class AccountSkinStore {
  constructor(db, { now = () => Date.now() } = {}) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS account_skin_grants (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      skin_id TEXT NOT NULL CHECK(skin_id='starry-god'),
      source TEXT NOT NULL CHECK(source IN ('legacy-gift','sponsor','redemption-code')),
      unlocked_at TEXT NOT NULL, PRIMARY KEY(account_id,skin_id));
    CREATE TABLE IF NOT EXISTS account_skin_settings (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      selected_skin_id TEXT NOT NULL CHECK(selected_skin_id IN ('default','starry-god')),
      switch_count INTEGER NOT NULL DEFAULT 0 CHECK(switch_count>=0), updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS account_skin_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);`);
    migrateSkinGrantSources(db);
    const plan = skinMigrationPlan(db), stamp = this.time();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const grant of [...plan.legacy, ...plan.sponsors]) {
        this.grant(grant.accountId, grant.source, grant.earnedAt || stamp);
        if (grant.equip) db.prepare(`INSERT OR IGNORE INTO account_skin_settings
          (account_id,selected_skin_id,switch_count,updated_at) VALUES (?,'starry-god',0,?)`).run(grant.accountId, stamp);
      }
      db.prepare('INSERT OR IGNORE INTO account_skin_migrations(id,applied_at) VALUES (?,?)').run(MIGRATION, stamp);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  time() { return new Date(this.now()).toISOString(); }
  grant(accountId, source, at = this.time()) {
    this.db.prepare(`INSERT OR IGNORE INTO account_skin_grants(account_id,skin_id,source,unlocked_at)
      VALUES (?,'starry-god',?,?)`).run(accountId, source, at);
  }
  grantSponsor(name, at) {
    const row = this.db.prepare('SELECT id FROM accounts WHERE name=?').get(name);
    if (row) this.grant(row.id, 'sponsor', at);
  }
  snapshot(accountId) {
    const account = this.db.prepare("SELECT id,name,created_at FROM accounts WHERE id=? AND status='active'").get(accountId);
    if (!account) throw fail('账户不存在', 404);
    const grant = this.db.prepare("SELECT source,unlocked_at FROM account_skin_grants WHERE account_id=? AND skin_id='starry-god'").get(accountId);
    const settings = this.db.prepare('SELECT selected_skin_id,switch_count FROM account_skin_settings WHERE account_id=?').get(accountId);
    const selectedSkinId = grant && settings?.selected_skin_id === 'starry-god' ? 'starry-god' : 'default';
    const totalUsers = this.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE status='active'").get().n;
    const unlockedUsers = this.db.prepare(`SELECT COUNT(*) AS n FROM account_skin_grants g
      JOIN accounts a ON a.id=g.account_id WHERE g.skin_id='starry-god' AND a.status='active'`).get().n;
    const equippedUsers = this.db.prepare(`SELECT COUNT(*) AS n FROM account_skin_settings s
      JOIN account_skin_grants g ON g.account_id=s.account_id AND g.skin_id=s.selected_skin_id
      JOIN accounts a ON a.id=s.account_id
      WHERE s.selected_skin_id='starry-god' AND a.status='active'`).get().n;
    return { accountId: account.id, accountName: account.name, selectedSkinId,
      summary: { unlocked: grant ? 2 : 1, total: SKIN_CATALOG.length, switchCount: settings?.switch_count ?? 0 },
      skins: SKIN_CATALOG.map(skin => ({ ...skin, unlocked: skin.id === 'default' || Boolean(grant), selected: skin.id === selectedSkinId,
        unlockedAt: skin.id === 'default' ? account.created_at : grant?.unlocked_at ?? null,
        source: skin.id === 'default' ? 'registration' : grant?.source ?? null,
        stats: { unlockedUsers: skin.id === 'default' ? totalUsers : unlockedUsers,
          equippedUsers: skin.id === 'default' ? totalUsers - equippedUsers : equippedUsers,
          unlockRate: totalUsers ? (skin.id === 'default' ? totalUsers : unlockedUsers) / totalUsers : 0 } })) };
  }
  select(accountId, payload = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw fail('皮肤设置格式无效');
    const { skinId, accountName } = payload;
    if (!SKIN_CATALOG.some(skin => skin.id === skinId)) throw fail('请选择有效皮肤');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const before = this.snapshot(accountId);
      if (accountName !== before.accountName) throw fail('账户已切换，请刷新后设置', 409);
      if (!before.skins.find(skin => skin.id === skinId).unlocked) throw fail('请先解锁星空之神', 403);
      if (before.selectedSkinId !== skinId) this.db.prepare(`INSERT INTO account_skin_settings
        (account_id,selected_skin_id,switch_count,updated_at) VALUES (?,?,1,?) ON CONFLICT(account_id) DO UPDATE SET
        selected_skin_id=excluded.selected_skin_id,switch_count=account_skin_settings.switch_count+1,updated_at=excluded.updated_at`)
        .run(accountId, skinId, this.time());
      const result = this.snapshot(accountId);
      this.db.exec('COMMIT');
      return result;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  appearances(names, accountIds = []) {
    if (!Array.isArray(names) || names.length > 100 || names.some(name => typeof name !== 'string' || name.length > 100)) throw fail('皮肤查询最多支持100个有效姓名');
    if (!Array.isArray(accountIds) || names.length + accountIds.length > 100 || accountIds.some(id => typeof id !== 'string' || id.length > 160)) throw fail('皮肤查询最多支持100个有效账户');
    const byId = [...new Set(accountIds)].map(accountId => {
      const row = this.db.prepare(`SELECT a.name,a.status,s.selected_skin_id,g.skin_id FROM accounts a
        LEFT JOIN account_skin_settings s ON s.account_id=a.id
        LEFT JOIN account_skin_grants g ON g.account_id=a.id AND g.skin_id=s.selected_skin_id WHERE a.id=?`).get(accountId);
      return { accountId, ...(row?.status === 'active' ? { name: row.name, skinId: row.skin_id === 'starry-god' ? 'starry-god' : 'default' }
        : { skinId: null, disabled: true }) };
    });
    return { appearances: [...byId, ...[...new Set(names.map(name => name.trim().normalize('NFC')).filter(Boolean))].map(name => {
      const row = this.db.prepare(`SELECT s.selected_skin_id FROM accounts a
        JOIN account_skin_settings s ON s.account_id=a.id
        JOIN account_skin_grants g ON g.account_id=a.id AND g.skin_id=s.selected_skin_id WHERE a.name=?`).get(name);
      return { name, skinId: row?.selected_skin_id === 'starry-god' ? 'starry-god' : 'default' };
    })] };
  }
}
