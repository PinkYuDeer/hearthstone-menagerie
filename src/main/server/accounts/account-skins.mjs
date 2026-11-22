// Skins are account assets. The equipped skin, not a display name, decides how a person looks in a room.
export const SKIN_CATALOG = Object.freeze([
  Object.freeze({ id: 'default', title: '默认皮肤' }),
  Object.freeze({ id: 'starry-god', title: '星空之神' }),
]);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

/** One write unit: a transaction of its own, or a savepoint inside the caller's transaction. */
export function skinTransaction(db, name, action) {
  const nested = db.isTransaction;
  db.exec(nested ? `SAVEPOINT ${name}` : 'BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec(nested ? `RELEASE ${name}` : 'COMMIT');
    return result;
  } catch (error) {
    db.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : 'ROLLBACK');
    throw error;
  }
}

// The main site's tables, unchanged: an existing database opens without any schema or row change.
const SCHEMA = `CREATE TABLE IF NOT EXISTS account_skin_grants (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      skin_id TEXT NOT NULL CHECK(skin_id='starry-god'),
      source TEXT NOT NULL CHECK(source IN ('legacy-gift','sponsor','redemption-code')),
      unlocked_at TEXT NOT NULL, PRIMARY KEY(account_id,skin_id));
    CREATE TABLE IF NOT EXISTS account_skin_settings (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      selected_skin_id TEXT NOT NULL CHECK(selected_skin_id IN ('default','starry-god')),
      switch_count INTEGER NOT NULL DEFAULT 0 CHECK(switch_count>=0), updated_at TEXT NOT NULL);`;

// A sponsor owns the starry skin, like the account identity ledger: a fully revoked sponsor invitation confers nothing.
const UNGRANTED_SPONSORS = `SELECT a.id,COALESCE(h.earned_at,a.created_at) AS earned_at FROM accounts a
  LEFT JOIN account_achievements h ON h.account_id=a.id AND h.tier='sponsor'
  WHERE a.status='active' AND (a.invite_tier='sponsor' OR h.account_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM account_invites i WHERE i.redeemed_by=a.id AND i.tier='sponsor'
      AND i.grant_tier IS NULL AND NOT EXISTS (SELECT 1 FROM account_invites active
        WHERE active.redeemed_by=a.id AND active.tier='sponsor' AND active.grant_tier IS NULL AND active.revoked_at IS NULL))
    AND NOT EXISTS (SELECT 1 FROM account_skin_grants g WHERE g.account_id=a.id AND g.skin_id='starry-god')
  ORDER BY a.id`;

export class AccountSkinStore {
  /** @param {import('node:sqlite').DatabaseSync} db
   * @param {{ now?: () => number, onChange?: (accountId: string) => void }} [options] */
  constructor(db, { now = () => Date.now(), onChange = () => {} } = {}) {
    this.db = db;
    this.now = now;
    this.onChange = onChange;
    db.exec(SCHEMA);
    this.reconcileSponsors();
  }
  time() { return new Date(this.now()).toISOString(); }
  /** Unlocks never equip: the owner picks the skin in the profile. */
  grant(accountId, source, at = this.time()) {
    const changed = this.db.prepare(`INSERT OR IGNORE INTO account_skin_grants(account_id,skin_id,source,unlocked_at)
      VALUES (?,'starry-god',?,?)`).run(accountId, source, at).changes > 0;
    if (changed) this.onChange(accountId);
    return changed;
  }
  /** Startup catch-up for sponsors whose unlock was missed; writes nothing when every sponsor already owns it. */
  reconcileSponsors() {
    const missing = this.db.prepare(UNGRANTED_SPONSORS).all();
    if (!missing.length) return 0;
    skinTransaction(this.db, 'skin_sponsors', () => { for (const row of missing) this.grant(row.id, 'sponsor', row.earned_at); });
    return missing.length;
  }
  snapshot(accountId) {
    const account = this.db.prepare("SELECT id,name,created_at FROM accounts WHERE id=? AND status='active'").get(accountId);
    if (!account) fail('账户不存在', 404);
    const grant = this.db.prepare("SELECT source,unlocked_at FROM account_skin_grants WHERE account_id=? AND skin_id='starry-god'").get(accountId);
    const settings = this.db.prepare('SELECT selected_skin_id,switch_count FROM account_skin_settings WHERE account_id=?').get(accountId);
    const selectedSkinId = grant && settings?.selected_skin_id === 'starry-god' ? 'starry-god' : 'default';
    const totalUsers = this.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE status='active'").get().n;
    const unlockedUsers = this.db.prepare(`SELECT COUNT(*) AS n FROM account_skin_grants g
      JOIN accounts a ON a.id=g.account_id WHERE g.skin_id='starry-god' AND a.status='active'`).get().n;
    const equippedUsers = this.db.prepare(`SELECT COUNT(*) AS n FROM account_skin_settings s
      JOIN account_skin_grants g ON g.account_id=s.account_id AND g.skin_id=s.selected_skin_id
      JOIN accounts a ON a.id=s.account_id WHERE s.selected_skin_id='starry-god' AND a.status='active'`).get().n;
    const owners = id => id === 'default' ? totalUsers : unlockedUsers;
    return { accountId: account.id, accountName: account.name, selectedSkinId,
      summary: { unlocked: grant ? 2 : 1, total: SKIN_CATALOG.length, switchCount: settings?.switch_count ?? 0 },
      skins: SKIN_CATALOG.map(skin => ({ ...skin, unlocked: skin.id === 'default' || Boolean(grant), selected: skin.id === selectedSkinId,
        unlockedAt: skin.id === 'default' ? account.created_at : grant?.unlocked_at ?? null,
        source: skin.id === 'default' ? 'registration' : grant?.source ?? null,
        stats: { unlockedUsers: owners(skin.id),
          equippedUsers: skin.id === 'default' ? totalUsers - equippedUsers : equippedUsers,
          unlockRate: totalUsers ? owners(skin.id) / totalUsers : 0 } })) };
  }
  /** The page names the account it was showing; a switched login cannot change another account's skin. */
  select(accountId, payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('皮肤设置格式无效');
    const { skinId, accountName } = payload;
    if (!SKIN_CATALOG.some(skin => skin.id === skinId)) fail('请选择有效皮肤');
    const result = skinTransaction(this.db, 'skin_select', () => {
      const before = this.snapshot(accountId);
      if (accountName !== before.accountName) fail('账户已切换，请刷新后设置', 409);
      if (!before.skins.find(skin => skin.id === skinId).unlocked) fail('请先解锁星空之神', 403);
      if (before.selectedSkinId !== skinId) this.db.prepare(`INSERT INTO account_skin_settings
        (account_id,selected_skin_id,switch_count,updated_at) VALUES (?,?,1,?) ON CONFLICT(account_id) DO UPDATE SET
        selected_skin_id=excluded.selected_skin_id,switch_count=account_skin_settings.switch_count+1,updated_at=excluded.updated_at`)
        .run(accountId, skinId, this.time());
      return this.snapshot(accountId);
    });
    this.onChange(accountId);
    return result;
  }
  /** The skin an active account shows in rooms; a saved choice counts only while the skin is still owned. */
  equipped(name) {
    const row = this.db.prepare(`SELECT g.skin_id FROM accounts a
      JOIN account_skin_settings s ON s.account_id=a.id
      JOIN account_skin_grants g ON g.account_id=a.id AND g.skin_id=s.selected_skin_id
      WHERE a.name=? AND a.status='active'`).get(name);
    return row?.skin_id === 'starry-god' ? 'starry-god' : 'default';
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
