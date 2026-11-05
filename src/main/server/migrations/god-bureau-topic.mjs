export const GOD_BUREAU_TOPIC = '9f88bc1d-c9dd-4088-bf60-4705b2da1bbd';

/** Preserve the proposal's authorship, text and votes when deploying its feature. */
export function applyGodBureauTopic(db) {
  const previous = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = 'website' AND title = '新增裁判查询板块' AND status = 'accepted'`).get(GOD_BUREAU_TOPIC);
  if (!previous) return;
  const stamp = new Date(Math.max(Date.now(), (Date.parse(previous.updated_at) || 0) + 1)).toISOString();
  db.prepare(`UPDATE discussion_topics SET status = 'applied', accepted_at = COALESCE(accepted_at,updated_at),
    applied_at = ?,updated_at = ?,revision = revision + 1 WHERE id = ? AND status = 'accepted'`).run(stamp, stamp, GOD_BUREAU_TOPIC);
}
