import { isAnimalKey } from "#server/engine/rules/ruleset.mjs";
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
const ANIMAL_NAMES = Object.freeze(Object.fromEntries(loadAllAnimals().map(animal => [animal.key, animal.catalog.name])));
import { compareStanding } from "#server/engine/standings.mjs";
import { historyIdentityKey } from "#server/accounts/history-participants.mjs";


const finite = value => typeof value === 'number' && Number.isFinite(value);
const emptySkillImpact = () => ({
  samples: 0, unknownSamples: 0, opponentSamples: 0,
  selfPositiveSamples: 0, opponentNegativeSamples: 0,
  averageSelfPositiveWhenScoring: null, averageOpponentNegativeWhenPenalizing: null,
  averageSelfPositive: null, averageSelfNegative: null,
  averageSelfNet: null,
  averageReceivedPositive: null, averageReceivedNegative: null,
  averageReceivedNet: null,
  averageOpponentPositive: null, averageOpponentNegative: null,
  averageOpponentNet: null,
  averageOpponentPerPersonPositive: null, averageOpponentPerPersonNegative: null,
  averageOpponentPerPersonNet: null,
  averageOpponentCount: null,
});
const score = value => finite(value) ? value : 0;
const average = (total, count) => count ? Math.round(total / count * 100) / 100 : 0;
const normalizedName = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
// A room the main site recorded also credits the seats it recorded there: a replaced or departed player.
const allRoomPlayers = (room, recorded = false) => {
  const players = new Map();
  const roster = room?.roster ?? {};
  for (const player of [...(roster.players ?? []), ...(roster.formerPlayers ?? []), ...(recorded ? [
    ...Object.values(roster.offlineDepartures ?? {}).map(departure => departure?.playerSnapshot),
    ...Object.values(roster.seatHistory ?? {}).map(seat => seat && { ...seat, id: seat.playerId }),
  ] : [])]) {
    if (player?.id && !players.has(player.id)) players.set(player.id, player);
  }
  return [...players.values()];
};
/** Read-only consumers also receive serialized state objects (test kits), not
 * only engine instances; prefer the engine view when it exists. */
const roomStates = engine => typeof engine?.roomStates === 'function' ? engine.roomStates() : engine?.rooms ?? {};
// A God seat without a borrowed animal is listed under its own key.
const GOD_KEY = 'god';
const animalName = animalKey => animalKey === GOD_KEY ? '上帝' : ANIMAL_NAMES[animalKey] ?? '未记录动物';
const roleNumber = value => isAnimalKey(value) ? value : null;
const ANIMAL_ORDER = Object.keys(ANIMAL_NAMES);
/** An account owns a recorded name while it held that name: `account.owns(name, at)`
 * follows renames and never hands a deleted owner's games to a later registrant.
 * A bare name compares recorded names only (isolated engines, unauthenticated sites). */
function ownership(account) {
  if (typeof account?.owns === 'function') return (name, at) => Boolean(normalizedName(name)) && account.owns(normalizedName(name), at ?? null);
  const accountName = normalizedName(account);
  return accountName ? name => normalizedName(name) === accountName : null;
}
/** Seat ownership in one room. Where the main site recorded a seat (`account.recorded(roomId)`), its
 * owner decides, exactly as the main site read it; any other seat falls back to the name rule. */
function seatOwnership(account, room, owns) {
  const recorded = typeof account?.recorded === 'function' ? account.recorded(room.id) : null;
  if (!recorded) return { recorded: false, seat: (role, actor, at) => owns(actor?.name, at) };
  return { recorded: true, seat: (role, actor, at, round = 0) => {
    const key = historyIdentityKey({ role, participantId: actor?.id ?? null, name: actor?.name, round });
    return recorded.has(key) ? recorded.get(key) === account.id : owns(actor?.name, at);
  } };
}
const animalOrder = key => { const index = ANIMAL_ORDER.indexOf(key); return index < 0 ? Infinity : index; };

function settledRounds(room) {
  return (room.games ?? []).filter(round => round.confirmedAt && Array.isArray(round.results))
    .sort((a, b) => a.number - b.number);
}

function ownSkillDetails(result) {
  const recipientIds = new Set([result.playerId]);
  if (result.kind === 'god' && result.boundPlayerId) recipientIds.add(result.boundPlayerId);
  const fields = ['animalKey', 'label', 'delta', 'effectRound', 'immune', 'attemptedDelta', 'reflected', 'originalDelta', 'turtleAdjusted', 'reflectionReward', 'nonScoreReflection', 'backlash'];
  return (Array.isArray(result.trace) ? result.trace : [])
    .filter(entry => recipientIds.has(entry.playerId) && finite(entry.delta))
    .map(entry => Object.fromEntries(fields.filter(field => Object.hasOwn(entry, field)).map(field => [field, structuredClone(entry[field])])));
}

function detailFor(room, round, result, god = false) {
  const animalKey = god
    ? roleNumber(result.borrowedAnimalKey) ?? GOD_KEY
    : roleNumber(round.records.draft.picks[result.playerId]);
  const detail = {
    round: round.number,
    animalKey,
    animal: animalName(animalKey),
    rank: Number.isInteger(result.rank) ? result.rank : null,
    baseScore: score(result.baseScore),
    skillScore: score(result.skillScore ?? result.skillDelta),
    adjustment: score(result.adjustment),
    finalScore: result.finalScore,
    skillDetails: ownSkillDetails(god ? { ...result, kind: 'god' } : result),
  };
  // Keep this attribution available to the aggregate builder without adding
  // an implementation field to the public match-detail JSON shape.
  Object.defineProperty(detail, 'kind', { value: god ? 'god' : 'player', enumerable: false });
  // Frozen when the game was archived; this page never re-attributes a finished game.
  Object.defineProperty(detail, 'skillImpact', { value: (god ? round.statistics?.godImpact : round.statistics?.impacts?.[result.playerId]) ?? null,
    enumerable: false });
  return detail;
}

function standingsFor(room, rounds) {
  const participants = [...(room.roster.players ?? []), ...(room.roster?.god ? [room.roster?.god] : [])];
  const stats = new Map(participants.map(({ id }) => [id, { total: 0, highest: null, scores: Array(rounds.length).fill(null) }]));
  for (const [index, round] of rounds.entries()) {
    for (const result of [...round.results, ...(round.godResult ? [round.godResult] : [])]) {
      const stat = stats.get(result.playerId);
      if (!stat || !finite(result.finalScore)) continue;
      stat.total += result.finalScore;
      stat.highest = stat.highest == null ? result.finalScore : Math.max(stat.highest, result.finalScore);
      stat.scores[index] = result.finalScore;
    }
  }
  return stats;
}

function accountMatches(engine, account) {
  const matches = [];
  const owns = ownership(account);
  if (!owns || engine?.options?.isolatedDemo === true) return matches;
  const rooms = Object.values(roomStates(engine)).sort((a, b) => String(b.meta?.createdAt ?? '').localeCompare(String(a.meta?.createdAt ?? '')) || String(a.id).localeCompare(String(b.id)));
  for (const room of rooms) {
    if (room.meta?.testRoom?.enabled) continue;
    const createdAt = room.meta?.createdAt ?? null;
    const { recorded, seat } = seatOwnership(account, room, owns);
    const players = allRoomPlayers(room, recorded).filter(player => seat('player', player, player.joinedAt ?? createdAt));
    const playerIds = new Set(players.map(player => player.id));
    const rounds = settledRounds(room);
    const godOf = round => ({ id: round.godResult.playerId ?? room.roster?.god?.id,
      name: round.godResult.judgeName ?? room.roster?.god?.name ?? room.roster?.creator?.name });
    const ownedGodRounds = rounds.filter(round => round.godResult && seat('god', godOf(round), round.confirmedAt, round.number));
    const isGod = Boolean(room.roster?.god) && seat('god', room.roster.god, createdAt) || ownedGodRounds.length > 0;
    const isJudge = (room.roster?.judges ?? []).some(judge => seat('judge', judge, judge.joinedAt ?? createdAt))
      || seat('judge', { name: room.roster?.creator?.name }, createdAt)
      || rounds.some(round => (round.records?.decisions?.referees ?? []).some(referee => seat('judge', referee, round.confirmedAt, round.number)));
    if (!players.length && !isGod && !isJudge) continue;
    const details = [];
    const roleDetails = { player: [], god: [] };
    for (const round of rounds) {
      for (const result of round.results) {
        if (playerIds.has(result.playerId) && finite(result.finalScore)
          && result.kind !== 'god') {
          const detail = detailFor(room, round, result);
          details.push(detail);
          roleDetails.player.push(detail);
        }
      }
      if (ownedGodRounds.includes(round) && finite(round.godResult.finalScore)) {
        const detail = detailFor(room, round, round.godResult, true);
        details.push(detail);
        roleDetails.god.push(detail);
      }
    }
    const totalScore = details.reduce((sum, detail) => sum + detail.finalScore, 0);
    const role = players.length ? 'player' : isGod ? 'god' : 'judge';
    const stats = standingsFor(room, rounds);
    const participantId = players[0]?.id ?? (isGod ? room.roster?.god?.id : null);
    const standing = stats.get(participantId);
    // A transferred God seat is one tournament participant, but its old and
    // new owners have separate personal histories. Do not give either owner's
    // partial personal score the seat's final tournament place.
    const godSeatTransferred = !players.length && isGod && rounds.some(round => round.godResult && !ownedGodRounds.includes(round));
    const place = details.length && standing && !godSeatTransferred
      ? 1 + [...stats.values()].filter(other => compareStanding(other, standing) > 0).length
      : null;
    const tied = place !== null && [...stats.values()].filter(other => compareStanding(other, standing) === 0).length > 1;
    const usedAnimals = [];
    for (const detail of details) {
      if (!usedAnimals.some(animal => animal.animalKey === detail.animalKey)) usedAnimals.push({ animalKey: detail.animalKey, name: detail.animal });
    }
    const rolePlaces = {
      player: roleDetails.player.length && stats.get(players[0]?.id)
        ? 1 + [...stats.values()].filter(other => compareStanding(other, stats.get(players[0].id)) > 0).length : null,
      god: roleDetails.god.length && stats.get(room.roster?.god?.id) && !((isGod) && rounds.some(round => round.godResult && !ownedGodRounds.includes(round)))
        ? 1 + [...stats.values()].filter(other => compareStanding(other, stats.get(room.roster?.god?.id)) > 0).length : null,
    };
    const roleTieds = {
      player: rolePlaces.player !== null && [...stats.values()].filter(other => compareStanding(other, stats.get(players[0]?.id)) === 0).length > 1,
      god: rolePlaces.god !== null && [...stats.values()].filter(other => compareStanding(other, stats.get(room.roster?.god?.id)) === 0).length > 1,
    };
    matches.push({
      roomId: room.id,
      joinCode: room.meta?.joinCode ?? null,
      title: room.meta?.title,
      status: room.meta?.phase,
      role,
      roles: [players.length ? 'player' : null, isGod ? 'god' : null].filter(Boolean),
      rounds: details.length,
      totalScore,
      place,
      tied,
      animals: usedAnimals,
      details,
    });
    Object.defineProperties(matches.at(-1), {
      rolePlaces: { value: rolePlaces },
      roleTieds: { value: roleTieds },
    });
  }
  return matches;
}

function animalHistory(matches, includeMatches = false) {
  const animals = new Map();
  for (const match of matches) {
    const matchDetails = new Map();
    for (const detail of match.details) {
      const item = animals.get(detail.animalKey) ?? { animalKey: detail.animalKey, name: detail.animal, uses: 0, wins: 0, totalScore: 0, averageScore: 0, ...(includeMatches ? { matches: [] } : {}) };
      item.uses++;
      item.wins += detail.rank === 1 ? 1 : 0;
      item.totalScore += detail.finalScore;
      animals.set(detail.animalKey, item);
      if (includeMatches) {
        const details = matchDetails.get(detail.animalKey) ?? [];
        details.push(detail);
        matchDetails.set(detail.animalKey, details);
      }
    }
    for (const [animalKey, details] of matchDetails) {
      const item = animals.get(animalKey);
      item.matches.push({
        ...match,
        rounds: details.length,
        totalScore: details.reduce((sum, detail) => sum + detail.finalScore, 0),
        animals: [{ animalKey, name: item.name }],
        details,
      });
    }
  }
  return [...animals.values()].map(item => ({ ...item, averageScore: average(item.totalScore, item.uses) }))
    .sort((a, b) => b.uses - a.uses || animalOrder(a.animalKey) - animalOrder(b.animalKey));
}

function roleSummary(matches, kind) {
  const summary = { tournaments: 0, rounds: 0, wins: 0, placementSamples: 0, topFour: 0, totalScore: 0, averageScore: 0,
    averageRank: null, highestScore: null, lowestScore: null,
    baseScore: 0, skillScore: 0, winRate: null, topFourRate: null, skillImpact: emptySkillImpact() };
  let rankTotal = 0;
  const impactTotals = { selfPositive: 0, selfNegative: 0, receivedPositive: 0, receivedNegative: 0,
    opponentPositive: 0, opponentNegative: 0, opponentCount: 0 };
  for (const match of matches) {
    if (match.roles.includes(kind)) summary.tournaments++;
    for (const detail of match.details) {
      if (detail.kind !== kind) continue;
      if (detail.skillImpact == null) summary.skillImpact.unknownSamples++;
      else {
        summary.skillImpact.samples++;
        summary.skillImpact.selfPositiveSamples += detail.skillImpact.selfPositiveCount;
        summary.skillImpact.opponentNegativeSamples += detail.skillImpact.opponentNegativeCount;
        for (const key of Object.keys(impactTotals)) impactTotals[key] += detail.skillImpact[key];
      }
      summary.rounds++;
      summary.totalScore += detail.finalScore;
      summary.baseScore += detail.baseScore;
      summary.skillScore += detail.skillScore + detail.adjustment;
      summary.highestScore = summary.highestScore === null ? detail.finalScore : Math.max(summary.highestScore, detail.finalScore);
      summary.lowestScore = summary.lowestScore === null ? detail.finalScore : Math.min(summary.lowestScore, detail.finalScore);
      if (Number.isInteger(detail.rank) && detail.rank >= 1 && detail.rank <= 8) {
        summary.placementSamples++;
        rankTotal += detail.rank;
        if (detail.rank === 1) summary.wins++;
        if (detail.rank <= 4) summary.topFour++;
      }
    }
  }
  summary.averageScore = average(summary.totalScore, summary.rounds);
  summary.skillImpact.opponentSamples = impactTotals.opponentCount;
  if (summary.skillImpact.selfPositiveSamples) {
    summary.skillImpact.averageSelfPositiveWhenScoring = average(impactTotals.selfPositive, summary.skillImpact.selfPositiveSamples);
  }
  if (summary.skillImpact.opponentNegativeSamples) {
    summary.skillImpact.averageOpponentNegativeWhenPenalizing = average(impactTotals.opponentNegative, summary.skillImpact.opponentNegativeSamples);
  }
  if (summary.skillImpact.opponentSamples) {
    summary.skillImpact.averageOpponentPerPersonPositive = average(impactTotals.opponentPositive, summary.skillImpact.opponentSamples);
    summary.skillImpact.averageOpponentPerPersonNegative = average(impactTotals.opponentNegative, summary.skillImpact.opponentSamples);
    summary.skillImpact.averageOpponentPerPersonNet = average(impactTotals.opponentPositive + impactTotals.opponentNegative, summary.skillImpact.opponentSamples);
  }
  if (summary.skillImpact.samples) {
    for (const [key, total] of Object.entries(impactTotals)) {
      summary.skillImpact[`average${key[0].toUpperCase()}${key.slice(1)}`] = average(total, summary.skillImpact.samples);
    }
    // Round the original net once; adding rounded component means loses cents.
    for (const direction of ['self', 'received', 'opponent']) {
      const net = impactTotals[`${direction}Positive`] + impactTotals[`${direction}Negative`];
      summary.skillImpact[`average${direction[0].toUpperCase()}${direction.slice(1)}Net`] = average(net, summary.skillImpact.samples);
    }
  }
  if (summary.placementSamples) {
    summary.averageRank = average(rankTotal, summary.placementSamples);
    summary.winRate = average(summary.wins * 100, summary.placementSamples);
    summary.topFourRate = average(summary.topFour * 100, summary.placementSamples);
  }
  return summary;
}

/** Account-owned, confirmed score history; never returns room/session objects. */
export function accountStats(engine, account, { includeAnimals = true, includeMatches = true, page, pageSize = 10, score: scoreFilter = 'all', role = 'all' } = {}) {
  if (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1)) {
    throw new RangeError('赛事分页参数须为正整数');
  }
  if (!['all', 'scored'].includes(scoreFilter) || !['all', 'player', 'god'].includes(role)) {
    throw new RangeError('赛事筛选参数无效');
  }
  const matches = accountMatches(engine, account);
  const summary = {
    tournaments: matches.length,
    rounds: matches.reduce((sum, match) => sum + match.rounds, 0),
    wins: matches.reduce((sum, match) => sum + match.details.filter(detail => detail.rank === 1).length, 0),
    totalScore: matches.reduce((sum, match) => sum + match.totalScore, 0),
    averageScore: 0,
  };
  summary.averageScore = average(summary.totalScore, summary.rounds);
  const roleSummaries = Object.fromEntries(['player', 'god'].map(kind => [kind, roleSummary(matches, kind)]));
  if (!includeMatches) return { summary, roleSummaries, ...(includeAnimals ? { animals: animalHistory(matches) } : {}) };
  const roleMatches = matches
    .filter(match => role === 'all' || (match.roles ?? [match.role]).includes(role))
    .map(match => {
      if (role === 'all') return match;
      const details = match.details.filter(detail => detail.kind === role);
      const animals = [];
      for (const detail of details) if (!animals.some(animal => animal.animalKey === detail.animalKey)) animals.push({ animalKey: detail.animalKey, name: detail.animal });
      return {
        ...match,
        role,
        roles: [role],
        rounds: details.length,
        totalScore: details.reduce((sum, detail) => sum + score(detail.finalScore), 0),
        place: match.rolePlaces && Object.hasOwn(match.rolePlaces, role) ? match.rolePlaces[role] : match.place,
        tied: match.roleTieds && Object.hasOwn(match.roleTieds, role) ? match.roleTieds[role] : match.tied,
        animals,
        details,
      };
    });
  const filteredMatches = roleMatches.filter(match => scoreFilter === 'all' || match.details.length > 0);
  const result = { summary, roleSummaries, ...(includeAnimals ? { animals: animalHistory(matches) } : {}), matches: filteredMatches };
  if (page !== undefined) {
    const pageCount = Math.max(1, Math.ceil(filteredMatches.length / pageSize));
    const currentPage = Math.min(page, pageCount);
    result.matches = filteredMatches.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    result.pagination = { page: currentPage, pageSize, total: filteredMatches.length, pageCount };
  }
  return result;
}

/** Confirmed real player games, used as the prerequisite for referee certification. */
export function accountPlayerRounds(engine, account) {
  const owns = ownership(account);
  // Tutorials use isolated demo engines, marked by their construction options.
  if (!owns || !engine || engine.options?.isolatedDemo === true) return 0;
  let count = 0;
  for (const room of Object.values(roomStates(engine))) {
    if (room.meta?.testMode?.demo || room.meta?.testRoom?.enabled) continue;
    const { recorded, seat } = seatOwnership(account, room, owns);
    const playerIds = new Set(allRoomPlayers(room, recorded)
      .filter(player => seat('player', player, player.joinedAt ?? room.meta?.createdAt))
      .map(player => player.id));
    if (!playerIds.size) continue;
    const countedRounds = new Set();
    for (const round of settledRounds(room)) {
      if (!Number.isInteger(round.number) || round.number < 1 || countedRounds.has(round.number)) continue;
      const played = round.results.some(result => playerIds.has(result.playerId)
        && finite(result.finalScore) && result.kind !== 'god');
      if (played) {
        countedRounds.add(round.number);
        count++;
      }
    }
  }
  return count;
}

/** Called only when an account explicitly opens its used-animal history. */
export function accountAnimals(engine, account) {
  return { animals: animalHistory(accountMatches(engine, account), true) };
}
