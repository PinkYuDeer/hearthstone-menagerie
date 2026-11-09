/** Pure helpers shared by the isolated demonstrations. They read animal metadata
 * and public room projections only; no rule derivation and no room writes. */
import { RULE_SET, animalKeyFor, legacyIdFor } from '#server/engine/rules/index.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';

export const ANIMALS = new Map(RULE_SET.animals.map(animal => [animal.key, animal]));
export const definitionFor = roleId => {
  try { return ANIMALS.get(animalKeyFor(roleId)) ?? null; } catch { return null; }
};
/** Passive animals have no declaration row; the demo never submits one for them. */
export const PASSIVE_ROLES = new Set(RULE_SET.animals.filter(isPassiveAnimal).map(animal => legacyIdFor(animal.key)));
export const TRIBES = Object.freeze([...(ANIMALS.get('peacock')?.params?.tribes ?? [])]);
export const kindOf = request => request?.kind ?? request?.payload?.mode ?? 'use';
export const activeUse = request => !!request && request.status !== 'rejected'
  && !request.withdrawn && !request.withdrawnAt && !request.withdrawnWithRequestId;
export const stageFor = room => ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room?.phase] ?? null;

/** Effective animal identity of a public skill row: parrot copies borrow their
 * donor's animal, the God borrows the declared round role. */
export function effectiveRole(room, request) {
  const stored = Number(request?.effectiveRoleId);
  if (Number.isSafeInteger(stored) && stored > 0) return stored;
  const roleId = Number(request?.roleId);
  if (kindOf(request) === 'copy') return roleId;
  if (roleId === legacyIdFor('parrot')) {
    const copied = Number(request?.payload?.copiedRoleId ?? request?.copiedRoleId);
    if (Number.isSafeInteger(copied) && copied > 0) return copied;
    return roleId;
  }
  if (request?.actorType === 'god') return Number(room?.current?.god?.borrowedRoleId ?? roleId);
  return roleId;
}

export function animalKeyOfUse(room, request) {
  try { return animalKeyFor(effectiveRole(room, request)); } catch { return null; }
}

export const isAnimal = (room, request, key) => animalKeyOfUse(room, request) === key;

/** Physical death round: the recorded elimination round or the earliest lethal
 * simulated combat event. The blast's projected casualties are never consulted. */
export function deathRoundOf(room, playerId) {
  const explicit = room?.current?.eliminationRounds?.[playerId];
  if (explicit != null) return Number(explicit);
  const rounds = (room?.current?.combatEvents ?? []).filter(event => event.lethal !== false && event.victimId === playerId)
    .map(event => Number(event.gameRound)).filter(Number.isSafeInteger);
  return rounds.length ? Math.min(...rounds) : null;
}

export function deathRounds(room) {
  return (room?.current?.combatEvents ?? []).filter(event => event.lethal !== false && Number.isSafeInteger(Number(event.gameRound)))
    .map(event => Number(event.gameRound));
}

/** Approved venom declarations whose real target was not confirmed yet. */
export function awaitingViperTargets(room) {
  return (room?.current?.skills ?? []).filter(request => activeUse(request) && request.status === 'approved'
    && kindOf(request) !== 'copy' && isAnimal(room, request, 'viper')
    && (request.payload?.hits ?? [request.payload ?? {}]).every(hit => hit?.targetId == null));
}

export function declarationAllowed(room, definition) {
  const stage = stageFor(room);
  return !!stage && Array.isArray(definition?.declare?.stages) && definition.declare.stages.includes(stage);
}

/** Construction options are the only public way to read engine flags. */
export const demoRefreshEnabled = engine => engine?.demoAnimalRefreshEnabled === true
  || engine?.options?.demoAnimalRefreshEnabled === true;
export const refreshAnimalEnabled = engine => engine?.refreshAnimalEnabled === true
  || engine?.options?.refreshAnimalEnabled === true;
export const betaTestRoomsEnabled = engine => engine?.betaTestRoomsEnabled === true
  || engine?.options?.betaTestRoomsEnabled === true;
