import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
/** Skill attribution for one finished game. Settlement runs it once and freezes
 * the numbers on the archived game (`statistics`); statistics pages only read them. */
import { isAnimalKey, KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { buildRoomTimeline } from '#server/engine/rules/kernel/fact-query.mjs';
import { animalForUse, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { contains, whole } from '#server/engine/rules/kernel/windows.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const animalKeyIn = value => {
  const key = value && typeof value === 'object' ? value.animalKey : value;
  return isAnimalKey(key) ? key : null;
};
const sameScore = (left, right) => Math.abs(left - right) <= 1e-8 * Math.max(1, Math.abs(left), Math.abs(right));

const list = value => Array.isArray(value) ? value : [];
const kindOf = use => use.kind;
const sameOwner = (left, right) => right.actorType === 'god'
  ? left.actorType === 'god' && left.ownerId === right.ownerId
  : left.actorType !== 'god' && left.playerId === right.playerId;
const scopeFields = ['roomId', 'roomRound', 'attemptId', 'gameUuid'];
const manualScopeFields = scopeFields.slice(0, 3);
const identifier = value => value === null || typeof value === 'string' && value.length > 0
  || typeof value === 'number' && Number.isFinite(value);
const completeScope = (scope, fields) => !!scope && fields.every(field => Object.hasOwn(scope, field))
  && typeof scope.roomId === 'string' && !!scope.roomId && Number.isSafeInteger(scope.roomRound) && scope.roomRound > 0
  && identifier(scope.attemptId) && (!fields.includes('gameUuid') || identifier(scope.gameUuid));

/** Scope is recovered only from this archive's raw records. Invalid or
 * conflicting coordinates cannot certify an early terminal; no live state is
 * borrowed and no saved score is evaluated again. */
function archivedRuleContext(room, round) {
  const current = round;
  const selected = { id: room.id, meta: { gameNumber: round.number }, current, observationInputs: round.observationInputs };
  const scope = observationScope(selected);
  const inputs = selected.observationInputs;
  const full = [round.records?.observations?.scope, inputs?.scope].filter(value => value != null);
  const manual = list(round.records?.facts?.entries).map(row => row.scope);
  if (full.some(scope => !completeScope(scope, scopeFields)) || manual.some(scope => !completeScope(scope, manualScopeFields))) return null;
  const scopes = [...full, ...manual];
  if (scopes.some(scope => scope.roomId !== room.id || scope.roomRound !== round.number)) return null;
  const attemptId = scope.attemptId;
  if (!identifier(attemptId) || scopes.some(scope => scope.attemptId !== attemptId)
    || full.some(scope => scope.gameUuid !== full[0].gameUuid)) return null;
  const godId = round.godResult?.playerId;
  /** @type {any} An archived game read as a one-game room context. */
  const context = { ...selected,
    roster: { players: [...new Set(Object.keys(round.records?.draft?.picks ?? {}))].map(id => ({ id })),
      god: godId == null ? null : { id: godId } } };
  return context;
}

/** Current grant semantics identify protection; a payload alone is not proof of
 * a copied animal. A conflicting or retired saved grant stays unknown. */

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
        ...Object.entries(round.records?.draft?.picks ?? {}).filter(([, pick]) => animalKeyIn(pick) != null).map(([id]) => id),
        ...(Array.isArray(round.rankings) ? round.rankings.filter(Boolean) : []),
      ]);
      if (!participants.size) {
        for (const player of [...(room.roster.players ?? []), ...(room.roster?.formerPlayers ?? [])]) participants.add(player.id);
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
  const borrowedRole = round.godResult?.borrowedAnimalKey;
  const owners = new Map();
  const ownerFor = value => ({ sourceId: value.playerId, god: value.actorType === 'god', ownerId: value.ownerId });
  for (const request of declarationUses({ current: round })) {
    if (declarationReview({ current: round }, request)?.status !== 'approved' || request.kind === 'copy') continue;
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
      : entry.playerId === room.roster?.god?.id || !nativeResults.has(entry.playerId)) continue;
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
      const nativeRole = animalKeyIn(round.records?.draft?.picks?.[entry.playerId]);
      const context = archivedRuleContext(room, round);
      let protectionGrants;
      try { protectionGrants = context && deriveGrants(context).filter(grant => grant.state === 'active'
        && grant.subject === entry.playerId && loadAnimal(grant.animalKey).intercept?.slot === 'armor'); }
      catch { return null; }
      const keys = [...new Set((protectionGrants ?? []).map(grant => grant.animalKey))];
      if (keys.length !== 1) return null;
      const armorOwner = loadAnimal(keys[0]).records?.armorOwner;
      const protectionOwner = armorOwner?.(context, entry.playerId, nativeRole, entry.effectRound,
        { deriveGrants, animalForUse, loadAnimal, isGrantProvider, animalKeyIn, kindOf, active: use => declarationReview(context, use)?.status === 'approved' && !declarationIsWithdrawn(use), sameOwner, list, contains, whole, KERNEL_PARAMS });
      if (!add(protectionOwner, entry.playerId, entry.delta - delta)) return null;
    }
  }
  return effects;
}

/** Account impacts contain only numbers; source/recipient IDs stay internal. */
export function accountRoundSkillImpact(room, round, result, god = false) {
  const nativeResults = new Map();
  const godId = round.godResult?.playerId ?? room.roster?.god?.id;
  const knownPlayers = new Set([...(room.roster.players ?? []), ...(room.roster?.formerPlayers ?? [])].map(player => player.id));
  for (const item of round.results ?? []) {
    if (!item?.playerId || item.kind === 'god' || item.playerId === godId) continue;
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
        const context = archivedRuleContext(room, round);
        if (context) {
          // Facts enforce manual priority and conflict state. A late scalar
          // cannot override an accepted early terminal from this game's scope.
          const terminal = buildRoomTimeline(context).finalRound();
          endedBeforeBinding = terminal.state === 'known' && Number.isInteger(terminal.value)
            && terminal.value >= 1 && terminal.value < KERNEL_PARAMS.symbiosisFirstRound;
        }
      } catch { /* Incomplete timing records cannot establish a zero sample. */ }
    }
    const unbound = Object.hasOwn(round.godResult, 'boundPlayerId') && round.godResult.boundPlayerId === null
      && (round.godResult.borrowedAnimalKey == null || endedBeforeBinding);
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

/** The frozen statistics of one archived game: per-player and God account impacts and
 * the God-free attribution used by animal statistics. `null` means the archive cannot tell. */
export function gameStatistics(room, round) {
  const godId = room.roster?.god?.id;
  const known = new Set([...room.roster.players, ...(room.roster.formerPlayers ?? [])].map(player => player.id));
  const native = new Map();
  for (const result of round.results ?? []) {
    if (!result || result.kind === 'god' || result.playerId === godId) continue;
    if (known.size && !known.has(result.playerId)) continue;
    if (!native.has(result.playerId)) native.set(result.playerId, result);
  }
  return {
    effects: attributedEffects(room, round, native),
    impacts: Object.fromEntries((round.results ?? []).filter(result => result?.playerId)
      .map(result => [result.playerId, accountRoundSkillImpact(room, round, result)])),
    godImpact: round.godResult?.playerId ? accountRoundSkillImpact(room, round, round.godResult, true) : null,
  };
}
