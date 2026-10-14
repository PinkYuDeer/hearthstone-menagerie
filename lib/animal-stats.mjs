import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, roleForSkill } from './skills.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const roleNumber = value => {
  const id = Number(value && typeof value === 'object' ? value.roleId : value);
  return Number.isInteger(id) && id >= 1 && id <= ANIMAL_ROLE_COUNT ? id : null;
};

function confirmedRounds(engine, room) {
  const rounds = [];
  const numbers = new Set();
  for (const round of room.rounds ?? []) {
    if (!round?.confirmedAt || !Array.isArray(round.results)) continue;
    if (round.number != null && numbers.has(round.number)) continue;
    if (round.number != null) numbers.add(round.number);
    rounds.push(round);
  }
  // Earlier saves sometimes kept the final confirmed settlement only in current.
  // A live settlement preview does not qualify for this compatibility path.
  if (room.phase === 'finished' && room.current && !numbers.has(room.roundNumber)) {
    let results = room.current.results;
    if (!Array.isArray(results) && Array.isArray(room.current.skillResults) && room.current.skillResults.length) {
      if (typeof engine.results === 'function') {
        try { results = engine.results(room); } catch { /* Incomplete legacy data. */ }
      } else results = room.current.skillResults;
    }
    if (Array.isArray(results) && results.some(result => finite(result.finalScore))) {
      rounds.push({ ...room.current, number: room.roundNumber, results });
    }
  }
  return rounds;
}

function versionOf(round) {
  const version = round.rulesVersion ?? round.ruleVersion;
  if (typeof version === 'string' && version.trim()) return version.trim();
  if (Number.isSafeInteger(version) && version > 0) return String(version);
  return null;
}

const empty = () => ({ rounds: 0, banRounds: 0, selectedRounds: 0, bans: 0, selections: 0,
  placementSamples: 0, wins: 0, topFour: 0, placementDistribution: Array(8).fill(0),
  totalScoreSamples: 0, scoreSamples: 0, unknownScoreSamples: 0, opponentSamples: 0,
  placement: 0, finalScore: 0, self: 0, selfPositive: 0, selfNegative: 0, opponents: 0, opponentPositive: 0, opponentNegative: 0 });
const mean = (total, samples) => samples ? Math.round(total / samples * 100) / 100 : null;
const rate = (count, samples) => samples ? Math.round(count / samples * 10000) / 100 : null;
const finish = ({ placement, finalScore, self, selfPositive, selfNegative, opponents, opponentPositive, opponentNegative, ...item }) => ({
  ...item,
  selectionRate: rate(item.selectedRounds, item.rounds),
  banRate: rate(item.bans, item.banRounds),
  averagePlacement: mean(placement, item.placementSamples),
  winRate: rate(item.wins, item.placementSamples),
  topFourRate: rate(item.topFour, item.placementSamples),
  averageFinalScore: mean(finalScore, item.totalScoreSamples),
  averageScore: mean(self, item.scoreSamples),
  averageSelfDelta: mean(self, item.scoreSamples),
  averageSelfPositive: mean(selfPositive, item.scoreSamples),
  averageSelfNegative: mean(selfNegative, item.scoreSamples),
  averageOpponentCount: mean(item.opponentSamples, item.scoreSamples),
  averageOpponentDelta: mean(opponents, item.opponentSamples),
  averageOpponentPositive: mean(opponentPositive, item.opponentSamples),
  averageOpponentNegative: mean(opponentNegative, item.opponentSamples),
});

function placementOf(round, result, playerId, participants) {
  if (Number.isInteger(result?.rank) && result.rank >= 1 && result.rank <= 8) return result.rank;
  // Never derive a game placement from score ordering: skills and judge
  // adjustments can change the score without changing the recorded place.
  if (result?.rank != null) return null;
  const rankings = round.rankings;
  if (!Array.isArray(rankings) || rankings.length !== 8 || new Set(rankings).size !== 8
    || rankings.some(id => !participants.has(id))) return null;
  const index = rankings.indexOf(playerId);
  return index >= 0 ? index + 1 : null;
}

// Saved result traces are recipient-specific. A saved global ledger takes
// precedence, so an entry is never counted again through an individual result.
function attributedEffects(room, round, nativeResults) {
  let trace;
  if (Array.isArray(round.skillTrace)) trace = round.skillTrace;
  else {
    if (!nativeResults.size || [...nativeResults.values()].some(result => !Array.isArray(result.trace))) return null;
    trace = [...nativeResults.values()].flatMap(result => result.trace.filter(entry => entry?.playerId === result.playerId));
  }
  const owners = new Map();
  for (const request of round.skills ?? []) {
    if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') continue;
    owners.set(request.id, { sourceId: request.playerId, god: request.actorType === 'god' });
  }
  for (const entry of trace) {
    if (!entry || !finite(entry.delta) || !entry.sourceId || !entry.playerId) return null;
    if (!owners.has(entry.requestId)) owners.set(entry.requestId, { sourceId: entry.sourceId, god: entry.actorType === 'god' });
  }
  const effects = [];
  const add = (owner, playerId, delta) => {
    if (!owner?.sourceId || !finite(delta)) return false;
    if (!owner.god) effects.push({ sourceId: owner.sourceId, playerId, delta });
    return true;
  };
  for (const entry of trace) {
    if (entry.playerId === room.god?.id || !nativeResults.has(entry.playerId)) continue;
    const origin = { sourceId: entry.sourceId, god: entry.actorType === 'god' || owners.get(entry.requestId)?.god === true };
    if (entry.immune) {
      add(origin, entry.playerId, entry.delta);
      continue;
    }
    let delta = entry.delta;
    if (entry.reflected) {
      if (!finite(entry.originalDelta) || !Array.isArray(entry.reflectedByRequestIds) || !entry.reflectedByRequestIds.length) return null;
      delta = entry.originalDelta;
    } else if (entry.turtleAdjusted) {
      if (!finite(entry.attemptedDelta)) return null;
      delta = entry.attemptedDelta;
    }
    add(origin, entry.playerId, delta);
    for (const requestId of entry.reflectedByRequestIds ?? []) {
      if (!add(owners.get(requestId), entry.playerId, -2 * delta)) return null;
      delta *= -1;
    }
    if (delta !== entry.delta) {
      if (!entry.turtleAdjusted) return null;
      let turtleOwner;
      if (roleNumber(round.picks?.[entry.playerId] ?? nativeResults.get(entry.playerId)?.roleId) === 5) {
        turtleOwner = { sourceId: entry.playerId, god: false };
      } else {
        const context = { ...room, current: round };
        const turtles = (round.skills ?? []).filter(request => {
          if (request.status !== 'approved' || request.playerId !== entry.playerId || (request.kind ?? request.payload?.mode) === 'copy') return false;
          try { return roleForSkill(context, request) === 5; } catch { return false; }
        });
        if (turtles.length !== 1) return null;
        turtleOwner = owners.get(turtles[0].id);
      }
      if (!add(turtleOwner, entry.playerId, entry.delta - delta)) return null;
    }
  }
  return effects;
}

/** Aggregate only confirmed real games. Missing rule versions stay unknown. */
export function animalStats(engine, roleId) {
  const requestedRole = roleNumber(roleId);
  if (requestedRole == null) throw new RangeError('动物编号无效');
  const versions = new Map();
  const unversioned = empty();
  // Demo engines retain this property even when their example scripts are off.
  if (!engine || Object.hasOwn(engine, 'tutorialExamples')) {
    return { roleId: requestedRole, versions: [], unversioned: finish(unversioned) };
  }
  for (const room of Object.values(engine.rooms ?? {})) {
    if (room.demo) continue;
    const playerIds = new Set([
      ...(room.formerPlayers ?? []),
      ...(room.players ?? []),
    ].map(player => player.id));
    for (const round of confirmedRounds(engine, room)) {
      const version = versionOf(round);
      const bucket = version == null ? unversioned : versions.get(version) ?? empty();
      if (version != null) versions.set(version, bucket);
      bucket.rounds++;
      const bans = new Set(Object.values(round.bans ?? {}).flat().map(roleNumber).filter(id => id != null));
      // Archives do not reliably preserve draft-mode metadata. A nonempty
      // valid ban record is evidence of a ban stage; an empty record is not.
      if (bans.size) bucket.banRounds++;
      if (bans.has(requestedRole)) bucket.bans++;

      const nativeResults = new Map();
      const godResultIds = new Set();
      for (const result of round.results) {
        if (!result) continue;
        if (result.kind === 'god' || result.playerId === room.god?.id || Number(result.roleId) === GOD_ROLE_ID) {
          godResultIds.add(result.playerId);
          continue;
        }
        if (playerIds.size && !playerIds.has(result.playerId)) continue;
        if (!nativeResults.has(result.playerId)) nativeResults.set(result.playerId, result);
      }
      // The pick is authoritative for the native animal. Copies and borrowed
      // skills never create another selection or score sample for that animal.
      const selectedIds = new Set();
      for (const [playerId, pick] of Object.entries(round.picks ?? {})) {
        if (playerId === room.god?.id || godResultIds.has(playerId) || (playerIds.size && !playerIds.has(playerId))) continue;
        const result = nativeResults.get(playerId);
        if (!playerIds.size && !result) continue;
        if (roleNumber(pick) === requestedRole) selectedIds.add(playerId);
      }
      // Some legacy archives contain result roles but no saved picks.
      for (const [playerId, result] of nativeResults) {
        if (!Object.hasOwn(round.picks ?? {}, playerId) && roleNumber(result.roleId) === requestedRole) selectedIds.add(playerId);
      }
      bucket.selections += selectedIds.size;
      if (selectedIds.size) bucket.selectedRounds++;
      const effects = attributedEffects(room, round, nativeResults);
      const placementParticipants = new Set([...(playerIds.size ? playerIds : nativeResults.keys())]
        .filter(id => id !== room.god?.id && !godResultIds.has(id)));
      for (const playerId of selectedIds) {
        const result = nativeResults.get(playerId);
        const placement = placementOf(round, result, playerId, placementParticipants);
        if (placement != null) {
          bucket.placementSamples++;
          bucket.placement += placement;
          bucket.wins += Number(placement === 1);
          bucket.topFour += Number(placement <= 4);
          bucket.placementDistribution[placement - 1]++;
        }
        if (finite(result?.finalScore)) {
          bucket.totalScoreSamples++;
          bucket.finalScore += result.finalScore;
        }
        if (!result || effects == null) { bucket.unknownScoreSamples++; continue; }
        bucket.scoreSamples++;
        const opponents = new Set();
        for (const entry of effects.filter(effect => effect.sourceId === playerId)) {
          if (entry.playerId === playerId) {
            bucket.self += entry.delta;
            bucket.selfPositive += Math.max(entry.delta, 0);
            bucket.selfNegative += Math.min(entry.delta, 0);
          } else {
            if (entry.delta !== 0) opponents.add(entry.playerId);
            bucket.opponents += entry.delta;
            bucket.opponentPositive += Math.max(entry.delta, 0);
            bucket.opponentNegative += Math.min(entry.delta, 0);
          }
        }
        bucket.opponentSamples += opponents.size;
      }
    }
  }
  return {
    roleId: requestedRole,
    versions: [...versions].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
      .map(([version, bucket]) => ({ version, ...finish(bucket) })),
    unversioned: finish(unversioned),
  };
}
