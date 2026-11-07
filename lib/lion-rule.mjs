import { createHash } from 'node:crypto';

export const CURRENT_LION_SELECTION = 'last_survivor_at_recruit_start';
const LEGACY_DEFERRED = 'last_actual_elimination';
const LEGACY_DIRECTED = 'historical_explicit_target';
// The site's saved numeric identities are decoded only at this version boundary.
const lionRoles = Object.freeze(Object.fromEntries(['宗师初版手册', '0930', '1007', '1011', '1012', '1013', '1107']
  .map(version => [version, Object.freeze({ 1: 'lion' })])));
export const isLionRole = (room, roleId) => lionRoles[room.current?.rulesVersion]?.[roleId] === 'lion';
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])])) : value;
export const lionEvidenceDigest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export const lionScope = room => ({ roomId: room.id, roomRound: room.roundNumber ?? 0,
  attemptId: room.current?.companionAttemptId ?? null, gameUuid: room.formalCompanion?.gameUuid ?? null });
export const lionSelectionFor = request => request?.lionSelection == null
  ? request?.payload?.targetId != null && request.payload.targetId !== '' ? LEGACY_DIRECTED : LEGACY_DEFERRED
  : [CURRENT_LION_SELECTION, LEGACY_DEFERRED, LEGACY_DIRECTED].includes(request.lionSelection) ? request.lionSelection : null;
export const sameLionScope = (room, scope) => !!scope && Object.entries(lionScope(room)).every(([key, value]) => scope[key] === value);

/** A fixed eight-player round-start board, never a final-placement or latest-state fallback. */
export function evaluateLionSurvivorBoard({ room, gameRound, players } = {}) {
  if (!room || !Number.isSafeInteger(gameRound) || gameRound < 1 || gameRound > 100)
    return { state: 'conflict', reason: 'invalid_lion_effect_round' };
  const roster = (room.players ?? []).map(player => player.id);
  if (roster.length !== 8 || new Set(roster).size !== 8)
    return { state: 'pending_evidence', reason: 'lion_eight_player_roster_required' };
  if (!Array.isArray(players) || players.length !== 8)
    return { state: 'pending_evidence', reason: 'lion_complete_eight_player_board_required' };
  if (players.some(row => !row || typeof row !== 'object' || Array.isArray(row)
    || Object.keys(row).some(key => !['playerId', 'place', 'health', 'dead'].includes(key))
    || !roster.includes(row.playerId) || !Number.isSafeInteger(row.place) || row.place < 1 || row.place > 8
    || !Number.isSafeInteger(row.health) || row.health < -1_000_000 || row.health > 1_000_000
    || row.dead !== undefined && row.dead !== (row.health <= 0))
    || new Set(players.map(row => row.playerId)).size !== 8 || new Set(players.map(row => row.place)).size !== 8)
    return { state: 'conflict', reason: 'lion_invalid_or_nonunique_round_start_board' };
  const normalized = players.map(({ playerId, place, health }) => ({ playerId, place, health })).sort((a, b) => a.playerId.localeCompare(b.playerId));
  const living = normalized.filter(row => row.health > 0).sort((a, b) => a.place - b.place);
  if (!living.length) return { state: 'conflict', reason: 'lion_round_start_board_has_no_living_player' };
  const board = { gameRound, phase: 'recruit', boundary: 'round_start', players: normalized };
  return { state: 'satisfied', board, boardDigest: lionEvidenceDigest({ scope: lionScope(room), board }),
    targetId: living.at(-1).playerId, livingPlayerIds: living.map(row => row.playerId) };
}

export function currentLionBinding(room, request) {
  if (lionSelectionFor(request) !== CURRENT_LION_SELECTION) return null;
  const gameRound = Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1);
  const record = room.current?.formalLionTargets?.[gameRound]?.byRequestId?.[request.id];
  return record?.selection === CURRENT_LION_SELECTION && record.status === 'active' && record.requestId === request.id
    && record.gameRound === gameRound && sameLionScope(room, record.scope)
    && room.players.some(player => player.id === record.targetId) ? record : null;
}

/** Safe mechanical blockers; evidence, board contents and ownership remain private. */
export function lionPendingTargets(room) {
  return (room.current?.skills ?? []).filter(request => request.status === 'approved'
    && (request.kind ?? request.payload?.mode) !== 'copy' && lionSelectionFor(request) === CURRENT_LION_SELECTION
    && request.lionTargetState !== 'not_applicable' && request.effectStatus !== 'ineffective'
    && !request.eelInterruption
    && !currentLionBinding(room, request)).map(request => ({ requestId: request.id,
    gameRound: Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1),
    state: request.lionTargetState ?? 'awaiting_board', reason: request.lionTargetReason ?? '等待生效回合招募开始的完整真实榜' }));
}

/** Domain-owned binding state. Physical deaths and actual human history are never rewritten. */
export function applyLionTargetEvidence(room, request, fields, { at, by } = {}) {
  const gameRound = Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1);
  if (fields.gameRound !== gameRound || !['active', 'suspended', 'not_applicable'].includes(fields.status))
    throw Object.assign(new Error('狮子目标证据回合或状态无效'), { status: 409 });
  const proof = fields.status === 'active' ? evaluateLionSurvivorBoard({ room, gameRound, players: fields.players }) : null;
  if (proof && proof.state !== 'satisfied') throw Object.assign(new Error('请提供生效轮招募开始的完整八人真实榜'), { status: 409 });
  if (typeof fields.evidenceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(fields.evidenceDigest))
    throw Object.assign(new Error('狮子目标证据摘要无效'), { status: 400 });
  const authority = fields.authority === 'human' ? 'human' : 'ingest_auto';
  room.current.formalLionTargets ??= {};
  const group = room.current.formalLionTargets[gameRound] ??= { byRequestId: {} };
  const previous = group.byRequestId[request.id];
  const record = { requestId: request.id, gameRound, effectRound: gameRound,
    declaredGameRound: request.payload.gameRound, selection: CURRENT_LION_SELECTION,
    status: fields.status, authority, source: authority === 'human' ? 'manual' : 'companion', scope: lionScope(room),
    evidenceDigest: fields.evidenceDigest, ...(fields.reason ? { reason: fields.reason } : {}),
    ...(proof ? { targetId: proof.targetId, boardDigest: proof.boardDigest, board: proof.board } : {}), createdAt: at };
  const sameBinding = previous?.status === record.status && previous?.targetId === record.targetId
    && previous?.boardDigest === record.boardDigest && sameLionScope(room, previous.scope);
  const sameEvidence = sameBinding && previous.evidenceDigest === record.evidenceDigest;
  if (sameEvidence && previous.authority === authority) return { record: previous, changed: false };
  const ownershipOnly = sameBinding && previous?.authority === 'ingest_auto' && authority === 'human';
  const invalidate = !ownershipOnly && (!sameEvidence || previous?.status !== 'active');
  if (previous) {
    const previousRecord = { ...previous }; delete previousRecord.history;
    record.history = [...(previous.history ?? []), previousRecord];
    record.createdAt = previous.createdAt;
  }
  record.updatedAt = at;
  group.byRequestId[request.id] = record;
  if (invalidate) {
    if (request.collaboration || request.executionConfirmed || request.executionEliminationId) {
      request.lionExecutionHistory ??= [];
      request.lionExecutionHistory.push({ at, reason: fields.reason ?? 'lion_target_evidence_changed',
        ...(previous?.evidenceDigest ? { evidenceDigest: previous.evidenceDigest } : {}), collaboration: structuredClone(request.collaboration ?? null),
        executionConfirmed: request.executionConfirmed === true, ...(request.executionStatus ? { executionStatus: request.executionStatus } : {}),
        executionEliminationId: request.executionEliminationId ?? null });
    }
    delete request.collaboration;
    delete request.executionEliminationId;
    request.executionConfirmed = false;
    request.evidenceRevision = (request.evidenceRevision ?? 0) + 1;
    request.requiredEvidenceFromIds = [];
    for (const penalty of room.current.formalExecutionPenalties ?? []) if (penalty.sourceRequestIds?.includes(request.id)
      && !penalty.reviewedAt && !penalty.sourceRequestIds.some(id => id !== request.id)) {
      penalty.active = false; penalty.suppressedByLionTarget = true;
    }
  }
  request.lionTargetState = fields.status === 'active' ? 'bound' : fields.status === 'not_applicable' ? 'not_applicable' : 'conflict';
  request.lionEvidenceDigest = fields.evidenceDigest;
  if (fields.reason) request.lionTargetReason = fields.reason; else delete request.lionTargetReason;
  if (proof) request.lionTargetId = proof.targetId; else delete request.lionTargetId;
  request.executionStatus = fields.status === 'active' ? ownershipOnly && request.collaboration ? request.executionStatus : 'awaiting_execution'
    : fields.status === 'not_applicable' ? 'ineffective' : 'conflict';
  if (proof && authority === 'human') {
    room.current.lionSurvivorBoards ??= {};
    room.current.lionSurvivorBoards[gameRound] = { board: structuredClone(proof.board), boardDigest: proof.boardDigest,
      scope: lionScope(room), authority: 'human', recordedAt: at, recordedBy: by ?? null, note: fields.note ?? '' };
  }
  request.judgeUpdates ??= [];
  request.judgeUpdates.push({ kind: 'lion_target_evidence', gameRound, selection: CURRENT_LION_SELECTION,
    status: record.status, ...(record.targetId ? { targetId: record.targetId } : {}), authority,
    evidenceDigest: fields.evidenceDigest, createdAt: at, ...(by ? { recordedBy: by } : {}) });
  return { record, changed: true };
}
