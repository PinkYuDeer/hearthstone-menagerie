import { canonical } from '#scripts/dev/rules/golden-recorder.mjs';

const fields = (value, keys) => Object.fromEntries(keys.map(key => [key, value?.[key] ?? null]));
const ordered = values => values.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const SCORE_FIELDS = ['playerId', 'rank', 'baseScore', 'skillScore', 'adjustment', 'penaltyScore', 'finalScore'];
const TRACE_FIELDS = ['playerId', 'requestId', 'roleId', 'delta', 'immune', 'turtleAdjusted',
  'reflected', 'originalDelta', 'attemptedDelta', 'battleReportId', 'combatEventId', 'reflectionReward',
  'actorType', 'sourceId', 'ownerId', 'effectRound', 'reflectedByRequestIds', 'duckBindings',
  'reflectedRequestId', 'reflectedPlayerId', 'nonScoreReflection', 'finalAveragingReward'];
const NOTICE_FIELDS = ['requestId', 'roleId', 'sourceId', 'originalTargetId', 'immune', 'ineffective', 'awaitingTarget',
  'effectRound', 'effectiveFromRound', 'actorType', 'ownerId', 'awaitingBinding', 'effectStatus', 'effectStartRound',
  'consumed', 'reflected', 'reflectionCount', 'reversed', 'windowClosed', 'bindingSuspended', 'immuneFromRound'];
const LAYER_FIELDS = ['requestId', 'roleId', 'sourceId', 'actorType', 'ownerId', 'rewardSign', 'nonScoreReward', 'selfReflection'];
const PREPARATION_FIELDS = ['requiredCount', 'submittedCount', 'confirmedCount', 'pendingCount', 'hasPostgame', 'ready',
  'godMissing', 'reviewPendingCount', 'awaitingAcknowledgementCount', 'combatPendingCount', 'combatReady',
  'armorReady', 'pandaReviewCount', 'settlementPendingCount', 'settlementReady'];
const RECEIPT_FIELDS = ['kind', 'firstRound', 'lastRound', 'gameRound', 'state', 'receiptRequired', 'blocksProgress'];
const trigger = value => value ? { ...value,
  ...(value.alivePlayerIds ? { alivePlayerIds: [...value.alivePlayerIds].sort() } : {}) } : null;
const combatCheck = value => {
  // D1 excludes prose; a round-end survivor list is an unordered membership set.
  const { ineffectiveReason: _reason, judgeNote: _note, ...data } = value;
  return { ...data, trigger: trigger(data.trigger), triggerEvents: (data.triggerEvents ?? []).map(trigger) };
};

function preparation(value) {
  return { ...fields(value, PREPARATION_FIELDS), waitingIds: [...(value?.waitingIds ?? [])].sort(),
    participants: ordered(value?.participants ?? []), combatChecks: ordered((value?.combatChecks ?? []).map(combatCheck)),
    armorChecks: ordered(value?.armorChecks ?? []), pandaReviews: ordered(value?.pandaReviews ?? []),
    combatWaitingIds: [...(value?.combatWaitingIds ?? [])].sort() };
}

function noticeProjection(notice) {
  const layer = value => fields(value, LAYER_FIELDS);
  const reversals = value => ({ ...fields(value, ['targetId', 'effectRound', 'reversed']),
    reflectionRequestIds: value.reflectionRequestIds ?? [], reflectionLayers: (value.reflectionLayers ?? []).map(layer) });
  return { ...fields(notice, NOTICE_FIELDS),
    targetIds: [...(notice.targetIds ?? [])].sort(),
    originalTargetIds: [...(notice.originalTargetIds ?? [])].sort(),
    survivingPlayerIds: [...(notice.survivingPlayerIds ?? [])].sort(),
    activeTargetIds: [...(notice.activeTargetIds ?? [])].sort(),
    reflectionRequestIds: notice.reflectionRequestIds ?? [], reflectionLayers: (notice.reflectionLayers ?? []).map(layer),
    restrictionReversals: ordered((notice.restrictionReversals ?? []).map(reversals)),
    receiptWindow: notice.receiptWindow ? fields(notice.receiptWindow, RECEIPT_FIELDS) : null,
    executionEffects: ordered((notice.executionEffects ?? []).map(value => ({
      ...fields(value, ['originalTargetId', 'immune', 'ineffective', 'effectRound', 'effectiveFromRound']),
      targetIds: [...(value.targetIds ?? [])].sort(), reflectionRequestIds: value.reflectionRequestIds ?? [],
      reflectionLayers: (value.reflectionLayers ?? []).map(layer) }))) };
}

function transitionState(value) {
  const current = value?.current;
  return { ok: true, phase: value?.phase ?? null,
    timingRequiredPlayerIds: [...(current?.timingRequiredPlayerIds ?? [])].sort(),
    timingMissingPlayerIds: [...(current?.timingMissingPlayerIds ?? [])].sort(),
    preparation: current?.preparation ? preparation(current.preparation) : null,
    postgamePreparation: current?.postgamePreparation ? preparation(current.postgamePreparation) : null,
    receiptWindows: ordered((current?.skills ?? []).filter(request => request.collaboration?.receiptWindow)
      .map(request => ({ requestId: request.id, playerId: request.playerId,
        window: fields(request.collaboration.receiptWindow, RECEIPT_FIELDS) }))),
  };
}

function collaborations(rows) {
  return ordered(rows.map(({ requestId, collaboration: value }) => ({ requestId, collaboration: value == null ? null : {
    ...fields(value, ['mode', 'completedAt', 'notifiedAt']),
    playerIds: [...(value.playerIds ?? [])].sort(),
    evidencePlayerIds: [...(value.evidencePlayerIds ?? [])].sort(),
    acknowledgedPlayerIds: [...(value.acknowledgedPlayerIds ?? [])].sort(),
    completedPlayerIds: [...(value.completedPlayerIds ?? [])].sort(),
    requireEvidence: value.requireEvidence === true,
    autoCompleteOnAcknowledgement: value.autoCompleteOnAcknowledgement === true,
    acknowledgements: ordered((value.acknowledgements ?? []).map(row => fields(row, ['playerId', 'acknowledgedAt']))),
    completions: ordered((value.completions ?? []).map(row => fields(row, ['playerId', 'completedAt']))),
    receiptWindow: value.receiptWindow ? fields(value.receiptWindow, RECEIPT_FIELDS) : null,
  } })));
}

export function comparable(kind, outcome, stage = 'all') {
  if (outcome.error) return { error: fields(outcome.error, ['name', 'status', 'category']) };
  const value = outcome.output;
  if (kind === 'calcSettlement' || kind === 'calculateSkills') return {
    results: ordered((value?.results ?? []).map(result => fields(result, SCORE_FIELDS))),
    trace: ordered((value?.trace ?? []).map(entry => fields(entry, TRACE_FIELDS))),
  };
  if (kind === 'skillNotices') return ordered((value ?? []).map(noticeProjection));
  if (kind.endsWith('Preparation')) return preparation(value);
  if (kind === 'transition') return transitionState(value);
  if (kind === 'grants') return canonical(value);
  throw new Error(`Unsupported golden kind ${kind} at stage ${stage}`);
}

export function compareOutcome(record, actual, stage = 'all') {
  if (stage === 'collaboration') {
    const expected = collaborations((record.input.current?.skills ?? [])
      .map(use => ({ requestId: use.id, collaboration: use.collaboration })));
    const received = actual.error ? { error: fields(actual.error, ['name', 'status', 'category']) }
      : collaborations(actual.output);
    const equal = JSON.stringify(canonical(expected)) === JSON.stringify(canonical(received));
    return { equal, scope: 'saved-collaboration-ledgers', ...(equal ? {} : { expected, actual: received }) };
  }
  if (record.kind === 'transition' && (actual.audit?.scope === 'lifecycle-gate'
    || actual.error?.category === 'input-digest-mismatch')) {
    // Gate conclusions are checked here; full preparation DTOs have their own
    // golden records. Candidate evaluation never invokes the old action writer.
    const project = value => value.error ? { error: fields(value.error, ['name', 'status', 'category']) }
      : { ok: true, phase: value.output?.phase ?? null };
    const expected = project(record), received = project(actual);
    const equal = JSON.stringify(canonical(expected)) === JSON.stringify(canonical(received));
    return { equal, scope: 'lifecycle-gate', ...(equal ? {} : { expected, actual: received, blockers: actual.audit?.gate.blockers }) };
  }
  const expected = comparable(record.kind, record, stage);
  const received = comparable(record.kind, actual, stage);
  // JSON numbers compare exactly; -0 and 0 have difference zero, as allowed by 0.10.
  const equal = JSON.stringify(canonical(expected)) === JSON.stringify(canonical(received));
  return { equal, ...(equal ? {} : { expected, actual: received }) };
}

export function inStage(kind, stage) {
  if (stage === 'all') return true;
  if (stage === 'grants') return kind === 'grants';
  if (stage === 'collaboration') return kind === 'skillNotices';
  if (['scores', 'interactions'].includes(stage)) return ['calcSettlement', 'calculateSkills'].includes(kind);
  if (stage === 'obligations') return ['skillNotices', 'pregamePreparation', 'postgamePreparation', 'transition'].includes(kind);
  throw new Error(`Unknown shadow stage: ${stage}`);
}
