// Version 1011 implements 雄鸡 · 五德 and restores the confirmed BattleTag
// ownership of two older proposals. Other accepted topics stay accepted;
// adoption alone does not mean an animal has been implemented.
export const DISCUSSION_MIGRATION_1011 = Object.freeze({
  version: '1011',
  authorCorrections: Object.freeze([
    Object.freeze({ id: 'df6e8795-55f0-49b5-8753-0328c1f75dd7', from: '隐蔽之裤', to: '隐蔽之裤#566925' }),
    Object.freeze({ id: '1bd33b1f-a133-4644-bf2f-c0ae9519f767', from: '隐蔽之裤', to: '隐蔽之裤#566925' }),
  ]),
  appliedTopics: Object.freeze([
    Object.freeze({ id: 'a8e18536-e7a4-4003-ac43-bcc5a7ec077a', kind: 'new', title: '雄鸡', roleId: 24 }),
  ]),
});

// The caller wraps this migration in a transaction after schema upgrades.
// Exact identifiers and expected old values keep later startups idempotent
// and preserve topic content, comments, votes and original author tokens.
export function applyDiscussionMigration1011(db, nextTimestamp) {
  const rename = db.prepare('UPDATE discussion_topics SET author_name = ? WHERE id = ? AND author_name = ?');
  for (const correction of DISCUSSION_MIGRATION_1011.authorCorrections) {
    rename.run(correction.to, correction.id, correction.from);
  }
  const accepted = db.prepare("SELECT updated_at FROM discussion_topics WHERE id = ? AND kind = ? AND title = ? AND status = 'accepted'");
  const apply = db.prepare(`UPDATE discussion_topics SET status = 'applied', accepted_at = COALESCE(accepted_at, updated_at), applied_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND kind = ? AND title = ? AND status = 'accepted'`);
  for (const topic of DISCUSSION_MIGRATION_1011.appliedTopics) {
    const previous = accepted.get(topic.id, topic.kind, topic.title);
    if (previous) {
      const appliedAt = nextTimestamp(previous.updated_at);
      apply.run(appliedAt, appliedAt, topic.id, topic.kind, topic.title);
    }
  }
}
