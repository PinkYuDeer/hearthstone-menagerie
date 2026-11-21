import { factRecords, factRecordRows, factInput, factGameRound, eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
/** Pure helpers shared by the isolated demonstrations. They read animal metadata
 * and public room projections only; no rule derivation and no room writes. */
import { productionRuleSet, animalKeyOf } from '#server/engine/rules/index.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { declarationIdentity, abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';

export const ANIMALS = new Map(productionRuleSet().animals.map(animal => [animal.key, animal]));
export const definitionFor = animalKey => {
  try { return ANIMALS.get(animalKeyOf(animalKey)) ?? null; } catch { return null; }
};
/** Passive animals have no declaration row; the demo never submits one for them. */
export const PASSIVE_ROLES = new Set(productionRuleSet().animals.filter(isPassiveAnimal).map(animal => animal.key));
export const TRIBES = Object.freeze([...new Set(productionRuleSet().animals.flatMap(animal => animal.params?.tribes ?? []))]);
export const lessonFor = (key, ctx) => definitionFor(key)?.demo?.lesson?.(ctx) ?? null;
export const openingRefreshRole = () => productionRuleSet().animals.find(animal => animal.demo?.opening?.refresh === true)?.key ?? null;
export function openingAnimals(visitor = false) {
  const slots = new Map();
  for (const animal of productionRuleSet().animals) {
    const order = animal.demo?.opening?.order;
    if (Number.isFinite(order)) slots.set(order, animal.key);
  }
  if (visitor) for (const animal of productionRuleSet().animals) {
    const order = animal.demo?.opening?.visitorOrder;
    if (Number.isFinite(order)) slots.set(order, animal.key);
  }
  return [...slots].sort(([left], [right]) => left - right).map(([, key]) => key);
}
export function openingGodRole(mode) {
  if (mode !== 'judge') return null;
  return productionRuleSet().animals.filter(animal => Number.isFinite(animal.demo?.opening?.judgeGodOrder))
    .toSorted((left, right) => left.demo.opening.judgeGodOrder - right.demo.opening.judgeGodOrder)[0]?.key ?? null;
}
export const kindOf = request => request?.kind;
export const activeUse = (room, request) => !!request && declarationReview(room, request)?.status !== 'rejected'
  && !declarationIsWithdrawn(request);
export const stageFor = room => ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room?.meta?.phase] ?? null;

/** Effective animal identity of a public skill row: parrot copies borrow their
 * donor's animal, the God borrows the declared round role. */
export function effectiveRole(room, declaration, review = null) {
  if (declaration) return declarationIdentity(room, declaration, productionRuleSet()).animalKey;
  if (!review?.abilityRef) return null;
  const references = abilityReferenceInputs(room, deriveGrants(room));
  if (references.diagnostics.some(row => row.useId === review.id)) return null;
  return references.rows.find(row => row.useId === review.id)?.animalKey ?? null;
}

export function animalKeyOfUse(room, request) {
  try { return animalKeyOf(effectiveRole(room, request)); } catch { return null; }
}

export const isAnimal = (room, request, key) => animalKeyOfUse(room, request) === key;

/** Physical death round: the recorded elimination round or the earliest lethal
 * simulated combat event. The blast's projected casualties are never consulted. */
export function deathRoundOf(room, playerId) {
  const explicit = eliminationValues(room)[playerId];
  if (explicit != null) return explicit;
  const rounds = factRecordRows(room, 'combatEvents')
    .filter(record => factInput(record).lethal !== false && factInput(record).victimId === playerId)
    .map(record => Number(factGameRound(record))).filter(Number.isSafeInteger);
  return rounds.length ? Math.min(...rounds) : null;
}

export function deathRounds(room) {
  return factRecordRows(room, 'combatEvents').filter(record => factInput(record).lethal !== false)
    .map(record => Number(factGameRound(record))).filter(Number.isSafeInteger);
}

/** Latest round with a recorded recruit-start board. A simulated death is never placed before
 * it: that board already shows the victim alive (pufferfish reads boards as physical truth). */
export function latestBoardRound(room) {
  const rounds = (factRecords(room)?.entries ?? []).filter(fact => fact.kind === 'board.recruitStart' && fact.status === 'accepted')
    .map(fact => Number(fact.key?.gameRound)).filter(Number.isSafeInteger);
  return rounds.length ? Math.max(...rounds) : 0;
}

/** A complete recruit-start board in the shape the pufferfish derivation reads: living players
 * first in the given simulated order, everyone already dead below them. A death in round r shows
 * from the board of round r + 1 on. */
export function demoBoardPlayers(room, gameRound, order) {
  const alive = playerId => { const death = deathRoundOf(room, playerId); return death == null || death >= gameRound; };
  const ids = [...order.filter(alive), ...order.filter(playerId => !alive(playerId))];
  return ids.map((playerId, index) => ({ playerId, place: index + 1, health: alive(playerId) ? 30 - index : 0 }));
}

/** Players a pufferfish blast eliminated, and the ones it left standing (the latest blast). */
export function pufferBlast(room) {
  const states = Object.values(room?.current?.ruleProjection?.executionStates ?? {})
    .filter(state => Array.isArray(state?.survivingPlayerIds) && Array.isArray(state?.targetIds));
  const casualties = new Set(states.flatMap(state => state.targetIds.filter(id => !state.survivingPlayerIds.includes(id))));
  return { casualties, survivors: states.length ? new Set(states.at(-1).survivingPlayerIds) : null };
}

/** Approved venom declarations whose real target was not confirmed yet. */
export function awaitingViperTargets(room) {
  return declarationUses(room).filter(request => activeUse(room, request) && declarationReview(room, request)?.status === 'approved'
    && kindOf(request) !== 'copy' && definitionFor(effectiveRole(room, request))?.registrations
      ?.some(registration => registration.command === 'confirm_viper_target')
    && declarationReview(room, request)?.payload?.targetId == null);
}

export function declarationAllowed(room, definition) {
  const stage = stageFor(room);
  return !!stage && Array.isArray(definition?.declare?.stages) && definition.declare.stages.includes(stage);
}

/** Construction options are the only public way to read engine flags. */
export const demoRefreshEnabled = engine => engine?.options?.demoAnimalRefreshEnabled === true;
export const refreshAnimalEnabled = engine => engine?.options?.refreshAnimalEnabled === true;
export const betaTestRoomsEnabled = engine => engine?.options?.betaTestRoomsEnabled === true;
