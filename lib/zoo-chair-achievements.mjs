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

/** Read-only lookup for both the website and the operator's migration tool.
 * The initial name lease identifies the intended person after rename; released
 * names never carry this permanent honor to a new account. */
export function zooChairRecipientAccountId(db, name) {
  const registry = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_name_history'").get();
  const lifecycle = db.prepare('PRAGMA table_info(accounts)').all().some(column => column.name === 'status');
  const active = lifecycle ? " AND status='active'" : '';
  if (!registry) return db.prepare(`SELECT id FROM accounts WHERE name=? COLLATE BINARY${active}`).get(name)?.id ?? null;
  const owners = db.prepare(`SELECT DISTINCT account_id FROM account_name_history WHERE name=?
    AND claimed_at='0001-01-01T00:00:00.000Z' LIMIT 2`).all(name);
  if (owners.length !== 1) return null;
  return db.prepare(`SELECT id FROM accounts WHERE id=?${active}`).get(owners[0].account_id)?.id ?? null;
}

/** The savepoint also works inside registration or another caller transaction.
 * Existing honors replay their stable notification key so registered legacy
 * recipients and interrupted notification rollouts can be reconciled safely. */
export function grantZooChairAchievements(db, { name = null, now = () => Date.now(), onAchievement = () => {}, resolveAccountId = recipient => zooChairRecipientAccountId(db, recipient) } = {}) {
  const time = Number(now());
  if (!Number.isFinite(time)) throw new Error('Zoo chair award clock is invalid');
  const stamp = new Date(time).toISOString();
  const selected = name === null ? ZOO_CHAIR_RECIPIENTS : ZOO_CHAIR_RECIPIENTS.filter(recipient => recipient === name.normalize('NFC'));
  const accountByName = db.prepare('SELECT id,name,redeemed_invite_id FROM accounts WHERE name = ? COLLATE BINARY');
  const lifecycle = db.prepare('PRAGMA table_info(accounts)').all().some(column => column.name === 'status');
  const accountById = db.prepare(`SELECT id,name,redeemed_invite_id FROM accounts WHERE id=?${lifecycle ? " AND status='active'" : ''}`);
  const earned = db.prepare('SELECT earned_at FROM account_achievements WHERE account_id = ? AND tier = ?');
  const insert = db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)');
  const added = [];
  db.exec('SAVEPOINT zoo_chair_awards');
  try {
    for (const recipient of selected) {
      const id = resolveAccountId?.(recipient);
      const account = resolveAccountId
        ? id && accountById.get(id)
        : accountByName.get(recipient);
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
