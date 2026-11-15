import { factInput, factRecordRows, factRecords, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
/** Read persisted inputs without promoting legacy effect/obligation caches to facts.
 * Source: refactor checklist 1.6 / architecture §3, 1013/v2, 2026-11-03. */
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { declarationIdentity, declarationInputs, abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
import { diceReferences } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

const manualUpdateKinds = new Set(['request_revision', 'panda_adjudication', 'elimination_timing',
  'upgrade_affordability_review', 'rabbit_unable_to_upgrade', 'hawk_armor_declaration',
  'formal_target_conflict_review', 'formal_execution_conflict_review',
  'formal_execution_penalty_review', 'ingest_rule_review', 'ingest_pangolin_exception',
  'formal_fox_opponent_binding', 'formal_lion_target', 'lion_target_evidence', 'withdrawal']);
const clone = structuredClone;
const list = value => Array.isArray(value) ? value : [];
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const pick = (value, keys) => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
function authority(value, fallback = 'human') {
  if (value?.authority) return value.authority;
  if (['companion', 'ingest_auto'].includes(value?.source) || value?.automatic === true) return 'ingest_auto';
  return fallback;
}
function definitionFor(key, options) {
  const definition = animalDefinitionFor(key, options);
  if (!definition) throw new RangeError('Animal definition missing from explicit record set');
  return definition;
}
function payloadInput(use, animalKey, room, payload = use.payload ?? {}, options) {
  const definition = definitionFor(animalKey, options);
  if (definition.records?.payloadInput) return definition.records.payloadInput(room, use, { payload, pick });
  const schemaInput = (value, schema) => {
    if (Array.isArray(value) && schema?.items) return value.map(item => schemaInput(item, schema.items));
    if (value && typeof value === 'object' && schema?.properties) return Object.fromEntries(Object.entries(schema.properties)
      .filter(([key]) => own(value, key)).map(([key, child]) => [key, schemaInput(value[key], child)]));
    return clone(value);
  };
  return schemaInput(payload, definition.declare?.schema ?? { properties: {} });
}
function approvalIsAutomatic(use) {
  return use.autoAccepted === true || use.automatic === true
    || list(use.judgeUpdates).some(update => ['automatic_confirmation', 'automatic_acceptance', 'automatic_passive', 'automatic_entry_notice'].includes(update.kind));
}

/** @param {Record<string, unknown>[]} output
 * @param {{id: string, evidenceRevision?: number}} use
 * @param {{acknowledgements?: unknown[], completions?: unknown[], judgeNotificationConfirmation?: Record<string, unknown>}} collaboration
 * @param {{retired?: boolean, historyId?: string | null, evidenceRevision?: number}} [options] */
function recordAcks(output, use, collaboration, { retired = false, historyId = null, evidenceRevision = use.evidenceRevision ?? 0 } = {}) {
  if (!collaboration) return;
  const context = { useId: use.id, evidenceRevision, retired, historyId };
  for (const receipt of list(collaboration.acknowledgements)) output.push({ ...context, kind: 'acknowledge',
    authority: receipt.automatic ? 'system' : authority(receipt),
    ...pick(receipt, ['playerId', 'acknowledgedAt', 'automatic', 'reason']) });
  for (const completion of list(collaboration.completions)) {
    const automatic = completion.automatic === true || ['notification_acknowledged', 'own_declaration'].includes(completion.reason);
    output.push({ ...context, kind: 'complete', authority: automatic ? 'system' : authority(completion),
      ...pick(completion, ['playerId', 'completedAt', 'completedBy', 'reason', 'automatic']) });
  }
  if (collaboration.judgeNotificationConfirmation) output.push({ ...context, kind: 'notificationConfirmation', authority: 'human',
    ...pick(collaboration.judgeNotificationConfirmation, ['confirmedAt', 'confirmedBy', 'missingPlayerIds']) });
}

function requestDecisions(room, declaration, use, id, output, options) {
  const updates = list(use.judgeUpdates), automatic = approvalIsAutomatic(use);
  if (['approved', 'rejected'].includes(use.status) && (!declaration || !declarationIsWithdrawn(declaration))) output.push({
    useId: use.id, instanceId: id.instanceId, kind: 'review', status: use.status,
    authority: automatic ? 'system' : 'human', at: use.resolvedAt ?? null,
    ...pick(use, ['judgeNote']) });
  for (const update of updates) {
    if (!manualUpdateKinds.has(update.kind) || authority(update) !== 'human') continue;
    const value = { useId: use.id, instanceId: id.instanceId,
      authority: authority(update), ...pick(update, ['id', 'kind', 'createdAt', 'reviewedAt', 'reviewedBy',
        'recordedBy', 'withdrawnBy', 'reason', 'note', 'source', 'status', 'previousStatus',
        'playerId', 'gameRound', 'previousGameRound', 'targetId', 'active', 'penaltyId',
        'availableCoins', 'upgradeCost', 'cannotUpgrade', 'evidenceRevision', 'evidenceReplyIds',
        'evidenceDigest', 'digest', 'scope', 'verdict', 'selection']) };
    for (const key of ['payload', 'previousPayload']) if (own(update, key)) {
      value[key] = definitionFor(id.animalKey, options).records?.decisionPayload?.(room, use, { update, payload: update[key], pick })
        ?? payloadInput(use, id.animalKey, room, update[key], options);
    }
    output.push(value);
  }
  const registrations = room.current?.ingestSettlementLedger?.registrations ?? {};
  output.push(...(definitionFor(id.animalKey, options).records?.decisions?.(room, use, { id, registrations, pick }) ?? []));
}

function penaltyRecord(penalty) {
  const result = pick(penalty, ['id', 'identity', 'playerId', 'gameRound', 'requirement', 'delta', 'active',
    'source', 'sourceRequestIds', 'createdAt', 'reviewedAt', 'reviews',
    'obligationBindings', 'obligationReview', 'obligationReviewHistory', 'observationDigest', 'evidenceRefs']);
  if (penalty.animalKey != null) result.animalKey = animalKeyOf(penalty.animalKey);
  if (penalty.sourceAnimalKeys) result.sourceAnimalKeys = penalty.sourceAnimalKeys.map(id => animalKeyOf(id));
  result.authority = penalty.reviewedAt ? 'human' : authority(penalty, 'ingest_auto');
  return result;
}

/** Each returned value is detached; reading or editing it never changes room.
 * @param {import('../../room/records/declaration-record-types.js').DeclarationRoom} room
 * @param {{animals?: ReadonlyArray<import('../declaration-types.js').AnimalDefinition>, instances?: ReturnType<typeof deriveGrants>}} [options] */
export function roomRecords(room, { animals, instances } = {}) {
  const options = { animals };
  const declarations = declarationInputs(room, options);
  const current = room.current ?? {};
  const references = list(current.skills).some(review => review.abilityRef)
    ? abilityReferenceInputs(room, instances ?? deriveGrants(room, options)) : { rows: [], diagnostics: [] };
  /** @type {{declarations: ReturnType<typeof declarationInputs>['rows'], abilityReferences: ReturnType<typeof abilityReferenceInputs>['rows'], diagnostics: Array<{code: string, useId: string}>, decisions: Record<string, unknown>[], locks: Record<string, unknown>[], penalties: Record<string, unknown>[], acks: Record<string, unknown>[]}} */
  const result = { declarations: declarations.rows, abilityReferences: references.rows,
    diagnostics: [...declarations.diagnostics, ...references.diagnostics], decisions: [], locks: [], penalties: [], acks: [] };
  for (const input of list(factRecords(room)?.abilityInputs)) result.decisions.push({ kind: 'abilityInput',
    ...pick(input, ['id', 'instanceId', 'useId', 'animalKey', 'registrationId', 'participant', 'scope',
      'basis', 'payload', 'actor', 'recordedAt', 'supersedesId']), authority: 'human' });
  for (const transaction of Object.values(current.declarationWaivers ?? {}))
    result.decisions.push({ kind: 'declarationWaiver', authority: 'human', transaction: clone(transaction) });
  const anchors = references.rows;
  /** @type {Map<string, ReturnType<typeof declarationInputs>['rows'][number] | ReturnType<typeof abilityReferenceInputs>['rows'][number]>} */
  const identities = new Map(result.declarations.map(use => [use.useId, use]));
  for (const anchor of anchors) identities.set(anchor.useId, anchor);
  for (const [useId, id] of identities) {
    const declaration = declarationUses(room).find(use => use.id === useId);
    const use = declarationReview(room, useId) ?? { id: useId };
    requestDecisions(room, declaration, use, id, result.decisions, options);
    recordAcks(result.acks, use, use.collaboration);
    if (use.acknowledgedAt && use.status === 'pending' && !use.collaboration) result.acks.push({
      useId: use.id, kind: 'received', authority: 'human', acknowledgedAt: use.acknowledgedAt });
    for (const [index, update] of list(use.judgeUpdates).entries()) recordAcks(result.acks, use,
      update.previousState?.collaboration, { retired: true, historyId: update.id ?? `judgeUpdate:${index}`,
        evidenceRevision: update.previousState?.evidenceRevision ?? use.evidenceRevision ?? 0 });
    for (const [index, history] of list(use.lionExecutionHistory).entries()) recordAcks(result.acks, use,
      history.collaboration, { retired: true, historyId: `lionExecution:${index}` });
    for (const reply of list(use.replies)) if (list(reply.attachments).length) result.acks.push({
      useId: use.id, kind: 'evidence', authority: 'human',
      ...pick(reply, ['id', 'playerId', 'name', 'role', 'attachments', 'evidenceForIds', 'evidenceRevision', 'createdAt']) });
  }
  // Both persisted encodings are accepted by the public settlement contract.
  // Array indexes identify storage positions, never players or score sources.
  const adjustments = current.adjustments ?? current.adjustment ?? {};
  if (typeof adjustments !== 'object') throw new TypeError('Adjustments must be a map or record array');
  const rows = Array.isArray(adjustments) ? adjustments.map(row => [row.playerId, row]) : Object.entries(adjustments);
  for (const [playerId, value] of rows) result.decisions.push({
    kind: 'adjustment', playerId, value: clone(value), authority: 'human',
    ...(own(current.notes, playerId) ? { note: clone(current.notes[playerId]) } : {}) });
  for (const record of list(current.formalExecutionEvidence).filter(item => item.source === 'judge')) result.decisions.push({
    kind: 'executionRuling', authority: 'human', ...pick(record, ['identity', 'requestId', 'playerId',
      'gameRound', 'requirement', 'verdict', 'details', 'source', 'reviewedAt', 'reviewedBy',
      'reviewNote', 'reviewedConflictDigest']) });
  for (const record of list(current.manualRuleHistory)) result.decisions.push({ kind: 'manualRuleHistory', authority: 'human',
    ...pick(record, ['type', 'revision', 'requestId', 'playerId', 'gameRound', 'requirement',
      'conflictDigest', 'verdict', 'details', 'note', 'reviewedAt', 'reviewedBy', 'source']) });
  for (const record of list(current.ingestSettlementReviews).filter(item => item.reviewedBy)) result.decisions.push({
    kind: 'settlementReview', authority: 'human', ...pick(record, ['id', 'key', 'requestId', 'playerId',
      'requirement', 'hitIndex', 'gameRound', 'digest', 'status', 'decision', 'note', 'reviewedAt', 'reviewedBy']) });
  result.penalties = list(current.formalExecutionPenalties).map(penaltyRecord);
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
