/** Permanent event mementos are identity honors, never invitation grants. */
export const COMMEMORATIVE_ACHIEVEMENTS = Object.freeze({
  beta_cup_20261017_player: Object.freeze({
    id: 'beta_cup_20261017_player', title: '第一届动物园比赛 · 百兽同行', category: 'identity',
    description: '以选手身份参加第一届动物园比赛。\n八席同游，百兽同行。',
  }),
  beta_cup_20261017_judge: Object.freeze({
    id: 'beta_cup_20261017_judge', title: '第一届动物园比赛 · 星穹守望', category: 'identity',
    description: '以裁判身份参与第一届动物园比赛。\n守望战局，共赴星穹。',
  }),
});

export const COMMEMORATIVE_CAMPAIGN_STATUS = 'published';

// Confirmed historical rosters, including the two explicitly named assistant
// Gods. Freeze the recipients so a later room edit or visit cannot earn a
// closed event's memento. This manifest also supports accounts registered later.
export const COMMEMORATIVE_EVENTS = Object.freeze([
  Object.freeze({
    roomId: '075e8ee3-5c5e-4149-8711-2a5f50ee88df', roomCode: 'L5QYYK',
    earnedAt: '2026-10-17T05:28:08.779Z',
    players: Object.freeze(['目不转睛啊#5537', '被炸的鱼#5688', '木意#51658', '凤麒先生#5677',
      'Miss#56203', '彩虹丨流星#5519', 'zxy#53833', 'PinkYuDeer#5929']),
    judges: Object.freeze(['念你一代宗师#51999', 'MMM#5212']),
    podium: Object.freeze(['彩虹丨流星#5519', '目不转睛啊#5537', 'PinkYuDeer#5929']),
  }),
  Object.freeze({
    roomId: '1310dbf6-363c-403e-b6ac-3ecb50604b40', roomCode: 'BAYC6V',
    earnedAt: '2026-10-17T05:11:23.322Z',
    players: Object.freeze(['哥枕肩#5187', '沉默的大鹏#55135', '天道啊啊啊#5541', '四维#51547',
      'sunflower#52273', '脆之弱#5617', '战神至尊#51387', '八重樱吹雪#51273']),
    judges: Object.freeze(['TheViolinGuy#5127', '唛唛唛朴#5320']),
    podium: Object.freeze(['脆之弱#5617', 'sunflower#52273', '天道啊啊啊#5541']),
  }),
]);

export function commemorativeAchievementEvents(name = null, { includeDraft = false } = {}) {
  if (COMMEMORATIVE_CAMPAIGN_STATUS !== 'published' && !includeDraft) return [];
  return COMMEMORATIVE_EVENTS.flatMap(event => ['player', 'judge'].flatMap(role => {
    const id = `beta_cup_20261017_${role}`;
    return event[role === 'player' ? 'players' : 'judges'].map(recipient => ({
      id, name: recipient, earnedAt: event.earnedAt,
      eventKey: `commemoration:${event.roomId}:${role}`, roomId: event.roomId, roomCode: event.roomCode,
      ...(role === 'player' && event.podium.includes(recipient) ? { placement: event.podium.indexOf(recipient) + 1 } : {}),
    }));
  })).filter(event => name === null || event.name.normalize('NFC') === name.normalize('NFC'))
    .sort((a, b) => Date.parse(a.earnedAt) - Date.parse(b.earnedAt));
}

/** Only expose podium metadata after the corresponding ledger award exists. */
export function commemorativeAchievementDetails(id, name) {
  if (!Object.hasOwn(COMMEMORATIVE_ACHIEVEMENTS, id)) return {};
  const award = commemorativeAchievementEvents(name, { includeDraft: true }).find(event => event.id === id);
  return award?.placement ? { placement: award.placement } : {};
}
