/** Community honors are permanent identities, never invitation grants. */
export const ZOO_CHAIR_ACHIEVEMENTS = Object.freeze({
  zoo_chair: Object.freeze({
    id: 'zoo_chair', title: '动物园议长', category: 'identity',
    description: '共议百兽新章，守望动物园的每一个好点子。',
  }),
});

// This confirmed roster uses complete, case-sensitive BattleTags. A later
// registration can receive its honor without opening the award to new names.
export const ZOO_CHAIR_RECIPIENTS = Object.freeze([
  '凤麒先生#5677', 'VMABAW#5959', '四维#51547', 'PinkYuDeer#5929', '隐蔽之裤#566925',
  '大嘟丨落叶#5558', 'TheViolinGuy#5127', 'MMM#5212', '八重樱吹雪#51273', '目不转睛啊#5537',
  '念你一代宗师#51999',
  '灼眼的杀手#51183', '软又萌#5723',
]);

/** The savepoint also works inside registration or another caller transaction.
 * Existing honors replay their stable notification key so registered legacy
 * recipients and interrupted notification rollouts can be reconciled safely. */
export function grantZooChairAchievements(db, { name = null, now = () => Date.now(), onAchievement = () => {} } = {}) {
  const time = Number(now());
  if (!Number.isFinite(time)) throw new Error('Zoo chair award clock is invalid');
  const stamp = new Date(time).toISOString();
  const selected = name === null ? ZOO_CHAIR_RECIPIENTS : ZOO_CHAIR_RECIPIENTS.filter(recipient => recipient === name.normalize('NFC'));
  const accountByName = db.prepare('SELECT id,name,redeemed_invite_id FROM accounts WHERE name = ? COLLATE BINARY');
  const earned = db.prepare('SELECT earned_at FROM account_achievements WHERE account_id = ? AND tier = ?');
  const insert = db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)');
  const added = [];
  db.exec('SAVEPOINT zoo_chair_awards');
  try {
    for (const recipient of selected) {
      const account = accountByName.get(recipient);
      if (!account) continue;
      const inserted = insert.run(account.id, 'zoo_chair', stamp);
      const achievement = { ...ZOO_CHAIR_ACHIEVEMENTS.zoo_chair, earnedAt: earned.get(account.id, 'zoo_chair').earned_at };
      if (inserted.changes) added.push({ accountId: account.id, name: account.name, ...achievement });
      if (account.redeemed_invite_id) onAchievement({ accountId: account.id, name: account.name, achievement,
        eventKey: 'achievement:zoo_chair:history', dedupePrefix: 'achievement:zoo_chair:history' });
    }
    db.exec('RELEASE zoo_chair_awards');
    return added;
  } catch (error) {
    db.exec('ROLLBACK TO zoo_chair_awards; RELEASE zoo_chair_awards');
    throw error;
  }
}
