/** Read persisted inputs without promoting legacy effect/obligation caches to facts.
 * Source: refactor checklist 1.6 / architecture §3, 1013/v2, 2026-11-03. */
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { animalForUse, instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { diceReferences } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';

const manualUpdateKinds = new Set(['request_revision', 'panda_adjudication', 'elimination_timing',
  'upgrade_affordability_review', 'rabbit_unable_to_upgrade', 'hawk_armor_declaration',
  'formal_target_conflict_review', 'formal_execution_conflict_review',
  'formal_execution_penalty_review', 'ingest_rule_review', 'ingest_pangolin_exception',
  'formal_fox_opponent_binding', 'formal_lion_target', 'lion_target_evidence', 'withdrawal']);
const clone = structuredClone;
const list = value => Array.isArray(value) ? value : [];
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const pick = (value, keys) => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
const sameOwner = (left, right) => right.actorType === 'god'
  ? left.actorType === 'god' && left.ownerId === right.ownerId
  : left.actorType !== 'god' && left.playerId === right.playerId;
const withdrawn = use => use.withdrawn === true || use.withdrawnAt != null || use.withdrawnWithRequestId != null
  || list(use.judgeUpdates).some(update => update.kind === 'withdrawal');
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
function identity(room, use, options) {
  const selected = animalKeyOf(use.animalKey ?? room.current?.records?.draft?.picks?.[use.playerId]);
  const ability = resolveSelectedAbility(room, { animalKey: selected,
    actorType: use.actorType, ownerId: use.ownerId, playerId: use.playerId }, options);
  if (ability == null) throw new RangeError('Ability form requires judge confirmation');
  const animalKey = animalForUse(room, use, options), ownerId = use.actorType === 'god' ? use.ownerId : use.playerId;
  definitionFor(animalKey, options);
  const origin = use.actorType === 'god' ? 'symbiosis' : isGrantProvider(ability, options) && kindOf(use) !== 'copy' ? 'copy' : 'native';
  return { useId: use.id, instanceId: instanceIdFor(origin, ownerId, animalKey), animalKey, origin,
    ownerId, subjectId: use.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : use.playerId };
}
function copySource(room, use, animalKey, options) {
  const copies = list(room.current?.skills).filter(other => other !== use && sameOwner(other, use)
    && kindOf(other) === 'copy'
    && animalKeyOf(other.payload?.copiedAnimalKey ?? resolveSelectedAbility(room, { playerId: other.payload?.targetId }, options)) === animalKey);
  const explicit = use.sourceUseId ?? use.withdrawnWithRequestId;
  if (explicit != null) return copies.find(other => other.id === explicit)?.id ?? explicit;
  // Old rooms have no copy-use foreign key. Retain the latest matching grant
  // already submitted at declaration time; an unrelated later copy cannot own it.
  return copies.filter(other => !use.createdAt || !other.createdAt || other.createdAt <= use.createdAt).at(-1)?.id ?? null;
}
function payloadInput(use, animalKey, room, payload = use.payload ?? {}, options) {
  if (kindOf(use) === 'copy') {
    const result = pick(payload, ['targetId']);
    const copied = payload.copiedAnimalKey ?? resolveSelectedAbility(room, { playerId: payload.targetId }, options);
    if (copied != null) {
      const key = animalKeyOf(copied);
      definitionFor(key, options);
      result.copiedAnimalKey = key;
    }
    return result;
  }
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
function isDeclaration(use, animalKey, options) {
  if (kindOf(use) === 'copy') return true;
  if (isPassiveAnimal(definitionFor(animalKey, options))) return false;
  // automatic=true also marks real submitted score-only declarations (including
  // koi). Keep them; only synthesized passive/entry requests have no human input.
  return !use.automatic || use.automaticReason === 'score_only';
}
function approvalIsAutomatic(use) {
  return use.autoAccepted === true || use.automatic === true
    || list(use.judgeUpdates).some(update => ['automatic_confirmation', 'automatic_acceptance', 'automatic_passive', 'automatic_entry_notice'].includes(update.kind));
}

function declaration(room, use, id, options) {
  const revisions = list(use.judgeUpdates).filter(update => update.kind === 'request_revision');
  return { ...id, sourceUseId: id.origin === 'copy' || id.origin === 'symbiosis' && isGrantProvider(resolveSelectedAbility(room, use, options), options) && kindOf(use) !== 'copy'
    ? copySource(room, use, id.animalKey, options) : null,
  kind: kindOf(use), payload: payloadInput(use, id.animalKey, room, use.payload ?? {}, options),
  revision: use.revision ?? revisions.length, status: use.status ?? 'pending',
  approvedAt: use.approvedAt ?? (use.status === 'approved' ? use.resolvedAt ?? null :
    list(use.judgeUpdates).find(update => update.kind === 'withdrawal' && update.previousStatus === 'approved')?.previousState?.approvedAt ?? null),
  withdrawn: withdrawn(use), ...pick(use, ['createdAt', 'declarationPhase', 'declaredRound', 'declaredBeforeBinding',
    'withdrawnAt', 'withdrawnBy', 'withdrawalReason', 'withdrawnWithRequestId', 'operationId', 'interruption']) };
}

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

function requestDecisions(room, use, id, output, options) {
  const updates = list(use.judgeUpdates), automatic = approvalIsAutomatic(use);
  if (['approved', 'rejected'].includes(use.status) && !withdrawn(use)
    && (!use.automatic || use.automaticReason === 'score_only')) output.push({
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

/** Each returned value is detached; reading or editing it never changes room. */
export function roomRecords(room, { animals } = {}) {
  const options = { animals };
  const result = { declarations: [], decisions: [], locks: [], penalties: [], acks: [] };
  const current = room.current ?? {};
  for (const input of list(current.abilityInputs)) result.decisions.push({ kind: 'abilityInput',
    ...pick(input, ['id', 'instanceId', 'useId', 'animalKey', 'registrationId', 'participant', 'scope',
      'basis', 'payload', 'actor', 'recordedAt', 'supersedesId']), authority: 'human' });
  for (const transaction of Object.values(current.declarationWaivers ?? {}))
    result.decisions.push({ kind: 'declarationWaiver', authority: 'human', transaction: clone(transaction) });
  for (const use of list(current.skills)) {
    const id = identity(room, use, options);
    if (isDeclaration(use, id.animalKey, options)) result.declarations.push(declaration(room, use, id, options));
    requestDecisions(room, use, id, result.decisions, options);
    const definition = definitionFor(id.animalKey, options);
    if (definition.random?.dice) result.locks.push(...(definition.records?.locks?.(room, use, { id, pick }) ?? []));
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
  for (const collection of ['combatReports', 'battleReports', 'damageReports', 'settlementFacts']) {
    for (const record of list(current[collection]).filter(row => row.status === 'pending')) result.decisions.push({
      kind: 'recordReview', authority: 'human', collection, recordId: record.id,
      useId: record.skillRequestId ?? record.requestId ?? null, playerId: record.playerId ?? null,
      metric: record.metric ?? null, gameRound: record.gameRound ?? record.fact?.gameRound ?? null,
      ...(collection === 'settlementFacts' ? { version: record.version, blocks: ['settlement->committed'] } : {}) });
  }
  result.locks = result.locks.map(lock => ({ ...lock, refs: diceReferences(lock) }));
  return result;
}

export const readRoomRecords = roomRecords;
