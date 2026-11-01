import { ROLE_NAMES, GOD_ROLE_ID } from './skills.mjs';
import { compareStanding } from './standings.mjs';
import { accountRoundSkillImpact, emptySkillImpact } from './skill-impact.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const score = value => finite(value) ? value : 0;
const average = (total, count) => count ? Math.round(total / count * 100) / 100 : 0;
const normalizedName = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const allRoomPlayers = room => {
  const players = new Map();
  for (const player of [...(room?.players ?? []), ...(room?.formerPlayers ?? []),
    ...Object.values(room?.offlineDepartures ?? {}).map(departure => departure?.playerSnapshot),
    ...Object.values(room?.seatHistory ?? {}).map(player => ({ ...player, id: player?.playerId })),
    ...(room?.rounds ?? []).flatMap(round => round.players ?? [])]) {
    if (player?.id && !players.has(player.id)) players.set(player.id, player);
  }
  return [...players.values()];
};
const animalName = roleId => roleId === GOD_ROLE_ID ? '上帝' : ROLE_NAMES[roleId] ?? '未记录动物';

function ownsActor(engine, account, room, role, actor, round = 0) {
  // The string form remains for isolated engines and historical unit fixtures.
  // Authenticated production callers pass an account object and fail closed
  // when neither the ownership ledger nor an explicit account ID is present.
  if (typeof account === 'string') return Boolean(normalizedName(account)) && normalizedName(actor?.name) === normalizedName(account);
  if (!account?.id || !actor) return false;
  if (typeof engine?.accountIdentityOwner === 'function') return engine.accountIdentityOwner(room.id, {
    role, participantId: actor.id ?? null, name: actor.name, round,
  }) === account.id;
  return actor.accountId === account.id;
}

function godActor(room, round = null) {
  if (!round) return room.god;
  return { id: round.godResult?.playerId ?? room.god?.id,
    name: round.godResult?.judgeName ?? round.god?.judgeName ?? room.god?.name ?? room.judgeName,
    accountId: round.godResult?.accountId };
}

const hasIdentity = account => typeof account === 'string' ? Boolean(normalizedName(account)) : Boolean(account?.id);
const roleNumber = value => {
  const id = Number(typeof value === 'object' && value ? value.roleId : value);
  return Number.isInteger(id) && id > 0 && id <= GOD_ROLE_ID ? id : null;
};

function settledRounds(engine, room) {
  const rounds = (room.rounds ?? []).filter(round => round.confirmedAt && Array.isArray(round.results));
  // Current is usually a duplicate of the final archived round. Older saved
  // finished rooms can instead retain the final settlement only in current.
  if (room.phase === 'finished' && room.current && !rounds.some(round => round.number === room.roundNumber)) {
    let results = room.current.results;
    if (!Array.isArray(results) && Array.isArray(room.current.skillResults) && room.current.skillResults.length) {
      if (typeof engine.results === 'function') {
        try { results = engine.results(room); } catch { /* An incomplete legacy current is not a result. */ }
      } else results = room.current.skillResults;
    }
    if (Array.isArray(results) && results.some(result => finite(result.finalScore))) {
      rounds.push({ ...room.current, number: room.roundNumber, results });
    }
  }
  return [...rounds].sort((a, b) => a.number - b.number);
}

function ownSkillDetails(result) {
  const recipientIds = new Set([result.playerId]);
  if (result.kind === 'god' && result.boundPlayerId) recipientIds.add(result.boundPlayerId);
  const fields = ['roleId', 'label', 'delta', 'effectRound', 'immune', 'attemptedDelta', 'reflected', 'originalDelta', 'turtleAdjusted', 'reflectionReward', 'nonScoreReflection', 'backlash'];
  return (Array.isArray(result.trace) ? result.trace : [])
    .filter(entry => recipientIds.has(entry.playerId) && finite(entry.delta))
    .map(entry => Object.fromEntries(fields.filter(field => Object.hasOwn(entry, field)).map(field => [field, structuredClone(entry[field])])));
}

function detailFor(room, round, result, god = false) {
  const roleId = god
    ? roleNumber(result.borrowedRoleId ?? round.god?.borrowedRoleId) ?? GOD_ROLE_ID
    : roleNumber(round.picks?.[result.playerId] ?? result.roleId);
  const detail = {
    round: round.number,
    roleId,
    animal: animalName(roleId),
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
  Object.defineProperty(detail, 'skillImpact', { value: accountRoundSkillImpact(room, round, result, god), enumerable: false });
  return detail;
}

function standingsFor(room, rounds) {
  const participants = [...(room.players ?? []), ...(room.god ? [room.god] : [])];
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
  if (!hasIdentity(account)) return matches;
  const rooms = Object.values(engine?.rooms ?? {}).sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || String(a.id).localeCompare(String(b.id)));
  for (const room of rooms) {
    const players = allRoomPlayers(room).filter(player => ownsActor(engine, account, room, 'player', player));
    const playerIds = new Set(players.map(player => player.id));
    const rounds = settledRounds(engine, room);
    const ownedGodRounds = rounds.filter(round => round.godResult && ownsActor(engine, account, room, 'god', godActor(room, round), round.number));
    const isGod = ownsActor(engine, account, room, 'god', godActor(room)) || ownedGodRounds.length > 0;
    const isJudge = (room.judges ?? []).some(judge => ownsActor(engine, account, room, 'judge', judge))
      || ownsActor(engine, account, room, 'judge', { name: room.judgeName })
      || rounds.some(round => (round.referees ?? []).some(referee => ownsActor(engine, account, room, 'judge', referee, round.number)));
    if (!players.length && !isGod && !isJudge) continue;
    const details = [];
    const roleDetails = { player: [], god: [] };
    for (const round of rounds) {
      for (const result of round.results) {
        if (playerIds.has(result.playerId) && finite(result.finalScore)
          && result.kind !== 'god'
          && roleNumber(round.picks?.[result.playerId] ?? result.roleId) !== GOD_ROLE_ID) {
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
    const participantId = players[0]?.id ?? (isGod ? room.god?.id : null);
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
      if (!usedAnimals.some(animal => animal.roleId === detail.roleId)) usedAnimals.push({ roleId: detail.roleId, name: detail.animal });
    }
    const rolePlaces = {
      player: roleDetails.player.length && stats.get(players[0]?.id)
        ? 1 + [...stats.values()].filter(other => compareStanding(other, stats.get(players[0].id)) > 0).length : null,
      god: roleDetails.god.length && stats.get(room.god?.id) && !((isGod) && rounds.some(round => round.godResult && !ownedGodRounds.includes(round)))
        ? 1 + [...stats.values()].filter(other => compareStanding(other, stats.get(room.god.id)) > 0).length : null,
    };
    const roleTieds = {
      player: rolePlaces.player !== null && [...stats.values()].filter(other => compareStanding(other, stats.get(players[0]?.id)) === 0).length > 1,
      god: rolePlaces.god !== null && [...stats.values()].filter(other => compareStanding(other, stats.get(room.god?.id)) === 0).length > 1,
    };
    matches.push({
      roomId: room.id,
      joinCode: room.joinCode ?? null,
      title: room.title,
      status: room.phase,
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
      const item = animals.get(detail.roleId) ?? { roleId: detail.roleId, name: detail.animal, uses: 0, wins: 0, totalScore: 0, averageScore: 0, ...(includeMatches ? { matches: [] } : {}) };
      item.uses++;
      item.wins += detail.rank === 1 ? 1 : 0;
      item.totalScore += detail.finalScore;
      animals.set(detail.roleId, item);
      if (includeMatches) {
        const details = matchDetails.get(detail.roleId) ?? [];
        details.push(detail);
        matchDetails.set(detail.roleId, details);
      }
    }
    for (const [roleId, details] of matchDetails) {
      const item = animals.get(roleId);
      item.matches.push({
        ...match,
        rounds: details.length,
        totalScore: details.reduce((sum, detail) => sum + detail.finalScore, 0),
        animals: [{ roleId, name: item.name }],
        details,
      });
    }
  }
  return [...animals.values()].map(item => ({ ...item, averageScore: average(item.totalScore, item.uses) }))
    .sort((a, b) => b.uses - a.uses || (a.roleId ?? Infinity) - (b.roleId ?? Infinity));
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
      for (const detail of details) if (!animals.some(animal => animal.roleId === detail.roleId)) animals.push({ roleId: detail.roleId, name: detail.animal });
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
  // Tutorials use isolated DemoTournamentEngines. The flag also exists when
  // tutorial examples are disabled for their automatic/observer modes.
  if (!hasIdentity(account) || !engine || Object.hasOwn(engine, 'tutorialExamples')) return 0;
  let count = 0;
  for (const room of Object.values(engine.rooms ?? {})) {
    if (room.demo) continue;
    const playerIds = new Set(allRoomPlayers(room)
      .filter(player => ownsActor(engine, account, room, 'player', player))
      .map(player => player.id));
    if (!playerIds.size) continue;
    const countedRounds = new Set();
    for (const round of settledRounds(engine, room)) {
      if (!Number.isInteger(round.number) || round.number < 1 || countedRounds.has(round.number)) continue;
      const played = round.results.some(result => playerIds.has(result.playerId)
        && finite(result.finalScore) && result.kind !== 'god'
        && roleNumber(round.picks?.[result.playerId] ?? result.roleId) !== GOD_ROLE_ID);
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
