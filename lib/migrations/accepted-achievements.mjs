// Match the implemented proposals exactly; preserve their authors, votes and text.
export const ACCEPTED_ACHIEVEMENT_TOPICS = Object.freeze([
  { id: 'e1a031bf-b369-4ffa-9e1f-50398a055c1d', kind: 'achievement', title: '黄金矿工', achievementId: 'golden_miner' },
  { id: 'be37af2e-8a7b-408d-9fd3-d1756b4b38f9', kind: 'achievement', title: '鹿灵守护', achievementId: 'deer_spirit_guardian' },
  { id: '30c35917-bc2e-4563-a532-fd8f10c7d501', kind: 'achievement', title: '森林之王', achievementId: 'king_of_forest' },
  { id: '2bc953b4-aed7-4603-a468-940e5692e601', kind: 'achievement', title: '白狼', achievementId: 'jungle_king_wolf' },
  { id: '57a21860-4de3-4084-aa66-759b21ede044', kind: 'mechanism', title: '新增成就', achievementId: 'being_targeted' },
].map(Object.freeze));

export function applyAcceptedAchievementTopics(db, nextTimestamp) {
  const find = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = ? AND title = ? AND animal_id IS NULL AND status = 'accepted'`);
  const apply = db.prepare(`UPDATE discussion_topics
    SET status = 'applied', accepted_at = COALESCE(accepted_at, updated_at), applied_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND kind = ? AND title = ? AND animal_id IS NULL AND status = 'accepted'`);
  for (const { id, kind, title } of ACCEPTED_ACHIEVEMENT_TOPICS) {
    const previous = find.get(id, kind, title);
    if (!previous) continue;
    const stamp = nextTimestamp(previous.updated_at);
    apply.run(stamp, stamp, id, kind, title);
  }
}
