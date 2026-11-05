// Explicitly approved naming contributions. These are adoption-count credits,
// separate from discussion comments and their first-adoption reward snapshots.
export const ACHIEVEMENT_NAMING_CREDITS = Object.freeze([
  Object.freeze({ name: 'sunflower#52273', sourceKey: 'achievement-naming:panda_savior', reason: '“救世英熊”命名采纳补记' }),
  Object.freeze({ name: '鲍勃救我#5339', sourceKey: 'achievement-naming:bomb_defusal_expert', reason: '“拆弹专家”命名采纳补记' }),
]);

// Missing accounts can collect the same fixed credit when they later register.
// The ledger key makes startup and registration retries preserve the first date.
export function applyAchievementNamingCredits(db, earnedAt) {
  const insert = db.prepare(`INSERT OR IGNORE INTO account_comment_adoption_credits
    (account_id,source_key,reason,earned_at)
    SELECT id,?,?,? FROM accounts WHERE name = ?`);
  let added = 0;
  for (const { name, sourceKey, reason } of ACHIEVEMENT_NAMING_CREDITS) {
    added += Number(insert.run(sourceKey, reason, earnedAt, name).changes);
  }
  return added;
}
