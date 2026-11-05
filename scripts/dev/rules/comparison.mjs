import { canonical } from '#scripts/dev/rules/golden-recorder.mjs';

const fields = (value, keys) => Object.fromEntries(keys.map(key => [key, value?.[key] ?? null]));
const ordered = values => values.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const SCORE_FIELDS = ['playerId', 'rank', 'baseScore', 'skillScore', 'adjustment', 'penaltyScore', 'finalScore'];
const TRACE_FIELDS = ['playerId', 'requestId', 'roleId', 'delta', 'immune', 'turtleAdjusted',
  'reflected', 'originalDelta', 'attemptedDelta', 'battleReportId', 'combatEventId', 'reflectionReward',
  'actorType', 'sourceId', 'ownerId', 'effectRound', 'reflectedByRequestIds', 'duckBindings',
  'reflectedRequestId', 'reflectedPlayerId', 'nonScoreReflection', 'finalAveragingReward'];
const NOTICE_FIELDS = ['requestId', 'targetIds', 'immune', 'ineffective', 'awaitingTarget', 'effectiveFromRound'];
const PREPARATION_FIELDS = ['waitingIds', 'pendingCount', 'hasPostgame', 'ready'];
const RECEIPT_FIELDS = ['kind', 'firstRound', 'lastRound', 'gameRound', 'state', 'receiptRequired', 'blocksProgress'];

function preparation(value) {
  return { ...fields(value, PREPARATION_FIELDS), waitingIds: [...(value?.waitingIds ?? [])].sort() };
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

export function comparable(kind, outcome, stage = 'all') {
  if (outcome.error) return { error: fields(outcome.error, ['name', 'status', 'category']) };
  const value = outcome.output;
  if (kind === 'calcSettlement' || kind === 'calculateSkills') return {
    results: ordered((value?.results ?? []).map(result => fields(result, SCORE_FIELDS))),
    trace: ordered((value?.trace ?? []).map(entry => fields(entry, TRACE_FIELDS))),
  };
  if (kind === 'skillNotices') return ordered((value ?? []).map(notice => ({
    ...fields(notice, NOTICE_FIELDS), targetIds: [...(notice.targetIds ?? [])].sort(),
  })));
  if (kind.endsWith('Preparation')) return preparation(value);
  if (kind === 'transition') return transitionState(value);
  if (kind === 'grants') return canonical(value);
  throw new Error(`Unsupported golden kind ${kind} at stage ${stage}`);
}

export function compareOutcome(record, actual, stage = 'all') {
  const expected = comparable(record.kind, record, stage);
  const received = comparable(record.kind, actual, stage);
  // JSON numbers compare exactly; -0 and 0 have difference zero, as allowed by 0.10.
  const equal = JSON.stringify(canonical(expected)) === JSON.stringify(canonical(received));
  return { equal, ...(equal ? {} : { expected, actual: received }) };
}

export function inStage(kind, stage) {
  if (stage === 'all') return true;
  if (stage === 'grants') return kind === 'grants';
  if (['scores', 'interactions'].includes(stage)) return ['calcSettlement', 'calculateSkills'].includes(kind);
  if (stage === 'obligations') return ['skillNotices', 'pregamePreparation', 'postgamePreparation', 'transition'].includes(kind);
  throw new Error(`Unknown shadow stage: ${stage}`);
}
