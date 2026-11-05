import { cleanBattleTag } from "#server/accounts/battletag.mjs";
import { reconcileDiscussionBoosts } from "#server/community/discussion-boosts.mjs";

const NAME_FIELDS = new Set(['name', 'playerName', 'judgeName', 'authorName', 'ownerName', 'creatorName', 'displayName', 'voterName', 'godName', 'previousGodName', 'assistantJudgeName']);
const TIERS = ['ordinary', 'beta', 'sponsor', 'management', 'developer'];

function normalizedMapping(input) {
  const mapping = new Map();
  for (const [oldName, target] of input instanceof Map ? input : Object.entries(input ?? {})) {
    if (typeof oldName !== 'string' || !oldName.trim()) throw new Error('迁移的旧姓名不能为空');
    const key = oldName.trim().normalize('NFC');
    const name = cleanBattleTag(target).normalize('NFC');
    if (mapping.has(key) && mapping.get(key) !== name) conflict('同一旧姓名对应多个战网 ID', { name: key });
    mapping.set(key, name);
  }
  for (const [oldName, target] of mapping) {
    if (mapping.has(target) && mapping.get(target) !== target) conflict('映射不能包含链式迁移或互换，否则重复执行会继续改变身份', { name: oldName, target });
  }
  return mapping;
}

function renamed(name, mapping) {
  return typeof name === 'string' ? mapping.get(name.trim().normalize('NFC')) ?? name : name;
}

function conflict(message, details) {
  const error = new Error(message);
  error.code = 'IDENTITY_MIGRATION_CONFLICT';
  error.details = details;
  throw error;
}

function rewrite(value, mapping) {
  if (Array.isArray(value)) return value.map(item => rewrite(item, mapping));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    NAME_FIELDS.has(key) && typeof item === 'string' ? renamed(item, mapping) : rewrite(item, mapping)]));
}

/** Rewrites identity metadata only; free text, IDs and tokens remain unchanged. */
export function migrateIdentityState(value, input) {
  const mapping = normalizedMapping(input);
  checkSeats(value, mapping, value?.id ?? null);
  for (const [id, room] of Object.entries(value?.rooms ?? {})) checkSeats(room, mapping, id);
  return rewrite(value, mapping);
}

function checkSeats(state, mapping, roomId) {
  const players = state?.players;
  for (const round of state?.rounds ?? []) if (Array.isArray(round?.players)) checkSeats(round, mapping, roomId);
  if (!Array.isArray(players)) return;
  const byName = new Map();
  for (const player of players) {
    if (typeof player?.name !== 'string') continue;
    const next = renamed(player.name, mapping);
    const previous = byName.get(next.normalize('NFC'));
    if (previous && (next !== player.name || renamed(previous.name, mapping) !== previous.name)) {
      conflict('同一房间的两名选手迁移到同一战网 ID，请先核对映射', {
        roomId, oldNames: [previous.name, player.name], target: next,
      });
    }
    byName.set(next.normalize('NFC'), player);
  }
}

/** Offline, atomic migration on the application's existing SQLite connection.
 * A dry run exercises all writes and constraints, then rolls them back. */
export function migrateAccountIdentities(db, input, { dryRun = false } = {}) {
  const mapping = normalizedMapping(input);
  const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name));
  const result = { changedRows: 0, tables: {}, accountsRenamed: 0, accountsMerged: 0, votesMerged: 0,
    revokedSessions: 0, revokedLegacyTokens: 0, dryRun: Boolean(dryRun) };
  const count = (table, changes) => {
    const n = Number(changes);
    if (!n) return;
    result.tables[table] = (result.tables[table] ?? 0) + n;
    result.changedRows += n;
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [table, key] of [['rooms', 'id'], ['sessions', 'token'], ['account_match_history', 'room_id']]) {
      if (!tables.has(table)) continue;
      const update = db.prepare(`UPDATE ${table} SET state = ? WHERE ${key} = ?`);
      for (const row of db.prepare(`SELECT ${key}, state FROM ${table}`).all()) {
        let state;
        try { state = JSON.parse(row.state); }
        catch { throw new Error(`表 ${table} 含无效 JSON，未执行迁移`); }
        if (table !== 'sessions') checkSeats(state, mapping, row[key]);
        const next = rewrite(state, mapping);
        if (JSON.stringify(next) !== JSON.stringify(state)) count(table, update.run(JSON.stringify(next), row[key]).changes);
      }
    }

    if (tables.has('accounts')) {
      const groups = new Map();
      for (const account of db.prepare('SELECT * FROM accounts ORDER BY created_at,id').all()) {
        const name = renamed(account.name, mapping);
        const key = name.normalize('NFC');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ ...account, nextName: name });
      }
      const plans = [];
      for (const group of groups.values()) {
        if (!group.some(row => mapping.has(row.name.trim().normalize('NFC')))) continue;
        if (group.length === 1 && group[0].name === group[0].nextName) continue;
        const targetName = group[0].nextName.normalize('NFC');
        const target = group.find(row => row.name === targetName) ?? group.find(row => row.redeemed_invite_id) ?? group[0];
        const sources = group.filter(row => row.id !== target.id);
        for (const source of sources) {
          if (source.redeemed_invite_id || !source.is_legacy) conflict('已绑定或非旧版账户不能自动合并，请人工核对账户归属', {
            source: source.name, target: targetName,
          });
        }
        plans.push({ target, sources, targetName });
      }
      // Reserve temporary names until all colliding legacy aliases are removed.
      const updateName = db.prepare('UPDATE accounts SET name = ? WHERE id = ?');
      for (const plan of plans) if (plan.target.name !== plan.targetName) {
        updateName.run(`__identity_migration_${plan.target.id}`, plan.target.id);
      }
      for (const { target, sources, targetName } of plans) {
        const renamedTarget = target.name !== targetName;
        const invalidate = id => {
          for (const [table, field] of [['account_sessions', 'revokedSessions'], ['account_legacy_tokens', 'revokedLegacyTokens']]) {
            if (!tables.has(table)) continue;
            const changes = db.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(id).changes;
            count(table, changes);
            result[field] += Number(changes);
          }
        };
        if (renamedTarget) invalidate(target.id);
        for (const source of sources) {
          invalidate(source.id);
          if (tables.has('account_invites')) {
            for (const column of ['issuer_id', 'redeemed_by']) count('account_invites', db.prepare(`UPDATE account_invites SET ${column} = ? WHERE ${column} = ?`).run(target.id, source.id).changes);
          }
          if (tables.has('account_achievements')) {
            for (const achievement of db.prepare('SELECT tier,earned_at FROM account_achievements WHERE account_id = ?').all(source.id)) {
              count('account_achievements', db.prepare(`INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)
                ON CONFLICT(account_id,tier) DO UPDATE SET earned_at = excluded.earned_at WHERE excluded.earned_at < account_achievements.earned_at`)
                .run(target.id, achievement.tier, achievement.earned_at).changes);
            }
            count('account_achievements', db.prepare('DELETE FROM account_achievements WHERE account_id = ?').run(source.id).changes);
          }
          if (tables.has('account_tutorial_completions')) {
            const hasVersion = db.prepare('PRAGMA table_info(account_tutorial_completions)').all().some(column => column.name === 'completed_version');
            const mergeCompletion = db.prepare(hasVersion
              ? `INSERT INTO account_tutorial_completions(account_id,mode,completed_at,completed_version) VALUES(?,?,?,?)
                ON CONFLICT(account_id,mode) DO UPDATE SET completed_at = excluded.completed_at,completed_version = excluded.completed_version
                WHERE excluded.completed_version > account_tutorial_completions.completed_version
                  OR (excluded.completed_version = account_tutorial_completions.completed_version AND excluded.completed_at < account_tutorial_completions.completed_at)`
              : `INSERT INTO account_tutorial_completions(account_id,mode,completed_at) VALUES(?,?,?)
                ON CONFLICT(account_id,mode) DO UPDATE SET completed_at = excluded.completed_at
                WHERE excluded.completed_at < account_tutorial_completions.completed_at`);
            // Old completion tables contain initial-version passes. Preserve
            // their schema; AccountStore assigns V1 when it upgrades the table.
            for (const completion of db.prepare('SELECT * FROM account_tutorial_completions WHERE account_id = ?').all(source.id)) {
              const values = [target.id, completion.mode, completion.completed_at];
              if (hasVersion) values.push(completion.completed_version);
              count('account_tutorial_completions', mergeCompletion.run(...values).changes);
            }
            count('account_tutorial_completions', db.prepare('DELETE FROM account_tutorial_completions WHERE account_id = ?').run(source.id).changes);
          }
          if (tables.has('account_achievement_events')) {
            const mergeEvent = db.prepare(`INSERT INTO account_achievement_events(account_id,tier,event_key,earned_at)
              VALUES(?,?,?,?) ON CONFLICT(account_id,tier,event_key) DO UPDATE SET
              earned_at = excluded.earned_at WHERE excluded.earned_at < account_achievement_events.earned_at`);
            for (const event of db.prepare('SELECT tier,event_key,earned_at FROM account_achievement_events WHERE account_id = ?').all(source.id)) {
              count('account_achievement_events', mergeEvent.run(target.id, event.tier, event.event_key, event.earned_at).changes);
            }
            count('account_achievement_events', db.prepare('DELETE FROM account_achievement_events WHERE account_id = ?').run(source.id).changes);
          }
          if (tables.has('account_achievement_privacy')) {
            // A hidden preference on either alias stays hidden after merging.
            // For overlapping preferences retain the earliest recorded hide.
            const mergePrivacy = db.prepare(`INSERT INTO account_achievement_privacy(account_id,achievement_id,hidden_at)
              VALUES(?,?,?) ON CONFLICT(account_id,achievement_id) DO UPDATE SET
              hidden_at = excluded.hidden_at WHERE excluded.hidden_at < account_achievement_privacy.hidden_at`);
            for (const preference of db.prepare('SELECT achievement_id,hidden_at FROM account_achievement_privacy WHERE account_id = ?').all(source.id)) {
              count('account_achievement_privacy', mergePrivacy.run(target.id, preference.achievement_id, preference.hidden_at).changes);
            }
            count('account_achievement_privacy', db.prepare('DELETE FROM account_achievement_privacy WHERE account_id = ?').run(source.id).changes);
          }
          if (tables.has('account_invite_rewards')) {
            const rewards = db.prepare('SELECT * FROM account_invite_rewards WHERE account_id = ?').all(source.id);
            const mergeReward = db.prepare(`INSERT INTO account_invite_rewards(account_id,kind,source_id,topic_id,title,amount,earned_at)
              VALUES(?,?,?,?,?,?,?) ON CONFLICT(account_id,kind,source_id) DO UPDATE SET
              earned_at = excluded.earned_at WHERE excluded.earned_at < account_invite_rewards.earned_at`);
            for (const reward of rewards) count('account_invite_rewards', mergeReward.run(target.id, reward.kind,
              reward.source_id, reward.topic_id, reward.title, reward.amount, reward.earned_at).changes);
            count('account_invite_rewards', db.prepare('DELETE FROM account_invite_rewards WHERE account_id = ?').run(source.id).changes);
          }
          if (tables.has('account_comment_adoption_credits')) {
            const mergeCredit = db.prepare(`INSERT INTO account_comment_adoption_credits(account_id,source_key,reason,earned_at)
              VALUES(?,?,?,?) ON CONFLICT(account_id,source_key) DO UPDATE SET
              reason = excluded.reason, earned_at = excluded.earned_at
              WHERE excluded.earned_at < account_comment_adoption_credits.earned_at`);
            for (const credit of db.prepare('SELECT source_key,reason,earned_at FROM account_comment_adoption_credits WHERE account_id = ?').all(source.id)) {
              count('account_comment_adoption_credits', mergeCredit.run(target.id, credit.source_key, credit.reason, credit.earned_at).changes);
            }
            count('account_comment_adoption_credits', db.prepare('DELETE FROM account_comment_adoption_credits WHERE account_id = ?').run(source.id).changes);
          }
          count('accounts', db.prepare('DELETE FROM accounts WHERE id = ?').run(source.id).changes);
          result.accountsMerged++;
        }
      }
      for (const { target, sources, targetName } of plans) {
        const tier = [target, ...sources].map(row => row.invite_tier).sort((a, b) => TIERS.indexOf(b) - TIERS.indexOf(a))[0];
        const issued = [target, ...sources].reduce((sum, row) => sum + row.issued_count, 0);
        count('accounts', db.prepare('UPDATE accounts SET name = ?, invite_tier = ?, issued_count = ? WHERE id = ?').run(targetName, tier, issued, target.id).changes);
        if (target.name !== targetName) result.accountsRenamed++;
      }
    }

    if (tables.has('discussion_adoption_reward_snapshots')) {
      const updateSnapshot = db.prepare('UPDATE discussion_adoption_reward_snapshots SET recipients_json = ? WHERE kind = ? AND source_id = ?');
      for (const row of db.prepare('SELECT kind,source_id,recipients_json FROM discussion_adoption_reward_snapshots').all()) {
        let recipients;
        try { recipients = JSON.parse(row.recipients_json); }
        catch { throw new Error('采纳奖励快照含无效 JSON，未执行迁移'); }
        const next = rewrite(recipients, mapping);
        if (JSON.stringify(recipients) !== JSON.stringify(next)) count('discussion_adoption_reward_snapshots',
          updateSnapshot.run(JSON.stringify(next), row.kind, row.source_id).changes);
      }
    }

    for (const table of ['discussion_topics', 'discussion_comments']) {
      if (!tables.has(table)) continue;
      const update = db.prepare(`UPDATE ${table} SET author_name = ? WHERE id = ?`);
      for (const row of db.prepare(`SELECT id,author_name FROM ${table}`).all()) {
        const name = renamed(row.author_name, mapping);
        if (name !== row.author_name) count(table, update.run(name, row.id).changes);
      }
    }

    for (const [table, objectColumn] of [['discussion_votes', 'topic_id'], ['discussion_comment_votes', 'comment_id']]) {
      if (!tables.has(table)) continue;
      const hasDirection = db.prepare(`PRAGMA table_info(${table})`).all().some(column => column.name === 'direction');
      const groups = new Map();
      for (const row of db.prepare(`SELECT * FROM ${table}`).all()) {
        const voterName = renamed(row.voter_name, mapping);
        const identity = mapping.get(row.voter_identity.trim().normalize('NFC'))
          ?? mapping.get(row.voter_name.trim().normalize('NFC')) ?? row.voter_identity;
        const key = JSON.stringify([row[objectColumn], identity]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ row, next: { ...row, voter_identity: identity, voter_name: voterName } });
      }
      const remove = db.prepare(`DELETE FROM ${table} WHERE ${objectColumn} = ? AND voter_identity = ?`);
      const columns = hasDirection ? `${objectColumn},voter_identity,voter_name,direction,created_at` : `${objectColumn},voter_identity,voter_name,created_at`;
      const insert = db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${hasDirection ? '?,?,?,?,?' : '?,?,?,?'})`);
      const changedGroups = [...groups.values()].filter(group => group.length !== 1 || JSON.stringify(group[0].row) !== JSON.stringify(group[0].next));
      for (const group of changedGroups) for (const { row } of group) count(table, remove.run(row[objectColumn], row.voter_identity).changes);
      for (const group of changedGroups) {
        // The most recent vote wins if aliases previously voted both ways.
        const winner = group.sort((a, b) => b.row.created_at.localeCompare(a.row.created_at) || a.row.voter_identity.localeCompare(b.row.voter_identity))[0].next;
        const values = [winner[objectColumn], winner.voter_identity, winner.voter_name];
        if (hasDirection) values.push(winner.direction);
        values.push(winner.created_at);
        count(table, insert.run(...values).changes);
        result.votesMerged += group.length - 1;
      }
    }
    if (tables.has('discussion_boosts')) {
      const boosts = reconcileDiscussionBoosts(db, value => renamed(value, mapping));
      count('discussion_boosts', boosts.deleted + boosts.updated);
    }
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('身份迁移后的外键校验失败，全部修改已回滚');
    db.exec(dryRun ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve the migration error */ }
    throw error;
  }
}
