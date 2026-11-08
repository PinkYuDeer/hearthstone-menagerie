import { pangolinPlayRequired } from '#server/engine/rules/shared/animal-holders.mjs';
import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { RULE_SNAPSHOT_VERSION, ruleSnapshotRosterDigest } from "#server/ingest/service/rule-snapshot.mjs";
import { contentHash } from "#server/ingest/service/store.mjs";
import { godSkillEffectState, roleForSkill, runtimeSkillEffect } from "#server/engine/skills.mjs";
import { validateIngestRuleSnapshot } from "#server/ingest/integration/ingest-rule-evidence.mjs";
import { combatPrimary } from "#server/ingest/combat/ingest-combat-common.mjs";

// Historical numeric identities are interpreted only at this adapter boundary.
const ANIMALS_BY_VERSION = { '1013': { 15: 'pangolin' } };
const integer = (value, minimum = 1, maximum = 100) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const text = value => typeof value === 'string' && value.length > 0;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const hash = value => contentHash(JSON.parse(JSON.stringify(value)));
const unique = values => [...new Set(values)].sort();
const freeze = value => {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
};
const players = room => (room.players ?? []).filter(player => !player.managed);
const boardQualities = new Set(['complete', 'observed_complete', 'combat_setup_complete',
  'observed_setup_boundary', 'log_local_binding', 'manual_identity_binding']);

export function isIngestPangolinRequest(room, request) {
  try {
    return (request.kind ?? request.payload?.mode) !== 'copy'
      && ANIMALS_BY_VERSION[room.current?.rulesVersion]?.[roleForSkill(room, request)] === 'pangolin';
  } catch { return false; }
}

/** The caller supplies a server-private, fixed-seal snapshot. Scope checking
 * is repeated here; freshness against the current cache belongs to the server. */
export function validateIngestPangolinSnapshotScope(room, snapshot) {
  const missing = [], roster = players(room), formal = room.formalCompanion;
  if (room.workflowVersion !== 2 || !['playing', 'postgame', 'settlement'].includes(room.phase)) missing.push('room:inactive');
  if (roster.length !== 8 || new Set(roster.map(player => player.id)).size !== 8) missing.push('room:eight_real_players');
  if (!formal?.enabled || formal.version !== 2 || !text(formal.gameUuid)) missing.push('room:ingest_game_binding');
  if (!snapshot || snapshot.version !== RULE_SNAPSHOT_VERSION) return [...missing, 'snapshot:version'];
  if (snapshot.roomId !== room.id || snapshot.roomRound !== room.roundNumber
      || snapshot.gameUuid !== formal?.gameUuid
      || (snapshot.attemptId ?? null) !== (room.current?.companionAttemptId ?? null)) missing.push('snapshot:room_game_attempt');
  if (snapshot.contextRevision > room.revision) missing.push('snapshot:context_revision');
  try {
    if (snapshot.rosterDigest !== ruleSnapshotRosterDigest(roster)) missing.push('snapshot:roster');
    validateIngestRuleSnapshot(snapshot, { snapshotId: `rules-${snapshot.digest}`, digest: snapshot.digest,
      roomId: snapshot.roomId, roomRound: snapshot.roomRound, gameUuid: snapshot.gameUuid,
      contextRevision: snapshot.contextRevision });
  } catch (error) { missing.push(error.message === 'invalid_ingest_rule_evidence:snapshot_digest' ? 'snapshot:digest' : 'snapshot:shape'); }
  if (!Array.isArray(snapshot.sources) || !snapshot.sourceWatermarks
      || !Array.isArray(snapshot.missing) || !Array.isArray(snapshot.conflicts)) missing.push('snapshot:shape');
  return unique(missing);
}

function targetBoard(record, playerId, source, gameRound, room) {
  const value = record.value, context = record.sourceContext;
  if (!value || record.phase !== 'combat' || value.trigger !== 'combat_setup_complete') return null;
  const local = value.localPlayerId, opponent = value.opponentPlayerId;
  if (local !== playerId && opponent !== playerId) return null;
  const side = local === playerId ? 'friendly' : 'opponent';
  const missing = [], boardKey = side === 'friendly' && !own(value, 'friendlyBoard') ? 'board' : `${side}Board`;
  const board = value[boardKey];
  if (!integer(record.seq, 1, Number.MAX_SAFE_INTEGER) || record.seq > source.throughSeq
      || source.throughSeq !== room.snapshot.sourceWatermarks[source.sourceId]) missing.push('watermark');
  if (!text(record.proof?.eventId)) missing.push('boundary_proof');
  if (record.observedRound != null && record.observedRound !== gameRound) missing.push('observed_round');
  if (record.playerId !== local || context?.localRole !== 'player' || context.localPlayerId !== local
      || !combatPrimary(room.value, room.snapshot, source, { round: gameRound }, record)
      || context.perspectiveOwner !== local || !players(room.value).some(player => player.id === local)
      || !players(room.value).some(player => player.id === opponent) || local === opponent) missing.push('primary_owner_pair');
  const owner = players(room.value).find(player => player.id === local);
  if (owner?.accountId && owner.accountId !== source.accountId) missing.push('primary_account');
  if (!boardQualities.has(value.quality) || value.complete === false) missing.push('quality');
  if (side === 'friendly' ? value.friendlyBoardComplete !== true && value.localBoardComplete !== true
    : value.opponentBoardComplete !== true) missing.push('board_complete');
  if (!Array.isArray(board) || board.length > 7 || Object.keys(board).length !== board.length) missing.push('board');
  else {
    if (board.some(entity => !entity || !integer(entity.entityId, 1, Number.MAX_SAFE_INTEGER)
      || !['MINION', '4'].includes(entity.cardType) || !['PLAY', '1'].includes(entity.zone)
      || entity.definitionComplete !== true || own(entity, 'controller') && entity.controller !== playerId)) missing.push('minion_entities');
    if (new Set(board.map(entity => entity?.entityId)).size !== board.length) missing.push('unique_entities');
  }
  // A missing other-side board or unrelated catalog field does not make this
  // target-side count unknown. Relevant sanitization failures still block it.
  for (const issue of record.missing ?? []) if (issue.startsWith(`${boardKey}:`)
      || issue.startsWith(`${side}BoardComplete:`) || ['phase:unknown', 'observedRound:mismatch', 'quality:incomplete'].includes(issue)) missing.push(issue);
  return { missing: unique(missing), count: Array.isArray(board) ? board.length : null,
    sourceId: source.sourceId, seq: record.seq, eventId: record.proof?.eventId ?? null, side };
}

function priorTerminalBoundaries(room, snapshot, playerId, gameRound) {
  const observations = [];
  for (const source of snapshot.sources) for (const round of source.rounds ?? []) if (round.round < gameRound) {
    const rows = [...(round.players ?? []).map(record => ({ record, kind: 'player' })),
      ...(round.sections?.boundaries ?? []).map(record => ({ record, kind: 'boundary' }))];
    for (const { record, kind } of rows) {
      const context = record.sourceContext, value = record.value, local = context?.localPlayerId;
      if (record.playerId !== playerId || !value || !integer(record.seq, 1, Number.MAX_SAFE_INTEGER)
          || record.seq > source.throughSeq || source.throughSeq !== snapshot.sourceWatermarks[source.sourceId]
          || record.observedRound !== round.round || !text(record.proof?.eventId)
          || record.missing?.length || !combatPrimary(room, snapshot, source, round, record, false) || context?.localRole !== 'player'
          || context.perspectiveOwner !== local || !players(room).some(player => player.id === local)
          || players(room).find(player => player.id === local)?.accountId
            && players(room).find(player => player.id === local).accountId !== source.accountId) continue;
      const terminalPlayer = kind === 'player' && value.complete !== false && !['unknown', 'coverage_gap', 'incomplete'].includes(value.quality)
        && value.placementStatus !== 'observed_leaderboard'
        && ['LOST', 'CONCEDED'].includes(value.playState);
      const ownComplete = kind === 'boundary' && local === playerId && record.phase === 'complete'
        && value.kind === 'game_ended' && (value.gameUuid == null || value.gameUuid === snapshot.gameUuid
          || value.gameUuid === record.sourceContext.gameUuid);
      if (terminalPlayer || ownComplete) observations.push({ sourceId: source.sourceId, seq: record.seq,
        eventId: record.proof.eventId, round: round.round, kind: terminalPlayer ? 'terminal_player' : 'own_game_ended' });
    }
  }
  return observations.sort((a, b) => a.eventId.localeCompare(b.eventId));
}

function priorEvidence(room, requestId, playerId, gameRound) {
  return (room.current.formalExecutionEvidence ?? []).filter(item => item.requestId === requestId
    && item.playerId === playerId && item.gameRound === gameRound
    && ['play_minion', 'do_not_play_minion'].includes(item.requirement));
}

/** One actual declaration/target/opening round. Outputs only verdicts and
 * action plans; this function never mutates the room or executes an engine. */
export function evaluateIngestPangolin({ room, snapshot, requestId, playerId, gameRound } = {}) {
  if (!room?.current || !text(requestId) || !text(playerId) || !integer(gameRound)) throw new TypeError('invalid_pangolin_rule_input');
  const request = room.current.skills?.find(item => item.id === requestId);
  const rulesVersion = String(room.current.rulesVersion ?? 'unknown');
  const prior = priorEvidence(room, requestId, playerId, gameRound);
  let requirement = null, effect = null, applicable = false;
  const refs = [], missing = [], conflicts = [], boundaryRefs = [];
  const scopeMissing = validateIngestPangolinSnapshotScope(room, snapshot);
  // A full seal authenticates the input at the boundary. Its unrelated source
  // watermarks, cards and other animals must not invalidate this scoped review.
  refs.push(`scope:${hash({ roomId: room.id, roomRound: room.roundNumber,
    gameUuid: room.formalCompanion?.gameUuid ?? null, attemptId: room.current.companionAttemptId ?? null,
    rosterDigest: snapshot?.rosterDigest ?? null })}`);
  let state = 'pending_evidence', reason = null, count = null, closedBy = null, endedBeforeRound = null, godState = null;
  if (scopeMissing.length) { missing.push(...scopeMissing); reason = 'snapshot_scope_unproven'; }
  else if (!ANIMALS_BY_VERSION[rulesVersion]) { missing.push('rules_version:unsupported'); reason = 'unsupported_rules_version'; }
  else if (!request || !isIngestPangolinRequest(room, request) || request.status === 'rejected') {
    state = 'not_applicable'; reason = 'declaration_not_applicable';
  } else if (request.status !== 'approved') { missing.push('declaration:approved'); reason = 'declaration_not_approved'; }
  else {
    try { effect = runtimeSkillEffect(room, request); } catch { missing.push('declaration:runtime_effect'); }
    if (effect) {
      const god = godState = godSkillEffectState(room, request);
      if (effect.ineffective || gameRound > 2 || gameRound < (god.effectStartRound ?? 1)) {
        state = 'not_applicable'; reason = 'outside_opening_effect_window';
      } else if (effect.awaitingBinding || god.awaitingBinding) { missing.push('declaration:god_binding'); reason = 'awaiting_god_binding'; }
      else if (!effect.targetIds.includes(playerId) || effect.immune) { state = 'not_applicable'; reason = 'not_actual_target_or_immune'; }
      else {
        applicable = true;
        const reversed = pangolinPlayRequired(effect, playerId);
        requirement = reversed ? 'play_minion' : 'do_not_play_minion';
        const observations = [];
        for (const source of snapshot.sources) for (const round of source.rounds ?? []) if (round.round === gameRound)
          for (const record of round.sections?.combatOpenings ?? []) {
            const observation = targetBoard(record, playerId, source, gameRound, { value: room, snapshot });
            if (observation) observations.push(observation);
          }
        const reliable = observations.filter(item => !item.missing.length);
        const terminals = priorTerminalBoundaries(room, snapshot, playerId, gameRound);
        for (const observation of observations) refs.push(`opening:${hash({ playerId, gameRound, ...observation })}`);
        for (const observation of reliable) {
          refs.push(observation.eventId); boundaryRefs.push({ sourceId: observation.sourceId,
            seq: observation.seq, eventId: observation.eventId, side: observation.side });
        }
        for (const terminal of terminals) refs.push(terminal.eventId, `terminal:${hash({ playerId, gameRound, ...terminal })}`);
        const counts = unique(reliable.map(item => item.count));
        if (terminals.length && reliable.length) {
          state = 'conflict'; reason = 'opening_after_proven_terminal'; conflicts.push('combat_start_board:after_terminal');
        } else if (terminals.length) {
          state = 'not_applicable'; reason = 'player_ended_before_opening';
          closedBy = terminals[0].eventId; endedBeforeRound = Math.min(...terminals.map(item => item.round));
          boundaryRefs.push(...terminals.map(item => ({ sourceId: item.sourceId, seq: item.seq, eventId: item.eventId, side: 'terminal' })));
        } else if (counts.length > 1) { state = 'conflict'; reason = 'contradictory_complete_opening_counts'; conflicts.push('combat_start_board:count'); }
        else if (!reliable.length) {
          missing.push(...(observations.length ? observations.flatMap(item => item.missing.map(field => `combat_start_board:${field}`)) : ['combat_start_board:missing']));
          reason = 'complete_target_opening_unproven';
        } else {
          count = reliable[0].count; closedBy = reliable.map(item => item.eventId).sort()[0];
          const exception = requirement === 'play_minion' && count === 0 && prior.some(item => item.source === 'judge'
            && item.requirement === requirement && item.verdict === 'satisfied' && item.details?.cannotPlay === true);
          state = (requirement === 'play_minion' ? count > 0 || exception : count === 0) ? 'satisfied' : 'violated';
          reason = exception ? 'judge_confirmed_cannot_play' : 'complete_combat_start_minion_count';
        }
      }
    }
  }
  if (state === 'pending_evidence' && !missing.length) missing.push('declaration:runtime_effect');
  const reversal = effect?.restrictionReversals?.find(item => item.targetId === playerId);
  refs.push(`declaration:${hash({ rulesVersion, request: request ? {
    id: request.id, roleId: request.roleId, playerId: request.playerId, actorType: request.actorType,
    kind: request.kind, status: request.status,
    // Only these declaration fields can select C15's actual identity/window.
    payload: Object.fromEntries(['mode', 'copiedRoleId', 'targetId'].filter(key => own(request.payload, key)).map(key => [key, request.payload[key]])),
  } : null, playerId, gameRound, effect: effect ? { sourceId: effect.sourceId,
    actualTarget: effect.targetIds.includes(playerId), exempt: effect.exemptPlayerIds?.includes(playerId) ?? playerId === effect.sourceId, immune: effect.immune, ineffective: effect.ineffective,
    reversed: reversal?.reversed ?? false, reflectionRequestIds: reversal?.reflectionRequestIds ?? [],
    effectStartRound: godState?.effectStartRound ?? null, awaitingBinding: godState?.awaitingBinding ?? false } : null })}`);
  const verdict = createAnimalVerdict({ animalKey: 'pangolin', rulesVersion, declarationId: request?.id ?? null, state,
    window: { scope: 'round', fromRound: gameRound, throughRound: gameRound, closed: closedBy !== null, closedBy },
    evidence: { refs: unique(refs), complete: ['satisfied', 'violated'].includes(state) || endedBeforeRound !== null,
      missing: unique(missing), conflicts: unique(conflicts) }, reason });
  const actions = [], reviewPlans = [];
  const judged = prior.some(item => (item.source === 'judge' || item.reviewedAt)
    && (requirement === null || item.requirement === requirement));
  const previous = prior.filter(item => item.source !== 'judge' && !item.reviewedAt
    && ['satisfied', 'violation', 'not_applicable', 'conflict'].includes(item.verdict));
  const domainVerdict = state === 'satisfied' ? 'satisfied' : state === 'violated' ? 'violation'
    : endedBeforeRound !== null ? 'not_applicable' : null;
  const changed = previous.some(item => item.requirement !== requirement || item.verdict !== domainVerdict
    || (domainVerdict === 'not_applicable' ? item.details?.observedEndRound !== endedBeforeRound
      : domainVerdict && item.details?.observedCount !== count));
  const recovering = domainVerdict && previous.length && previous.every(item => item.verdict === 'conflict' && item.requirement === requirement);
  if (!judged && !recovering && (previous.length && changed || state === 'conflict')) {
    const sameRequirement = previous.every(item => item.requirement === requirement);
    const scoped = applicable && requirement !== null && sameRequirement;
    reviewPlans.push({ requestId, playerId, gameRound, requirement: sameRequirement ? requirement : previous[0]?.requirement ?? requirement,
      reason: `pangolin_evidence_${state}`, digest: verdict.evidence.digest,
      action: scoped ? { type: 'record_formal_execution_conflict', requestId, playerId, gameRound,
        requirement, conflictDigest: verdict.evidence.digest } : null });
  } else if (!judged && domainVerdict && (!previous.length || recovering)) {
    const details = endedBeforeRound === null ? { windowClosed: true, boardComplete: true, observedCount: count,
      boundary: 'combat_setup_complete', boundaryRef: closedBy, evidenceDigest: verdict.evidence.digest }
      : { windowClosed: true, notApplicable: true, observedEndRound: endedBeforeRound,
        boundary: 'player_ended_before_opening', boundaryRef: closedBy, evidenceDigest: verdict.evidence.digest };
    actions.push({ type: 'record_formal_execution_evidence', requestId, playerId, gameRound,
      requirement, verdict: domainVerdict, details });
  }
  return freeze({ animalKey: 'pangolin', playerId, gameRound, requirement, verdict,
    coverage: { boundary: 'combat_setup_complete', scope: 'target_combat_start_board',
      closed: closedBy !== null, observedCount: count, boundaryRefs: boundaryRefs.sort((a, b) => a.eventId.localeCompare(b.eventId)) },
    actions, reviewPlans });
}
