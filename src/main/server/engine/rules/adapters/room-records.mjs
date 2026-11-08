/** Read persisted inputs without promoting legacy effect/obligation caches to facts.
 * Source: refactor checklist 1.6 / architecture §3, 1013/v2, 2026-11-03. */
import { animalKeyFor } from '#server/engine/rules/ruleset.mjs';
import { animalForUse, instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { diceReferences } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';

const passiveAnimals = new Set(['elephant', 'turtle', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog']);
const declarationFields = {
  lion: ['gameRound'], mouse: ['targetId'], deer: ['targetId'], weasel: ['targetId'],
  cat: ['gameRound', 'effectiveRound'], rabbit: ['gameRound', 'effectiveRound'],
  fox: ['gameRound', 'effectiveRound'], skunk: ['targetId'],
  monkey: ['predictions'], goshawk: ['initialArmorByPlayer'], wolf: ['targetIds'],
  spider: ['targetId'], 'mandarin-duck': ['targetId'],
  peacock: ['gameRounds', 'tribes'], owl: ['gameRound'], flamingo: ['targetId'],
};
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
function identity(room, use) {
  const selected = animalKeyFor(use.roleId ?? room.current?.picks?.[use.playerId]);
  const animalKey = animalForUse(room, use), ownerId = use.actorType === 'god' ? use.ownerId : use.playerId;
  const origin = use.actorType === 'god' ? 'symbiosis' : selected === 'parrot' && kindOf(use) !== 'copy' ? 'copy' : 'native';
  return { useId: use.id, instanceId: instanceIdFor(origin, ownerId, animalKey), animalKey, origin,
    ownerId, subjectId: use.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : use.playerId };
}
function copySource(room, use, animalKey) {
  const copies = list(room.current?.skills).filter(other => other !== use && sameOwner(other, use)
    && kindOf(other) === 'copy'
    && animalKeyFor(other.payload?.copiedRoleId ?? room.current?.picks?.[other.payload?.targetId]) === animalKey);
  const explicit = use.sourceUseId ?? use.withdrawnWithRequestId;
  if (explicit != null) return copies.find(other => other.id === explicit)?.id ?? explicit;
  // Old rooms have no copy-use foreign key. Retain the latest matching grant
  // already submitted at declaration time; an unrelated later copy cannot own it.
  return copies.filter(other => !use.createdAt || !other.createdAt || other.createdAt <= use.createdAt).at(-1)?.id ?? null;
}
function payloadInput(use, animalKey, room, payload = use.payload ?? {}) {
  if (kindOf(use) === 'copy') {
    const result = pick(payload, ['targetId']);
    const copied = payload.copiedRoleId ?? room.current?.picks?.[payload.targetId];
    if (copied != null) result.copiedAnimalKey = animalKeyFor(copied);
    return result;
  }
  if (animalKey === 'viper') {
    const hits = Array.isArray(payload.hits) ? payload.hits : own(payload, 'gameRound') || own(payload, 'targetRank') ? [payload] : [];
    return { hits: hits.map(hit => pick(hit, ['gameRound', 'targetRank'])) };
  }
  const result = pick(payload, declarationFields[animalKey] ?? []);
  if (result.predictions) result.predictions = result.predictions.map(item => pick(item, ['playerId', 'rank']));
  return result;
}
function isDeclaration(use, animalKey) {
  if (kindOf(use) === 'copy') return true;
  if (passiveAnimals.has(animalKey)) return false;
  // automatic=true also marks real submitted score-only declarations (including
  // koi). Keep them; only synthesized passive/entry requests have no human input.
  return !use.automatic || use.automaticReason === 'score_only';
}
function approvalIsAutomatic(use) {
  return use.autoAccepted === true || use.automatic === true
    || list(use.judgeUpdates).some(update => ['automatic_confirmation', 'automatic_acceptance', 'automatic_passive', 'automatic_entry_notice'].includes(update.kind));
}

function declaration(room, use, id) {
  const revisions = list(use.judgeUpdates).filter(update => update.kind === 'request_revision');
  return { ...id, sourceUseId: id.origin === 'copy' || id.origin === 'symbiosis' && animalKeyFor(use.roleId) === 'parrot' && kindOf(use) !== 'copy'
    ? copySource(room, use, id.animalKey) : null,
  kind: kindOf(use), payload: payloadInput(use, id.animalKey, room),
  revision: use.revision ?? revisions.length, status: use.status ?? 'pending',
  approvedAt: use.approvedAt ?? (use.status === 'approved' ? use.resolvedAt ?? null :
    list(use.judgeUpdates).find(update => update.kind === 'withdrawal' && update.previousStatus === 'approved')?.previousState?.approvedAt ?? null),
  withdrawn: withdrawn(use), ...pick(use, ['createdAt', 'declarationPhase', 'declaredBeforeBinding',
    'withdrawnAt', 'withdrawnBy', 'withdrawalReason', 'withdrawnWithRequestId', 'operationId']) };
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

function requestDecisions(room, use, id, output) {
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
      value[key] = update.kind === 'panda_adjudication' ? pick(update[key], ['simultaneousPlayerIds', 'overrides'])
        : payloadInput(use, id.animalKey, room, update[key]);
    }
    output.push(value);
  }
  const registrations = room.current?.ingestSettlementLedger?.registrations ?? {};
  if (id.animalKey === 'panda') {
    const saved = registrations[`panda:${use.id}`];
    const value = saved?.initialized ? { ...pick(saved, ['manualOverrides', 'manualSimultaneous']) }
      : pick(use.payload, ['overrides', 'simultaneousPlayerIds']);
    if (Object.keys(value).length) output.push({ useId: use.id, kind: 'pandaRuling', authority: 'human',
      withdrawn: saved?.withdrawn === true, ...value });
  }
  if (id.animalKey === 'viper') {
    const hits = Array.isArray(use.payload?.hits) ? use.payload.hits : [use.payload ?? {}];
    for (const [hitIndex, hit] of hits.entries()) {
      const saved = registrations[`viper:${use.id}:${hitIndex}`];
      if (saved?.manual || saved?.withdrawn || hit.targetId != null && !saved?.automatic) output.push({
        useId: use.id, kind: 'viperTarget', authority: 'human', hitIndex,
        withdrawn: saved?.withdrawn === true, ...pick(hit, ['gameRound', 'targetRank', 'targetId']),
        ...pick(saved, ['reviewedDigest', 'appliedValue']) });
    }
  }
  if (id.animalKey === 'fox' && use.ingestFoxManualTarget && use.payload?.targetId != null) output.push({
    useId: use.id, kind: 'foxOpponent', authority: 'human', ...pick(use.payload, ['targetId', 'effectiveRound']) });
}

function penaltyRecord(penalty) {
  const result = pick(penalty, ['id', 'identity', 'playerId', 'gameRound', 'requirement', 'delta', 'active',
    'source', 'sourceRequestIds', 'createdAt', 'reviewedAt', 'reviews', 'suppressedByAssessment',
    'suppressedByConflict', 'suppressedByTargetConflict', 'suppressedByLionTarget', 'obligationBindings', 'obligationReview', 'obligationReviewHistory']);
  if (penalty.roleId != null) result.animalKey = animalKeyFor(penalty.roleId);
  if (penalty.sourceRoleIds) result.sourceAnimalKeys = penalty.sourceRoleIds.map(id => animalKeyFor(id));
  result.authority = penalty.reviewedAt ? 'human' : authority(penalty, 'ingest_auto');
  return result;
}

/** Each returned value is detached; reading or editing it never changes room. */
export function roomRecords(room) {
  const result = { declarations: [], decisions: [], locks: [], penalties: [], acks: [] };
  const current = room.current ?? {};
  for (const transaction of Object.values(current.declarationWaivers ?? {}))
    result.decisions.push({ kind: 'declarationWaiver', authority: 'human', transaction: clone(transaction) });
  for (const use of list(current.skills)) {
    const id = identity(room, use);
    if (isDeclaration(use, id.animalKey)) result.declarations.push(declaration(room, use, id));
    requestDecisions(room, use, id, result.decisions);
    if (id.animalKey === 'koi' && kindOf(use) !== 'copy' && use.operationId != null) {
      if (own(current.locks, use.operationId)) result.locks.push({ useId: use.id, instanceId: id.instanceId,
        kind: 'dice', id: use.operationId, dice: clone(current.locks[use.operationId]), rolledAt: use.createdAt,
        source: 'server', authority: 'server' });
    } else if (use.koiRoll) result.locks.push({ useId: use.id, instanceId: id.instanceId, kind: 'dice',
      ...pick(use.koiRoll, ['id', 'dice', 'rolledAt', 'source']), authority: 'server' });
    else if (id.animalKey === 'koi' && Array.isArray(use.payload?.dice)) result.locks.push({
      useId: use.id, instanceId: id.instanceId, kind: 'dice', dice: clone(use.payload.dice),
      source: 'persisted', authority: 'recorded' });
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
