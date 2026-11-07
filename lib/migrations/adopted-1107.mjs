import { roleIdForAnimal } from '../animal-keys.mjs';

// Rules 1107 implements these accepted proposals (adopted before 2026-11-06).
// Exact metadata avoids changing an unrelated topic that shares a title.
export const ADOPTED_1107_TOPICS = Object.freeze([
  { id: 'fffc3123-1d72-4384-a3e2-00b2a702dd71', kind: 'new', title: '百灵鸟', animalId: null, animalKey: 'lark' },
  { id: 'ca2f0028-39e5-400f-b3cf-323d07bb6125', kind: 'new', title: '犀牛', animalId: null, animalKey: 'rhino' },
  { id: '7a28cb2a-8690-416f-bf8f-4cc774a42544', kind: 'new', title: '考拉', animalId: null, animalKey: 'koala' },
  { id: '7c0260fd-ae53-4779-bc88-ef76951e0460', kind: 'new', title: '蜣螂', animalId: null, animalKey: 'dung-beetle' },
  { id: '65d295b5-4acc-45aa-ab93-484c1c17c47d', kind: 'new', title: '电鳗', animalId: null, animalKey: 'electric-eel' },
  { id: '8245bf08-7a1b-4966-9227-b262e99f5473', kind: 'new', title: '变色龙', animalId: null, animalKey: 'chameleon' },
  { id: '3d9ccfa8-7bf5-4260-9e7e-5166206e1b1c', kind: 'change', title: '苍鹰', animalId: roleIdForAnimal('goshawk', '1013'), animalKey: 'goshawk' },
  { id: '35be5f2f-c821-45ae-af59-5d5cf3971f54', kind: 'change', title: '提高得分门槛', animalId: roleIdForAnimal('dog', '1013'), animalKey: 'dog' },
  { id: '049a7d9c-6f3e-40bd-89e4-e31847f3eb79', kind: 'achievement', title: '八面落尘', animalId: null, achievementId: 'eight_sided_dust' },
].map(Object.freeze));

// Called inside the DiscussionStore startup transaction after schema upgrades.
export function applyAdopted1107Topics(db, nextTimestamp) {
  const accepted = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = ? AND title = ? AND animal_id IS ? AND status = 'accepted'`);
  const apply = db.prepare(`UPDATE discussion_topics
    SET status = 'applied', accepted_at = COALESCE(accepted_at, updated_at), applied_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND kind = ? AND title = ? AND animal_id IS ? AND status = 'accepted'`);
  for (const topic of ADOPTED_1107_TOPICS) {
    const metadata = [topic.id, topic.kind, topic.title, topic.animalId];
    const previous = accepted.get(...metadata);
    if (!previous) continue;
    const appliedAt = nextTimestamp(previous.updated_at);
    apply.run(appliedAt, appliedAt, ...metadata);
  }
}
