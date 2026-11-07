import { roleForSkill, skillStagesFor, PASSIVE_ROLE_IDS, ANIMAL_ROLE_COUNT, abilityRoleFor, chameleonDrawFor } from './skills.mjs';
import { isAnimal } from './animal-keys.mjs';
import { collaborationAwaitingAcknowledgement } from './execution.mjs';

const PASSIVE_ROLES = new Set(PASSIVE_ROLE_IDS);
const requestKind = request => request.kind ?? request.payload?.mode ?? (Number(request.roleId) === 7 ? 'copy' : 'use');

/** Safe preparation progress: no animal, chosen target, payload or skill text. */
export function pregamePreparation(room) {
  const skills = room.current?.skills ?? [];
  const participants = [];
  const godMissing = !!room.god && !room.current?.god?.borrowedRoleId;
  for (const participant of [...(room.players ?? []), room.god].filter(Boolean)) {
    const god = participant === room.god;
    const source = {
      playerId: god ? room.current?.god?.boundPlayerId ?? null : participant.id,
      roleId: god ? room.current?.god?.borrowedRoleId : room.current?.picks?.[participant.id],
      ...(god ? { actorType: 'god', ownerId: participant.id } : {}),
    };
    const own = skills.filter(request => request.status !== 'rejected' && (god
      ? request.actorType === 'god' && request.ownerId === participant.id
      : request.actorType !== 'god' && request.playerId === participant.id));
    const pickedRole = Number(typeof source.roleId === 'object' ? source.roleId?.roleId : source.roleId);
    // A chameleon's disguise is its own required pregame step; afterwards it
    // prepares exactly like its form, and a passive form counts as done.
    const chameleon = isAnimal(pickedRole, 'chameleon');
    const selectedRole = chameleon ? abilityRoleFor(room, source, pickedRole) : pickedRole;
    if (chameleon && !selectedRole) {
      const draw = chameleonDrawFor(room, participant.id);
      participants.push({ id: participant.id, name: participant.name ?? '', kind: god ? 'god' : 'player', status: draw?.chosenRoleId ? 'pending' : 'waiting', required: true });
      continue;
    }
    source.roleId = selectedRole;
    let required = chameleon, status = chameleon ? 'approved' : god && godMissing ? 'waiting' : 'unnecessary';
    if (Number.isInteger(selectedRole) && selectedRole >= 1 && selectedRole <= ANIMAL_ROLE_COUNT) {
      const copy = selectedRole === 7 ? own.find(request => request.status === 'approved' && requestKind(request) === 'copy') : null;
      const declaration = { ...source, kind: selectedRole === 7 && !copy ? 'copy' : 'use', payload: {} };
      const effectiveRole = selectedRole === 7 && copy ? roleForSkill(room, declaration) : selectedRole;
      // A first-game God starts at round nine, after the koala's rounds 1-7.
      const lateGodKoala = god && room.roundNumber === 1 && isAnimal(effectiveRole, 'koala');
      const requiresUse = !PASSIVE_ROLES.has(effectiveRole) && skillStagesFor(room, declaration).includes('pre') && !lateGodKoala;
      // Copying is itself a required declaration, even when the copied ability
      // is passive, belongs to a later stage or has no first-game God effect.
      required = chameleon || selectedRole === 7 || requiresUse;
      if (selectedRole === 7 || requiresUse) {
        const relevant = own.filter(request => selectedRole === 7 && !copy
          ? requestKind(request) === 'copy'
          : requestKind(request) !== 'copy');
        if (!requiresUse && copy) status = 'approved';
        else if (relevant.some(request => request.status === 'pending')) status = 'pending';
        else if (relevant.some(request => request.status === 'approved')) status = 'approved';
        else status = 'waiting';
      }
    }
    participants.push({ id: participant.id, name: participant.name ?? '', kind: god ? 'god' : 'player', status, required });
  }
  // Receiving a declaration and executing it are separate milestones. Before
  // play, only the notified player's acknowledgement is required; the judge
  // records the actual execution once its in-game window has happened.
  const acknowledgementRequests = skills.filter(request => request.status === 'approved' && collaborationAwaitingAcknowledgement(request));
  for (const participant of participants) {
    if (participant.status === 'approved' && acknowledgementRequests.some(request => participant.kind === 'god'
      ? request.actorType === 'god' && request.ownerId === participant.id
      : request.actorType !== 'god' && request.playerId === participant.id)) participant.status = 'pending';
  }
  const required = participants.filter(participant => participant.required);
  const waitingIds = required.filter(participant => participant.status === 'waiting').map(participant => participant.id);
  const pendingCount = required.filter(participant => participant.status === 'pending').length;
  const reviewPendingCount = required.filter(participant => skills.some(request => request.status === 'pending' && (participant.kind === 'god'
    ? request.actorType === 'god' && request.ownerId === participant.id
    : request.actorType !== 'god' && request.playerId === participant.id))).length;
  return {
    participants,
    requiredCount: required.length,
    submittedCount: required.filter(participant => ['pending', 'approved'].includes(participant.status)).length,
    confirmedCount: required.filter(participant => participant.status === 'approved').length,
    pendingCount,
    reviewPendingCount,
    awaitingAcknowledgementCount: acknowledgementRequests.length,
    waitingIds,
    godMissing,
    ready: !godMissing && !waitingIds.length && !pendingCount && !acknowledgementRequests.length,
  };
}
