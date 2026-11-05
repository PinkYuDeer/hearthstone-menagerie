// These exact proposals are implemented by opposition voiding and versioned tutorials.
export const DISCUSSION_GOVERNANCE_TOPICS = Object.freeze([
  { id: '44419c46-e1f6-4383-b5ff-e17643f233aa', kind: 'website', title: '不支持议题' },
  { id: 'f213ac27-4bc0-4ce1-906f-313b72c26885', kind: 'mechanism', title: '裁判管理' },
].map(Object.freeze));

export function applyDiscussionGovernanceTopics(db, nextTimestamp) {
  const find = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = ? AND title = ? AND status = 'accepted'`);
  const apply = db.prepare(`UPDATE discussion_topics SET status = 'applied',
    accepted_at = COALESCE(accepted_at, updated_at), applied_at = ?, updated_at = ?, revision = revision + 1
    WHERE id = ? AND kind = ? AND title = ? AND status = 'accepted'`);
  for (const topic of DISCUSSION_GOVERNANCE_TOPICS) {
    const previous = find.get(topic.id, topic.kind, topic.title);
    if (!previous) continue;
    const at = nextTimestamp(previous.updated_at);
    apply.run(at, at, topic.id, topic.kind, topic.title);
  }
}
