import { ZOO_CHAIR_ACHIEVEMENTS, grantZooChairAchievements } from '#server/achievements/zoo-chair-achievements.mjs';
import { footprintPage } from './page-footprints.mjs';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cleanBattleTag } from "./battletag.mjs";
import { GAMEPLAY_ACHIEVEMENTS } from "#server/achievements/gameplay-achievements.mjs";
import { COMMEMORATIVE_ACHIEVEMENTS, commemorativeAchievementDetails } from "#server/achievements/commemorative-achievements.mjs";
import { GOD_SERVICE_ACHIEVEMENTS, godBureauParticipation } from "#server/achievements/god-bureau.mjs";
import { businessTimestamp } from "#server/engine/business-time.mjs";
import { applyAchievementNamingCredits } from "#server/migrations/achievement-naming-credits.mjs";
import { TUTORIAL_VERSIONS, normalizeTutorialVersions, tutorialCertificateStatus } from "#server/tournament/tutorial-versions.mjs";
import { AccountLifecycle } from "#server/accounts/account-lifecycle.mjs";
import { recordedSeatOwners } from "#server/accounts/history-participants.mjs";

const derive = promisify(scrypt);
const DAY = 86400000;
const SESSION_LIFETIME = 30 * DAY;
const SCRYPT_OPTIONS = Object.freeze({ N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const DUMMY_HASH = `scrypt$${'00'.repeat(16)}$${'00'.repeat(32)}`;
const LOGIN_ERROR = '战网 ID 或密码不正确';
const RECOVERY_ERROR = '战网 ID 或对应邀请码不正确';
const TIER_RANK = Object.freeze({ ordinary: 0, beta: 1, sponsor: 2, management: 3, tavern_founder: 4, zoo_promoter: 5, founder: 6, developer: 7 });
const FRIENDSHIP_QUOTA = 5;
const DISCUSSION_REWARDS = Object.freeze({
  topic_author: Object.freeze({ amount: 1, label: '发起的议题获采纳' }),
  topic_support: Object.freeze({ amount: 1 }),
  comment_author: Object.freeze({ amount: 1 }),
});
const GOD_SERVICE_TOURNAMENT_MIGRATION = 'god_service_tournaments_v1';
const DIVINE_LICENSE_RUNES = [...'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛋᛏᛒᛖᛗᛚᛜᛞᛟ'];
const WEBSITE_ACTIVITY_INTERVAL = 60 * 60 * 1000;
const DIVINE_IDLE_AFTER = 15 * DAY;
const emptyDivineWeek = () => Array.from({ length: 7 }, (_, index) => ({ day: index + 1, available: [], quiet: [] }));

function divineOfficeSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['status', 'weekly'].includes(key))) fail('神职设置格式无效');
  if (!['ready', 'roaming'].includes(input.status)) fail('神职状态须为神迹可期或星河漫游');
  if (!Array.isArray(input.weekly) || input.weekly.length !== 7) fail('神职时间表须包含每周七天');
  const days = new Set();
  const minute = (value, end = false) => {
    if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      if (end && value === '24:00') return 24 * 60;
      fail('神职时间须为 HH:MM，结束时间可为 24:00');
    }
    return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  };
  const ranges = values => {
    if (!Array.isArray(values) || values.length > 12) fail('神职每日各类时段须为最多十二段的列表');
    const result = values.map(value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some(key => !['start', 'end'].includes(key))) fail('神职时间段格式无效');
      const start = minute(value.start), end = minute(value.end, true);
      if (start >= end) fail('神职时段结束须晚于开始，跨午夜请分为两天填写');
      return { start: value.start, end: value.end };
    }).sort((a, b) => a.start.localeCompare(b.start));
    for (let index = 1; index < result.length; index++) {
      if (minute(result[index].start) < minute(result[index - 1].end, true)) fail('神职同类时间段不能重叠');
    }
    return result;
  };
  const weekly = input.weekly.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !['day', 'available', 'quiet'].includes(key))
      || !Number.isSafeInteger(value.day) || value.day < 1 || value.day > 7 || days.has(value.day)) fail('神职时间表日期须为不重复的 1–7');
    days.add(value.day);
    return { day: value.day, available: ranges(value.available), quiet: ranges(value.quiet) };
  }).sort((a, b) => a.day - b.day);
  return { status: input.status, weekly };
}

export const INVITE_TIERS = Object.freeze({
  management: Object.freeze({ label: '小酒馆管理', limit: 8, achievement: '小酒馆管理' }),
  sponsor: Object.freeze({ label: '赞助', limit: 5, achievement: '赞助者' }),
  zoo_promoter: Object.freeze({ label: '动物园宣发', limit: 100, achievement: '动物园信使', repeatable: true }),
  beta: Object.freeze({ label: '初创园长', limit: 2, achievement: '初创园长' }),
  ordinary: Object.freeze({ label: '内测园长', limit: 0, achievement: null }),
  tavern_founder: Object.freeze({ label: '萌友小酒馆创始人', limit: 99, achievement: '萌友小酒馆创始人' }),
  founder: Object.freeze({ label: '动物园玩法创始人', limit: 500, achievement: '动物园玩法创始人' }),
  developer: Object.freeze({ label: '网站开发者', limit: null, achievement: '网站开发者' }),
});

export const TUTORIAL_ACHIEVEMENTS = Object.freeze({
  player: Object.freeze({ id: 'player_tutorial', title: '选手教程毕业认证' }),
  judge: Object.freeze({ id: 'judge_tutorial', title: '裁判教程毕业认证' }),
});

export class AccountError extends Error {
  constructor(message, status = 400, code = 'ACCOUNT_ERROR') {
    super(message);
    this.name = 'AccountError';
    this.status = status;
    this.code = code;
  }
}

const fail = (message, status, code) => { throw new AccountError(message, status, code); };
const digest = value => createHash('sha256').update(value).digest('hex');
const accountName = value => cleanBattleTag(value).normalize('NFC');
const inviteCode = value => {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text) return '';
  const labeled = /(?:邀请码|invite(?:\s*code)?)\s*[：:]\s*([A-Za-z0-9][A-Za-z0-9_-]*)/i.exec(text);
  const linked = /[#&?]invite=([A-Za-z0-9][A-Za-z0-9_-]*)/i.exec(text);
  const bare = text.split(/[\s\r\n]+/).find(token => /^[A-Za-z0-9][A-Za-z0-9_-]{5,}$/.test(token));
  return (labeled?.[1] || linked?.[1] || bare || text).trim().toUpperCase();
};

function checkedPassword(value) {
  if (typeof value !== 'string' || [...value].length < 10 || [...value].length > 128) {
    fail('密码须为 10–128 个字符', 400, 'PASSWORD_INVALID');
  }
  return value;
}

async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 32, SCRYPT_OPTIONS);
  return `scrypt$${salt}$${key.toString('hex')}`;
}

async function passwordMatches(password, stored) {
  const valid = typeof password === 'string' && [...password].length >= 10 && [...password].length <= 128;
  const parts = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(stored ?? '') ?? /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(DUMMY_HASH);
  const key = await derive(valid ? password : 'invalid-password-placeholder', parts[1], 32, SCRYPT_OPTIONS);
  return timingSafeEqual(key, Buffer.from(parts[2], 'hex')) && valid;
}

function expiry(value, now, { allowPermanent = false } = {}) {
  if (value === null && allowPermanent) return null;
  const result = value === undefined ? now + 7 * DAY : businessTimestamp(value);
  if (!Number.isFinite(result) || result <= now) fail('邀请码失效时间须晚于当前时间');
  return new Date(result).toISOString();
}

// Rebuild the two tier-constrained tables with foreign keys temporarily off.
// Retain their original definitions so historical and extension columns,
// constraints, indexes and triggers survive without touching credential data.
function migrateInviteTiers(db) {
  const tables = ['accounts', 'account_invites'].map(name => {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name).sql;
    const column = name === 'accounts' ? 'invite_tier' : 'tier';
    const check = new RegExp(`CHECK\\s*\\(\\s*${column}\\s+IN\\s*\\(([^)]+)\\)\\s*\\)`, 'i');
    const match = check.exec(sql);
    if (!match) throw new Error(`Missing invitation tier constraint on ${name}`);
    const missingTiers = Object.keys(INVITE_TIERS).filter(tier => !match[1].includes(`'${tier}'`));
    return { name, sql, check, missingTiers };
  }).filter(table => table.missingTiers.length);
  if (!tables.length) return;
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  const legacyAlter = db.prepare('PRAGMA legacy_alter_table').get().legacy_alter_table;
  const quote = name => `"${name.replaceAll('"', '""')}"`;
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON');
  let transactionStarted = false;
  try {
    db.exec('BEGIN IMMEDIATE');
    transactionStarted = true;
    const extras = tables.flatMap(({ name }) => db.prepare(`SELECT sql FROM sqlite_master
      WHERE tbl_name = ? AND type IN ('index','trigger') AND sql IS NOT NULL`).all(name));
    for (const { name, sql, check, missingTiers } of tables) {
      const temporary = `${name}_founder_migration`;
      const migrated = sql.replace(check, (_, values) => `CHECK(${name === 'accounts' ? 'invite_tier' : 'tier'} IN (${values},${missingTiers.map(tier => `'${tier}'`).join(',')}))`)
        .replace(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+)/i, `CREATE TABLE ${quote(temporary)}`);
      db.exec(migrated);
      const columns = db.prepare(`PRAGMA table_xinfo(${quote(name)})`).all()
        .filter(column => column.hidden === 0).map(column => quote(column.name)).join(',');
      db.exec(`INSERT INTO ${quote(temporary)}(${columns}) SELECT ${columns} FROM ${quote(name)}`);
    }
    for (const { name } of tables) db.exec(`DROP TABLE ${quote(name)}`);
    for (const { name } of tables) db.exec(`ALTER TABLE ${quote(`${name}_founder_migration`)} RENAME TO ${quote(name)}`);
    for (const { sql } of extras) db.exec(sql);
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Invitation tier migration violated foreign keys');
    db.exec('COMMIT');
  } catch (error) {
    if (transactionStarted) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.exec(`PRAGMA legacy_alter_table = ${legacyAlter}; PRAGMA foreign_keys = ${foreignKeys}`);
  }
}

// A settled round can have several participating referees. Keep every old God
// record while adding an immutable per-person role to the attendance ledger.
function migrateGodServiceLedger(db) {
  const columns = db.prepare('PRAGMA table_info(account_god_service)').all();
  const primary = columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk).map(column => column.name);
  if (columns.some(column => column.name === 'role') && primary.join(',') === 'room_id,round_number,name') return;
  const extras = db.prepare(`SELECT sql FROM sqlite_master WHERE tbl_name = 'account_god_service'
    AND type IN ('index','trigger') AND sql IS NOT NULL`).all();
  db.exec('SAVEPOINT god_service_ledger_migration');
  try {
    db.exec(`CREATE TABLE account_god_service_tournaments_migration (
      room_id TEXT NOT NULL,
      round_number INTEGER NOT NULL CHECK(round_number > 0),
      name TEXT NOT NULL,
      earned_at TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'god' CHECK(role IN ('god','auxiliary')),
      PRIMARY KEY(room_id,round_number,name)
    )`);
    const role = columns.some(column => column.name === 'role') ? "CASE WHEN role = 'auxiliary' THEN 'auxiliary' ELSE 'god' END" : "'god'";
    db.exec(`INSERT INTO account_god_service_tournaments_migration(room_id,round_number,name,earned_at,role)
      SELECT room_id,round_number,name,earned_at,${role} FROM account_god_service;
      DROP TABLE account_god_service;
      ALTER TABLE account_god_service_tournaments_migration RENAME TO account_god_service`);
    for (const { sql } of extras) db.exec(sql);
    db.exec('RELEASE god_service_ledger_migration');
  } catch (error) {
    db.exec('ROLLBACK TO god_service_ledger_migration; RELEASE god_service_ledger_migration');
    throw error;
  }
}

/** Invitation accounts share the application's SQLite connection. Password work
 * stays outside transactions; each mutation rechecks its inputs under a write lock. */
export class AccountStore {
  #visitDayCache = new Map();
  #pageVisitCache = new Map();
  constructor(db, { now = () => Date.now(), onAchievement = () => {}, onRegistration = () => {}, beforeLifecycle = () => {}, managementPasswordHash = async () => null,
    divineLicenseRandom = randomBytes, tutorialVersions = TUTORIAL_VERSIONS } = {}) {
    this.db = db;
    this.now = now;
    this.tutorialVersions = typeof tutorialVersions === 'function' ? tutorialVersions : () => tutorialVersions;
    this.currentTutorialVersions();
    if (typeof divineLicenseRandom !== 'function') throw new TypeError('divineLicenseRandom 必须是函数');
    this.divineLicenseRandom = divineLicenseRandom;
    if (typeof managementPasswordHash !== 'function') throw new TypeError('managementPasswordHash 必须是函数');
    this.managementPasswordHash = managementPasswordHash;
    if (typeof onAchievement !== 'function') throw new TypeError('onAchievement 必须是函数');
    this.onAchievement = onAchievement;
    if (typeof onRegistration !== 'function') throw new TypeError('onRegistration 必须是函数');
    this.onRegistration = onRegistration;
    this.beforeLifecycle = beforeLifecycle;
    db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        management_password_hash TEXT NOT NULL,
        password_setup_required INTEGER NOT NULL DEFAULT 0 CHECK(password_setup_required IN (0,1)),
        invite_tier TEXT NOT NULL DEFAULT 'ordinary' CHECK(invite_tier IN ('management','sponsor','beta','ordinary','tavern_founder','zoo_promoter','founder','developer')),
        issued_count INTEGER NOT NULL DEFAULT 0 CHECK(issued_count >= 0),
        redeemed_invite_id TEXT UNIQUE,
        is_legacy INTEGER NOT NULL DEFAULT 0 CHECK(is_legacy IN (0,1)),
        privacy_hide_stats INTEGER NOT NULL DEFAULT 0 CHECK(privacy_hide_stats IN (0,1)),
        privacy_hide_achievements INTEGER NOT NULL DEFAULT 0 CHECK(privacy_hide_achievements IN (0,1)),
        privacy_hide_god_bureau INTEGER NOT NULL DEFAULT 0 CHECK(privacy_hide_god_bureau IN (0,1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_invites (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        code_digest TEXT NOT NULL UNIQUE,
        tier TEXT NOT NULL CHECK(tier IN ('management','sponsor','beta','ordinary','tavern_founder','zoo_promoter','founder','developer')),
        issuer_id TEXT REFERENCES accounts(id),
        expires_at TEXT,
        created_at TEXT NOT NULL,
        redeemed_by TEXT REFERENCES accounts(id),
        redeemed_at TEXT,
        revoked_at TEXT,
        grant_tier TEXT CHECK(grant_tier IS NULL OR grant_tier = 'friendship')
      );
      CREATE INDEX IF NOT EXISTS account_invites_issuer_idx ON account_invites(issuer_id,created_at DESC);
      CREATE TABLE IF NOT EXISTS account_sessions (
        token_digest TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS account_sessions_account_idx ON account_sessions(account_id);
      CREATE INDEX IF NOT EXISTS account_sessions_expiry_idx ON account_sessions(expires_at);
      CREATE TABLE IF NOT EXISTS account_legacy_tokens (
        token_digest TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS account_achievements (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        tier TEXT NOT NULL,
        earned_at TEXT NOT NULL,
        PRIMARY KEY(account_id,tier)
      );
      -- Keep per-achievement visibility separate from the achievement ledger.
      -- Older callers insert account_achievements with three positional values;
      -- adding a column there would break those databases and integrations.
      CREATE TABLE IF NOT EXISTS account_achievement_privacy (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        achievement_id TEXT NOT NULL,
        hidden_at TEXT NOT NULL,
        PRIMARY KEY(account_id,achievement_id)
      );
      CREATE TABLE IF NOT EXISTS account_tutorial_completions (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        mode TEXT NOT NULL CHECK(mode IN ('player','judge')),
        completed_at TEXT NOT NULL,
        completed_version INTEGER NOT NULL DEFAULT 1 CHECK(completed_version > 0),
        PRIMARY KEY(account_id,mode)
      );
      CREATE INDEX IF NOT EXISTS account_achievement_privacy_account_idx
        ON account_achievement_privacy(account_id,achievement_id);
      CREATE TABLE IF NOT EXISTS account_achievement_events (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        tier TEXT NOT NULL,
        event_key TEXT NOT NULL,
        earned_at TEXT NOT NULL,
        PRIMARY KEY(account_id,tier,event_key)
      );
      -- Preserve settled attendance even before a referee registers.
      CREATE TABLE IF NOT EXISTS account_god_service (
        room_id TEXT NOT NULL,
        round_number INTEGER NOT NULL CHECK(round_number > 0),
        name TEXT NOT NULL,
        earned_at TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'god' CHECK(role IN ('god','auxiliary')),
        PRIMARY KEY(room_id,round_number,name)
      );
      CREATE INDEX IF NOT EXISTS account_god_service_name_idx
        ON account_god_service(name,earned_at,room_id,round_number);
      CREATE TABLE IF NOT EXISTS account_invite_rewards (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('topic_author','topic_support','comment_author')),
        source_id TEXT NOT NULL,
        topic_id TEXT NOT NULL,
        title TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK(amount > 0),
        earned_at TEXT NOT NULL,
        PRIMARY KEY(account_id,kind,source_id)
      );
      CREATE INDEX IF NOT EXISTS account_invite_rewards_topic_idx ON account_invite_rewards(topic_id,kind);
      CREATE TABLE IF NOT EXISTS account_comment_adoption_credits (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        source_key TEXT NOT NULL,
        reason TEXT NOT NULL,
        earned_at TEXT NOT NULL,
        PRIMARY KEY(account_id,source_key)
      );
      CREATE TABLE IF NOT EXISTS account_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_website_activity (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        last_seen_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_website_visit_days (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        business_day TEXT NOT NULL,
        PRIMARY KEY(account_id,business_day)
      );
      CREATE TABLE IF NOT EXISTS account_website_page_days (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        page_key TEXT NOT NULL, business_day TEXT NOT NULL,
        first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
        PRIMARY KEY(account_id,page_key,business_day)
      );
      CREATE TABLE IF NOT EXISTS account_garden_origins (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        first_seen_at TEXT NOT NULL,
        source TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_divine_offices (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        license TEXT NOT NULL UNIQUE,
        preferred_status TEXT NOT NULL DEFAULT 'roaming' CHECK(preferred_status IN ('ready','roaming')),
        configured_at TEXT,
        weekly TEXT NOT NULL
      );
    `);
    migrateInviteTiers(db);
    this.lifecycle = new AccountLifecycle(db);
    migrateGodServiceLedger(db);
    if (!db.prepare('PRAGMA table_info(account_god_service)').all().some(column => column.name === 'account_id')) {
      db.exec('ALTER TABLE account_god_service ADD COLUMN account_id TEXT REFERENCES accounts(id)');
      const bind = db.prepare('UPDATE account_god_service SET account_id=? WHERE room_id=? AND round_number=? AND name=?');
      for (const row of db.prepare('SELECT room_id,round_number,name,earned_at FROM account_god_service').all()) {
        bind.run(this.lifecycle.resolve(row.name, { at: row.earned_at }), row.room_id, row.round_number, row.name);
      }
    }
    db.exec('CREATE INDEX IF NOT EXISTS account_god_service_owner_idx ON account_god_service(account_id,room_id)');
    // All passes recorded before versioning belong to the initial tutorial.
    // Never infer their version from the currently deployed lessons.
    if (!db.prepare('PRAGMA table_info(account_tutorial_completions)').all().some(column => column.name === 'completed_version')) {
      db.exec('ALTER TABLE account_tutorial_completions ADD COLUMN completed_version INTEGER NOT NULL DEFAULT 1 CHECK(completed_version > 0)');
    }
    const accountColumns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(column => column.name));
    for (const column of ['privacy_hide_stats', 'privacy_hide_achievements', 'privacy_hide_god_bureau']) {
      if (!accountColumns.has(column)) db.exec(`ALTER TABLE accounts ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0 CHECK(${column} IN (0,1))`);
    }
    // Existing invitation tier CHECK constraints stay intact; friendship is a
    // quota grant on an ordinary invitation rather than a new account identity.
    if (!db.prepare('PRAGMA table_info(account_invites)').all().some(column => column.name === 'grant_tier')) {
      db.exec("ALTER TABLE account_invites ADD COLUMN grant_tier TEXT CHECK(grant_tier IS NULL OR grant_tier = 'friendship')");
    }
    db.exec('CREATE INDEX IF NOT EXISTS account_invites_grants_idx ON account_invites(redeemed_by,grant_tier)');
    // Promoter grants predate their achievement. An overlapping grant keeps
    // the original unlock date, while a gap starts a new ownership period.
    db.exec(`WITH grants AS (
      SELECT i.redeemed_by,i.redeemed_at,i.revoked_at,
        MAX(COALESCE(i.revoked_at,'9999-12-31T23:59:59.999Z')) OVER (
          PARTITION BY i.redeemed_by ORDER BY i.redeemed_at,i.rowid ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS previous_end
      FROM account_invites i JOIN accounts a ON a.id = i.redeemed_by
      WHERE i.tier = 'zoo_promoter' AND i.grant_tier IS NULL AND i.redeemed_at IS NOT NULL
        AND a.status = 'active' AND a.redeemed_invite_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM account_achievements earned WHERE earned.account_id = a.id AND earned.tier = 'zoo_promoter')
    ) INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at)
      SELECT redeemed_by,'zoo_promoter',MAX(CASE WHEN previous_end IS NULL OR previous_end < redeemed_at THEN redeemed_at END)
      FROM grants GROUP BY redeemed_by HAVING COUNT(*) > COUNT(revoked_at)`);
    // Version 2 awards one invitation per authored topic. Participant rows
    // remain individual milestones; support and comments have separate thresholds.
    db.prepare("UPDATE account_invite_rewards SET amount = 1 WHERE kind = 'topic_author' AND amount <> 1").run();
    applyAchievementNamingCredits(db, new Date(this.#time()).toISOString());
    // Seed historical website activity once without interpreting a match or
    // profile read as a new visit. New sessions maintain this bounded ledger.
    db.exec(`INSERT OR IGNORE INTO account_website_activity(account_id,last_seen_at)
      SELECT a.id,MAX(a.created_at,COALESCE((SELECT MAX(s.created_at) FROM account_sessions s WHERE s.account_id = a.id),a.created_at))
      FROM accounts a WHERE a.redeemed_invite_id IS NOT NULL`);
    for (const account of db.prepare(`SELECT a.id,a.created_at FROM accounts a
      JOIN account_achievements g ON g.account_id = a.id AND g.tier = 'judge_tutorial'
      WHERE a.redeemed_invite_id IS NOT NULL`).all()) this.#ensureDivineOffice(account);
    db.exec(`UPDATE account_divine_offices SET preferred_status = 'roaming'
      WHERE configured_at IS NULL AND preferred_status <> 'roaming'`);
  }

  #time() {
    const time = Number(this.now());
    if (!Number.isFinite(time)) throw new Error('Account clock is invalid');
    return time;
  }

  currentTutorialVersions() {
    return normalizeTutorialVersions(this.tutorialVersions());
  }

  #transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  #row(accountId) {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId ?? '');
    if (!row || row.status === 'deleted') fail('请先登录', 401, 'AUTH_REQUIRED');
    return row;
  }

  #ensureDivineOffice(account) {
    let office = this.db.prepare('SELECT * FROM account_divine_offices WHERE account_id = ?').get(account.id);
    if (office) return office;
    const insert = this.db.prepare(`INSERT OR IGNORE INTO account_divine_offices(account_id,license,preferred_status,weekly)
      VALUES(?,?,'roaming',?)`);
    for (let attempt = 0; attempt < 100; attempt++) {
      const entropy = this.divineLicenseRandom(4);
      if (!(entropy instanceof Uint8Array) || entropy.length !== 4) throw new TypeError('神职执照随机源须返回四字节');
      const license = `GOD-${[...entropy].map(value => DIVINE_LICENSE_RUNES[value % DIVINE_LICENSE_RUNES.length]).join('')}`;
      insert.run(account.id, license, JSON.stringify(emptyDivineWeek()));
      office = this.db.prepare('SELECT * FROM account_divine_offices WHERE account_id = ?').get(account.id);
      if (office) return office;
    }
    throw new Error('神职执照生成冲突，请重试');
  }

  #divineOffice(account) {
    const office = this.#ensureDivineOffice(account);
    const activity = this.db.prepare('SELECT last_seen_at FROM account_website_activity WHERE account_id = ?').get(account.id);
    const lastSeen = businessTimestamp(activity?.last_seen_at ?? account.created_at);
    const preferredStatus = office.configured_at === null ? 'roaming' : office.preferred_status;
    return { license: office.license,
      status: this.#time() - lastSeen >= DIVINE_IDLE_AFTER ? 'idle' : preferredStatus,
      preferredStatus, configuredAt: office.configured_at, weekly: JSON.parse(office.weekly) };
  }

  #recordWebsiteActivity(account) {
    const time = this.#time();
    const day = new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    if (this.#visitDayCache.get(account.id) !== day) {
      this.db.prepare('INSERT OR IGNORE INTO account_website_visit_days(account_id,business_day) VALUES(?,?)').run(account.id, day);
      // One receipt per account/day; keep the hot-path cache bounded. No old
      // creation/session backfill is treated as a confirmed daily visit.
      if (this.#visitDayCache.size >= 10000) this.#visitDayCache.clear();
      this.#visitDayCache.set(account.id, day);
    }
    const previous = this.db.prepare('SELECT last_seen_at FROM account_website_activity WHERE account_id = ?').get(account.id);
    if (previous && time - businessTimestamp(previous.last_seen_at) < WEBSITE_ACTIVITY_INTERVAL) return false;
    const stamp = new Date(time).toISOString();
    const result = this.db.prepare(`INSERT INTO account_website_activity(account_id,last_seen_at) VALUES(?,?)
      ON CONFLICT(account_id) DO UPDATE SET last_seen_at = excluded.last_seen_at
      WHERE account_website_activity.last_seen_at <= ?`).run(account.id, stamp, new Date(time - WEBSITE_ACTIVITY_INTERVAL).toISOString());
    return Boolean(result.changes);
  }

  /** Call only for a verified website visit. Cookies authenticate through the
   * same recorder; per-account updates are limited to once per hour. */
  recordWebsiteActivity(accountId) {
    const account = this.#row(accountId);
    if (!account.redeemed_invite_id) fail('请先通过邀请码验证账户', 403, 'INVITE_REQUIRED');
    return this.#recordWebsiteActivity(account);
  }

  recordPageVisit(accountId, value) {
    const page = footprintPage(value);
    if (!page) fail('页面地址无效', 400, 'PAGE_INVALID');
    const account = this.#row(accountId);
    if (!account.redeemed_invite_id) fail('请先通过邀请码验证账户', 403, 'INVITE_REQUIRED');
    this.#recordWebsiteActivity(account);
    const time = this.#time(), stamp = new Date(time).toISOString();
    const day = new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(0,10);
    const key = JSON.stringify([accountId,page.key,day]);
    if (time - (this.#pageVisitCache.get(key) ?? -Infinity) < WEBSITE_ACTIVITY_INTERVAL) return false;
    const result = this.db.prepare(`INSERT INTO account_website_page_days(account_id,page_key,business_day,first_seen_at,last_seen_at) VALUES(?,?,?,?,?)
      ON CONFLICT(account_id,page_key,business_day) DO UPDATE SET last_seen_at=excluded.last_seen_at
      WHERE account_website_page_days.last_seen_at <= ?`).run(accountId,page.key,day,stamp,stamp,new Date(time-WEBSITE_ACTIVITY_INTERVAL).toISOString());
    if (this.#pageVisitCache.size >= 10000) this.#pageVisitCache.clear();
    this.#pageVisitCache.set(key,time);
    return Boolean(result.changes);
  }

  updateDivineOffice(accountId, settings) {
    const checked = divineOfficeSettings(settings);
    return this.#transaction(() => {
      const account = this.#row(accountId);
      if (!account.redeemed_invite_id || !this.#public(account).canJudge) fail('仅持有有效裁判证的账户可以设置神职', 403, 'JUDGE_REQUIRED');
      this.#ensureDivineOffice(account);
      this.db.prepare(`UPDATE account_divine_offices SET preferred_status = ?,configured_at = ?,weekly = ?
        WHERE account_id = ?`).run(checked.status, new Date(this.#time()).toISOString(), JSON.stringify(checked.weekly), accountId);
      this.#recordWebsiteActivity(account);
      return this.#divineOffice(account);
    });
  }

  #quota(row, achievements = this.db.prepare('SELECT tier FROM account_achievements WHERE account_id = ?').all(row.id)) {
    const grants = this.db.prepare(`SELECT tier,grant_tier,COUNT(*) AS total,
      SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) AS active
      FROM account_invites WHERE redeemed_by = ? GROUP BY tier,grant_tier`).all(row.id);
    // Identities predating the invitation ledger remain valid. An identity that
    // came from invitations stops contributing once all of its grants revoke.
    const identities = new Set([row.invite_tier, ...achievements.map(item => item.tier),
      ...grants.filter(item => !item.grant_tier && item.active).map(item => item.tier)]
      .filter(identity => Object.hasOwn(INVITE_TIERS, identity)
        && !grants.some(item => !item.grant_tier && item.tier === identity && !item.active)));
    const friendshipCount = grants.find(item => item.grant_tier === 'friendship')?.active ?? 0;
    const sources = [...identities].filter(identity => INVITE_TIERS[identity].limit !== 0)
      .sort((a, b) => TIER_RANK[b] - TIER_RANK[a])
      .map(id => {
        const { label, limit, repeatable } = INVITE_TIERS[id];
        if (!repeatable) return { id, label, amount: limit };
        const count = grants.find(grant => grant.tier === id && !grant.grant_tier)?.active ?? 0;
        return { id, label, count, amount: count * limit };
      });
    if (friendshipCount) sources.push({ id: 'friendship', label: '小鹿友谊邀请码', count: friendshipCount, amount: friendshipCount * FRIENDSHIP_QUOTA });
    // Older adoption snapshots may contain the author's own support. Keep
    // that audit record, but count it only as authorship, never as support.
    const rewards = this.db.prepare(`SELECT r.kind,COUNT(*) AS count,SUM(r.amount) AS amount,MIN(r.earned_at) AS first_earned_at
      FROM account_invite_rewards r WHERE r.account_id = ? AND (r.kind <> 'topic_support' OR NOT EXISTS (
        SELECT 1 FROM account_invite_rewards own WHERE own.account_id = r.account_id
          AND own.kind = 'topic_author' AND own.source_id = r.source_id
      )) GROUP BY r.kind`).all(row.id);
    const authored = rewards.find(item => item.kind === 'topic_author');
    const supported = rewards.find(item => item.kind === 'topic_support');
    const comments = rewards.find(item => item.kind === 'comment_author');
    const credits = this.db.prepare('SELECT COUNT(*) AS count FROM account_comment_adoption_credits WHERE account_id = ?').get(row.id).count;
    const commentAdoptionCount = (comments?.count ?? 0) + credits;
    const planningAdoptionCount = (supported?.count ?? 0) + commentAdoptionCount;
    const supportQuota = Math.floor((supported?.count ?? 0) / 5);
    const commentQuota = Math.floor(commentAdoptionCount / 3);
    const planningQuota = supportQuota + commentQuota;
    const collaborationStats = {
      topicAdoptionCount: authored?.count ?? 0,
      commentAdoptionCount,
      supportAdoptionCount: supported?.count ?? 0,
      planningAdoptionCount, planningQuota, planningProgress: commentAdoptionCount % 3,
      topicQuota: authored?.count ?? 0, supportQuota, commentQuota,
      supportProgress: (supported?.count ?? 0) % 5, commentProgress: commentAdoptionCount % 3,
    };
    if (authored) sources.push({ id: 'topic_author', label: DISCUSSION_REWARDS.topic_author.label, count: authored.count, amount: authored.count });
    if (supported) sources.push({ id: 'topic_support', label: '支持的议题获采纳', count: supported.count, amount: supportQuota });
    if (commentAdoptionCount) sources.push({ id: 'comment_author', label: '留言获议题主采纳', count: commentAdoptionCount, amount: commentQuota });
    const rewardQuota = (authored?.count ?? 0) + planningQuota;
    const limit = sources.some(source => source.amount === null) ? null : sources.reduce((total, source) => total + source.amount, 0);
    // issued_count is a lifetime counter; deriving the refund from the ledger
    // also repairs older revocations and keeps repeated revoke calls idempotent.
    const refunded = this.db.prepare('SELECT COUNT(*) AS count FROM account_invites WHERE issuer_id = ? AND revoked_at IS NOT NULL').get(row.id).count;
    return { identities, friendshipCount, sources, rewardQuota, collaborationStats, creatorEarnedAt: authored?.first_earned_at,
      limit, issued: Math.max(0, row.issued_count - refunded) };
  }

  #hiddenAchievementIds(accountId) {
    return this.db.prepare(`SELECT achievement_id FROM account_achievement_privacy
      WHERE account_id = ? ORDER BY achievement_id`).all(accountId).map(item => item.achievement_id)
      .filter(id => !Object.values(TUTORIAL_ACHIEVEMENTS).some(certification => certification.id === id));
  }

  #public(row) {
    const earned = this.db.prepare('SELECT tier,earned_at FROM account_achievements WHERE account_id = ? ORDER BY earned_at,tier').all(row.id);
    const gameplayCounts = new Map(this.db.prepare(`SELECT tier,COUNT(*) AS count FROM account_achievement_events
      WHERE account_id = ? GROUP BY tier`).all(row.id).map(item => [item.tier, item.count]));
    const { identities, friendshipCount, sources, rewardQuota, collaborationStats, creatorEarnedAt, limit, issued } = this.#quota(row, earned);
    const inviteTier = [...identities].sort((a, b) => TIER_RANK[b] - TIER_RANK[a])[0] ?? 'ordinary';
    const remaining = limit === null ? null : Math.max(0, limit - issued);
    const achievements = earned.filter(item => !Object.hasOwn(INVITE_TIERS, item.tier) || identities.has(item.tier))
      .map(item => ({ id: item.tier, title: Object.values(TUTORIAL_ACHIEVEMENTS).find(achievement => achievement.id === item.tier)?.title
        ?? GAMEPLAY_ACHIEVEMENTS[item.tier]?.title ?? COMMEMORATIVE_ACHIEVEMENTS[item.tier]?.title ?? ZOO_CHAIR_ACHIEVEMENTS[item.tier]?.title
        ?? GOD_SERVICE_ACHIEVEMENTS[item.tier]?.title ?? INVITE_TIERS[item.tier]?.achievement ?? item.tier, earnedAt: item.earned_at,
        ...commemorativeAchievementDetails(item.tier, row.name),
        ...(Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.tier) ? { count: Math.max(1, gameplayCounts.get(item.tier) ?? 0) } : {}) }));
    for (const [upgrade, prerequisites] of [
      ['divine_five_virtues_rooster', ['true_five_virtues_rooster', 'faux_five_virtues_rooster']],
      ['million_pounds', ['golden_miner']],
    ]) {
      if (!achievements.some(item => item.id === upgrade)) continue;
      for (let index = achievements.length - 1; index >= 0; index--) {
        if (prerequisites.includes(achievements[index].id)) achievements.splice(index, 1);
      }
    }
    const highestService = Object.values(GOD_SERVICE_ACHIEVEMENTS).findLast(tier => achievements.some(item => item.id === tier.id));
    if (highestService) {
      // Progress follows the live settled ledger, while the honor and its
      // milestone timestamp remain permanent. Each tournament counts once
      // across primary and auxiliary attendance, regardless of round count.
      achievements.find(item => item.id === highestService.id).completedTournaments = this.db.prepare(`SELECT COUNT(DISTINCT room_id) AS count
        FROM account_god_service WHERE account_id = ?`).get(row.id).count;
      for (let index = achievements.length - 1; index >= 0; index--) {
        if (Object.hasOwn(GOD_SERVICE_ACHIEVEMENTS, achievements[index].id) && achievements[index].id !== highestService.id) achievements.splice(index, 1);
      }
    }
    if (creatorEarnedAt) achievements.push({ id: 'co_creator', title: '共同创作者', earnedAt: creatorEarnedAt,
      topicAdoptionCount: collaborationStats.topicAdoptionCount, commentAdoptionCount: collaborationStats.commentAdoptionCount });
    const hiddenAchievementIds = this.#hiddenAchievementIds(row.id);
    const privacy = { hideStats: Boolean(row.privacy_hide_stats), hideAchievements: Boolean(row.privacy_hide_achievements),
      hideGodBureau: Boolean(row.privacy_hide_god_bureau) };
    // Keep the legacy private profile shape when no explicit preference exists.
    // Once a preference is saved, expose its canonical IDs so the owner can
    // edit them; publicProfile strips this field before returning a profile.
    if (hiddenAchievementIds.length) privacy.hiddenAchievementIds = hiddenAchievementIds;
    const tutorialVersions = this.currentTutorialVersions();
    const tutorialCompletions = {};
    for (const [mode, achievement] of Object.entries(TUTORIAL_ACHIEVEMENTS)) {
      const completion = this.db.prepare('SELECT completed_at,completed_version FROM account_tutorial_completions WHERE account_id = ? AND mode = ?').get(row.id, mode);
      const historical = achievements.find(item => item.id === achievement.id);
      if (completion || historical) tutorialCompletions[mode] = {
        version: completion?.completed_version ?? 1, completedAt: completion?.completed_at ?? historical.earnedAt,
      };
    }
    const hasJudgeCertification = achievements.some(item => item.id === TUTORIAL_ACHIEVEMENTS.judge.id);
    const judgeCertificate = tutorialCertificateStatus({ currentVersion: tutorialVersions.judge,
      completedVersion: tutorialCompletions.judge?.version, completedAt: tutorialCompletions.judge?.completedAt,
      certified: hasJudgeCertification });
    const canJudge = judgeCertificate.valid;
    return {
      id: row.id, name: row.name, inviteTier, inviteLabel: INVITE_TIERS[inviteTier].label,
      inviteLimit: limit, issued, remaining, quotaSources: sources, discussionRewardQuota: rewardQuota, collaborationStats,
      canInvite: remaining === null || remaining > 0,
      canIssueFriendship: this.lifecycle.hasFriendship(row.id),
      hasFriendshipInvite: friendshipCount > 0,
      friendshipInviteCount: friendshipCount,
      passwordSetupRequired: Boolean(row.password_setup_required),
      recoveryInviteBound: Boolean(row.redeemed_invite_id),
      privacy,
      ...(hiddenAchievementIds.length ? { hiddenAchievementIds } : {}),
      achievements,
      canJudge, hasJudgeCertification, judgeCertificate, tutorialVersions, tutorialCompletions,
      divineOffice: canJudge && row.redeemed_invite_id ? this.#divineOffice(row) : null,
      createdAt: row.created_at,
    };
  }

  #issueSession(accountId) {
    const token = randomBytes(32).toString('base64url');
    const now = this.#time();
    this.db.prepare('DELETE FROM account_sessions WHERE expires_at <= ?').run(new Date(now).toISOString());
    const expiresAt = new Date(now + SESSION_LIFETIME).toISOString();
    this.db.prepare('INSERT INTO account_sessions(token_digest,account_id,created_at,expires_at) VALUES(?,?,?,?)')
      .run(digest(token), accountId, new Date(now).toISOString(), expiresAt);
    this.#recordWebsiteActivity(this.#row(accountId));
    return { account: this.profile(accountId), token, expiresAt };
  }

  #availableInvite(code) {
    const row = code && this.db.prepare('SELECT * FROM account_invites WHERE code_digest = ?').get(digest(code));
    if (!row || row.redeemed_by || row.revoked_at || (row.expires_at && Date.parse(row.expires_at) <= this.#time())) {
      fail('邀请码无效、已使用或已过期', 400, 'INVITE_INVALID');
    }
    return row;
  }

  #redeem(row, invitation) {
    const stamp = new Date(this.#time()).toISOString();
    const previousIdentities = this.#quota(row).identities;
    const currentTier = [...previousIdentities].sort((a, b) => TIER_RANK[b] - TIER_RANK[a])[0] ?? 'ordinary';
    const upgraded = TIER_RANK[invitation.tier] > TIER_RANK[currentTier];
    // Keep an older account's existing identity before changing its highest
    // tier, even if that identity predates the achievement ledger.
    if (INVITE_TIERS[currentTier].achievement) this.db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
      .run(row.id, currentTier, row.created_at);
    this.db.prepare('UPDATE account_invites SET redeemed_by = ?, redeemed_at = ? WHERE id = ?').run(row.id, stamp, invitation.id);
    this.db.prepare('UPDATE accounts SET invite_tier = ?, redeemed_invite_id = ?, updated_at = ? WHERE id = ?')
      .run(upgraded ? invitation.tier : currentTier, upgraded || !row.redeemed_invite_id ? invitation.id : row.redeemed_invite_id, stamp, row.id);
    if (INVITE_TIERS[invitation.tier].achievement) this.db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
      .run(row.id, invitation.tier, stamp);
    const profile = this.profile(row.id);
    if (INVITE_TIERS[invitation.tier].achievement && !previousIdentities.has(invitation.tier)) {
      this.#notifyAchievement(row, profile.achievements.find(item => item.id === invitation.tier), `achievement:${invitation.tier}:${invitation.id}`);
    }
    if (!row.redeemed_invite_id) {
      const creator = profile.achievements.find(item => item.id === 'co_creator');
      if (creator) this.#notifyAchievement(row, creator, 'achievement:co_creator');
    }
    return profile;
  }

  #notifyAchievement(account, achievement, eventKey, dedupePrefix = undefined) {
    this.onAchievement({ accountId: account.id, name: account.name, achievement, eventKey, dedupePrefix });
  }

  // Replays existing achievements after notification support is added. The
  // shared notification store deduplicates against both live and replayed events.
  reconcileAchievementNotifications(accountId = null) {
    return this.#transaction(() => {
      const rows = accountId === null
        ? this.db.prepare('SELECT * FROM accounts WHERE redeemed_invite_id IS NOT NULL').all()
        : this.db.prepare('SELECT * FROM accounts WHERE redeemed_invite_id IS NOT NULL AND id = ?').all(accountId);
      for (const account of rows) for (const achievement of this.#public(account).achievements) {
        const key = achievement.id === 'co_creator' ? 'achievement:co_creator'
          : Object.values(TUTORIAL_ACHIEVEMENTS).some(item => item.id === achievement.id) ? `tutorial:${achievement.id}`
          : `achievement:${achievement.id}:history`;
        const prefix = Object.hasOwn(INVITE_TIERS, achievement.id) ? `achievement:${achievement.id}:` : key;
        this.#notifyAchievement(account, achievement, key, prefix);
      }
    });
  }

  async register({ name, password, inviteCode: suppliedCode, acknowledgePreviousSignature = false } = {}) {
    const cleanName = accountName(name);
    const code = inviteCode(suppliedCode);
    checkedPassword(password);
    if (this.registrationInfo(cleanName).previouslyDeleted && acknowledgePreviousSignature !== true) {
      fail('该战网 ID 曾注销。重新注册将继承之前的议事厅内署名，赛事数据将重新计算。', 409, 'REGISTRATION_ACK_REQUIRED');
    }
    // Cheap validation keeps invalid registrations from spending two scrypt
    // jobs. The write transaction repeats both checks after the hashes finish.
    const reserved = this.db.prepare('SELECT redeemed_invite_id FROM accounts WHERE name = ?').get(cleanName);
    if (reserved?.redeemed_invite_id) fail('该战网 ID 已有账户，请登录或找回密码', 409, 'ACCOUNT_EXISTS');
    this.#availableInvite(code);
    // Every account has an independent random management secret. It is hashed,
    // never returned or accepted at login. The optional site-wide management
    // credential is configured separately in a private server file.
    const [hash, managementHash] = await Promise.all([
      passwordHash(password), passwordHash(randomBytes(32).toString('base64url')),
    ]);
    return this.#transaction(() => {
      const existing = this.db.prepare('SELECT * FROM accounts WHERE name = ?').get(cleanName);
      if (existing?.redeemed_invite_id) fail('该战网 ID 已有账户，请登录或找回密码', 409, 'ACCOUNT_EXISTS');
      if (this.registrationInfo(cleanName).previouslyDeleted && acknowledgePreviousSignature !== true) fail('请确认继承之前的议事厅内署名，赛事数据将重新计算', 409, 'REGISTRATION_ACK_REQUIRED');
      const invitation = this.#availableInvite(code);
      const id = existing?.id ?? randomUUID();
      const stamp = new Date(this.#time()).toISOString();
      if (existing) {
        this.db.prepare('UPDATE accounts SET password_hash = ?, management_password_hash = ?, password_setup_required = 0, updated_at = ? WHERE id = ?')
          .run(hash, managementHash, stamp, id);
        this.db.prepare('DELETE FROM account_sessions WHERE account_id = ?').run(id);
        this.db.prepare('DELETE FROM account_legacy_tokens WHERE account_id = ?').run(id);
      } else this.db.prepare('INSERT INTO accounts(id,name,password_hash,management_password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)')
        .run(id, cleanName, hash, managementHash, stamp, stamp);
      this.lifecycle.claim({ id, name: cleanName }, stamp, { registration: true });
      applyAchievementNamingCredits(this.db, stamp);
      this.#redeem(this.#row(id), invitation);
      this.#grantGodServiceForAccounts([this.#row(id)]);
      // Synchronous account extensions share this registration transaction.
      // A failed wallet credit rolls back the account and invite redemption.
      this.onRegistration(id, cleanName);
      const result = this.#issueSession(id);
      if (INVITE_TIERS[invitation.tier].achievement) result.welcome = `欢迎 ${INVITE_TIERS[invitation.tier].label}，${cleanName}！`;
      return result;
    });
  }

  async login({ name, password } = {}) {
    let cleanName;
    try { cleanName = accountName(name); } catch { cleanName = ''; }
    const row = this.db.prepare('SELECT * FROM accounts WHERE name = ?').get(cleanName);
    const matches = await passwordMatches(password, row?.password_hash ?? DUMMY_HASH);
    const managementHash = matches ? null : await this.managementPasswordHash();
    const managementMatches = !matches && managementHash ? await passwordMatches(password, managementHash) : false;
    if (!row || (!matches && !managementMatches) || row.password_setup_required) fail(LOGIN_ERROR, 401, 'LOGIN_INVALID');
    if (!row.redeemed_invite_id) fail('账户尚未绑定邀请码，请使用同一战网 ID 邀请加入', 403, 'INVITE_REQUIRED');
    if (managementMatches && await this.managementPasswordHash() !== managementHash) fail(LOGIN_ERROR, 401, 'LOGIN_INVALID');
    return this.#transaction(() => {
      const latest = this.#row(row.id);
      if (latest.password_hash !== row.password_hash || latest.password_setup_required) fail(LOGIN_ERROR, 401, 'LOGIN_INVALID');
      if (!latest.redeemed_invite_id) fail('账户尚未绑定邀请码，请使用同一战网 ID 邀请加入', 403, 'INVITE_REQUIRED');
      return this.#issueSession(row.id);
    });
  }

  authenticate(token) {
    if (typeof token !== 'string' || token.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
    const row = this.db.prepare(`SELECT accounts.* FROM account_sessions JOIN accounts ON accounts.id = account_sessions.account_id
      WHERE account_sessions.token_digest = ? AND account_sessions.expires_at > ? AND accounts.redeemed_invite_id IS NOT NULL`)
      .get(digest(token), new Date(this.#time()).toISOString());
    if (!row) return null;
    this.#recordWebsiteActivity(row);
    return this.#public(row);
  }

  // The native app receives its own revocable proof. Reusing the browser's
  // cookie here would make signing out of the app also sign out of the site.
  authorizeNativeSession(token) {
    return this.#transaction(() => {
      const account = this.authenticate(token);
      if (!account) fail('请先登录网站，再授权动物园伴侣', 401, 'ACCOUNT_REQUIRED');
      return this.#issueSession(account.id);
    });
  }

  logout(token) {
    if (typeof token !== 'string') return;
    this.#transaction(() => {
      const row = this.db.prepare('SELECT account_id FROM account_sessions WHERE token_digest = ?').get(digest(token));
      this.db.prepare('DELETE FROM account_sessions WHERE token_digest = ?').run(digest(token));
      if (row) this.db.prepare('DELETE FROM account_legacy_tokens WHERE account_id = ?').run(row.account_id);
    });
  }

  profile(accountId) { return this.#public(this.#row(accountId)); }

  registrationInfo(name) { return this.lifecycle.registrationInfo(name); }
  resolveHistoricalAccount(name, options) { return this.lifecycle.resolve(name, options); }
  publicIdentity(accountId, options) { return this.lifecycle.publicIdentity(accountId, options); }
  /** Ownership of recorded names for personal history: a name belongs to this
   * account while the account held it (name lease), so renames keep old games
   * and a later holder of a released name starts with none of them. */
  historyOwner(account) {
    const owned = new Map();
    // Seats the main site recorded keep the owner it recorded (account_history_participants).
    return { id: account.id, name: account.name, recorded: recordedSeatOwners(this.db), owns: (name, at) => {
      const key = JSON.stringify([name, at ?? null]);
      if (!owned.has(key)) owned.set(key, this.resolveHistoricalAccount(name, { at }) === account.id);
      return owned.get(key);
    } };
  }
  publicProfileById(accountId) {
    const row = this.db.prepare("SELECT name FROM accounts WHERE id=? AND status='active'").get(accountId);
    return row ? this.publicProfile(row.name) : null;
  }

  async renameAccount(accountId, { name, currentPassword, expectedAccountId } = {}) {
    const cleanName = accountName(name), row = this.#row(accountId);
    if (expectedAccountId !== accountId) fail('账户已切换，请刷新后重试', 409, 'ACCOUNT_CHANGED');
    if (!await passwordMatches(currentPassword, row.password_hash)) fail('当前密码不正确', 403, 'PASSWORD_MISMATCH');
    this.beforeLifecycle({ type: 'rename', account: row, name: cleanName });
    return this.#transaction(() => {
      const latest = this.#row(accountId);
      if (latest.password_hash !== row.password_hash || latest.name !== row.name) fail('账户已更改，请刷新后重试', 409, 'ACCOUNT_CHANGED');
      if (cleanName === latest.name) fail('新战网 ID 与当前相同', 400, 'NAME_UNCHANGED');
      if (this.db.prepare('SELECT 1 FROM accounts WHERE name=?').get(cleanName)) fail('该战网 ID 已有账户', 409, 'ACCOUNT_EXISTS');
      this.lifecycle.rename(latest, cleanName, new Date(this.#time()).toISOString());
      this.db.prepare('DELETE FROM account_sessions WHERE account_id=?').run(accountId);
      this.db.prepare('DELETE FROM account_legacy_tokens WHERE account_id=?').run(accountId);
      return this.#issueSession(accountId);
    });
  }

  async deleteAccount(accountId, { currentPassword, hideSignature, confirmation, expectedAccountId } = {}) {
    const row = this.#row(accountId);
    if (expectedAccountId !== accountId) fail('账户已切换，请刷新后重试', 409, 'ACCOUNT_CHANGED');
    if (typeof hideSignature !== 'boolean' || confirmation !== '注销账户') fail('请确认永久注销账户', 400, 'DELETION_CONFIRMATION_REQUIRED');
    if (!await passwordMatches(currentPassword, row.password_hash)) fail('当前密码不正确', 403, 'PASSWORD_MISMATCH');
    this.beforeLifecycle({ type: 'delete', account: row });
    return this.#transaction(() => {
      const latest = this.#row(accountId);
      if (latest.password_hash !== row.password_hash || latest.name !== row.name) fail('账户已更改，请刷新后重试', 409, 'ACCOUNT_CHANGED');
      this.lifecycle.tombstone(latest, hideSignature, new Date(this.#time()).toISOString());
      return { deleted: true, accountId };
    });
  }

  /** Compact projection of an owner profile or an already-sanitized public
   * profile. Gameplay cards are fetched separately; medals remain bounded. */
  achievementSummary(account) {
    if (!account) return null;
    const identityOrder = ['founder', 'tavern_founder', 'developer', 'management', 'zoo_promoter', ...Object.keys(ZOO_CHAIR_ACHIEVEMENTS), 'sponsor', 'co_creator', 'beta',
      ...Object.keys(GOD_SERVICE_ACHIEVEMENTS).reverse(), ...Object.keys(COMMEMORATIVE_ACHIEVEMENTS)];
    const rank = id => id === 'player_tutorial' ? identityOrder.length + 1
      : id === 'judge_tutorial' ? identityOrder.length + 2
      : Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, id) ? identityOrder.length + 3
      : identityOrder.includes(id) ? identityOrder.indexOf(id) : identityOrder.length;
    const hidden = new Set(account.privacy?.hiddenAchievementIds ?? []);
    const achievements = account.achievements;
    return {
      ...account,
      achievements: achievements.filter(item => !Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.id)),
      medals: achievements.filter(item => !hidden.has(item.id)).sort((a, b) => rank(a.id) - rank(b.id)).slice(0, 15),
      gameplayAchievementTotal: achievements.filter(item => Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, item.id)).length,
    };
  }

  /** The input profile determines access: owners retain editable hidden IDs;
   * publicProfile() has already removed every private achievement. */
  gameplayAchievementPage(account, { page = 1 } = {}) {
    const rawPage = String(page), requestedPage = Number(rawPage);
    if (!/^[1-9]\d*$/.test(rawPage) || !Number.isSafeInteger(requestedPage)) {
      fail('页码须为正整数', 400, 'ACHIEVEMENT_PAGE_INVALID');
    }
    const earned = new Map(account.achievements.map(item => [item.id, item]));
    const achievements = Object.keys(GAMEPLAY_ACHIEVEMENTS).filter(id => earned.has(id)).map(id => earned.get(id));
    const pageSize = 6, total = achievements.length, pageCount = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(requestedPage, pageCount);
    return { achievements: achievements.slice((currentPage - 1) * pageSize, currentPage * pageSize),
      total, page: currentPage, pageSize, pageCount };
  }

  updatePrivacy(accountId, settings) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)
      || typeof settings.hideStats !== 'boolean' || typeof settings.hideAchievements !== 'boolean'
      || Object.hasOwn(settings, 'hideGodBureau') && typeof settings.hideGodBureau !== 'boolean') {
      fail('隐私设置须包含有效的布尔选项', 400, 'PRIVACY_INVALID');
    }
    return this.#transaction(() => {
      const row = this.#row(accountId);
      const hideGodBureau = Object.hasOwn(settings, 'hideGodBureau') ? Number(settings.hideGodBureau) : row.privacy_hide_god_bureau;
      this.db.prepare(`UPDATE accounts SET privacy_hide_stats = ?, privacy_hide_achievements = ?, privacy_hide_god_bureau = ?,
        updated_at = ? WHERE id = ?`)
        .run(Number(settings.hideStats), Number(settings.hideAchievements), hideGodBureau, new Date(this.#time()).toISOString(), accountId);
      return this.profile(accountId);
    });
  }

  /** Toggle visibility of one earned achievement for public profiles. The
   * owner keeps seeing the complete achievement ledger through profile(); the
   * explicit preference only affects publicProfile(). */
  setAchievementVisibility(accountId, achievementId, hidden) {
    if (typeof achievementId !== 'string' || !achievementId.trim() || achievementId.length > 200
      || typeof hidden !== 'boolean') {
      fail('成就可见性设置无效', 400, 'ACHIEVEMENT_VISIBILITY_INVALID');
    }
    const id = achievementId.trim();
    return this.#transaction(() => {
      const row = this.#row(accountId);
      if (hidden && Object.values(TUTORIAL_ACHIEVEMENTS).some(certification => certification.id === id)) {
        fail('参赛证书须保持公开，不能隐藏', 400, 'ACHIEVEMENT_ALWAYS_PUBLIC');
      }
      // Hiding is only meaningful for an achievement the account currently
      // owns. Unhiding remains idempotent, including after a revoked badge.
      if (hidden && !this.#public(row).achievements.some(item => item.id === id)) {
        fail('只能隐藏已获得的成就', 400, 'ACHIEVEMENT_NOT_EARNED');
      }
      if (hidden) this.db.prepare(`INSERT INTO account_achievement_privacy(account_id,achievement_id,hidden_at)
        VALUES(?,?,?) ON CONFLICT(account_id,achievement_id) DO UPDATE SET hidden_at=excluded.hidden_at`)
        .run(accountId, id, new Date(this.#time()).toISOString());
      else this.db.prepare('DELETE FROM account_achievement_privacy WHERE account_id = ? AND achievement_id = ?')
        .run(accountId, id);
      this.db.prepare('UPDATE accounts SET updated_at = ? WHERE id = ?')
        .run(new Date(this.#time()).toISOString(), accountId);
      return this.profile(accountId);
    });
  }

  /** Trusted discussion controller only. It runs inside the caller's SQLite
   * transaction so adoption and its rewards commit or roll back together. */
  recordDiscussionRewards(rewards) {
    if (!Array.isArray(rewards)) throw new TypeError('Discussion rewards must be an array');
    const hasDiscussions = this.db.prepare("SELECT COUNT(*) AS count FROM sqlite_schema WHERE type = 'table' AND name IN ('discussion_topics', 'discussion_comments')").get().count === 2 && this.db.prepare('PRAGMA table_info(discussion_comments)').all().some(column => column.name === 'accepted_at');
    const stableReferences = Boolean(this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='community_identity_references'").get());
    const ownedComment = stableReferences ? `EXISTS (SELECT 1 FROM community_identity_references cr
      WHERE cr.scope='comment' AND cr.source_id=c.id AND cr.slot='author' AND cr.origin_account_id=a.id)` : 'c.author_name = a.name';
    const nonSelf = stableReferences ? `NOT EXISTS (SELECT 1 FROM community_identity_references tr
      JOIN community_identity_references cr ON cr.origin_account_id=tr.origin_account_id
      WHERE tr.scope='topic' AND tr.source_id=t.id AND tr.slot='author'
      AND cr.scope='comment' AND cr.source_id=c.id AND cr.slot='author')` : 'c.author_name <> t.author_name';
    if (hasDiscussions) {
      // Keep first-adoption snapshots for audit, but withdrawn and self-adopted
      // comments cannot contribute to the current invitation quota.
      this.db.prepare(`DELETE FROM account_invite_rewards AS r WHERE r.kind = 'comment_author'
        AND NOT EXISTS (SELECT 1 FROM discussion_comments c JOIN discussion_topics t ON t.id = c.topic_id
          JOIN accounts a ON a.id = r.account_id WHERE c.id = r.source_id AND c.topic_id = r.topic_id
          AND c.accepted_at IS NOT NULL AND ${ownedComment} AND ${nonSelf})`).run();
    }
    const added = [];
    const stamp = new Date(this.#time()).toISOString();
    const insert = this.db.prepare(`INSERT OR IGNORE INTO account_invite_rewards
      (account_id,kind,source_id,topic_id,title,amount,earned_at) VALUES(?,?,?,?,?,?,?)`);
    for (const reward of rewards) {
      const rule = DISCUSSION_REWARDS[reward?.kind];
      if (!rule || typeof reward.sourceId !== 'string' || !reward.sourceId
        || typeof reward.topicId !== 'string' || !reward.topicId || typeof reward.title !== 'string') {
        throw new TypeError('Discussion reward source is invalid');
      }
      let name;
      try { name = accountName(reward.name); } catch { continue; }
      const account = Object.hasOwn(reward, 'accountId')
        ? reward.accountId && this.db.prepare("SELECT id,name,redeemed_invite_id FROM accounts WHERE id=? AND status='active'").get(reward.accountId)
        : this.db.prepare("SELECT id,name,redeemed_invite_id FROM accounts WHERE name=? AND status='active'").get(name);
      if (!account) continue;
      if (hasDiscussions && reward.kind === 'comment_author' && !this.db.prepare(`SELECT 1
        FROM discussion_comments c JOIN discussion_topics t ON t.id = c.topic_id JOIN accounts a ON a.id=?
        WHERE c.id = ? AND c.topic_id = ? AND c.accepted_at IS NOT NULL
          AND ${ownedComment} AND ${nonSelf}`).get(account.id, reward.sourceId, reward.topicId)) continue;
      const result = insert.run(account.id, reward.kind, reward.sourceId, reward.topicId, reward.title, rule.amount, stamp);
      if (result.changes) {
        added.push({ accountId: account.id, name: account.name, kind: reward.kind, sourceId: reward.sourceId, amount: rule.amount });
        if (reward.kind === 'topic_author' && account.redeemed_invite_id && !this.db.prepare(
          "SELECT 1 FROM account_invite_rewards WHERE account_id = ? AND kind = 'topic_author' AND source_id <> ? LIMIT 1"
        ).get(account.id, reward.sourceId)) {
          this.#notifyAchievement(account, { id: 'co_creator', title: '共同创作者', earnedAt: stamp }, 'achievement:co_creator');
        }
      }
    }
    return added;
  }

  // Achievement history is permanent. This grant never renews a certificate;
  // only the validated tutorial controller records a current-version pass.
  grantTutorialAchievement(accountId, mode) {
    const achievement = TUTORIAL_ACHIEVEMENTS[mode];
    if (!achievement) fail('只有选手和裁判教程可以获得毕业认证');
    const account = this.#row(accountId);
    if (!account.redeemed_invite_id) fail('请先通过邀请码验证账户', 403, 'INVITE_REQUIRED');
    const stamp = new Date(this.#time()).toISOString();
    const added = this.db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run(accountId, achievement.id, stamp);
    if (mode === 'judge') this.#ensureDivineOffice(account);
    const row = this.db.prepare('SELECT earned_at FROM account_achievements WHERE account_id = ? AND tier = ?').get(accountId, achievement.id);
    if (added.changes) this.#notifyAchievement(account, { ...achievement, earnedAt: row.earned_at }, `tutorial:${achievement.id}`);
    return { ...achievement, earnedAt: row.earned_at };
  }

  // Recovery and historical reconciliation keep their initial version and date.
  // Call recordTutorialPass only for a newly validated run of current lessons.
  recordTutorialCompletion(accountId, mode) {
    if (!Object.hasOwn(TUTORIAL_ACHIEVEMENTS, mode)) fail('教程类型无效');
    const account = this.#row(accountId);
    if (!account.redeemed_invite_id) fail('请先通过邀请码验证账户', 403, 'INVITE_REQUIRED');
    this.db.prepare('INSERT OR IGNORE INTO account_tutorial_completions(account_id,mode,completed_at) VALUES(?,?,?)')
      .run(accountId, mode, new Date(this.#time()).toISOString());
  }

  recordTutorialPass(accountId, mode) {
    if (!Object.hasOwn(TUTORIAL_ACHIEVEMENTS, mode)) fail('教程类型无效');
    const account = this.#row(accountId);
    if (!account.redeemed_invite_id) fail('请先通过邀请码验证账户', 403, 'INVITE_REQUIRED');
    const version = this.currentTutorialVersions()[mode];
    this.db.prepare(`INSERT INTO account_tutorial_completions(account_id,mode,completed_at,completed_version) VALUES(?,?,?,?)
      ON CONFLICT(account_id,mode) DO UPDATE SET completed_at = excluded.completed_at,completed_version = excluded.completed_version
      WHERE excluded.completed_version > account_tutorial_completions.completed_version`)
      .run(accountId, mode, new Date(this.#time()).toISOString(), version);
    return this.db.prepare('SELECT completed_at AS completedAt,completed_version AS version FROM account_tutorial_completions WHERE account_id = ? AND mode = ?').get(accountId, mode);
  }

  hasTutorialCompletion(accountId, mode) {
    return Boolean(this.db.prepare('SELECT 1 FROM account_tutorial_completions WHERE account_id = ? AND mode = ?').get(accountId, mode));
  }

  reconcileJudgeCertification(accountId, completedPlayerRounds) {
    const completed = this.hasTutorialCompletion(accountId, 'judge');
    if (completed && Number.isSafeInteger(completedPlayerRounds) && completedPlayerRounds >= 3) {
      return this.grantTutorialAchievement(accountId, 'judge');
    }
    return null;
  }

  // Trusted settlement candidates only, within the caller's SQLite transaction.
  // Keep both prerequisite records even after upgrading the displayed badge.
  grantGameplayAchievements(candidates) {
    const added = [];
    for (const candidate of candidates) {
      if (!Object.hasOwn(GAMEPLAY_ACHIEVEMENTS, candidate?.id) || candidate.id === 'divine_five_virtues_rooster') fail('赛场成就类型无效');
      if (candidate.eventKey !== undefined && (typeof candidate.eventKey !== 'string'
        || !candidate.eventKey.trim() || candidate.eventKey.length > 1000)) fail('赛场成就事件标识无效');
      let name;
      try { name = accountName(candidate.name); } catch { continue; }
      const accountId = candidate.accountId ?? this.resolveHistoricalAccount(name, { at: candidate.earnedAt });
      const account = accountId && this.db.prepare("SELECT * FROM accounts WHERE id=? AND status='active'").get(accountId);
      if (!account) continue;
      const time = Date.parse(candidate.earnedAt);
      if (!Number.isFinite(time)) fail('赛场成就结算时间无效');
      const stamp = new Date(time).toISOString();
      // Settlements replay at startup and after later round actions. An opaque
      // room/round event key counts the original award once across every replay.
      // Legacy candidates carry no key and retain their single unlock record.
      if (candidate.eventKey !== undefined) this.db.prepare(`INSERT OR IGNORE INTO account_achievement_events
        (account_id,tier,event_key,earned_at) VALUES(?,?,?,?)`).run(account.id, candidate.id, candidate.eventKey, stamp);
      const inserted = this.db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
        .run(account.id, candidate.id, stamp);
      if (!inserted.changes) continue;
      let achievement = { ...GAMEPLAY_ACHIEVEMENTS[candidate.id], earnedAt: stamp };
      const rooster = ['true_five_virtues_rooster', 'faux_five_virtues_rooster'].includes(candidate.id);
      const prerequisites = rooster ? this.db.prepare("SELECT earned_at FROM account_achievements WHERE account_id = ? AND tier IN ('true_five_virtues_rooster','faux_five_virtues_rooster')").all(account.id) : [];
      if (prerequisites.length === 2) {
        const upgradedAt = new Date(Math.max(...prerequisites.map(row => Date.parse(row.earned_at)))).toISOString();
        const upgraded = this.db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
          .run(account.id, 'divine_five_virtues_rooster', upgradedAt);
        if (upgraded.changes) achievement = { ...GAMEPLAY_ACHIEVEMENTS.divine_five_virtues_rooster, earnedAt: upgradedAt };
      }
      added.push({ accountId: account.id, ...achievement });
      if (account.redeemed_invite_id) this.#notifyAchievement(account, achievement, `achievement:${achievement.id}:history`);
    }
    return added;
  }

  /** Trusted, frozen event recipients; the caller owns the transaction. */
  grantCommemorativeAchievements(candidates) {
    const added = [];
    for (const candidate of candidates) {
      if (!Object.hasOwn(COMMEMORATIVE_ACHIEVEMENTS, candidate?.id)) fail('赛事纪念成就类型无效');
      if (typeof candidate.eventKey !== 'string' || !candidate.eventKey.trim() || candidate.eventKey.length > 1000) fail('赛事纪念事件标识无效');
      const time = Date.parse(candidate.earnedAt);
      if (!Number.isFinite(time)) fail('赛事纪念时间无效');
      let name;
      try { name = accountName(candidate.name); } catch { continue; }
      const accountId = candidate.accountId ?? this.resolveHistoricalAccount(name, { at: candidate.earnedAt });
      const account = accountId && this.db.prepare("SELECT * FROM accounts WHERE id=? AND status='active'").get(accountId);
      if (!account) continue;
      const stamp = new Date(time).toISOString();
      this.db.prepare(`INSERT OR IGNORE INTO account_achievement_events(account_id,tier,event_key,earned_at)
        VALUES(?,?,?,?)`).run(account.id, candidate.id, candidate.eventKey, stamp);
      const inserted = this.db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
        .run(account.id, candidate.id, stamp);
      if (!inserted.changes) continue;
      const achievement = { ...COMMEMORATIVE_ACHIEVEMENTS[candidate.id], earnedAt: stamp };
      added.push({ accountId: account.id, name, ...achievement });
      if (account.redeemed_invite_id) this.#notifyAchievement(account, achievement, `achievement:${candidate.id}:history`);
    }
    return added;
  }

  // Run only after the caller has supplied the complete startup history. This
  // corrects the former round-based grades once; later honors remain permanent.
  #correctGodServiceTournamentUnit() {
    if (this.db.prepare('SELECT 1 FROM account_meta WHERE key = ?').get(GOD_SERVICE_TOURNAMENT_MIGRATION)) return new Set();
    const changed = new Set();
    const tournamentsFor = this.db.prepare(`SELECT MIN(earned_at) AS earned_at FROM account_god_service
      WHERE account_id = ? GROUP BY room_id ORDER BY earned_at,room_id`);
    const remove = this.db.prepare('DELETE FROM account_achievements WHERE account_id = ? AND tier = ?');
    const correctTime = this.db.prepare('UPDATE account_achievements SET earned_at = ? WHERE account_id = ? AND tier = ?');
    const notificationsExist = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_notifications'").get();
    const removeNotice = notificationsExist && this.db.prepare(`DELETE FROM account_notifications
      WHERE account_id = ? AND substr(event_key,1,?) = ?`);
    const correctNotice = notificationsExist && this.db.prepare(`UPDATE account_notifications SET body = ?
      WHERE account_id = ? AND substr(event_key,1,?) = ?`);
    for (const account of this.db.prepare('SELECT id,name FROM accounts').all()) {
      const tournaments = tournamentsFor.all(account.id);
      for (const tier of Object.values(GOD_SERVICE_ACHIEVEMENTS)) {
        const prefix = `achievement:${tier.id}:`;
        if (tournaments.length < tier.minTournaments) {
          if (remove.run(account.id, tier.id).changes) changed.add(account.id);
          if (removeNotice) removeNotice.run(account.id, prefix.length, prefix);
        } else {
          correctTime.run(tournaments[tier.minTournaments - 1].earned_at, account.id, tier.id);
          if (correctNotice) correctNotice.run(tier.description, account.id, prefix.length, prefix);
        }
      }
    }
    this.db.prepare('INSERT INTO account_meta(key,value) VALUES(?,?)')
      .run(GOD_SERVICE_TOURNAMENT_MIGRATION, new Date(this.#time()).toISOString());
    return changed;
  }

  #grantGodServiceForAccounts(accounts, correctedAccounts = new Set()) {
    const added = [];
    const tiers = Object.values(GOD_SERVICE_ACHIEVEMENTS);
    const tournamentsFor = this.db.prepare(`SELECT MIN(earned_at) AS earned_at FROM account_god_service
      WHERE account_id = ? GROUP BY room_id ORDER BY earned_at,room_id`);
    const insert = this.db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)');
    const earlier = this.db.prepare(`UPDATE account_achievements SET earned_at = ?
      WHERE account_id = ? AND tier = ? AND earned_at > ?`);
    for (const account of accounts) {
      const tournaments = tournamentsFor.all(account.id);
      let highestAdded = null;
      for (const tier of tiers) {
        if (tournaments.length < tier.minTournaments) continue;
        const stamp = tournaments[tier.minTournaments - 1].earned_at;
        const inserted = insert.run(account.id, tier.id, stamp);
        // Historical imports can reveal earlier qualifying tournaments. Correct the
        // milestone instant while keeping the permanent unlock and notification.
        earlier.run(stamp, account.id, tier.id, stamp);
        if (!inserted.changes) continue;
        const achievement = { ...tier, earnedAt: stamp };
        added.push({ accountId: account.id, name: account.name, ...achievement });
        highestAdded = achievement;
      }
      // A backlog unlocks the whole ledger but announces its highest honor.
      // #public also projects only this highest grade during later replay.
      if (highestAdded || correctedAccounts.has(account.id)) {
        const earnedIds = new Set(this.db.prepare('SELECT tier FROM account_achievements WHERE account_id = ?').all(account.id).map(row => row.tier));
        const highestEarned = tiers.findLast(tier => earnedIds.has(tier.id));
        if (highestEarned && (highestEarned.id === highestAdded?.id || correctedAccounts.has(account.id))) {
          const earnedAt = this.db.prepare('SELECT earned_at FROM account_achievements WHERE account_id = ? AND tier = ?').get(account.id, highestEarned.id).earned_at;
          this.#notifyAchievement(account, { ...highestEarned, earnedAt }, `achievement:${highestEarned.id}:history`);
        }
      }
    }
    return added;
  }

  /** Trusted settled attendance only. The caller owns the transaction, including
   * notifications. Supply the complete history on the first startup call. */
  grantZooChairs(name = null) {
    return grantZooChairAchievements(this.db, { name, now: this.now,
      onAchievement: ({ accountId, name: recipient, achievement, eventKey, dedupePrefix }) =>
        this.#notifyAchievement({ id: accountId, name: recipient }, achievement, eventKey, dedupePrefix) });
  }

  grantGodService(candidates) {
    if (!Array.isArray(candidates)) fail('上帝履历结算记录无效');
    const insert = this.db.prepare(`INSERT INTO account_god_service(room_id,round_number,name,earned_at,role,account_id)
      VALUES(?,?,?,?,?,?) ON CONFLICT(room_id,round_number,name) DO UPDATE SET account_id=excluded.account_id
      WHERE account_god_service.account_id IS NULL`);
    for (const candidate of candidates) {
      if (typeof candidate?.roomId !== 'string' || !candidate.roomId.trim() || candidate.roomId.length > 200) fail('上帝履历房间标识无效');
      if (!Number.isSafeInteger(candidate.round) || candidate.round < 1) fail('上帝履历局数无效');
      const role = candidate.role ?? 'god';
      if (!['god', 'auxiliary'].includes(role)) fail('上帝履历裁判身份无效');
      const time = businessTimestamp(candidate.earnedAt);
      if (!Number.isFinite(time)) fail('上帝履历结算时间无效');
      let name;
      try { name = accountName(candidate.name); } catch { continue; }
      insert.run(candidate.roomId, candidate.round, name, new Date(time).toISOString(), role,
        candidate.accountId ?? this.resolveHistoricalAccount(name, { at: candidate.earnedAt }));
    }
    const corrected = this.#correctGodServiceTournamentUnit();
    return this.#grantGodServiceForAccounts(this.db.prepare('SELECT id,name FROM accounts WHERE redeemed_invite_id IS NOT NULL').all(), corrected);
  }

  /** Public referee directory. Profile preferences do not hide operational
   * qualifications; only business fields are selected and returned. */
  godBureau({ page = 1, search = '', level = 'all', sort = 'tournaments', pageSize = 20 } = {}, history = null) {
    const checkedPage = typeof page === 'string' && /^[1-9]\d*$/.test(page) ? Number(page) : page;
    if (!Number.isSafeInteger(checkedPage) || checkedPage < 1) fail('神明调度局页码须为正整数');
    if (pageSize !== 20 && pageSize !== '20') fail('神明调度局每页固定展示 20 位裁判');
    if (typeof search !== 'string' || [...search].length > 100 || /[\p{Cc}\p{Cf}]/u.test(search)) fail('神明调度局搜索内容无效');
    const checkedSearch = search.trim().normalize('NFC').toLocaleLowerCase();
    const tiers = Object.values(GOD_SERVICE_ACHIEVEMENTS).map(({ id, title, minTournaments, rarity }) => ({ id, title, minTournaments, rarity }));
    if (level !== 'all' && !tiers.some(tier => tier.id === level)) fail('神明调度局等级筛选无效');
    if (!['tournaments', 'recent'].includes(sort)) fail('神明调度局排序方式无效');
    const participation = history === null ? null : godBureauParticipation(history, {
      resolveOwner: (name, options) => this.resolveHistoricalAccount(name, options),
    });
    const earnedByAccount = new Map();
    for (const row of this.db.prepare(`SELECT account_id,tier FROM account_achievements
      WHERE tier IN (${tiers.map(() => '?').join(',')})`).all(...tiers.map(tier => tier.id))) {
      if (!earnedByAccount.has(row.account_id)) earnedByAccount.set(row.account_id, new Set());
      earnedByAccount.get(row.account_id).add(row.tier);
    }
    const rows = this.db.prepare(`SELECT a.id,a.name,a.created_at,COUNT(s.round_number) AS completed_rounds,
      COUNT(DISTINCT s.room_id) AS completed_tournaments,
      COUNT(DISTINCT CASE WHEN s.role = 'god' THEN s.room_id END) AS primary_tournaments,
      COUNT(DISTINCT CASE WHEN s.role = 'auxiliary' THEN s.room_id END) AS auxiliary_tournaments,
      MAX(s.earned_at) AS last_served_at
      FROM accounts a JOIN account_achievements certificate ON certificate.account_id = a.id AND certificate.tier = ?
      LEFT JOIN account_god_service s ON s.account_id = a.id
      WHERE a.redeemed_invite_id IS NOT NULL AND a.privacy_hide_god_bureau = 0 GROUP BY a.id,a.name`).all(TUTORIAL_ACHIEVEMENTS.judge.id);
    const lastRoles = new Map();
    if (!participation) for (const event of this.db.prepare(`SELECT account_id,role FROM account_god_service
      ORDER BY earned_at DESC,CASE role WHEN 'god' THEN 1 ELSE 0 END DESC,room_id,round_number DESC`).all()) {
      if (!lastRoles.has(event.account_id)) lastRoles.set(event.account_id, event.role);
    }
    const judges = rows.map(row => {
      const totals = participation?.get(row.id) ?? (participation ? {
        totalParticipatedTournaments: 0, totalParticipatedRounds: 0, lastParticipatedAt: null, lastParticipationRole: null,
        lastPlayedAt: null,
      } : { totalParticipatedTournaments: row.completed_tournaments, totalParticipatedRounds: row.completed_rounds,
        lastParticipatedAt: row.last_served_at, lastParticipationRole: lastRoles.get(row.id) ?? null, lastPlayedAt: null });
      return { name: row.name, completedRounds: row.completed_rounds,
        completedTournaments: row.completed_tournaments, primaryTournaments: row.primary_tournaments,
        auxiliaryTournaments: row.auxiliary_tournaments, lastServedAt: row.last_served_at, ...totals,
        divineOffice: this.#divineOffice(row),
        level: tiers.findLast(tier => row.completed_tournaments >= tier.minTournaments || earnedByAccount.get(row.id)?.has(tier.id)) ?? null };
    });
    const filtered = judges.filter(judge => (!checkedSearch || judge.name.toLocaleLowerCase().includes(checkedSearch))
      && (level === 'all' || judge.level?.id === level));
    const compareName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    filtered.sort(sort === 'recent'
      ? (a, b) => (b.lastParticipatedAt ?? '').localeCompare(a.lastParticipatedAt ?? '') || b.completedTournaments - a.completedTournaments || compareName(a, b)
      : (a, b) => b.completedTournaments - a.completedTournaments || compareName(a, b));
    const totalPages = Math.max(1, Math.ceil(filtered.length / 20));
    const currentPage = Math.min(checkedPage, totalPages);
    return { tiers, summary: { qualifiedJudges: judges.length,
      totalTournaments: judges.reduce((sum, judge) => sum + judge.completedTournaments, 0) },
    pagination: { page: currentPage, pageSize: 20, totalItems: filtered.length, totalPages },
    judges: filtered.slice((currentPage - 1) * 20, currentPage * 20) };
  }

  /** Anonymous distinct-player totals; private profiles still participate. */
  achievementStats() {
    const identityIds = Object.entries(INVITE_TIERS).filter(([, tier]) => tier.achievement).map(([id]) => id);
    const ids = [...Object.keys(GAMEPLAY_ACHIEVEMENTS), ...Object.values(TUTORIAL_ACHIEVEMENTS).map(item => item.id),
      ...identityIds, 'co_creator', ...Object.keys(ZOO_CHAIR_ACHIEVEMENTS), ...Object.keys(COMMEMORATIVE_ACHIEVEMENTS), ...Object.keys(GOD_SERVICE_ACHIEVEMENTS)];
    const totalPlayers = this.db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE redeemed_invite_id IS NOT NULL').get().count;
    // Match profile identity visibility: any live invitation grant keeps the
    // identity, while identities predating the grant ledger remain valid.
    const unlocked = new Map(this.db.prepare(`WITH unlocked AS (
      SELECT earned.account_id,earned.tier AS id FROM account_achievements earned
      JOIN accounts account ON account.id = earned.account_id
      WHERE account.redeemed_invite_id IS NOT NULL AND (
        earned.tier NOT IN (${identityIds.map(() => '?').join(',')})
        OR NOT EXISTS (SELECT 1 FROM account_invites grant_record WHERE grant_record.redeemed_by = account.id
          AND grant_record.tier = earned.tier AND grant_record.grant_tier IS NULL)
        OR EXISTS (SELECT 1 FROM account_invites grant_record WHERE grant_record.redeemed_by = account.id
          AND grant_record.tier = earned.tier AND grant_record.grant_tier IS NULL AND grant_record.revoked_at IS NULL)
      )
      UNION
      SELECT reward.account_id,'co_creator' AS id FROM account_invite_rewards reward
      JOIN accounts account ON account.id = reward.account_id
      WHERE reward.kind = 'topic_author' AND account.redeemed_invite_id IS NOT NULL
    ) SELECT id,COUNT(DISTINCT account_id) AS count FROM unlocked GROUP BY id`).all(...identityIds)
      .map(item => [item.id, item.count]));
    return { totalPlayers, achievements: ids.map(id => {
      const unlockedPlayers = unlocked.get(id) ?? 0;
      return { id, unlockedPlayers, percentage: totalPlayers ? unlockedPlayers / totalPlayers * 100 : 0 };
    }) };
  }

  findByName(name) {
    let cleanName;
    try { cleanName = accountName(name); } catch { return null; }
    const row = this.db.prepare('SELECT * FROM accounts WHERE name = ?').get(cleanName);
    return row ? this.#public(row) : null;
  }

  /** The highest 上帝 service tier an account has earned, as its short key (apprentice … master); null without one. */
  godServiceLevel(name) {
    const account = this.findByName(name);
    if (!account) return null;
    const earned = new Set(this.db.prepare('SELECT tier FROM account_achievements WHERE account_id = ?').all(account.id).map(row => row.tier));
    const tier = Object.values(GOD_SERVICE_ACHIEVEMENTS).findLast(candidate => earned.has(candidate.id));
    return tier ? tier.id.replace(/^god_service_/, '') : null;
  }

  /** Public profile fields only; invitation and account security data stay private. */
  publicProfile(name) {
    const account = this.findByName(name);
    if (!account) return null;
    const fields = ['id', 'title', 'earnedAt', 'count', 'topicAdoptionCount', 'commentAdoptionCount', 'placement', 'completedTournaments'];
    const explicitlyHidden = new Set(account.privacy.hiddenAchievementIds ?? []);
    const achievements = account.privacy.hideAchievements
      ? account.achievements.filter(achievement => Object.values(TUTORIAL_ACHIEVEMENTS).some(certification => certification.id === achievement.id))
      : account.achievements;
    // Tutorial certifications remain public; explicit preferences apply to
    // identity and gameplay achievements.
    const visibleAchievements = achievements.filter(achievement => !explicitlyHidden.has(achievement.id));
    // The header label is derived from the strongest identity achievement. Do
    // not expose it when that exact identity was explicitly hidden, otherwise
    // a hidden badge would still leak through the public profile's label.
    const inviteLabelVisible = !account.privacy.hideAchievements && !explicitlyHidden.has(account.inviteTier);
    const tutorialCompletions = Object.fromEntries(Object.entries(TUTORIAL_ACHIEVEMENTS)
      .filter(([, achievement]) => account.achievements.some(item => item.id === achievement.id))
      .map(([mode]) => [mode, account.tutorialCompletions[mode]]));
    const judgeCertificate = tutorialCertificateStatus({ currentVersion: account.tutorialVersions.judge,
      completedVersion: tutorialCompletions.judge?.version, completedAt: tutorialCompletions.judge?.completedAt,
      certified: account.hasJudgeCertification });
    return {
      id: account.id, name: account.name, createdAt: account.createdAt,
      tutorialVersions: account.tutorialVersions, tutorialCompletions,
      judgeCertificate, hasJudgeCertification: account.hasJudgeCertification, canJudge: account.canJudge,
      privacy: { hideStats: account.privacy.hideStats, hideAchievements: account.privacy.hideAchievements },
      ...(inviteLabelVisible ? { inviteLabel: account.inviteLabel } : {}),
      achievements: visibleAchievements.map(achievement => Object.fromEntries(
        fields.filter(field => Object.hasOwn(achievement, field)).map(field => [field, achievement[field]]))),
    };
  }

  #replacePassword(accountId, hash) {
    this.db.prepare('UPDATE accounts SET password_hash = ?, password_setup_required = 0, updated_at = ? WHERE id = ?')
      .run(hash, new Date(this.#time()).toISOString(), accountId);
    this.db.prepare('DELETE FROM account_sessions WHERE account_id = ?').run(accountId);
    this.db.prepare('DELETE FROM account_legacy_tokens WHERE account_id = ?').run(accountId);
    return this.#issueSession(accountId);
  }

  async changePassword(accountId, { currentPassword, password } = {}) {
    checkedPassword(password);
    const row = this.#row(accountId);
    if (!row.password_setup_required && !await passwordMatches(currentPassword, row.password_hash)) fail('当前密码不正确', 403, 'PASSWORD_MISMATCH');
    const hash = await passwordHash(password);
    return this.#transaction(() => {
      const latest = this.#row(accountId);
      if (latest.password_hash !== row.password_hash || latest.password_setup_required !== row.password_setup_required) fail('密码已发生变化，请重新登录', 409, 'PASSWORD_CHANGED');
      return this.#replacePassword(accountId, hash);
    });
  }

  /** Trusted local administration only. Never expose this method over HTTP.
   * A synchronous persistence hook lets a CLI fsync its private credential file
   * before COMMIT; a failed write rolls the password change back. */
  async resetManagedPassword(accountId, { persistPassword } = {}) {
    if (persistPassword !== undefined && typeof persistPassword !== 'function') throw new TypeError('persistPassword must be a function');
    this.#row(accountId);
    const password = randomBytes(32).toString('base64url');
    const [hash, managementHash] = await Promise.all([passwordHash(password), passwordHash(password)]);
    return this.#transaction(() => {
      this.#row(accountId);
      const stamp = new Date(this.#time()).toISOString();
      this.db.prepare('UPDATE accounts SET password_hash = ?, management_password_hash = ?, password_setup_required = 0, updated_at = ? WHERE id = ?')
        .run(hash, managementHash, stamp, accountId);
      this.db.prepare('DELETE FROM account_sessions WHERE account_id = ?').run(accountId);
      this.db.prepare('DELETE FROM account_legacy_tokens WHERE account_id = ?').run(accountId);
      const result = { account: this.profile(accountId), password, resetAt: stamp };
      if (persistPassword && persistPassword(result) !== undefined) throw new TypeError('persistPassword must be synchronous and return undefined');
      return result;
    });
  }

  async recover({ name, inviteCode: suppliedCode, password } = {}) {
    checkedPassword(password);
    let cleanName;
    try { cleanName = accountName(name); } catch { cleanName = ''; }
    const code = inviteCode(suppliedCode);
    const hash = await passwordHash(password);
    return this.#transaction(() => {
      const row = this.db.prepare('SELECT * FROM accounts WHERE name = ?').get(cleanName);
      const invitation = row?.redeemed_invite_id && this.db.prepare('SELECT code_digest,redeemed_by FROM account_invites WHERE id = ?').get(row.redeemed_invite_id);
      const expected = invitation?.code_digest ?? '0'.repeat(64);
      const matches = timingSafeEqual(Buffer.from(digest(code), 'hex'), Buffer.from(expected, 'hex'));
      if (!row || !invitation || !matches || invitation.redeemed_by !== row.id) fail(RECOVERY_ERROR, 403, 'RECOVERY_INVALID');
      return this.#replacePassword(row.id, hash);
    });
  }

  #invitePublic(row, owner) {
    const status = row.revoked_at ? 'revoked' : row.redeemed_by ? 'redeemed' : row.expires_at && Date.parse(row.expires_at) <= this.#time() ? 'expired' : 'active';
    return { id: row.id, code: row.code, tier: row.grant_tier || row.tier, label: row.grant_tier === 'friendship' ? '友情' : INVITE_TIERS[row.tier].label,
      expiresAt: row.expires_at, createdAt: row.created_at, status,
      issuerId: row.issuer_id, issuerName: row.issuer_id ? this.publicIdentity(row.issuer_id).displayName : null,
      redeemedAt: row.redeemed_at, redeemedBy: row.redeemed_by ? this.publicIdentity(row.redeemed_by).displayName : null,
      canRevoke: !row.revoked_at && Boolean(owner),
    };
  }

  #newInvite({ tier, issuerId = null, expiresAt }) {
    const code = randomBytes(15).toString('hex').toUpperCase();
    const grant = tier === 'friendship' ? tier : null;
    const row = { id: randomUUID(), code, code_digest: digest(code), tier: grant ? 'ordinary' : tier, grant_tier: grant, issuer_id: issuerId,
      expires_at: expiresAt, created_at: new Date(this.#time()).toISOString(), redeemed_by: null,
      redeemed_at: null, revoked_at: null };
    this.db.prepare('INSERT INTO account_invites(id,code,code_digest,tier,grant_tier,issuer_id,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(row.id, row.code, row.code_digest, row.tier, grant, issuerId, expiresAt, row.created_at);
    return this.#invitePublic(row, true);
  }

  createInvite(accountId, { tier = 'ordinary', expiresAt } = {}) {
    const friendship = tier === 'friendship';
    if (!friendship && !Object.hasOwn(INVITE_TIERS, tier)) fail('邀请码身份类型不正确');
    return this.#transaction(() => {
      const account = this.#row(accountId);
      const { limit, issued } = this.#quota(account);
      const developer = limit === null;
      if (friendship && !this.lifecycle.hasFriendship(account.id)) fail('仅指定账户可生成友情邀请码', 403, 'INVITE_FORBIDDEN');
      if (!developer && tier !== 'ordinary' && !friendship) fail('仅网站开发者可生成带分发权限的邀请码', 403, 'INVITE_FORBIDDEN');
      if (!developer && issued >= limit) fail('可分发的邀请码名额已用完', 403, 'INVITE_QUOTA');
      // Normal invitations always last seven days, including when a client
      // tries to provide a different expiration time.
      const expires = expiry(developer ? expiresAt : undefined, this.#time(), { allowPermanent: developer });
      const result = this.#newInvite({ tier, issuerId: accountId, expiresAt: expires });
      this.db.prepare('UPDATE accounts SET issued_count = issued_count + 1 WHERE id = ?').run(accountId);
      return result;
    });
  }

  listInvites(accountId, { scope = 'mine' } = {}) {
    const account = this.#row(accountId);
    if (!['mine', 'all'].includes(scope)) fail('邀请码查看范围不正确');
    if (scope === 'all' && this.#public(account).inviteTier !== 'developer') fail('仅网站开发者可查看所有分发记录', 403, 'INVITE_FORBIDDEN');
    const query = this.db.prepare(`SELECT invites.*, issuer.name AS issuer_name, recipient.name AS redeemed_name
      FROM account_invites AS invites
      LEFT JOIN accounts AS issuer ON issuer.id = invites.issuer_id
      LEFT JOIN accounts AS recipient ON recipient.id = invites.redeemed_by
      ${scope === 'mine' ? 'WHERE invites.issuer_id = ?' : ''} ORDER BY invites.created_at DESC,invites.id`);
    return (scope === 'mine' ? query.all(accountId) : query.all())
      .map(row => this.#invitePublic(row, account));
  }

  revokeInvite(accountId, id) {
    return this.#transaction(() => {
      const account = this.#row(accountId);
      const row = typeof id === 'string' && this.db.prepare('SELECT * FROM account_invites WHERE id = ?').get(id);
      if (!row || (row.issuer_id !== accountId && !this.#quota(account).identities.has('developer'))) fail('邀请码不存在', 404, 'INVITE_NOT_FOUND');
      if (!row.revoked_at) {
        const stamp = new Date(this.#time()).toISOString();
        this.db.prepare('UPDATE account_invites SET revoked_at = ? WHERE id = ?').run(stamp, id);
        if (row.redeemed_by && !row.grant_tier && row.tier !== 'ordinary') {
          const active = this.db.prepare('SELECT 1 FROM account_invites WHERE redeemed_by = ? AND tier = ? AND grant_tier IS NULL AND revoked_at IS NULL')
            .get(row.redeemed_by, row.tier);
          if (!active) this.db.prepare('DELETE FROM account_achievements WHERE account_id = ? AND tier = ?').run(row.redeemed_by, row.tier);
          const recipient = this.db.prepare("SELECT * FROM accounts WHERE id=? AND status='active'").get(row.redeemed_by);
          if (!recipient) return this.#invitePublic(this.db.prepare('SELECT * FROM account_invites WHERE id = ?').get(id), account);
          const { identities } = this.#quota(recipient);
          const tier = [...identities].sort((a, b) => TIER_RANK[b] - TIER_RANK[a])[0] ?? 'ordinary';
          // Recovery remains account-bound even when its identity is revoked;
          // revoking a grant must not take away the account or its login.
          this.db.prepare('UPDATE accounts SET invite_tier = ?, updated_at = ? WHERE id = ?').run(tier, stamp, recipient.id);
        }
      }
      return this.#invitePublic(this.db.prepare('SELECT * FROM account_invites WHERE id = ?').get(id), account);
    });
  }

  bootstrapInvite() {
    return this.#transaction(() => {
      if (this.db.prepare('SELECT value FROM account_meta WHERE key = ?').get('developer_bootstrap')) return null;
      const result = this.#newInvite({ tier: 'developer', expiresAt: null });
      this.db.prepare('INSERT INTO account_meta(key,value) VALUES(?,?)').run('developer_bootstrap', result.id);
      return result;
    });
  }

  pendingBootstrapInvite() {
    const bootstrap = this.db.prepare('SELECT value FROM account_meta WHERE key = ?').get('developer_bootstrap');
    if (!bootstrap) return null;
    const invitation = this.db.prepare('SELECT * FROM account_invites WHERE id = ? AND redeemed_by IS NULL AND revoked_at IS NULL').get(bootstrap.value);
    return invitation ? this.#invitePublic(invitation, true) : null;
  }

  async redeemInvite(accountId, suppliedCode) {
    return this.#transaction(() => {
      const account = this.#row(accountId);
      const invitation = this.#availableInvite(inviteCode(suppliedCode));
      const initialLegacy = account.is_legacy && !account.redeemed_invite_id;
      const tier = INVITE_TIERS[invitation.tier];
      const newGrant = invitation.grant_tier === 'friendship' || tier.repeatable
        || (tier.achievement && !this.#quota(account).identities.has(invitation.tier));
      if (!initialLegacy && !newGrant) fail('已拥有该身份，或该邀请码不能提升分发权限', 409, 'INVITE_NOT_UPGRADE');
      return this.#redeem(account, invitation);
    });
  }

  async bindLegacy(name, legacyTokens) {
    const cleanName = accountName(name);
    if (!Array.isArray(legacyTokens) || legacyTokens.some(token => typeof token !== 'string' || !token)) fail('旧身份凭据不正确');
    const hashes = [...new Set(legacyTokens.map(digest))];
    if (!hashes.length) return null;
    const [hash, managementHash] = await Promise.all([
      passwordHash(randomBytes(32).toString('base64url')), passwordHash(randomBytes(32).toString('base64url')),
    ]);
    return this.#transaction(() => {
      let row = this.db.prepare('SELECT * FROM accounts WHERE name = ?').get(cleanName);
      if (row && (!row.is_legacy || !row.password_setup_required)) return this.#public(row);
      if (!row) {
        const id = randomUUID();
        const stamp = new Date(this.#time()).toISOString();
        this.db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,password_setup_required,is_legacy,created_at,updated_at)
          VALUES(?,?,?,?,1,1,?,?)`).run(id, cleanName, hash, managementHash, stamp, stamp);
        row = this.#row(id);
        this.lifecycle.claim(row, stamp, { registration: true });
      }
      for (const hash of hashes) {
        const previous = this.db.prepare('SELECT account_id FROM account_legacy_tokens WHERE token_digest = ?').get(hash);
        if (previous && previous.account_id !== row.id) fail('旧身份凭据已绑定其他账户', 409, 'LEGACY_CONFLICT');
        this.db.prepare('INSERT OR IGNORE INTO account_legacy_tokens(token_digest,account_id) VALUES(?,?)').run(hash, row.id);
      }
      return this.#public(row);
    });
  }

  async migrateLegacySessions(sessions) {
    if (this.db.prepare('SELECT value FROM account_meta WHERE key = ?').get('legacy_migrated')) return { migrated: 0 };
    if (!Array.isArray(sessions)) fail('旧身份列表不正确');
    const grouped = new Map();
    for (const session of sessions) {
      if (!session || typeof session.token !== 'string' || !session.token) continue;
      let name;
      try { name = accountName(session.name); } catch { continue; }
      if (!grouped.has(name)) grouped.set(name, []);
      grouped.get(name).push(session.token);
    }
    let migrated = 0;
    for (const [name, tokens] of grouped) { await this.bindLegacy(name, tokens); migrated += 1; }
    this.db.prepare('INSERT OR IGNORE INTO account_meta(key,value) VALUES(?,?)').run('legacy_migrated', new Date(this.#time()).toISOString());
    return { migrated };
  }

  async adoptLegacy(name, { legacyToken } = {}) {
    let cleanName;
    try { cleanName = accountName(name); } catch { fail('旧身份认证失败，请登录', 401, 'LEGACY_INVALID'); }
    if (typeof legacyToken !== 'string' || !legacyToken) fail('旧身份认证失败，请登录', 401, 'LEGACY_INVALID');
    return this.#transaction(() => {
      const row = this.db.prepare(`SELECT accounts.* FROM account_legacy_tokens JOIN accounts ON accounts.id = account_legacy_tokens.account_id
        WHERE account_legacy_tokens.token_digest = ? AND accounts.name = ?`).get(digest(legacyToken), cleanName);
      if (!row || !row.is_legacy || !row.password_setup_required || !row.redeemed_invite_id) fail('旧身份认证失败，请登录', 401, 'LEGACY_INVALID');
      return this.#issueSession(row.id);
    });
  }
}
