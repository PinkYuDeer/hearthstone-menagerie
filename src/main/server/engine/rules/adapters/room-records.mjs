import { automaticObservationField, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
import { factInput, factRecordRows, factRecords, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
/** Read persisted inputs without promoting legacy effect/obligation caches to facts.
 * Source: refactor checklist 1.6 / architecture §3, 1013/v2, 2026-11-03. */
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { declarationIdentity, declarationInputs, abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
import { diceReferences } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

const clone = structuredClone;
const list = value => Array.isArray(value) ? value : [];
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const pick = (value, keys) => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
function authority(value, fallback = 'human') {
  if (value?.authority) return value.authority;
  if (['companion', 'ingest_auto'].includes(value?.source)) return 'ingest_auto';
  return fallback;
}
function definitionFor(key, options) {
  const definition = animalDefinitionFor(key, options);
  if (!definition) throw new RangeError('Animal definition missing from explicit record set');
  return definition;
}
function requestDecisions(room, declaration, use, id, output, options) {
  if (['approved', 'rejected'].includes(use.status) && (!declaration || !declarationIsWithdrawn(declaration))) output.push({
    useId: use.id, instanceId: id.instanceId, kind: 'review', status: use.status,
    authority: use.reviewAuthority, at: use.resolvedAt ?? null,
    ...pick(use, ['judgeNote']) });
  const registrations = automaticObservationField(room, observationScope(room), 'ingestSettlementLedger').value?.registrations ?? {};
  output.push(...(definitionFor(id.animalKey, options).records?.decisions?.(room, use, { id, registrations, pick }) ?? []));
}

function penaltyRecord(penalty) {
  const result = pick(penalty, ['id', 'identity', 'playerId', 'gameRound', 'requirement', 'delta', 'active',
    'source', 'sourceRequestIds', 'createdAt',
    'obligationBindings', 'observationDigest', 'evidenceRefs']);
  if (penalty.animalKey != null) result.animalKey = animalKeyOf(penalty.animalKey);
  if (penalty.sourceAnimalKeys) result.sourceAnimalKeys = penalty.sourceAnimalKeys.map(id => animalKeyOf(id));
  result.authority = authority(penalty, 'ingest_auto');
  return result;
}

/** Each returned value is detached; reading or editing it never changes room.
 * @param {import('../../room/records/declaration-record-types.js').DeclarationRoom} room
 * @param {{animals?: ReadonlyArray<import('../declaration-types.js').AnimalDefinition>, instances?: ReturnType<typeof deriveGrants>}} [options] */
export function roomRecords(room, { animals, instances } = {}) {
  const options = { animals };
  const declarations = declarationInputs(room, options);
  const current = room.current ?? {}, decisions = decisionRecords(room);
  const references = list(decisions?.declarationReviews).some(review => review.abilityRef)
    ? abilityReferenceInputs(room, instances ?? deriveGrants(room, options)) : { rows: [], diagnostics: [] };
  /** @type {{declarations: ReturnType<typeof declarationInputs>['rows'],
   * abilityReferences: ReturnType<typeof abilityReferenceInputs>['rows'],
   * diagnostics: Array<{code: string, useId: string}>, decisions: Record<string, unknown>[],
   * locks: Record<string, unknown>[], penalties: Record<string, unknown>[],
   * penaltyReviews: NonNullable<import('../../room/records/decision-record-types.js').DecisionRecords['executionPenaltyReviews']>}} */
  const result = { declarations: declarations.rows, abilityReferences: references.rows,
    diagnostics: [...declarations.diagnostics, ...references.diagnostics], decisions: [], locks: [], penalties: [],
    penaltyReviews: clone(decisions?.executionPenaltyReviews ?? []) };
  for (const input of list(factRecords(room)?.abilityInputs)) result.decisions.push({ kind: 'abilityInput',
    ...pick(input, ['id', 'instanceId', 'useId', 'animalKey', 'registrationId', 'participant', 'scope',
      'basis', 'payload', 'actor', 'recordedAt', 'supersedesId']), authority: 'human' });
  for (const transaction of Object.values(decisions?.declarationWaivers ?? {}))
    result.decisions.push({ kind: 'declarationWaiver', authority: 'human', transaction: clone(transaction) });
  const anchors = references.rows;
  /** @type {Map<string, ReturnType<typeof declarationInputs>['rows'][number] | ReturnType<typeof abilityReferenceInputs>['rows'][number]>} */
  const identities = new Map(result.declarations.map(use => [use.useId, use]));
  for (const anchor of anchors) identities.set(anchor.useId, anchor);
  for (const [useId, id] of identities) {
    const declaration = declarationUses(room).find(use => use.id === useId);
    const use = declarationReview(room, useId) ?? { id: useId };
    requestDecisions(room, declaration, use, id, result.decisions, options);
  }
  const adjustments = decisions?.scoreAdjustments ?? {}, notes = decisions?.scoreNotes ?? {};
  for (const playerId of new Set([...Object.keys(adjustments), ...Object.keys(notes)])) result.decisions.push({
    kind: 'adjustment', playerId, value: own(adjustments, playerId) ? adjustments[playerId] : 0, authority: 'human',
    ...(own(notes, playerId) ? { note: clone(notes[playerId]) } : {}) });
  result.penalties = list(automaticObservationField(room, observationScope(room), 'formalExecutionPenalties').value).map(penaltyRecord);
  const reviewCollections = /** @type {const} */ ({ combatReports: 'combatClaims', battleReports: 'battleClaims',
    damageReports: 'damageClaims', settlementFacts: 'settlementClaims' });
  for (const [collection, factsCollection] of Object.entries(reviewCollections)) {
    for (const row of factRecordRows(room, factsCollection).filter(record => factReviewState(record) === 'pending')) {
      const record = factInput(row);
      result.decisions.push({
        kind: 'recordReview', authority: 'human', collection, recordId: record.id,
        useId: ('skillRequestId' in record ? record.skillRequestId : null)
          ?? ('requestId' in record ? record.requestId : null) ?? null,
        playerId: ('playerId' in record ? record.playerId : null) ?? null,
        metric: ('metric' in record ? record.metric : null) ?? null,
        gameRound: ('gameRound' in record ? record.gameRound : 'fact' in record ? record.fact?.gameRound : null) ?? null,
        ...('version' in record ? { version: record.version, blocks: ['settlement->committed'] } : {}) });
    }
  }
  result.locks = list(current.records?.declarations?.diceRolls).map(roll => {
    const use = declarationUses(room).find(use => use.id === roll.useId);
    if (!use) throw new TypeError('Dice roll has no declaration');
    const lock = { ...clone(roll), kind: 'dice', instanceId: declarationIdentity(room, use, options).instanceId };
    return { ...lock, refs: diceReferences(lock) };
  });
  return result;
}

export const readRoomRecords = roomRecords;
