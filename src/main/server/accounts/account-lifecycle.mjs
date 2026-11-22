import { cleanBattleTag } from "#server/accounts/battletag.mjs";

const normalize = value => cleanBattleTag(value).normalize('NFC');
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const PRIVATE_TABLES = ['account_sessions', 'account_legacy_tokens', 'account_notifications',
  'account_achievement_events', 'account_achievement_privacy', 'account_achievements', 'account_tutorial_completions',
  'account_invite_rewards', 'account_comment_adoption_credits', 'account_website_activity', 'account_website_visit_days',
  'account_website_page_days', 'account_garden_origins', 'account_divine_offices', 'account_skin_redemptions',
  'account_skin_settings', 'account_skin_grants', 'account_refresh_coin_redemptions', 'account_refresh_coin_ledger',
  'account_refresh_coin_wallets', 'account_sponsorships', 'account_management_applications',
  'account_application_requests', 'animal_credit_feedback', 'account_named_privileges'];

/** Account tombstones and name leases outlive private assets. Names never confer
 * identity after release; shared records retain immutable account references. */
export class AccountLifecycle {
  constructor(db) {
    this.db = db;
    const columns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(row => row.name));
    for (const [name, definition] of Object.entries({
      status: "TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','deleted'))",
      deleted_at: 'TEXT', public_name: 'TEXT',
      hide_signature: 'INTEGER NOT NULL DEFAULT 0 CHECK(hide_signature IN (0,1))',
      identity_revision: 'INTEGER NOT NULL DEFAULT 1',
    })) if (!columns.has(name)) db.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${definition}`);
    db.exec(`CREATE TABLE IF NOT EXISTS account_name_history (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, name TEXT NOT NULL,
      claimed_at TEXT NOT NULL, released_at TEXT, release_reason TEXT,
      PRIMARY KEY(account_id,name,claimed_at));
      CREATE UNIQUE INDEX IF NOT EXISTS account_name_active_idx ON account_name_history(name) WHERE released_at IS NULL;
      CREATE INDEX IF NOT EXISTS account_name_history_lookup_idx ON account_name_history(name,claimed_at,released_at);
      CREATE INDEX IF NOT EXISTS account_deleted_name_idx ON accounts(public_name) WHERE status='deleted';
      CREATE INDEX IF NOT EXISTS account_hidden_signature_idx ON accounts(id) WHERE status='deleted' AND hide_signature=1;
      CREATE TABLE IF NOT EXISTS account_named_privileges (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, privilege TEXT NOT NULL,
        PRIMARY KEY(account_id,privilege));
      CREATE TABLE IF NOT EXISTS account_deletion_jobs (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, created_at TEXT NOT NULL,
        completed_at TEXT, last_error TEXT);
      CREATE INDEX IF NOT EXISTS account_deletion_pending_idx ON account_deletion_jobs(created_at) WHERE completed_at IS NULL;
      INSERT OR IGNORE INTO account_name_history(account_id,name,claimed_at)
        SELECT id,name,'0001-01-01T00:00:00.000Z' FROM accounts a WHERE status='active'
        AND NOT EXISTS (SELECT 1 FROM account_name_history h WHERE h.account_id=a.id);
      INSERT OR IGNORE INTO account_named_privileges(account_id,privilege)
        SELECT a.id,'friendship' FROM accounts a WHERE a.name='PinkYuDeer#5929' AND a.status='active'
        AND NOT EXISTS (SELECT 1 FROM account_name_history h WHERE h.name=a.name AND h.account_id<>a.id);`);
  }

  registrationInfo(name) {
    const key = normalize(name);
    const previous = this.db.prepare("SELECT 1 FROM accounts WHERE public_name=? AND status='deleted' LIMIT 1").get(key);
    return { previouslyDeleted: Boolean(previous), inheritDiscussionSignature: Boolean(previous) };
  }

  claim(account, at, { registration = false } = {}) {
    const existing = this.db.prepare('SELECT 1 FROM account_name_history WHERE account_id=? AND name=? AND released_at IS NULL').get(account.id, account.name);
    const firstOwner = registration && !this.db.prepare('SELECT 1 FROM account_name_history WHERE name=? LIMIT 1').get(account.name);
    if (!existing) this.db.prepare('INSERT INTO account_name_history(account_id,name,claimed_at) VALUES(?,?,?)').run(account.id, account.name, firstOwner ? '0001-01-01T00:00:00.000Z' : at);
    const initial = this.db.prepare(`SELECT 1 FROM account_name_history WHERE account_id=? AND name=?
      AND claimed_at='0001-01-01T00:00:00.000Z' AND released_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM account_name_history WHERE name=? AND account_id<>?)`).get(account.id, account.name, account.name, account.id);
    if (initial && this.db.prepare('PRAGMA table_info(account_god_service)').all().some(row => row.name === 'account_id')) {
      this.db.prepare('UPDATE account_god_service SET account_id=? WHERE name=? AND account_id IS NULL').run(account.id, account.name);
    }
    if (account.name === 'PinkYuDeer#5929' && !this.db.prepare('SELECT 1 FROM account_name_history WHERE name=? AND account_id<>? LIMIT 1').get(account.name, account.id)) {
      this.db.prepare("INSERT OR IGNORE INTO account_named_privileges(account_id,privilege) VALUES(?,'friendship')").run(account.id);
    }
  }

  resolve(name, options = {}) {
    const { at } = options;
    let key; try { key = normalize(name); } catch { return null; }
    if (at && Number.isFinite(Date.parse(at))) {
      const instant = new Date(at).toISOString();
      return this.db.prepare(`SELECT account_id FROM account_name_history WHERE name=? AND claimed_at<=?
        AND (released_at IS NULL OR released_at>?) ORDER BY claimed_at DESC LIMIT 1`).get(key, instant, instant)?.account_id ?? null;
    }
    if (Object.hasOwn(options, 'at')) {
      return this.db.prepare(`SELECT account_id FROM account_name_history h WHERE name=?
        AND claimed_at='0001-01-01T00:00:00.000Z'
        AND NOT EXISTS(SELECT 1 FROM account_name_history other WHERE other.name=h.name AND other.account_id<>h.account_id)
        LIMIT 1`).get(key)?.account_id ?? null;
    }
    return this.db.prepare('SELECT account_id FROM account_name_history WHERE name=? AND released_at IS NULL').get(key)?.account_id ?? null;
  }

  publicIdentity(id, { name, context = 'community' } = {}) {
    const row = id && this.db.prepare('SELECT id,name,status,public_name,hide_signature FROM accounts WHERE id=?').get(id);
    if (!row) return { accountId: null, status: 'unclaimed', displayName: name ?? '', profileUrl: null, hidden: false };
    const deleted = row.status === 'deleted', hidden = deleted && Boolean(row.hide_signature);
    const displayName = hidden ? '已注销账号' : deleted ? context === 'history' ? name || row.public_name : row.public_name || name : context === 'history' ? name || row.name : row.name;
    return { accountId: row.id, status: row.status, displayName, hidden,
      profileUrl: deleted ? null : '/u/' + encodeURIComponent(row.id) };
  }

  hasFriendship(id) {
    return Boolean(this.db.prepare("SELECT 1 FROM account_named_privileges WHERE account_id=? AND privilege='friendship'").get(id));
  }

  hideSignatures(text, { at } = {}) {
    if (typeof text !== 'string' || !text.includes('#')) return text;
    // Exact leased names can include spaces and punctuation. Keep this indexed
    // lookup independent of the volume of active users and their game history.
    const changes = this.db.prepare('SELECT total_changes() AS n').get().n;
    const version = this.db.prepare('PRAGMA data_version').get().data_version;
    if (this.hiddenNames?.changes !== changes || this.hiddenNames?.version !== version) {
      const names = this.db.prepare(`SELECT DISTINCT h.name,h.account_id FROM accounts a
        JOIN account_name_history h ON h.account_id=a.id WHERE a.status='deleted' AND a.hide_signature=1`).all();
      this.hiddenNames = { changes, version, names: names.sort((a, b) => b.name.length - a.name.length) };
    }
    for (const { name, account_id: owner } of this.hiddenNames.names) {
      if (at && this.resolve(name, { at }) !== owner) continue;
      text = text.replaceAll(name, '已注销账号');
    }
    return text;
  }

  rename(account, name, at) {
    this.db.prepare("UPDATE account_name_history SET released_at=?,release_reason='renamed' WHERE account_id=? AND released_at IS NULL").run(at, account.id);
    this.db.prepare('UPDATE accounts SET name=?,updated_at=?,identity_revision=identity_revision+1 WHERE id=?').run(name, at, account.id);
    this.claim({ id: account.id, name }, at);
  }

  tombstone(account, hideSignature, at) {
    this.db.prepare("UPDATE account_name_history SET released_at=?,release_reason='deleted' WHERE account_id=? AND released_at IS NULL").run(at, account.id);
    this.db.prepare(`UPDATE accounts SET name=?,public_name=?,status='deleted',hide_signature=?,deleted_at=?,
      password_hash='deleted',management_password_hash='deleted',password_setup_required=1,
      redeemed_invite_id=NULL,invite_tier='ordinary',issued_count=0,is_legacy=0,
      privacy_hide_stats=1,privacy_hide_achievements=1,privacy_hide_god_bureau=1,
      updated_at=?,identity_revision=identity_revision+1 WHERE id=?`)
      .run('!deleted:' + account.id, account.name, Number(hideSignature), at, at, account.id);
    this.db.prepare('DELETE FROM account_sessions WHERE account_id=?').run(account.id);
    this.db.prepare('DELETE FROM account_legacy_tokens WHERE account_id=?').run(account.id);
    this.db.prepare('UPDATE account_invites SET revoked_at=COALESCE(revoked_at,?) WHERE issuer_id=? AND redeemed_by IS NULL').run(at, account.id);
    this.db.prepare('INSERT OR IGNORE INTO account_deletion_jobs(account_id,created_at) VALUES(?,?)').run(account.id, at);
  }

  /** Short, retryable batches; deleting personal assets never cascades into
   * another user's grants, comments, votes or settled tournament history. */
  purgeBatch({ limit = 200 } = {}) {
    if (this.db.isTransaction) return { pending: true, changes: 0 };
    const job = this.db.prepare('SELECT account_id FROM account_deletion_jobs WHERE completed_at IS NULL ORDER BY created_at LIMIT 1').get();
    if (!job) return { pending: false, changes: 0 };
    let changes = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [table, ownerColumn] of [...PRIVATE_TABLES.map(table => [table, 'account_id']), ['account_application_replies', 'author_id']]) {
        if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) continue;
        changes += Number(this.db.prepare(`DELETE FROM ${quote(table)} WHERE rowid IN
          (SELECT rowid FROM ${quote(table)} WHERE ${quote(ownerColumn)}=? LIMIT ?)`).run(job.account_id, limit - changes).changes);
        if (changes >= limit) break;
      }
      if (!changes) this.db.prepare('UPDATE account_deletion_jobs SET completed_at=?,last_error=NULL WHERE account_id=?').run(new Date().toISOString(), job.account_id);
      this.db.exec('COMMIT');
      return { pending: true, changes };
    } catch (error) {
      this.db.exec('ROLLBACK');
      this.db.prepare('UPDATE account_deletion_jobs SET last_error=? WHERE account_id=?').run(String(error.message).slice(0, 500), job.account_id);
      throw error;
    }
  }
}
