import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { godSkillEffectState, roleForSkill, runtimeSkillEffect } from "#server/engine/skills.mjs";
import { validateIngestPangolinSnapshotScope } from "./ingest-pangolin-rule.mjs";
import { hashOpening as hash, openingInteger as integer, openingUnique as unique,
  openingPair, openingBoards, openingTerminals, openingFoxClosure } from "./ingest-opening-proof.mjs";

const ANIMALS = { '1013': { 10: 'fox', 22: 'peacock' } };
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
export function ingestOpeningAnimalKey(room, request) {
  try { return (request.kind ?? request.payload?.mode) !== 'copy' ? ANIMALS[room.current?.rulesVersion]?.[roleForSkill(room, request)] ?? null : null; }
  catch { return null; }
}
export const isIngestOpeningRequest = (room, request) => ingestOpeningAnimalKey(room, request) !== null;
export const validateIngestOpeningSnapshotScope = validateIngestPangolinSnapshotScope;
export const openingRequirement = animalKey => animalKey === 'fox' ? 'maximum_six_minions' : 'peacock_opening_counts';

export function validFoxOpeningConclusion(gameRound, verdict, details) {
  if (!/^[a-f0-9]{64}$/.test(details?.evidenceDigest ?? '') || details.windowClosed !== true) return false;
  if (verdict === 'not_applicable') return details.notApplicable === true && details.boundary === 'player_ended_before_opening'
    && integer(details.observedEndRound) && details.observedEndRound < gameRound && typeof details.boundaryRef === 'string';
  return details.boardComplete === true && integer(details.observedCount, 0, 7) && ['satisfied', 'violation'].includes(verdict)
    && (details.observedCount === 7) === (verdict === 'violation');
}

/** One declaration and actual opening. Identity and targets are never supplied by an uploader. */
export function evaluateIngestOpeningRule({ room, snapshot, requestId, gameRound, getVerifiedCardCatalog } = {}) {
  if (!room?.current || typeof requestId !== 'string' || !integer(gameRound)) throw new TypeError('invalid_opening_rule_input');
  const request = room.current.skills.find(item => item.id === requestId);
  const prior = room.current.ingestOpeningRegistrations?.find(item => item.requestId === requestId && item.gameRound === gameRound);
  const animalKey = ingestOpeningAnimalKey(room, request) ?? prior?.animalKey ?? 'fox', requirement = openingRequirement(animalKey);
  const rulesVersion = String(room.current.rulesVersion ?? 'unknown'), refs = [], missing = [], conflicts = [], actions = [], reviewPlans = [];
  let state = 'pending_evidence', reason = 'opening_unproven', effect = null, god = null, playerId = request?.playerId ?? prior?.playerId ?? null;
  let sourceId = playerId, opponentId = null, count = null, selfCount = null, opponentCount = null, endedBeforeRound = null, closedBy = null;
  let binding = null, catalogDependencies = [], closure = null, applicable = false, boardComplete = false;
  const scope = validateIngestOpeningSnapshotScope(room, snapshot);
  refs.push(`scope:${hash({ roomId: room.id, roomRound: room.roundNumber, gameUuid: room.formalCompanion?.gameUuid ?? null,
    attemptId: room.current.companionAttemptId ?? null, rosterDigest: snapshot?.rosterDigest ?? null })}`);
  if (scope.length) { missing.push(...scope); reason = 'snapshot_scope_unproven'; }
  else if (!ANIMALS[rulesVersion]) { missing.push('rules_version:unsupported'); reason = 'unsupported_rules_version'; }
  else if (!request || !isIngestOpeningRequest(room, request) || request.status === 'rejected') { state = 'not_applicable'; reason = 'declaration_not_applicable'; }
  else if (request.status !== 'approved') { missing.push('declaration:approved'); reason = 'declaration_not_approved'; }
  else {
    effect = runtimeSkillEffect(room, request); god = godSkillEffectState(room, request); sourceId = effect.sourceId; playerId = sourceId;
    const rounds = animalKey === 'fox' ? [effect.effectRound] : request.payload?.gameRounds ?? [];
    if (!rounds.includes(gameRound) || gameRound < (god.effectStartRound ?? 1)) { state = 'not_applicable'; reason = 'outside_actual_effect_window'; }
    else if (effect.awaitingBinding || god.awaitingBinding) { missing.push('declaration:god_binding'); reason = 'awaiting_god_binding'; }
    else {
      applicable = true;
      const pair = openingPair(room, snapshot, sourceId, gameRound), terminal = openingTerminals(room, snapshot, sourceId, gameRound);
      const opponentTerminal = pair.targetId ? openingTerminals(room, snapshot, pair.targetId, gameRound) : [];
      refs.push(...pair.observations.map(item => `pairing:${hash(item)}`), ...terminal.map(item => `terminal:${hash(item)}`));
      refs.push(...opponentTerminal.map(item => `opponent_terminal:${hash(item)}`));
      opponentId = pair.targetId;
      const early = pair.early.filter(item => item.targetId === pair.targetId);
      binding = animalKey === 'fox' ? { targetId: pair.targetId, proven: !pair.conflict && early.length > 0 && !terminal.length && !opponentTerminal.length,
        conflict: pair.conflict || (terminal.length > 0 || opponentTerminal.length > 0) && pair.actual.length > 0, evidenceFactIds: unique(early.map(item => item.eventId)),
        digest: hash({ sourceId, gameRound, observations: pair.observations, targetId: pair.targetId }) } : null;
      closure = animalKey === 'fox' ? openingFoxClosure(room, snapshot, sourceId, gameRound) : null;
      if ((terminal.length || opponentTerminal.length) && pair.actual.length) { state = 'conflict'; reason = 'opening_after_proven_terminal'; conflicts.push('pairing:after_terminal'); }
      else if (terminal.length) {
        state = 'not_applicable'; reason = 'player_ended_before_opening'; endedBeforeRound = Math.min(...terminal.map(item => item.round));
        closedBy = terminal[0].eventId; refs.push(closedBy);
      } else if (pair.conflict) { state = 'conflict'; reason = 'contradictory_real_opponents'; conflicts.push('pairing:contradictory'); }
      else if (!opponentId) { missing.push('pairing:living_primary_pair'); reason = 'real_opponent_unproven'; }
      else if (animalKey === 'fox' && !request.payload?.targetId) {
        if (binding.proven) actions.push({ type: 'bind_formal_fox_opponent', requestId, targetId: opponentId, gameRound,
          source: 'companion', evidenceFactIds: binding.evidenceFactIds });
        missing.push(binding.proven ? 'declaration:binding_required' : 'pairing:scheduled_in_recruit'); reason = 'fox_binding_required';
      } else if (animalKey === 'fox' && request.payload.targetId !== opponentId) {
        state = 'conflict'; reason = 'actual_opponent_changed'; conflicts.push('pairing:bound_target');
      } else if (animalKey === 'fox' && (effect.immune || effect.ineffective)) { state = 'not_applicable'; reason = 'immune_or_ineffective'; }
      else {
        playerId = animalKey === 'fox' ? effect.targetIds[0] : sourceId;
        const otherSide = playerId === sourceId ? opponentId : sourceId;
        const boards = openingBoards(room, snapshot, playerId, otherSide, gameRound,
          animalKey === 'peacock' ? request.payload.tribes ?? [request.payload.tribe] : null, getVerifiedCardCatalog);
        const opponent = animalKey === 'peacock' ? openingBoards(room, snapshot, opponentId, sourceId, gameRound,
          request.payload.tribes ?? [request.payload.tribe], getVerifiedCardCatalog) : null;
        const all = [...boards.observations, ...(opponent?.observations ?? [])];
        refs.push(...all.map(item => `opening:${hash(item)}`));
        catalogDependencies = [...new Map([...boards.dependencies, ...(opponent?.dependencies ?? [])].map(value => [hash(value), value])).values()];
        refs.push(...catalogDependencies.map(value => `catalog:${hash(value)}`));
        if (boards.conflict || opponent?.conflict) { state = 'conflict'; reason = 'contradictory_complete_opening_counts'; conflicts.push('combat_start_board:count'); }
        else if (!boards.reliable.length || opponent && !opponent.reliable.length) {
          reason = 'complete_opening_unproven'; missing.push(...all.flatMap(item => item.missing));
          if (!boards.reliable.length) missing.push('combat_start_board:self_missing');
          if (opponent && !opponent.reliable.length) missing.push('combat_start_board:opponent_missing');
        } else {
          const valid = [...boards.reliable, ...(opponent?.reliable ?? [])];
          // Any selected recruit pair must precede the opening in its own source.
          if (animalKey === 'fox' && early.some(pairing => valid.some(board => board.sourceId === pairing.sourceId && board.seq <= pairing.seq))) {
            missing.push('pairing:before_opening'); reason = 'recruit_pairing_after_opening';
          } else {
            boardComplete = true; closedBy = valid.map(item => item.eventId).sort()[0]; refs.push(closedBy);
            count = boards.count; selfCount = boards.count; opponentCount = opponent?.count ?? null;
            state = animalKey === 'fox' ? count <= 6 ? 'satisfied' : 'violated'
              : selfCount >= 2 && opponentCount >= 2 ? 'satisfied' : 'violated';
            reason = 'complete_combat_start_counts';
          }
        }
      }
    }
  }
  refs.push(`declaration:${hash({ request: request ? { id: request.id, status: request.status, roleId: request.roleId,
    actorType: request.actorType ?? null, kind: request.kind ?? null, payload: request.payload, playerId: request.playerId } : null,
  sourceId, playerId, gameRound, targetIds: effect?.targetIds ?? [], immune: effect?.immune ?? null,
  reflectionRequestIds: effect?.reflectionRequestIds ?? [], effectStartRound: god?.effectStartRound ?? null })}`);
  if (state === 'pending_evidence' && !missing.length) missing.push('opening:unproven');
  const complete = boardComplete || endedBeforeRound !== null;
  const verdict = createAnimalVerdict({ animalKey, rulesVersion, declarationId: request?.id ?? null, state,
    window: { scope: 'round', fromRound: gameRound, throughRound: gameRound, closed: closedBy !== null, closedBy },
    evidence: { refs: unique(refs), complete, missing: unique(missing), conflicts: unique(conflicts) }, reason });
  return freeze({ animalKey, requestId, playerId, sourceId, opponentId, gameRound, requirement, verdict, applicable, binding, closure,
    coverage: { closed: closedBy !== null, boundaryRef: closedBy, boardComplete, observedCount: count, selfCount, opponentCount, endedBeforeRound },
    catalogDependencies, actions, reviewPlans });
}
