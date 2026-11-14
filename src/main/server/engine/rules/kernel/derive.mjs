/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationRoom} DeclarationRoom */
/** Pure stage-one derivation. Source: architecture §3/§5, 1013/v2, 2026-11-03. */
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { createRoomFacts, buildRoomTimeline } from '#server/engine/rules/adapters/room-timeline.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { physicalResultConflicts } from '#server/engine/rules/kernel/physical-results.mjs';
import { deriveRecordObligations, derivePreparationObligations, reconcileObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { readObligationReviews } from '#server/engine/rules/adapters/obligation-reviews.mjs';
import { readPreparationInputs } from '#server/engine/rules/adapters/preparation-inputs.mjs';

/** @param {DeclarationRoom} room */
export function derive(ruleSet, room) {
  const facts = createRoomFacts(room, { catalog: ruleSet.facts });
  const instances = deriveGrants(room, { params: ruleSet.params, animals: ruleSet.animals }).map(grant => ({ ...grant,
    definition: ruleSet.animals.find(definition => definition.key === grant.animalKey) }));
  return Object.freeze({ records: immutable(roomRecords(room, { animals: ruleSet.animals, instances })),
    instances: immutable(instances),
    windows: Object.freeze(Object.fromEntries(instances.map(instance => [instance.instanceId, instance.grantWindow]))),
    timeline: buildRoomTimeline(room, { facts }), facts,
    needs: Object.freeze([]), effects: Object.freeze([]), obligations: Object.freeze([]) });
}

/** Read-only scoring projection while callers migrate from stage-one derivation.
 * Incomplete migrations remain explicit diagnostics, never authoritative totals. */
/** @param {DeclarationRoom} room */
export function deriveScores(ruleSet, room) {
  if (room?.phase === 'lobby' && Array.isArray(room.players) && room.players.length < 8) {
    const ids = room.players.map(player => player?.id);
    if (ids.some(id => !(typeof id === 'string' && id || typeof id === 'number' && Number.isFinite(id)))
        || new Set(ids).size !== ids.length) throw new TypeError('Lobby players must have unique identities');
    if (!Array.isArray(room.baseScores) || room.baseScores.length !== 8 || room.baseScores.some(score => !Number.isFinite(score)))
      throw new TypeError('Lobby placement score table must contain eight finite scores');
    if (Object.values(room.current?.records?.draft?.picks ?? {}).some(value => value != null)
        || declarationUses(room).length || room.current?.records?.draft?.godAnimalKey != null)
      throw new TypeError('An incomplete lobby cannot contain animal choices or declarations');
    const derivation = derive(ruleSet, room), scoreInputs = readRoomScoreInputs(room, { ...derivation, animals: ruleSet.animals });
    const records = immutable({ ...derivation.records, decisions: [...derivation.records.decisions] });
    const obligations = [], obligationState = reconcileObligations(obligations, room.current?.obligations ?? {});
    return Object.freeze({ ...derivation, records, scoreInputs, placements: Object.freeze([]), eliminations: Object.freeze([]),
      terminal: Object.freeze({ state: 'unknown', value: null, source: 'roster', reason: 'incomplete_lobby' }),
      blasts: Object.freeze([]), blastCandidates: Object.freeze([]), obligations: Object.freeze(obligations), obligationState,
      penalties: Object.freeze([]), diagnostics: Object.freeze([{ code: 'incomplete_roster' }]),
      preparationInputs: immutable({ declarations: [], checks: [], bindingNotRequired: false, requiredTimings: [] }),
      settlement: immutable({ state: 'blocked', results: null, preview: [], trace: [] }) });
  }
  const derivation = derive(ruleSet, room);
  const scoreInputs = readRoomScoreInputs(room, { ...derivation, animals: ruleSet.animals });
  const records = immutable({ ...derivation.records,
    decisions: [...derivation.records.decisions, ...readObligationReviews(room, scoreInputs.provenance, derivation)] });
  // Keep this live admission check separate from historic score comparison: archives retain their original results.
  const physicalConflicts = immutable(physicalResultConflicts(derivation.facts, scoreInputs.players));
  const scores = runPipeline({ ruleSet, ...derivation, records, scoreInputs, recordedObligations: room.current?.obligations ?? {} });
  const facts = derivation.facts.withProjection({ placements: scores.placements,
    eliminations: scores.eliminations, terminal: scores.terminal });
  const effectiveRecords = scores.records ?? records;
  const effectiveInputs = { ...scoreInputs, activationInputs: scores.effectiveActivationInputs };
  const instances = derivation.instances.map(instance => ({ ...instance,
    state: scores.effectiveInstanceStates.find(row => row.instanceId === instance.instanceId)?.state ?? instance.state }));
  const preparationInputs = readPreparationInputs(room, { ...derivation, ...scores, instances, records: effectiveRecords,
    scoreInputs: effectiveInputs, facts }, { animals: ruleSet.animals });
  const blockedUses = new Set([...(scores.suppression?.interruptions ?? []).map(row => row.useId),
    ...(scores.suppression?.quarantinedUseIds ?? [])]);
  const obligationRecords = { ...effectiveRecords, declarations: effectiveRecords.declarations.filter(use =>
    !use.interruption && !blockedUses.has(use.useId)) };
  const obligations = [...scores.obligations, ...deriveRecordObligations({ records: obligationRecords, needs: scores.needs, animals: ruleSet.animals }),
    ...derivePreparationObligations(preparationInputs)];
  const obligationState = reconcileObligations(obligations, room.current?.obligations ?? {});
  return Object.freeze({ ...derivation, ...scores, instances: immutable(instances), records: effectiveRecords, facts, timeline: buildRoomTimeline(room, { facts }),
    scoreInputs: effectiveInputs, obligations, obligationState, preparationInputs, physicalConflicts });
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
