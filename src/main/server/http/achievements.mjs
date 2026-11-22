import { ZOO_CHAIR_ACHIEVEMENTS } from '#server/achievements/zoo-chair-achievements.mjs';
import { accountPlayerRounds } from '#server/accounts/account-stats.mjs';
import { GAMEPLAY_ACHIEVEMENTS, gameplayAchievementEvents } from '#server/achievements/gameplay-achievements.mjs';
import { COMMEMORATIVE_ACHIEVEMENTS, commemorativeAchievementEvents } from '#server/achievements/commemorative-achievements.mjs';
import { GOD_SERVICE_ACHIEVEMENTS, godServiceEvents } from '#server/achievements/god-bureau.mjs';

export function achievementNotification({ name, achievement, eventKey, dedupePrefix }) {
  return {
    recipientName: name, kind: 'system', title: `获得成就 · ${achievement.title}`,
    body: achievement.id === 'judge_tutorial' ? '你已完成裁判教程，裁判身份已解锁。'
      : achievement.id === 'player_tutorial' ? '你已完成选手教程，毕业认证已保存。'
      : GAMEPLAY_ACHIEVEMENTS[achievement.id] ? GAMEPLAY_ACHIEVEMENTS[achievement.id].description
      : COMMEMORATIVE_ACHIEVEMENTS[achievement.id] ? COMMEMORATIVE_ACHIEVEMENTS[achievement.id].description
      : ZOO_CHAIR_ACHIEVEMENTS[achievement.id] ? ZOO_CHAIR_ACHIEVEMENTS[achievement.id].description
      : GOD_SERVICE_ACHIEVEMENTS[achievement.id] ? GOD_SERVICE_ACHIEVEMENTS[achievement.id].description
      : achievement.id === 'co_creator' ? '你发起的议题首次被采纳，已获得「共同创作者」成就。'
      : `你已获得「${achievement.title}」身份，成就与邀请分发权限已更新。`,
    url: '/profile#achievements', eventKey, dedupePrefix,
  };
}

// historyOwner(account) names whose games count for the account; the server passes name leases.
export function createAchievements({ accounts, db, accountHistory, refreshCoins, observe, historyOwner = account => account.name }) {
  const reconcileGameplayAchievements = (name = null) => {
    // A renamed account also earns from games recorded under its earlier names.
    const owner = name === null ? null : historyOwner({ id: accounts.resolveHistoricalAccount?.(name), name });
    const owns = typeof owner?.owns === 'function' ? candidate => owner.owns(candidate.name, candidate.earnedAt)
      : candidate => candidate.name.normalize('NFC') === name.normalize('NFC');
    const candidates = Object.values(accountHistory().rooms).flatMap(room => gameplayAchievementEvents(observe(room)))
      .filter(candidate => name === null || owns(candidate))
      .sort((a, b) => Date.parse(a.earnedAt) - Date.parse(b.earnedAt));
    db.exec('BEGIN IMMEDIATE');
    try {
      accounts.grantGameplayAchievements(candidates);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const reconcileCommemorativeAchievements = (name = null) => {
    const candidates = commemorativeAchievementEvents(name);
    if (!candidates.length) return;
    db.exec('BEGIN IMMEDIATE');
    try {
      accounts.grantCommemorativeAchievements(candidates);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const reconcileGodService = () => {
    db.exec('BEGIN IMMEDIATE');
    try {
      accounts.grantGodService(godServiceEvents(accountHistory()));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  function reconcileJudgeCertifications() {
    let history;
    for (const account of db.prepare(`SELECT a.id,a.name FROM accounts a
      JOIN account_tutorial_completions t ON t.account_id = a.id AND t.mode = 'judge'
      WHERE NOT EXISTS (SELECT 1 FROM account_achievements g WHERE g.account_id = a.id AND g.tier = 'judge_tutorial')`).all()) {
      history ??= accountHistory();
      accounts.reconcileJudgeCertification(account.id, accountPlayerRounds(history, historyOwner(account)));
    }
  }

  function graduateTutorial(accountId, mode) {
    const account = accounts.profile(accountId);
    if (mode === 'judge' && !account.hasJudgeCertification) {
      const completedPlayerRounds = accountPlayerRounds(accountHistory(), historyOwner(account));
      if (completedPlayerRounds < 3) {
        const completion = accounts.recordTutorialPass(accountId, mode);
        return { id: 'judge_tutorial', title: '裁判教程毕业认证', pending: true,
          version: completion.version, completedAt: completion.completedAt,
          requiredPlayerRounds: 3, completedPlayerRounds,
          message: `领取裁判认证前须完成至少 3 局真实选手比赛，当前 ${completedPlayerRounds}/3 局。` };
      }
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const completion = accounts.recordTutorialPass(accountId, mode);
      const graduation = { ...accounts.grantTutorialAchievement(accountId, mode),
        version: completion.version, completedAt: completion.completedAt };
      if (refreshCoins && mode === 'player') graduation.refreshCoinReward = refreshCoins.rewardPlayerTutorial(accountId);
      db.exec('COMMIT');
      return graduation;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  // The room command's persistExtra owns this transaction, including notification
  // callbacks. Starting another transaction here would break settlement atomicity.
  function grantRoomAchievements(room) {
    accounts.grantGameplayAchievements(gameplayAchievementEvents(observe(room)));
    accounts.grantGodService(godServiceEvents(room));
    reconcileJudgeCertifications();
  }

  return { reconcileGameplayAchievements, reconcileCommemorativeAchievements, reconcileGodService,
    reconcileJudgeCertifications, graduateTutorial, grantRoomAchievements };
}
