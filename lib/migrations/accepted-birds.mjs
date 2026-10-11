// Version 1012 implements only these accepted proposals. Exact metadata avoids
// changing an unrelated topic that happens to share an animal name.
export const ACCEPTED_BIRD_TOPICS = Object.freeze([
  Object.freeze({ id: '5970b736-fea1-4cfb-a219-c0266c5490be', kind: 'new', title: '火烈鸟', animalId: null, roleId: 25 }),
  Object.freeze({ id: 'a6c630fd-109f-4899-ba8e-ad8c7bbee418', kind: 'change', title: '苍鹰技能优化', animalId: 16, roleId: 16 }),
]);

// Called inside the DiscussionStore startup transaction after schema upgrades.
export function applyAcceptedBirdTopics(db, nextTimestamp) {
  const accepted = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = ? AND title = ? AND animal_id IS ? AND status = 'accepted'`);
  const apply = db.prepare(`UPDATE discussion_topics
    SET status = 'applied', accepted_at = COALESCE(accepted_at, updated_at), applied_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND kind = ? AND title = ? AND animal_id IS ? AND status = 'accepted'`);
  for (const topic of ACCEPTED_BIRD_TOPICS) {
    const metadata = [topic.id, topic.kind, topic.title, topic.animalId];
    const previous = accepted.get(...metadata);
    if (previous) {
      const appliedAt = nextTimestamp(previous.updated_at);
      apply.run(appliedAt, appliedAt, ...metadata);
    }
  }
}
