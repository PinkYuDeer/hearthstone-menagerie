import { acceptedRoundStartRanking } from "#server/ingest/settlement/ingest-settlement-ledger.mjs";
import { currentIngestGameClock } from "#server/ingest/integration/ingest-game-clock.mjs";
import { godSkillEffectState, roleForSkill, runtimeSkillEffect } from "#server/engine/skills.mjs";
import { CURRENT_LION_SELECTION, evaluateLionSurvivorBoard, isLionRole, lionEvidenceDigest,
  lionScope, lionSelectionFor, sameLionScope } from "#server/engine/lion-rule.mjs";

const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256;
const clone = structuredClone;
const effectRound = request => Number(request?.payload?.effectiveRound ?? Number(request?.payload?.gameRound) + 1);
function copiedSource(room, request) {
  const source = room.current.skills.find(item => item.id !== request?.id && item.status === 'approved'
    && (item.kind ?? item.payload?.mode) === 'copy' && (request?.actorType === 'god'
      ? item.actorType === 'god' && item.ownerId === request.ownerId
      : item.actorType !== 'god' && item.playerId === request?.playerId));
  return source ? { requestId: source.id, targetId: source.payload?.targetId ?? null,
    copiedRoleId: source.payload?.copiedRoleId ?? room.current.picks?.[source.payload?.targetId] ?? null } : null;
}
export function isIngestLionRequest(room, request) {
  if (!request || lionSelectionFor(request) !== CURRENT_LION_SELECTION || (request.kind ?? request.payload?.mode) === 'copy') return false;
  try { return isLionRole(room, roleForSkill(room, request)); } catch { return false; }
}

function automaticBoard(room, gameRound) {
  const record = room.current?.ingestSettlementLedger?.acceptedFacts?.roundStartBoards?.[gameRound];
  if (!record) return { state: 'pending_evidence', reason: 'lion_round_start_board_missing', authority: 'ingest_auto' };
  if (!sameLionScope(room, record.scope)) return { state: 'pending_evidence', reason: 'lion_round_start_scope_mismatch', authority: 'ingest_auto' };
  if (record.status !== 'accepted' || record.dispute)
    return { state: 'conflict', reason: 'lion_round_start_evidence_conflict', authority: 'ingest_auto',
      conflict: { status: record.status, dispute: record.dispute?.value ?? record.dispute ?? null } };
  if (!['ingest_auto', 'human'].includes(record.authority) || !text(record.eventId) || !text(record.sealId)
      || !integer(record.cursor, 1, Number.MAX_SAFE_INTEGER) || !integer(record.roomRev, 0, Number.MAX_SAFE_INTEGER)
      || !integer(record.contextRevision, 0, Number.MAX_SAFE_INTEGER))
    return { state: 'pending_evidence', reason: 'lion_round_start_provenance_missing', authority: 'ingest_auto' };
  const value = record.value;
  if (value?.gameRound !== gameRound || value.phase !== 'recruit' || value.boundary !== 'round_start')
    return { state: 'pending_evidence', reason: 'lion_round_start_boundary_mismatch', authority: 'ingest_auto' };
  const selected = evaluateLionSurvivorBoard({ room, gameRound, players: value.players });
  if (selected.state !== 'satisfied') return { ...selected, authority: 'ingest_auto' };
  // Reuse the accepted-fact adapter as well as the shared board validator; a
  // private snapshot or public latest roster is never a substitute for it.
  if (!acceptedRoundStartRanking(room, gameRound))
    return { state: 'pending_evidence', reason: 'lion_accepted_atomic_board_required', authority: 'ingest_auto' };
  return { ...selected, authority: 'ingest_auto', evidenceRefs: [{ eventId: record.eventId, sealId: record.sealId, cursor: record.cursor }] };
}

function humanBoard(room, gameRound, requestId) {
  const own = room.current?.formalLionTargets?.[gameRound]?.byRequestId?.[requestId];
  const ownBoard = own?.authority === 'human' && sameLionScope(room, own.scope)
    ? own.board ? own : own.history?.findLast(item => item.authority === 'human' && item.board && sameLionScope(room, item.scope)) : null;
  const record = ownBoard ?? room.current?.lionSurvivorBoards?.[gameRound];
  if (record?.authority !== 'human' || !sameLionScope(room, record.scope)) return null;
  const board = record.board;
  if (record.withdrawn || board?.gameRound !== gameRound || board.phase !== 'recruit' || board.boundary !== 'round_start')
    return { state: 'pending_evidence', reason: 'lion_human_round_start_board_withdrawn', authority: 'human' };
  const selected = evaluateLionSurvivorBoard({ room, gameRound, players: board.players });
  if (selected.state === 'satisfied' && record.boardDigest !== selected.boardDigest)
    return { state: 'conflict', reason: 'lion_human_board_digest_mismatch', authority: 'human' };
  return { ...selected, authority: 'human', evidenceRefs: [] };
}

function runtimeDependencies(room, request, value) {
  if (!value) return null;
  const hypothetical = clone(room), gameRound = value.board.gameRound;
  hypothetical.current.formalLionTargets ??= {};
  hypothetical.current.formalLionTargets[gameRound] ??= { byRequestId: {} };
  hypothetical.current.formalLionTargets[gameRound].byRequestId[request.id] = {
    requestId: request.id, gameRound, targetId: value.targetId, selection: CURRENT_LION_SELECTION,
    status: 'active', scope: lionScope(room), boardDigest: value.boardDigest,
  };
  const declaration = hypothetical.current.skills.find(item => item.id === request.id);
  // The old suspension is a result of prior evidence, not a dependency of a
  // reliable new candidate. Do not let it make its own digest oscillate.
  delete declaration.ingestLionSuspended;
  declaration.lionTargetState = 'active';
  const effect = runtimeSkillEffect(hypothetical, declaration);
  return { sourceId: effect.sourceId ?? null, effectRound: effect.effectRound ?? gameRound,
    originalTargetId: effect.originalTargetId ?? value.targetId, targetIds: [...(effect.targetIds ?? [])].sort(),
    reflectionRequestIds: [...(effect.reflectionRequestIds ?? [])], immune: effect.immune === true,
    ineffective: effect.ineffective === true, awaitingBinding: effect.awaitingBinding === true };
}

/** Pure private adapter over already accepted atomic facts. No source, rank,
 * death, receipt or execution is created by selecting a living target. */
export function evaluateIngestLionProof({ room, requestId, request = null } = {}) {
  if (!room?.current || !Array.isArray(room.current.skills)) throw new TypeError('invalid_ingest_lion_room');
  request ??= room.current.skills.find(item => item.id === requestId);
  const gameRound = effectRound(request), scope = lionScope(room);
  let state = 'pending_evidence', reason = 'lion_round_start_board_missing', boardResult = null, runtime = null;
  let god = null, playerId = request?.playerId ?? null;
  try { if (request) { god = godSkillEffectState(room, request); playerId = request.actorType === 'god' ? room.current.god?.boundPlayerId ?? null : request.playerId; } }
  catch { /* A changed identity is an inapplicable declaration, never a fallback target. */ }
  const declaration = { requestId: request?.id ?? requestId ?? null, selection: lionSelectionFor(request),
    rulesVersion: room.current.rulesVersion ?? null, roleId: request?.roleId ?? null,
    status: request?.status ?? null, kind: request?.kind ?? request?.payload?.mode ?? null,
    playerId, actorType: request?.actorType ?? 'player', declaredRound: request?.payload?.gameRound ?? null,
    gameRound: integer(gameRound) ? gameRound : null, effectStartRound: god?.effectStartRound ?? 1,
    copiedRoleId: request?.payload?.copiedRoleId ?? null, ownerId: request?.ownerId ?? null,
    selectedRole: request?.actorType === 'god' ? room.current.god?.borrowedRoleId ?? null
      : room.current.picks?.[playerId] ?? null, copiedSource: copiedSource(room, request) };
  const declarationDigest = lionEvidenceDigest(declaration), clock = currentIngestGameClock(room);
  const earlyEnd = integer(gameRound) && clock?.phase === 'complete' && clock.gameRound < gameRound
    ? { gameRound: clock.gameRound, phase: 'complete' } : null;
  if (!request || !isIngestLionRequest(room, request) || request.status === 'rejected') {
    state = 'not_applicable'; reason = 'lion_declaration_not_applicable';
  } else if (request.status !== 'approved') reason = 'lion_declaration_not_approved';
  else if (!integer(request.payload?.gameRound, 10, 99) || gameRound !== request.payload.gameRound + 1) {
    state = 'conflict'; reason = 'lion_declaration_window_invalid';
  } else if (!playerId || god?.awaitingBinding) reason = 'lion_awaiting_actual_subject';
  else if (god?.effectStatus === 'ineffective' || gameRound < (god?.effectStartRound ?? 1)) {
    state = 'not_applicable'; reason = 'lion_outside_actual_effect_window';
  } else if (room.players?.length !== 8 || room.players.some(player => player.managed)) reason = 'lion_eight_real_players_required';
  else {
    boardResult = humanBoard(room, gameRound, request.id) ?? automaticBoard(room, gameRound);
    if (earlyEnd) {
      if (boardResult.state === 'satisfied') { state = 'conflict'; reason = 'lion_board_after_proven_earlier_end'; }
      else if (boardResult.state === 'conflict') { state = 'conflict'; reason = boardResult.reason; }
      else { state = 'not_applicable'; reason = 'lion_game_ended_before_effect_round'; }
    } else {
      state = boardResult.state; reason = boardResult.reason ?? 'lion_verified_round_start_survivor';
      if (state === 'satisfied') {
        try { runtime = runtimeDependencies(room, request, boardResult); }
        catch (error) {
          if (![400, 403, 409].includes(error.status ?? error.statusCode)) throw error;
          state = 'conflict'; reason = 'lion_runtime_identity_invalid';
        }
      }
    }
  }
  const value = state === 'satisfied' ? { requestId: request.id, gameRound, targetId: boardResult.targetId,
    board: clone(boardResult.board), boardDigest: boardResult.boardDigest } : null;
  const digest = lionEvidenceDigest({ scope, declaration, state, reason,
    board: value?.board ?? null, conflict: boardResult?.conflict ?? null, earlyEnd, runtime });
  return { animalKey: 'lion', requestId: request?.id ?? requestId ?? null, playerId, scope,
    gameRound: integer(gameRound) ? gameRound : null, declarationDigest, state, reason,
    targetId: value?.targetId ?? null, value, evidenceDigest: digest, authority: boardResult?.authority ?? 'ingest_auto',
    evidenceRefs: clone(boardResult?.evidenceRefs ?? []), missing: state === 'pending_evidence' ? [reason] : [],
    runtimeDependencies: runtime };
}
