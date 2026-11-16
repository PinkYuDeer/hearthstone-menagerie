/** Pure canonical-record derivation. Every projection remains command-local RAM. */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationRoom} DeclarationRoom */
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { createRoomFacts, buildRoomTimeline } from '#server/engine/rules/kernel/fact-query.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { linkDeclarations } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { physicalResultConflicts } from '#server/engine/rules/kernel/physical-results.mjs';
import { deriveRecordObligations, derivePreparationObligations, reconcileObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { qualifyCoverageReviews } from '#server/engine/rules/kernel/coverage-reviews.mjs';
import { preparationWork } from '#server/engine/rules/kernel/preparation-work.mjs';
import { gameContext, gameObservations } from '#server/engine/rules/kernel/game-context.mjs';

/** @param {DeclarationRoom} room @param {{ mechanical?: boolean }} [options] */
export function derive(ruleSet, room, options = {}) {
  const records = immutable(room.current.records);
  const snapshot = { ...room, current: { ...room.current, records } };
  if (Object.hasOwn(room, 'observationInputs')) Object.defineProperty(snapshot, 'observationInputs',
    { value: room.observationInputs, enumerable: false });
  const facts = createRoomFacts(snapshot, { catalog: ruleSet.facts });
  const instances = immutable(deriveGrants(snapshot, { params: ruleSet.params, animals: ruleSet.animals }).map(grant => ({ ...grant,
    definition: ruleSet.animals.find(definition => definition.key === grant.animalKey) })));
  const links = linkDeclarations(snapshot, instances, { animals: ruleSet.animals });
  return Object.freeze({ records, links, instances, game: gameContext(snapshot, { facts, mechanical: options.mechanical }), observations: gameObservations(snapshot),
    windows: Object.freeze(Object.fromEntries(instances.map(instance => [instance.instanceId, instance.grantWindow]))),
    timeline: buildRoomTimeline(snapshot, { facts }), facts,
    needs: Object.freeze([]), effects: Object.freeze([]), obligations: Object.freeze([]) });
}

/** @param {DeclarationRoom} room @param {{ mechanical?: boolean }} [options] */
export function deriveScores(ruleSet, room, options = {}) {
  if (room?.phase === 'lobby' && Array.isArray(room.players) && room.players.length < 8) {
    const ids = room.players.map(player => player?.id);
    if (ids.some(id => !(typeof id === 'string' && id || typeof id === 'number' && Number.isFinite(id)))
        || new Set(ids).size !== ids.length) throw new TypeError('Lobby players must have unique identities');
    if (!Array.isArray(room.meta?.baseScores) || room.meta.baseScores.length !== 8 || room.meta.baseScores.some(score => !Number.isFinite(score)))
      throw new TypeError('Lobby placement score table must contain eight finite scores');
    if (Object.values(room.current?.records?.draft?.picks ?? {}).some(value => value != null)
        || declarationUses(room).length || room.current?.records?.draft?.godAnimalKey != null)
      throw new TypeError('An incomplete lobby cannot contain animal choices or declarations');
    const derivation = derive(ruleSet, room, options);
    const obligations = [], obligationState = reconcileObligations(obligations, room.current?.obligations ?? {});
    return Object.freeze({ ...derivation, placements: Object.freeze([]), eliminations: Object.freeze([]), activations: Object.freeze([]), resolvedActivations: Object.freeze([]),
      runtimeState: immutable({ interruptions: [], quarantinedUseIds: [], blockedUseIds: [], windows: [] }), qualifiedCoverageReviews: Object.freeze([]),
      terminal: Object.freeze({ state: 'unknown', value: null, source: 'roster', reason: 'incomplete_lobby' }),
      blasts: Object.freeze([]), blastCandidates: Object.freeze([]), obligations: Object.freeze(obligations), obligationState,
      penalties: Object.freeze([]), diagnostics: Object.freeze([{ code: 'incomplete_roster' }]),
      preparationInputs: immutable({ declarations: [], checks: [], bindingNotRequired: false, requiredTimings: [] }),
      settlement: immutable({ state: 'blocked', results: null, preview: [], trace: [] }) });
  }
  const derivation = derive(ruleSet, room, options);
  const qualifiedCoverageReviews = qualifyCoverageReviews(room, derivation.links, derivation);
  const physicalConflicts = immutable(physicalResultConflicts(derivation.facts, derivation.game.players));
  const scores = runPipeline({ ruleSet, ...derivation, qualifiedCoverageReviews, recordedObligations: room.current?.obligations ?? {} });
  const facts = derivation.facts.withProjection({ placements: scores.placements,
    eliminations: scores.eliminations, terminal: scores.terminal });
  const instances = derivation.instances.map(instance => ({ ...instance,
    state: scores.effectiveInstanceStates.find(row => row.instanceId === instance.instanceId)?.state ?? instance.state }));
  const preparationInputs = preparationWork(room, { ...derivation, ...scores, records: derivation.records, qualifiedCoverageReviews,
    instances, facts }, { animals: ruleSet.animals });
  const obligations = [...scores.obligations, ...deriveRecordObligations({ room, records: derivation.records, links: derivation.links,
    needs: scores.needs, animals: ruleSet.animals, runtimeState: scores.runtimeState }), ...derivePreparationObligations(preparationInputs)];
  const obligationState = reconcileObligations(obligations, room.current?.obligations ?? {});
  return Object.freeze({ ...derivation, ...scores, records: derivation.records, instances: immutable(instances), facts,
    timeline: buildRoomTimeline(room, { facts }), qualifiedCoverageReviews, obligations, obligationState, preparationInputs, physicalConflicts });
}

/** Create a new scope for each command; no cache survives a command boundary.
 * Weak object identity also prevents different rooms with the same revision colliding. */
export function createCommandDeriver(ruleSet) {
  const cache = new WeakMap();
  return room => {
    const previous = cache.get(room);
    if (previous && previous.revision === room.revision) return previous.value;
    const value = derive(ruleSet, room);
    cache.set(room, { revision: room.revision, value });
    return value;
  };
}
