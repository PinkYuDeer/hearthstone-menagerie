export const ACHIEVEMENT_STATISTICS_TOPIC = '987382dc-c4f7-4d13-bef6-fff2277f93e1';

// The first-unlock and unlock-count features are implemented. Preserve the
// original proposal, participation and adoption rewards when marking it applied.
export function applyAchievementStatisticsTopic(db, nextTimestamp) {
  const previous = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = 'achievement' AND title = '增加成就一些功能点'
      AND animal_id IS NULL AND status = 'accepted'`).get(ACHIEVEMENT_STATISTICS_TOPIC);
  if (!previous) return;
  const stamp = nextTimestamp(previous.updated_at);
  db.prepare(`UPDATE discussion_topics
    SET status = 'applied', accepted_at = COALESCE(accepted_at, updated_at),
      applied_at = ?, updated_at = ?, revision = revision + 1
    WHERE id = ? AND kind = 'achievement' AND title = '增加成就一些功能点'
      AND animal_id IS NULL AND status = 'accepted'`)
    .run(stamp, stamp, ACHIEVEMENT_STATISTICS_TOPIC);
}
