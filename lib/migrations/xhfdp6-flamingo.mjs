import { isDeepStrictEqual } from 'node:util';
import { TournamentEngine, finishFromConfirmedRound } from '../tournament.mjs';
import { gameplayAchievementEvents, GAMEPLAY_ACHIEVEMENTS } from '../gameplay-achievements.mjs';
import { NotificationStore } from '../notifications.mjs';

export const XHFDP6_FLAMINGO_REPAIR = '2026-10-22-xhfdp6-flamingo-v1';
const ROOM_ID = '6fe69516-191b-4765-ad60-6f6dab537399';
const EVENT_ID = 'xhfdp6-round-3-final-kill-12';
const OWNER = '唛唛唛朴#5320';
const KILLER = '彩虹丨孑然#5920';
const VICTIM = '目不转睛啊#5537';
const ACHIEVEMENT = 'mastermind_flamingo';
const check = (condition, message) => { if (!condition) throw new Error(message); };

/** A narrowly scoped historical repair, with a full baseline recomputation so
 * unrelated rule changes cannot silently rewrite an already settled game. */
export function planXhfDp6FlamingoRepair(source, at = new Date().toISOString()) {
  check(source?.id === ROOM_ID && source.joinCode === 'XHFDP6' && source.phase === 'finished'
    && source.rounds?.length === 3 && source.rounds.at(-1)?.number === 3, 'XHFDP6 已完赛三局记录不匹配');
  check(Number.isFinite(Date.parse(at)), '补录时间无效');
  const room = structuredClone(source), last = room.rounds.at(-1);
  check(last.confirmedAt && last.results?.length === 8, '第三局尚未确认或缺少结算记录');
  const playerId = name => {
    const matches = room.players.filter(player => player.name === name);
    check(matches.length === 1, `选手身份不唯一：${name}`);
    return matches[0].id;
  };
  const owner = playerId(OWNER), killer = playerId(KILLER), victim = playerId(VICTIM);
  const skill = last.skills.find(skill => skill.playerId === owner && skill.roleId === 25 && skill.status === 'approved');
  check(skill?.payload?.targetId === killer, '火烈鸟操纵对象不匹配');
  check(last.rankings[0] === killer && last.rankings[1] === victim, '补录双方不是决赛第一、二名');
  const oldOwner = last.results.find(result => result.playerId === owner);
  check(oldOwner?.adjustment === 2, '原火烈鸟裁判修正不是 +2，拒绝重复或覆盖后续修改');
  check(oldOwner.note === '技能修正', '原修正说明已变化，请重新核对');
  check(!last.combatEvents.some(event => event.id === EVENT_ID || (event.victimId === victim && event.lethal !== false)), '决赛击杀已存在或存在矛盾记录');
  check(last.combatEvents.every(event => Number(event.gameRound) <= 12), '存在晚于已确认第 12 回合决赛的战斗');

  // Reconstruct adjustments from immutable results; old archives omit the map.
  finishFromConfirmedRound(room);
  const engine = new TournamentEngine();
  engine.calculateSkills(room);
  check(isDeepStrictEqual(engine.results(room), last.results), '当前规则无法复现原局积分，拒绝更改');
  check(isDeepStrictEqual(engine.godResult(room), last.godResult), '当前规则无法复现原上帝积分，拒绝更改');
  room.current.adjustments[owner] = 0;
  room.current.notes[owner] = '';
  room.current.combatEvents.push({ id: EVENT_ID, killerId: killer, victimId: victim, damage: null,
    gameRound: 12, lethal: true, directRecorded: true, createdAt: at,
    historicalCorrection: XHFDP6_FLAMINGO_REPAIR });
  engine.calculateSkills(room);
  last.combatEvents = structuredClone(room.current.combatEvents);
  last.skillTrace = structuredClone(room.current.skillTrace);
  last.results = engine.results(room);
  last.godResult = engine.godResult(room, last.results);
  const entry = last.results.find(result => result.playerId === owner)?.trace.find(entry => entry.combatEventId === EVENT_ID && entry.requestId === skill.id);
  check(entry?.delta === 1.5, '补录未产生预期的火烈鸟 +1.5 技能分');
  const achievement = gameplayAchievementEvents(room).find(event => event.id === ACHIEVEMENT && event.name === OWNER && event.earnedAt === last.confirmedAt);
  check(achievement, '补录后仍不满足幕后凶手条件');

  room.totals = Object.fromEntries(Object.keys(room.totals).map(id => [id, 0]));
  for (const round of room.rounds) for (const result of [...round.results, ...(round.godResult ? [round.godResult] : [])]) {
    check(Number.isFinite(result.finalScore), '结算中含无效积分');
    room.totals[result.playerId] = (room.totals[result.playerId] ?? 0) + result.finalScore;
  }
  finishFromConfirmedRound(room);
  room.revision = (source.revision ?? 0) + 1;
  const changes = last.results.filter(result => {
    const old = source.rounds.at(-1).results.find(old => old.playerId === result.playerId);
    return ['skillScore', 'adjustment', 'finalScore'].some(key => result[key] !== old[key]);
  })
    .map(result => {
      const old = source.rounds.at(-1).results.find(old => old.playerId === result.playerId);
      return { name: room.players.find(player => player.id === result.playerId).name,
        before: { skillScore: old.skillScore, adjustment: old.adjustment, finalScore: old.finalScore, totalScore: source.totals[result.playerId] },
        after: { skillScore: result.skillScore, adjustment: result.adjustment, finalScore: result.finalScore, totalScore: room.totals[result.playerId] } };
    });
  return { room, achievement, report: { repairId: XHFDP6_FLAMINGO_REPAIR, joinCode: room.joinCode, round: 3, gameRound: 12,
    addedSkillScore: entry.delta, changes, achievement: { name: OWNER, id: ACHIEVEMENT, title: achievement.title, earnedAt: achievement.earnedAt } } };
}

/** Must run offline. Room, archive, original snapshot, unlock ledger and normal
 * achievement notification commit together, or none of them do. */
export function applyXhfDp6FlamingoRepair(db, at = new Date().toISOString()) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS room_data_repairs (
      id TEXT PRIMARY KEY, room_id TEXT NOT NULL, previous_state TEXT NOT NULL,
      repaired_at TEXT NOT NULL, report TEXT NOT NULL
    )`);
    const previous = db.prepare('SELECT report FROM room_data_repairs WHERE id=?').get(XHFDP6_FLAMINGO_REPAIR);
    if (previous) { db.exec('COMMIT'); return { applied: false, ...JSON.parse(previous.report) }; }
    const row = db.prepare('SELECT state FROM rooms WHERE id=?').get(ROOM_ID);
    check(row, '未找到 XHFDP6 原房间');
    const original = JSON.parse(row.state);
    const archived = db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(ROOM_ID);
    check(!archived || isDeepStrictEqual(JSON.parse(archived.state), original), '房间与归档内容不一致，拒绝覆盖');
    const { room, achievement, report } = planXhfDp6FlamingoRepair(original, at);
    const account = db.prepare('SELECT id FROM accounts WHERE name=? AND redeemed_invite_id IS NOT NULL').get(OWNER);
    check(account, '未找到已受邀的唛唛账户');
    const notifications = new NotificationStore(db, { now: () => Date.parse(at) });
    db.prepare('UPDATE rooms SET state=? WHERE id=?').run(JSON.stringify(room), room.id);
    if (archived) db.prepare('UPDATE account_match_history SET state=? WHERE room_id=?').run(JSON.stringify(room), room.id);
    db.prepare('INSERT OR IGNORE INTO account_achievement_events(account_id,tier,event_key,earned_at) VALUES(?,?,?,?)')
      .run(account.id, ACHIEVEMENT, achievement.eventKey, achievement.earnedAt);
    db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
      .run(account.id, ACHIEVEMENT, achievement.earnedAt);
    notifications.create({ recipientName: OWNER, kind: 'system', title: `获得成就 · ${achievement.title}`,
      body: GAMEPLAY_ACHIEVEMENTS[ACHIEVEMENT].description, url: '/profile#achievements',
      eventKey: `achievement:${ACHIEVEMENT}:history`, dedupePrefix: `achievement:${ACHIEVEMENT}:history` });
    db.prepare('INSERT INTO room_data_repairs(id,room_id,previous_state,repaired_at,report) VALUES(?,?,?,?,?)')
      .run(XHFDP6_FLAMINGO_REPAIR, room.id, row.state, at, JSON.stringify(report));
    db.exec('COMMIT');
    return { applied: true, ...report };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
