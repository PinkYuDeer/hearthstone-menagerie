export const REFRESH_COIN_TOPIC = '0d952858-d816-41cb-970e-40956329d9cc';

/** Call only when the feature is explicitly enabled; preview uses its own DB. */
export function applyRefreshCoinTopic(db) {
  const previous = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = 'website' AND title = '刷新币' AND status = 'accepted'`).get(REFRESH_COIN_TOPIC);
  if (!previous) return;
  const stamp = new Date(Math.max(Date.now(), (Date.parse(previous.updated_at) || 0) + 1)).toISOString();
  db.prepare(`UPDATE discussion_topics SET status = 'applied', accepted_at = COALESCE(accepted_at,updated_at),
    applied_at = ?,updated_at = ?,revision = revision + 1 WHERE id = ? AND status = 'accepted'`).run(stamp, stamp, REFRESH_COIN_TOPIC);
}
