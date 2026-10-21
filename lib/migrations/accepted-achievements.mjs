import { applyAchievementStatisticsTopic } from './achievement-statistics-topic.mjs';

// Match the implemented proposals exactly; preserve their authors, votes and text.
export const ACCEPTED_ACHIEVEMENT_TOPICS = Object.freeze([
  { id: 'e1a031bf-b369-4ffa-9e1f-50398a055c1d', kind: 'achievement', title: '黄金矿工', achievementId: 'golden_miner' },
  { id: 'be37af2e-8a7b-408d-9fd3-d1756b4b38f9', kind: 'achievement', title: '鹿灵守护', achievementId: 'deer_spirit_guardian' },
  { id: '30c35917-bc2e-4563-a532-fd8f10c7d501', kind: 'achievement', title: '森林之王', achievementId: 'king_of_forest' },
  { id: '2bc953b4-aed7-4603-a468-940e5692e601', kind: 'achievement', title: '白狼', achievementId: 'jungle_king_wolf' },
  { id: '57a21860-4de3-4084-aa66-759b21ede044', kind: 'mechanism', title: '新增成就', achievementId: 'being_targeted' },
].map(Object.freeze));

// Keep the original five-proposal contract above. These later implementations
// also rename their proposals, and must still describe the confirmed request.
export const NEW_ACHIEVEMENT_TOPICS = Object.freeze([
  { id: '66f2b994-558e-40a3-9451-d937fc0ceb0f', title: '国宝的祝福', appliedTitle: '救世英熊', animalName: '熊猫吃鸡', body: '熊猫吃鸡，全员加分', achievementId: 'panda_savior' },
  { id: '147657f5-1d56-44a3-8e64-86e36bf81a74', title: '别惹我，懒得动', appliedTitle: '龟息大法', animalName: '抵消扣分', body: '乌龟被抵消的扣分，大于等于3分', achievementId: 'turtle_breath' },
  { id: '2500fe92-9d6b-4e19-b9ef-388550a21798', title: '天选之子', appliedTitle: '天选之子', animalName: '双六加分', body: '双六，触发隐藏彩蛋', achievementId: 'chosen_one_koi' },
  { id: 'dd0dd88f-9919-45ed-9fed-732e56ccd061', title: '你们不配让我爆！', appliedTitle: '拆弹专家', animalName: '河豚夺冠', body: '河豚在游戏中吃鸡夺冠，未触发技能', achievementId: 'bomb_defusal_expert', allowPending: true },
  { id: 'c422a6ac-5b33-48e1-9b3f-7b183ed7c142', title: '王者落幕', appliedTitle: '王者落幕', animalName: '谁都不配杀我，除了我自己！！', body: '狮子发动技能裁决到自己', achievementId: 'fallen_lion_king' },
  { id: '0208e2be-a59d-4969-8574-fced078361b7', title: '本局NPC', appliedTitle: 'NPC，你好！', animalName: '背景板', body: '在BO2及以上游戏里，你既没被加过分，也没被扣过分', achievementId: 'hello_npc' },
  { id: '3c399dac-6e3a-483e-8080-640ee8cb46a2', title: '幕后凶手', appliedTitle: '幕后凶手', animalName: '操纵大师', body: '被火烈鸟操纵的角色本局击杀3人及以上', achievementId: 'mastermind_flamingo' },
  { id: '2ebf8fd0-21eb-44f9-b068-0e759b6de273', title: '狗', appliedTitle: '逆转乾坤', animalName: '逆转乾坤', body: '当狗能以被击杀的状态下连续获得积分直至吃鸡', achievementId: 'comeback_dog' },
].map(Object.freeze));

// DiscussionStore calls this inside its startup transaction.
export function applyAcceptedAchievementTopics(db, nextTimestamp) {
  applyAchievementStatisticsTopic(db, nextTimestamp);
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

  const confirmed = db.prepare(`SELECT updated_at FROM discussion_topics
    WHERE id = ? AND kind = 'achievement' AND request_type = 'new' AND title = ?
      AND animal_id IS NULL AND animal_name = ? AND body = ? AND status IN ('accepted', ?)`);
  const applyConfirmed = db.prepare(`UPDATE discussion_topics
    SET title = ?, status = 'applied',
      accepted_at = COALESCE(accepted_at, CASE WHEN status = 'pending' THEN ? ELSE updated_at END),
      applied_at = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND kind = 'achievement' AND request_type = 'new' AND title = ?
      AND animal_id IS NULL AND animal_name = ? AND body = ? AND status IN ('accepted', ?)`);
  for (const topic of NEW_ACHIEVEMENT_TOPICS) {
    const metadata = [topic.id, topic.title, topic.animalName, topic.body, topic.allowPending ? 'pending' : 'accepted'];
    const previous = confirmed.get(...metadata);
    if (!previous) continue;
    const stamp = nextTimestamp(previous.updated_at);
    applyConfirmed.run(topic.appliedTitle, stamp, stamp, stamp, ...metadata);
  }
  // The normal reconcileQuotaRewards() call snapshots every applied proposal,
  // including the explicitly confirmed pending one, then replays the reward
  // ledger. Do not create a second reward path or replace an existing snapshot.
}
