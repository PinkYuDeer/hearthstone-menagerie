/** Historical skill-impact attribution for settled rounds. Moved out of the
 * old engine so deleting skills.mjs leaves account and animal statistics
 * intact. Source: beta-completion 02-engine-switch step 1 missing interface. */
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, KERNEL_PARAMS, legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { buildRoomTimeline } from '#server/engine/rules/adapters/room-timeline.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const roleNumber = value => {
  const id = Number(value && typeof value === 'object' ? value.roleId : value);
  return Number.isInteger(id) && id >= 1 && id <= ANIMAL_ROLE_COUNT ? id : null;
};
const sameScore = (left, right) => Math.abs(left - right) <= 1e-8 * Math.max(1, Math.abs(left), Math.abs(right));
const TURTLE_ROLE_ID = legacyIdFor('turtle');

/** Archived rounds keep their own authority context; live companion state
 * cannot reclassify an earlier saved round. */
function archivedRuleContext(room, round) {
  const scope = round.ingestSettlementLedger?.scope;
  const validScope = scope?.roomId === room.id && scope?.roomRound === round.number;
  const current = validScope && round.companionAttemptId === undefined
    ? { ...round, companionAttemptId: scope.attemptId ?? null } : round;
  return { ...room, roundNumber: round.number, current,
    formalCompanion: validScope && scope.gameUuid != null
      ? { roomRound: round.number, gameUuid: scope.gameUuid } : undefined };
}

function traceFor(room, round, nativeResults, strict) {
  let trace;
  if (Array.isArray(round.skillTrace)) trace = round.skillTrace;
  else {
    if (!nativeResults.size || [...nativeResults.values()].some(result => !Array.isArray(result.trace))) return null;
    if (strict) {
      // A recipient-only archive cannot describe outbound effects if any
      // participant's result has gone missing. Current room rosters can change,
      // so use the round's own picks and rankings as the coverage evidence.
      const participants = new Set([
        ...Object.entries(round.picks ?? {}).filter(([, pick]) => roleNumber(pick) != null).map(([id]) => id),
        ...(Array.isArray(round.rankings) ? round.rankings.filter(Boolean) : []),
      ]);
      if (!participants.size) {
        for (const player of [...(room.players ?? []), ...(room.formerPlayers ?? [])]) participants.add(player.id);
      }
      if ([...participants].some(id => !nativeResults.has(id))) return null;
    }
    const recipients = [...nativeResults.values()];
    if (strict && Array.isArray(round.godResult?.trace)) recipients.push(round.godResult);
    // Recipient filtering also deduplicates old results that saved a copy of
    // the global ledger on every participant instead of just their own trace.
    trace = recipients.flatMap(result => result.trace.filter(entry => entry?.playerId === result.playerId));
  }
  if (strict) {
    const sums = new Map();
    for (const entry of trace) {
      if (!entry || !finite(entry.delta)) return null;
      sums.set(entry.playerId, (sums.get(entry.playerId) ?? 0) + entry.delta);
    }
    for (const result of nativeResults.values()) {
      const recorded = result.skillScore ?? result.skillDelta;
      if (recorded != null && (!finite(recorded) || !sameScore(recorded, sums.get(result.playerId) ?? 0))) return null;
    }
  }
  return trace;
}

/** Split final score entries into the original skill, each reflection layer,
 * and Turtle protection. Animal statistics omit God; account statistics retain
 * the historical actor and require enough evidence to distinguish both. */
export function attributedEffects(room, round, nativeResults, { includeGod = false, strict = false } = {}) {
  const trace = traceFor(room, round, nativeResults, strict);
  if (trace == null) return null;
  const godId = round.godResult?.playerId;
  const boundId = round.godResult?.boundPlayerId ?? round.god?.boundPlayerId;
  const borrowedRole = round.godResult?.borrowedRoleId ?? round.god?.borrowedRoleId;
  const owners = new Map();
  const ownerFor = value => ({ sourceId: value.playerId, god: value.actorType === 'god', ownerId: value.ownerId });
  for (const request of round.skills ?? []) {
    if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') continue;
    if (strict && !request.id) continue;
    owners.set(request.id, ownerFor(request));
  }
  const normalizeOwner = owner => {
    if (!owner?.sourceId) return null;
    if (!strict || !owner.god) return owner;
    if (!godId || !boundId || owner.sourceId !== boundId || owner.ownerId && owner.ownerId !== godId) return null;
    return { ...owner, ownerId: godId };
  };
  for (const entry of trace) {
    if (!entry || !finite(entry.delta) || !entry.sourceId || !entry.playerId) return null;
    if (strict && entry.actorType != null && !['player', 'god'].includes(entry.actorType)) return null;
    const request = owners.get(entry.requestId);
    if (strict && request && (request.sourceId !== entry.sourceId
      || entry.actorType != null && (entry.actorType === 'god') !== request.god
      || entry.ownerId != null && request.ownerId != null && entry.ownerId !== request.ownerId)) return null;
    // Before actor metadata existed, a host's native and borrowed skills used
    // the same source ID. A saved request can disambiguate; a bare trace cannot.
    if (strict && !request && entry.actorType == null && borrowedRole && entry.sourceId === boundId) return null;
    const owner = normalizeOwner({ sourceId: entry.sourceId,
      god: entry.actorType === 'god' || request?.god === true, ownerId: entry.ownerId ?? request?.ownerId });
    if (!owner) return null;
    if ((!strict || entry.requestId) && !owners.has(entry.requestId)) owners.set(entry.requestId, owner);
  }
  const effects = [];
  const add = (owner, playerId, delta) => {
    owner = normalizeOwner(owner);
    if (!owner || !finite(delta)) return false;
    if (includeGod || !owner.god) effects.push({ sourceId: owner.sourceId, playerId, delta,
      ...(includeGod ? { actorType: owner.god ? 'god' : 'player', ...(owner.god ? { ownerId: owner.ownerId } : {}) } : {}) });
    return true;
  };
  for (const entry of trace) {
    if (includeGod ? !nativeResults.has(entry.playerId) && entry.playerId !== godId
      : entry.playerId === room.god?.id || !nativeResults.has(entry.playerId)) continue;
    const request = owners.get(entry.requestId);
    const origin = { sourceId: entry.sourceId, god: entry.actorType === 'god' || request?.god === true,
      ownerId: entry.ownerId ?? request?.ownerId };
    if (entry.immune) {
      if (!add(origin, entry.playerId, entry.delta)) return null;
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
    if (!add(origin, entry.playerId, delta)) return null;
    for (const requestId of entry.reflectedByRequestIds ?? []) {
      if (!add(owners.get(requestId), entry.playerId, -2 * delta)) return null;
      delta *= -1;
    }
    if (delta !== entry.delta) {
      if (!entry.turtleAdjusted) return null;
      let turtleOwner;
      if (roleNumber(round.picks?.[entry.playerId] ?? nativeResults.get(entry.playerId)?.roleId) === TURTLE_ROLE_ID) {
        turtleOwner = { sourceId: entry.playerId, god: false };
      } else {
        const turtles = (round.skills ?? []).filter(request => {
          if (request.status !== 'approved' || request.playerId !== entry.playerId || (request.kind ?? request.payload?.mode) === 'copy') return false;
          try { return roleNumber(request.roleId) === TURTLE_ROLE_ID; } catch { return false; }
        });
        if (turtles.length !== 1) return null;
        turtleOwner = owners.get(turtles[0].id);
      }
      if (!add(turtleOwner, entry.playerId, entry.delta - delta)) return null;
    }
  }
  return effects;
}

export const emptySkillImpact = () => ({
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

/** Account impacts contain only numbers; source/recipient IDs stay internal. */
export function accountRoundSkillImpact(room, round, result, god = false) {
  const nativeResults = new Map();
  const godId = round.godResult?.playerId ?? room.god?.id;
  const knownPlayers = new Set([...(room.players ?? []), ...(room.formerPlayers ?? [])].map(player => player.id));
  for (const item of round.results ?? []) {
    if (!item?.playerId || item.kind === 'god' || item.playerId === godId || Number(item.roleId) === GOD_ROLE_ID) continue;
    if (knownPlayers.size && !knownPlayers.has(item.playerId)) continue;
    if (nativeResults.has(item.playerId)) return null;
    nativeResults.set(item.playerId, item);
  }
  const boundId = round.godResult?.boundPlayerId ?? round.god?.boundPlayerId;
  if (god && (!round.godResult?.playerId || boundId && !nativeResults.has(boundId))) return null;
  const effects = attributedEffects(room, round, nativeResults, { includeGod: true, strict: true });
  if (effects == null) return null;
  if (god && !boundId) {
    // Modern archives explicitly record a God who never invoked a skill as
    // unbound. That is a known zero; a missing legacy binding is unknown.
    let endedBeforeBinding = false;
    if (round.number === 1 && Array.isArray(round.skillTrace)) {
      try {
        const endedRound = buildRoomTimeline(archivedRuleContext(room, round)).finishedGameRoundFor();
        endedBeforeBinding = Number.isInteger(endedRound) && endedRound >= 1 && endedRound < KERNEL_PARAMS.symbiosisFirstRound;
      } catch { /* Incomplete timing records cannot establish a zero sample. */ }
    }
    const unbound = Object.hasOwn(round.godResult, 'boundPlayerId') && round.godResult.boundPlayerId === null
      && ((round.godResult.borrowedRoleId ?? round.god?.borrowedRoleId) == null || endedBeforeBinding);
    if (!unbound || effects.some(effect => effect.actorType === 'god' || effect.playerId === result.playerId)) return null;
  }
  const recipients = new Set(god ? [result.playerId, boundId] : [result.playerId]);
  const impact = { selfPositive: 0, selfNegative: 0, receivedPositive: 0, receivedNegative: 0,
    opponentPositive: 0, opponentNegative: 0, opponentCount: 0,
    selfPositiveCount: 0, opponentNegativeCount: 0 };
  const opponents = new Set();
  const penalizedOpponents = new Set();
  for (const effect of effects) {
    const own = god ? effect.actorType === 'god' && effect.ownerId === result.playerId
      : effect.actorType !== 'god' && effect.sourceId === result.playerId;
    if (recipients.has(effect.playerId)) {
      const direction = own ? 'self' : 'received';
      impact[`${direction}Positive`] += Math.max(0, effect.delta);
      impact[`${direction}Negative`] += Math.min(0, effect.delta);
    } else if (own && nativeResults.has(effect.playerId)) {
      impact.opponentPositive += Math.max(0, effect.delta);
      impact.opponentNegative += Math.min(0, effect.delta);
      if (effect.delta !== 0) opponents.add(effect.playerId);
      if (effect.delta < 0) penalizedOpponents.add(effect.playerId);
    }
  }
  impact.opponentCount = opponents.size;
  impact.selfPositiveCount = impact.selfPositive > 0 ? 1 : 0;
  impact.opponentNegativeCount = penalizedOpponents.size;
  return impact;
}
