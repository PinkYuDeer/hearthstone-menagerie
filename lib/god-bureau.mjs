import { cleanBattleTag } from './battletag.mjs';
import { businessTimestamp } from './business-time.mjs';
import { GOD_ROLE_ID } from './skills.mjs';

/** Permanent service honors. These never grant invitation or referee powers. */
export const GOD_SERVICE_ACHIEVEMENTS = Object.freeze(Object.fromEntries([
  ['apprentice', '见习上帝', 1, 'rare'],
  ['junior', '初级上帝', 5, 'uncommon'],
  ['senior', '资深上帝', 15, 'epic'],
  ['master', '宗师上帝', 30, 'legendary'],
].map(([key, title, minTournaments, rarity]) => {
  const id = `god_service_${key}`;
  return [id, Object.freeze({ id, title, category: 'identity', minTournaments, rarity,
    description: `累计以上帝或辅助裁判身份参与 ${minTournaments} 场已有确认结算的赛事，获得永久历史荣誉。` })];
})));

const finiteScore = value => typeof value === 'number' && Number.isFinite(value);
const timestamp = value => {
  const time = businessTimestamp(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

/** Prefer immutable settlement rosters; legacy rooms may only retain the room
 * roster and God result. Keep complete, case-sensitive BattleTags for matching. */
export function godServiceEvents(history) {
  // Demo engines retain this marker even when their current mode disables
  // tutorial examples. Neither tutorials nor test/observer runs are service.
  if (history && Object.hasOwn(history, 'tutorialExamples')) return [];
  const source = history?.rooms ?? history;
  const rooms = Array.isArray(source) ? source : source?.id ? [source] : Object.values(source ?? {});
  const events = new Map();
  for (const room of rooms) {
    if (!room || room.demo || room.liveTest || room.tutorial || typeof room.id !== 'string' || !room.id.trim()) continue;
    const rounds = (Array.isArray(room.rounds) ? room.rounds : []).filter(round => round?.confirmedAt);
    if (room.phase === 'finished' && room.current
      && !rounds.some(round => round.number === room.roundNumber)) {
      rounds.push({ ...room.current, number: room.roundNumber,
        confirmedAt: room.current.confirmedAt ?? room.finishedAt ?? room.updatedAt ?? room.createdAt });
    }
    for (const round of rounds) {
      if (!Number.isSafeInteger(round.number) || round.number < 1 || !finiteScore(round.godResult?.finalScore)) continue;
      const earnedAt = timestamp(round.confirmedAt);
      if (!earnedAt) continue;
      const primaryName = round.godResult.judgeName ?? round.god?.judgeName ?? room.god?.name ?? room.judgeName;
      const participants = Array.isArray(round.referees) ? round.referees : [
        { name: primaryName, role: 'god' },
        ...(Array.isArray(room.judges) ? room.judges : []).filter(judge => {
          const joinedAt = timestamp(judge?.joinedAt);
          return !joinedAt || joinedAt <= earnedAt;
        }).map(judge => ({ name: judge?.name, role: 'auxiliary' })),
      ];
      for (const participant of participants) {
        if (!['god', 'auxiliary'].includes(participant?.role)) continue;
        let name;
        try { name = cleanBattleTag(participant.name).normalize('NFC'); } catch { continue; }
        const key = JSON.stringify([room.id, round.number, name]);
        const existing = events.get(key);
        if (!existing || (existing.role === 'auxiliary' && participant.role === 'god')) {
          events.set(key, { name, roomId: room.id, round: round.number, earnedAt, role: participant.role });
        }
      }
    }
  }
  return [...events.values()].sort((a, b) => a.earnedAt.localeCompare(b.earnedAt)
    || a.roomId.localeCompare(b.roomId) || a.round - b.round || a.name.localeCompare(b.name));
}

/** Aggregate real settled appearances once for the entire directory. A person
 * can play and officiate in the same match; each room and round counts once. */
export function godBureauParticipation(history, { resolveOwner = null } = {}) {
  if (resolveOwner !== null && typeof resolveOwner !== 'function') throw new TypeError('resolveOwner must be a function');
  const events = new Map();
  const lastPlayed = new Map();
  const roleRank = { player: 0, auxiliary: 1, god: 2 };
  const remember = event => {
    let name;
    try { name = cleanBattleTag(event.name).normalize('NFC'); } catch { return; }
    const owner = resolveOwner ? resolveOwner(name, { ...event, at: event.earnedAt }) : name;
    if (typeof owner !== 'string' || !owner) return;
    if (event.role === 'player' && event.earnedAt > (lastPlayed.get(owner) ?? '')) lastPlayed.set(owner, event.earnedAt);
    const key = JSON.stringify([event.roomId, event.round, owner]);
    const existing = events.get(key);
    if (!existing || roleRank[event.role] > roleRank[existing.role]) events.set(key, { ...event, name, owner });
  };
  for (const event of godServiceEvents(history)) remember(event);
  if (!history || !Object.hasOwn(history, 'tutorialExamples')) {
    const source = history?.rooms ?? history;
    const rooms = Array.isArray(source) ? source : source?.id ? [source] : Object.values(source ?? {});
    for (const room of rooms) {
      if (!room || room.demo || room.liveTest || room.tutorial || typeof room.id !== 'string' || !room.id.trim()) continue;
      const players = new Map([
        ...Object.values(room.seatHistory ?? {}).map(player => ({ id: player?.playerId, name: player?.name })),
        ...Object.values(room.offlineDepartures ?? {}).map(departure => departure?.playerSnapshot),
        ...(room.formerPlayers ?? []), ...(room.players ?? []),
      ].filter(player => player?.id).map(player => [player.id, player]));
      const rounds = (Array.isArray(room.rounds) ? room.rounds : []).filter(round => round?.confirmedAt);
      if (room.phase === 'finished' && room.current && !rounds.some(round => round.number === room.roundNumber)) {
        rounds.push({ ...room.current, number: room.roundNumber,
          confirmedAt: room.current.confirmedAt ?? room.finishedAt ?? room.updatedAt ?? room.createdAt });
      }
      for (const round of rounds) {
        if (!Number.isSafeInteger(round.number) || round.number < 1) continue;
        const earnedAt = timestamp(round.confirmedAt);
        if (!earnedAt) continue;
        const results = Array.isArray(round.results) ? round.results : round.skillResults;
        for (const result of Array.isArray(results) ? results : []) {
          const pick = round.picks?.[result?.playerId] ?? result?.roleId;
          if (!finiteScore(result?.finalScore) || result.kind === 'god'
            || Number(typeof pick === 'object' ? pick?.roleId : pick) === GOD_ROLE_ID
            || result.playerId && result.playerId === (round.godResult?.playerId ?? room.god?.id)) continue;
          remember({ name: result.name ?? result.playerName ?? players.get(result.playerId)?.name,
            roomId: room.id, round: round.number, earnedAt, role: 'player' });
        }
      }
    }
  }
  const names = new Map();
  for (const event of events.values()) {
    if (!names.has(event.owner)) names.set(event.owner, { rooms: new Set(), rounds: new Set(), latest: null });
    const row = names.get(event.owner);
    row.rooms.add(event.roomId);
    row.rounds.add(JSON.stringify([event.roomId, event.round]));
    const previous = row.latest;
    if (!previous || event.earnedAt > previous.earnedAt || event.earnedAt === previous.earnedAt
      && (roleRank[event.role] > roleRank[previous.role] || roleRank[event.role] === roleRank[previous.role]
        && JSON.stringify([event.roomId, event.round]) > JSON.stringify([previous.roomId, previous.round]))) row.latest = event;
  }
  return new Map([...names].map(([name, row]) => [name, {
    totalParticipatedTournaments: row.rooms.size, totalParticipatedRounds: row.rounds.size,
    lastParticipatedAt: row.latest.earnedAt, lastParticipationRole: row.latest.role,
    lastPlayedAt: lastPlayed.get(name) ?? null,
  }]));
}
