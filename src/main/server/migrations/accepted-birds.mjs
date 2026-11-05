// Version 1012 implements only these accepted proposals. Exact metadata avoids
// changing an unrelated topic that happens to share an animal name.
export const ACCEPTED_BIRD_TOPICS = Object.freeze([
  Object.freeze({ id: '5970b736-fea1-4cfb-a219-c0266c5490be', kind: 'new', title: '火烈鸟', animalId: null, roleId: 25 }),
  Object.freeze({ id: 'a6c630fd-109f-4899-ba8e-ad8c7bbee418', kind: 'change', title: '苍鹰技能优化', animalId: 16, roleId: 16 }),
  Object.freeze({ id: 'cc5c9057-ddfd-4d87-ae54-377a936c74fe', kind: 'change', title: '真正的同甘共苦', animalId: 19, roleId: 19 }),
  Object.freeze({ id: '59080eff-28b8-4c89-a9b6-d762dd0c59ee', kind: 'change', title: '鼠鼠被绑人吃鸡免疫', animalId: 3, roleId: 3 }),
  Object.freeze({ id: '37529dbe-5268-4882-96a6-79dd00fc387e', kind: 'change', title: '猜8人排名', animalId: 14, roleId: 14 }),
  Object.freeze({ id: '4a0acbb3-5b1b-4fd4-b16b-1ff57ec91d27', kind: 'new', title: '河豚', animalId: null, roleId: 26 }),
  Object.freeze({ id: 'c27fbf3a-6a9b-4928-be63-2864a3bcd1f1', kind: 'new', title: '狗', animalId: null, roleId: 27 }),
  Object.freeze({ id: '9a773477-cd99-47fa-88e0-a72957e00e10', kind: 'change', title: '修改技能发动时机', animalId: 1, roleId: 1 }),
  Object.freeze({ id: '5176a380-e97c-4dd8-a267-604956d9af9a', kind: 'new', title: '锦鲤', animalId: null, roleId: 28 }),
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
