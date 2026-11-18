/** Shared visibility for live skill labels and links, independent of either page DTO. */
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { symbiosisWindow, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { declarationAvailable, isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { collaborationAwaitingAcknowledgement } from '#server/engine/rules/kernel/execution-requests.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

// Only the coordinates, current decision and targets. Replies, audit and collaboration DTOs aren't inputs to a skill label.
export function skillDisplayInputs(room) {
  const uses = declarationUses(room), reviews = room.current.records.decisions.declarationReviews;
  const input = (use, review) => ({ id: use.id, kind: use.kind, actorType: use.actorType, animalKey: use.animalKey,
    playerId: use.playerId, ownerId: use.ownerId, status: review?.status, payload: { ...use.payload, ...review?.payload },
    effectStatus: room.current.ruleProjection?.executionStates?.[use.id]?.effectStatus });
  return [...uses.map(use => input(use, declarationReview(room, use))), ...reviews.filter(review => review.abilityRef
    && !uses.some(use => use.id === review.id)).map(review => input({ ...review.abilityRef, id: review.id }, review))];
}

const validAnimal = value => { try { animalKeyOf(value); return true; } catch { return false; } };
const grantsAbilities = (key, options = {}) => validAnimal(key) && isGrantProvider(key, options);

const definitionForRole = (role, options = {}) => {
  try { return animalDefinitionFor(role, options); } catch { return null; }
};

const selectedAbility = (room, source, options = {}) => {
  try { return resolveSelectedAbility(room, abilitySource(room, source), options); } catch { return null; }
};

function publicCopiedAnimalKey(room, request, options = {}) {
  if (!request || request.actorType === 'god' || request.status !== 'approved'
    || request.kind !== 'copy') return null;
  const provider = selectedAbility(room, request, options);
  if (provider == null || !isGrantProvider(provider, options)) return null;
  const roleId = request.payload?.copiedAnimalKey;
  return validAnimal(roleId) && definitionForRole(roleId, options)?.interactions.copy !== 'forbidden' ? roleId : null;
}

function knowsParticipantAbility(room, participant, viewer, revealed, options, inputs = skillDisplayInputs(room)) {
  const god = participant.id === room.roster?.god?.id;
  const selectedRole = god ? room.current.records.draft.godAnimalKey : room.current.records.draft.picks?.[participant.id];
  const copy = inputs.find(request => request.status === 'approved'
    && request.kind === 'copy' && (god
      ? request.actorType === 'god' && request.ownerId === participant.id
      : request.actorType !== 'god' && request.playerId === participant.id));
  return revealed || viewer.isJudge || viewer.playerId === participant.id
    || !god && (!definitionForRole(selectedRole, options)?.selection && !grantsAbilities(selectedRole, options)
      || publicCopiedAnimalKey(room, copy, options) != null);
}

function publicSkillStates(room, viewer = {}, revealed = false, options = {}, inputs = skillDisplayInputs(room)) {
  const result = {}, instances = deriveGrants(room, options);
  const stage = ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room.meta?.phase];
  for (const participant of [...room.roster.players, room.roster?.god].filter(Boolean)) {
    const god = participant.id === room.roster?.god?.id;
    const requests = inputs.filter(request => god ? request.actorType === 'god' : request.actorType !== 'god' && request.playerId === participant.id);
    const selectedRole = god ? room.current.records.draft.godAnimalKey : room.current.records.draft.picks?.[participant.id];
    const copy = requests.find(request => request.status === 'approved' && request.kind === 'copy');
    const source = { animalKey: selectedRole, playerId: god ? room.current.god?.boundPlayerId : participant.id,
      ...(god ? { actorType: 'god', ownerId: participant.id } : {}) };
    const effective = selectedAbility(room, source, options);
    const roleId = copy?.payload?.copiedAnimalKey ?? publicCopiedAnimalKey(room, copy, options) ?? effective;
    const definition = definitionForRole(roleId, options);
    const hasSelection = !!definitionForRole(selectedRole, options)?.selection;
    const knowsAbility = knowsParticipantAbility(room, participant, viewer, revealed, options, inputs);
    // A hidden form must not be inferable from its ready/passive/special state.
    if (hasSelection && !knowsAbility) {
      result[participant.id] = { status: 'private', label: '技能状态保密' };
      continue;
    }
    if (hasSelection && effective == null) {
      result[participant.id] = { status: 'pending', label: '等待形态确认' };
      continue;
    }
    const passive = definition ? isPassiveAnimal(definition) : false;
    let status;
    if (requests.some(request => request.status === 'pending')) status = 'pending';
    else if (requests.some(request => request.status === 'approved' && request.kind !== 'copy')
      || passive && instances.some(instance => instance.animalKey === roleId && instance.owner === participant.id
        && (god ? instance.origin === 'symbiosis' : instance.origin !== 'symbiosis')
        && ['active', 'pendingBinding'].includes(instance.state))) status = 'approved';
    else {
      const subjectId = god ? room.current.god?.boundPlayerId : participant.id;
      const canDeclare = !!stage && !passive && definition?.declare?.stages.includes(stage)
        && declarationAvailable(definition, { origin: god ? 'symbiosis' : 'native',
          fromRound: god ? symbiosisWindow(room, options.params).from : 1 })
        && !(god && room.meta?.phase !== 'pregame' && !subjectId);
      status = canDeclare ? room.meta?.phase === 'playing' ? 'unused' : 'ready' : 'unnecessary';
    }
    const awaitingAcknowledgement = room.meta?.phase === 'pregame' && requests.some(request => request.status === 'approved' && collaborationAwaitingAcknowledgement(request, room.current.obligations));
    if (awaitingAcknowledgement) status = 'pending';
    let label = awaitingAcknowledgement ? '等待目标确认收到' : { pending: '待裁判确认', approved: '已经发动', ready: '等待发动', unused: '未发动', unnecessary: '无需发动' }[status];
    if (status === 'approved' && god && !room.current.god?.boundPlayerId) label = '等待共生';
    else if (passive && knowsAbility && status === 'approved') label = room.meta?.phase === 'pregame' ? '无需发动' : '已生效';
    if (knowsAbility && definition?.records?.skillState) {
      const subjectId = god ? room.current.god?.boundPlayerId : participant.id;
      const state = definition.records.skillState(room, null, { god, subjectId });
      status = state.status;
      label = state.label;
    }
    result[participant.id] = { status, label, ...(hasSelection && knowsAbility ? { effectiveAnimalKey: roleId } : {}) };
  }
  return result;
}

function visibleDuckBindings(room, viewer, revealed, options = {}, inputs = skillDisplayInputs(room)) {
  const playerIds = new Set(room.roster.players.map(player => player.id));
  const seen = new Set();
  const result = [];
  for (const request of inputs) {
    if (request.status !== 'approved' || request.kind === 'copy' || request.effectStatus === 'ineffective') continue;
    const sourceId = request.playerId, targetId = request.payload?.targetId;
    if (!playerIds.has(sourceId) || !playerIds.has(targetId) || sourceId === targetId) continue;
    try {
      if (definitionForRole(pageRole(room, request, options), options)?.finalize?.slot !== 'share') continue;
      if (request.actorType === 'god' && room.current.god?.boundPlayerId !== sourceId) continue;
      if (room.current.duckBindings == null) continue;
      if (!room.current.duckBindings.some(binding => binding.playerIds.includes(sourceId) && binding.playerIds.includes(targetId))) continue;
    } catch { continue; }
    if (!viewer.isJudge && !revealed && viewer.playerId !== sourceId && viewer.playerId !== targetId) continue;
    const key = JSON.stringify([sourceId, targetId].sort());
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ playerIds: [sourceId, targetId] });
  }
  // Duck pairings are a current-round visual effect. Once settlement confirms
  // the round, nextRound() clears declaration receipts and the old pairing must not
  // leak into the following ban, pick, or pregame screens.
  return result;
}

function abilitySource(room, request) {
  if (request?.id == null) return request;
  return declarationUses(room).find(use => use.id === request.id)
    ?? declarationReview(room, request.id)?.abilityRef ?? null;
}
function pageRole(room, request, options = {}) {
  const uses = declarationUses(room).filter(use => use.id === request.id);
  const resolved = uses.length === 1 ? resolveDeclarationIdentity(room, uses[0], options)
    : resolveAbilityReferenceIdentity(room, declarationReview(room, request), options);
  if (uses.length > 1 || resolved.diagnostics.length || !resolved.identity?.animalKey || resolved.identity.relationState)
    throw new TypeError('Public ability requires an exact historical S or J identity');
  return resolved.identity.animalKey;
}

export { grantsAbilities, definitionForRole, selectedAbility, abilitySource, pageRole, publicCopiedAnimalKey, knowsParticipantAbility,
  publicSkillStates, visibleDuckBindings };

// Recipients of a general instruction only receive its personal, delivered registration prompt.
// A live notice itself is visible to judges, its actual owner, or an explicitly addressed blast survivor.
export function canReadPlayingNotice(notice, viewer, ownUseIds) {
  return viewer.isJudge || !!viewer.playerId && (notice.survivingPlayerIds != null
    ? notice.targetIds?.includes(viewer.playerId) : ownUseIds.has(notice.requestId));
}
