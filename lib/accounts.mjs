import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cleanBattleTag } from './battletag.mjs';
import { GAMEPLAY_ACHIEVEMENTS } from './gameplay-achievements.mjs';
import { applyAchievementNamingCredits } from './migrations/achievement-naming-credits.mjs';
import { TUTORIAL_VERSIONS, normalizeTutorialVersions, tutorialCertificateStatus } from './tutorial-versions.mjs';

const derive = promisify(scrypt);
const DAY = 86400000;
const SESSION_LIFETIME = 30 * DAY;
const SCRYPT_OPTIONS = Object.freeze({ N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const DUMMY_HASH = `scrypt$${'00'.repeat(16)}$${'00'.repeat(32)}`;
const LOGIN_ERROR = '战网 ID 或密码不正确';
const RECOVERY_ERROR = '战网 ID 或对应邀请码不正确';
const TIER_RANK = Object.freeze({ ordinary: 0, beta: 1, sponsor: 2, management: 3, tavern_founder: 4, founder: 5, developer: 6 });
const FRIENDSHIP_ISSUER = 'PinkYuDeer#5929';
const FRIENDSHIP_QUOTA = 5;
const DISCUSSION_REWARDS = Object.freeze({
  topic_author: Object.freeze({ amount: 1, label: '发起的议题获采纳' }),
  topic_support: Object.freeze({ amount: 1 }),
  comment_author: Object.freeze({ amount: 1 }),
});

export const INVITE_TIERS = Object.freeze({
  management: Object.freeze({ label: '小酒馆管理', limit: 8, achievement: '小酒馆管理' }),
  sponsor: Object.freeze({ label: '赞助', limit: 5, achievement: '赞助者' }),
  beta: Object.freeze({ label: '初创园长', limit: 2, achievement: '初创园长' }),
  ordinary: Object.freeze({ label: '普通园长', limit: 0, achievement: null }),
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
  const result = value === undefined ? now + 7 * DAY : new Date(value).getTime();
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

/** Invitation accounts share the application's SQLite connection. Password work
 * stays outside transactions; each mutation rechecks its inputs under a write lock. */
export class AccountStore {
  constructor(db, { now = () => Date.now(), onAchievement = () => {}, managementPasswordHash = async () => null,
    tutorialVersions = TUTORIAL_VERSIONS } = {}) {
    this.db = db;
    this.now = now;
    this.tutorialVersions = typeof tutorialVersions === 'function' ? tutorialVersions : () => tutorialVersions;
    this.currentTutorialVersions();
    if (typeof managementPasswordHash !== 'function') throw new TypeError('managementPasswordHash 必须是函数');
    this.managementPasswordHash = managementPasswordHash;
    if (typeof onAchievement !== 'function') throw new TypeError('onAchievement 必须是函数');
    this.onAchievement = onAchievement;
    db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        management_password_hash TEXT NOT NULL,
        password_setup_required INTEGER NOT NULL DEFAULT 0 CHECK(password_setup_required IN (0,1)),
        invite_tier TEXT NOT NULL DEFAULT 'ordinary' CHECK(invite_tier IN ('management','sponsor','beta','ordinary','tavern_founder','founder','developer')),
        issued_count INTEGER NOT NULL DEFAULT 0 CHECK(issued_count >= 0),
        redeemed_invite_id TEXT UNIQUE,
        is_legacy INTEGER NOT NULL DEFAULT 0 CHECK(is_legacy IN (0,1)),
        privacy_hide_stats INTEGER NOT NULL DEFAULT 0 CHECK(privacy_hide_stats IN (0,1)),
        privacy_hide_achievements INTEGER NOT NULL DEFAULT 0 CHECK(privacy_hide_achievements IN (0,1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_invites (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        code_digest TEXT NOT NULL UNIQUE,
        tier TEXT NOT NULL CHECK(tier IN ('management','sponsor','beta','ordinary','tavern_founder','founder','developer')),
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
    `);
    migrateInviteTiers(db);
    // All passes recorded before versioning belong to the initial tutorial.
    // Never infer their version from the currently deployed lessons.
    if (!db.prepare('PRAGMA table_info(account_tutorial_completions)').all().some(column => column.name === 'completed_version')) {
      db.exec('ALTER TABLE account_tutorial_completions ADD COLUMN completed_version INTEGER NOT NULL DEFAULT 1 CHECK(completed_version > 0)');
    }
    const accountColumns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(column => column.name));
    for (const column of ['privacy_hide_stats', 'privacy_hide_achievements']) {
      if (!accountColumns.has(column)) db.exec(`ALTER TABLE accounts ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0 CHECK(${column} IN (0,1))`);
    }
    // Existing invitation tier CHECK constraints stay intact; friendship is a
    // quota grant on an ordinary invitation rather than a new account identity.
    if (!db.prepare('PRAGMA table_info(account_invites)').all().some(column => column.name === 'grant_tier')) {
      db.exec("ALTER TABLE account_invites ADD COLUMN grant_tier TEXT CHECK(grant_tier IS NULL OR grant_tier = 'friendship')");
    }
    db.exec('CREATE INDEX IF NOT EXISTS account_invites_grants_idx ON account_invites(redeemed_by,grant_tier)');
    // Version 2 awards one invitation per authored topic. Participant rows
    // remain individual milestones; support and comments have separate thresholds.
    db.prepare("UPDATE account_invite_rewards SET amount = 1 WHERE kind = 'topic_author' AND amount <> 1").run();
    applyAchievementNamingCredits(db, new Date(this.#time()).toISOString());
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
    if (!row) fail('请先登录', 401, 'AUTH_REQUIRED');
    return row;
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
      .map(identity => ({ id: identity, label: INVITE_TIERS[identity].label, amount: INVITE_TIERS[identity].limit }));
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
        ?? GAMEPLAY_ACHIEVEMENTS[item.tier]?.title ?? INVITE_TIERS[item.tier]?.achievement ?? item.tier, earnedAt: item.earned_at,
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
    if (creatorEarnedAt) achievements.push({ id: 'co_creator', title: '共同创作者', earnedAt: creatorEarnedAt,
      topicAdoptionCount: collaborationStats.topicAdoptionCount, commentAdoptionCount: collaborationStats.commentAdoptionCount });
    const hiddenAchievementIds = this.#hiddenAchievementIds(row.id);
    const privacy = { hideStats: Boolean(row.privacy_hide_stats), hideAchievements: Boolean(row.privacy_hide_achievements) };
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
      canIssueFriendship: row.name === FRIENDSHIP_ISSUER,
      hasFriendshipInvite: friendshipCount > 0,
      friendshipInviteCount: friendshipCount,
      passwordSetupRequired: Boolean(row.password_setup_required),
      recoveryInviteBound: Boolean(row.redeemed_invite_id),
      privacy,
      ...(hiddenAchievementIds.length ? { hiddenAchievementIds } : {}),
      achievements,
      canJudge, hasJudgeCertification, judgeCertificate, tutorialVersions, tutorialCompletions,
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

  async register({ name, password, inviteCode: suppliedCode } = {}) {
    const cleanName = accountName(name);
    const code = inviteCode(suppliedCode);
    checkedPassword(password);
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
      applyAchievementNamingCredits(this.db, stamp);
      this.#redeem(this.#row(id), invitation);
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
    return row ? this.#public(row) : null;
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

  /** Compact projection of an owner profile or an already-sanitized public
   * profile. Gameplay cards are fetched separately; medals remain bounded. */
  achievementSummary(account) {
    if (!account) return null;
    const identityOrder = ['founder', 'tavern_founder', 'developer', 'management', 'sponsor', 'co_creator', 'beta'];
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
    const pageSize = 9, total = achievements.length, pageCount = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(requestedPage, pageCount);
    return { achievements: achievements.slice((currentPage - 1) * pageSize, currentPage * pageSize),
      total, page: currentPage, pageSize, pageCount };
  }

  updatePrivacy(accountId, settings) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)
      || typeof settings.hideStats !== 'boolean' || typeof settings.hideAchievements !== 'boolean') {
      fail('隐私设置须包含两个布尔选项', 400, 'PRIVACY_INVALID');
    }
    return this.#transaction(() => {
      this.#row(accountId);
      this.db.prepare('UPDATE accounts SET privacy_hide_stats = ?, privacy_hide_achievements = ?, updated_at = ? WHERE id = ?')
        .run(Number(settings.hideStats), Number(settings.hideAchievements), new Date(this.#time()).toISOString(), accountId);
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
    if (hasDiscussions) {
      // Keep first-adoption snapshots for audit, but withdrawn and self-adopted
      // comments cannot contribute to the current invitation quota.
      this.db.prepare(`DELETE FROM account_invite_rewards AS r WHERE r.kind = 'comment_author'
        AND NOT EXISTS (SELECT 1 FROM discussion_comments c JOIN discussion_topics t ON t.id = c.topic_id
          JOIN accounts a ON a.id = r.account_id WHERE c.id = r.source_id AND c.topic_id = r.topic_id
          AND c.accepted_at IS NOT NULL AND c.author_name = a.name AND c.author_name <> t.author_name)`).run();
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
      const account = this.db.prepare('SELECT id,name,redeemed_invite_id FROM accounts WHERE name = ?').get(name);
      if (!account) continue;
      if (hasDiscussions && reward.kind === 'comment_author' && !this.db.prepare(`SELECT 1
        FROM discussion_comments c JOIN discussion_topics t ON t.id = c.topic_id
        WHERE c.id = ? AND c.topic_id = ? AND c.accepted_at IS NOT NULL
          AND c.author_name = ? AND c.author_name <> t.author_name`).get(reward.sourceId, reward.topicId, name)) continue;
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
      const account = this.db.prepare('SELECT * FROM accounts WHERE name = ?').get(name);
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

  /** Anonymous distinct-player totals; private profiles still participate. */
  achievementStats() {
    const identityIds = Object.entries(INVITE_TIERS).filter(([, tier]) => tier.achievement).map(([id]) => id);
    const ids = [...Object.keys(GAMEPLAY_ACHIEVEMENTS), ...Object.values(TUTORIAL_ACHIEVEMENTS).map(item => item.id),
      ...identityIds, 'co_creator'];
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

  /** Public profile fields only; invitation and account security data stay private. */
  publicProfile(name) {
    const account = this.findByName(name);
    if (!account) return null;
    const fields = ['id', 'title', 'earnedAt', 'count', 'topicAdoptionCount', 'commentAdoptionCount'];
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
      name: account.name, createdAt: account.createdAt,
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
      issuerId: row.issuer_id, issuerName: Object.hasOwn(row, 'issuer_name') ? row.issuer_name : row.issuer_id ? this.#row(row.issuer_id).name : null,
      redeemedAt: row.redeemed_at, redeemedBy: Object.hasOwn(row, 'redeemed_name') ? row.redeemed_name : row.redeemed_by ? this.#row(row.redeemed_by).name : null,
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
      if (friendship && account.name !== FRIENDSHIP_ISSUER) fail('仅指定账户可生成友情邀请码', 403, 'INVITE_FORBIDDEN');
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
        if (row.redeemed_by && !row.grant_tier && INVITE_TIERS[row.tier].achievement) {
          const active = this.db.prepare('SELECT 1 FROM account_invites WHERE redeemed_by = ? AND tier = ? AND grant_tier IS NULL AND revoked_at IS NULL')
            .get(row.redeemed_by, row.tier);
          if (!active) this.db.prepare('DELETE FROM account_achievements WHERE account_id = ? AND tier = ?').run(row.redeemed_by, row.tier);
          const recipient = this.#row(row.redeemed_by);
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
      const newGrant = invitation.grant_tier === 'friendship' ? true
        : INVITE_TIERS[invitation.tier].achievement && !this.#quota(account).identities.has(invitation.tier);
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
