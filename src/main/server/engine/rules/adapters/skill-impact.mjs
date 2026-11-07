/** Historical skill-impact attribution for settled rounds. Moved out of the
 * old engine so deleting skills.mjs leaves account and animal statistics
 * intact. Source: beta-completion 02-engine-switch step 1 missing interface. */
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, KERNEL_PARAMS, legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { buildRoomTimeline } from '#server/engine/rules/adapters/room-timeline.mjs';
import { animalForUse, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { contains, whole } from '#server/engine/rules/kernel/windows.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const roleNumber = value => {
  const id = Number(value && typeof value === 'object' ? value.roleId : value);
  return Number.isInteger(id) && id >= 1 && id <= ANIMAL_ROLE_COUNT ? id : null;
};
const sameScore = (left, right) => Math.abs(left - right) <= 1e-8 * Math.max(1, Math.abs(left), Math.abs(right));
const TURTLE_ROLE_ID = legacyIdFor('turtle');

const list = value => Array.isArray(value) ? value : [];
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
const withdrawn = use => use.withdrawn === true || use.withdrawnAt != null || use.withdrawnWithRequestId != null
  || list(use.judgeUpdates).some(update => update.kind === 'withdrawal');
const active = use => use.status === 'approved' && !withdrawn(use);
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
  const full = ['ingestFactPool', 'ingestCombatLedger', 'ingestLionLedger', 'ingestHawkLedger', 'ingestSettlementLedger']
    .filter(field => round[field] != null).map(field => round[field].scope);
  const manual = list(round.ruleFacts).map(row => row.scope);
  if (full.some(scope => !completeScope(scope, scopeFields)) || manual.some(scope => !completeScope(scope, manualScopeFields))) return null;
  const scopes = [...full, ...manual];
  if (scopes.some(scope => scope.roomId !== room.id || scope.roomRound !== round.number)) return null;
  const attemptId = Object.hasOwn(round, 'companionAttemptId') ? round.companionAttemptId : scopes[0]?.attemptId ?? null;
  if (!identifier(attemptId) || scopes.some(scope => scope.attemptId !== attemptId)
    || full.some(scope => scope.gameUuid !== full[0].gameUuid)) return null;
  const current = { ...round, companionAttemptId: attemptId };
  const godId = round.godResult?.playerId;
  return { id: room.id, workflowVersion: room.workflowVersion, roundNumber: round.number, current,
    players: [...new Set(Object.keys(round.picks ?? {}))].map(id => ({ id })),
    god: godId == null ? null : { id: godId },
    formalCompanion: full.length ? { roomRound: round.number, gameUuid: full[0].gameUuid } : undefined };
}

/** Current grant semantics identify protection; a payload alone is not proof of
 * a copied animal. A conflicting or retired saved grant stays unknown. */
function turtleOwnerFor(context, playerId, nativeRole, effectRound) {
  if (!context) return null;
  const uses = list(context.current.skills);
  let grants;
  try { grants = deriveGrants(context).filter(grant => grant.state === 'active' && grant.animalKey === 'turtle' && grant.subject === playerId); }
  catch { return null; }
  // Native protection owns the difference when both native and borrowed armor
  // exist. Even this path must have the archived native choice's actual grant.
  const native = nativeRole === TURTLE_ROLE_ID && grants.find(grant => grant.origin === 'native' && grant.owner === playerId);
  if (!native && grants.length !== 1) return null;
  const grant = native || grants[0], god = grant.origin === 'symbiosis';
  const fullWindow = JSON.stringify(grant.grantWindow) === JSON.stringify(whole());
  if (effectRound != null ? !contains(grant.grantWindow, effectRound) : !fullWindow) return null;
  if (god) {
    const binding = context.current.god;
    if (context.god?.id !== grant.owner || binding?.boundPlayerId !== playerId
      || !Number.isSafeInteger(binding.boundAtGameRound) || binding.boundAtGameRound < 0
      || (effectRound == null ? binding.boundAtGameRound > 1 : binding.boundAtGameRound > effectRound)
      || context.roundNumber === 1 && (grant.grantWindow.from < KERNEL_PARAMS.symbiosisFirstRound
        || !Number.isSafeInteger(effectRound) || effectRound < KERNEL_PARAMS.symbiosisFirstRound)) return null;
  }
  if (native) return { sourceId: playerId, god: false };
  if (grant.sourceUseId != null) {
    const copies = uses.filter(use => sameOwner(use, god ? { actorType: 'god', ownerId: grant.owner } : { playerId: grant.owner })
      && kindOf(use) === 'copy' && active(use));
    if (copies.length !== 1 || copies[0].id !== grant.sourceUseId || uses.filter(use => use.id === copies[0].id).length !== 1
      || copies[0].playerId !== playerId) return null;
    const copy = copies[0], targetId = copy.payload?.targetId, choices = context.current.picks ?? {};
    // Stored copiedRoleId is a claim. Its saved target's real choice must agree;
    // neither a missing target nor a self/parrot target can certify protection.
    if (targetId === playerId || !context.players.some(player => player.id === targetId)
      || roleNumber(choices[targetId]) !== TURTLE_ROLE_ID
      || roleNumber(copy.payload?.copiedRoleId) !== TURTLE_ROLE_ID) return null;
    // Current copies are pregame declarations. If an archive explicitly records
    // another stage, no round-qualified approval is available to date that grant.
    if (copy.declarationPhase != null && !['pre', 'pregame'].includes(copy.declarationPhase)) return null;
  }
  const aliases = uses.filter(use => kindOf(use) !== 'copy' && (use.playerId === playerId || god && use.ownerId === grant.owner)
    && [TURTLE_ROLE_ID, legacyIdFor('parrot')].includes(roleNumber(use.roleId)));
  if (aliases.length > 1 || aliases.some(use => !active(use) || uses.filter(other => other.id === use.id).length !== 1
    || use.playerId !== playerId || (use.actorType === 'god') !== god || god && use.ownerId !== grant.owner
    || roleNumber(use.roleId) !== (grant.sourceUseId != null ? legacyIdFor('parrot') : TURTLE_ROLE_ID)
    || grant.sourceUseId != null && use.sourceUseId != null && use.sourceUseId !== grant.sourceUseId)) return null;
  try { if (aliases.some(use => animalForUse(context, use) !== 'turtle')) return null; }
  catch { return null; }
  // Passive current grants have no use record; a sole saved alias remains valid.
  return { sourceId: playerId, god, ...(god ? { ownerId: grant.owner } : {}) };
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
      const nativeRole = roleNumber(round.picks?.[entry.playerId] ?? nativeResults.get(entry.playerId)?.roleId);
      const turtleOwner = turtleOwnerFor(archivedRuleContext(room, round), entry.playerId, nativeRole, entry.effectRound);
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
