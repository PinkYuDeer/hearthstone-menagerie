import { roleForSkill, skillStagesFor, skillUseLimit, eliminationRoundFor, GOD_FIRST_EFFECT_ROUND } from './skills.mjs';

const requestKind = request => request.kind ?? request.payload?.mode ?? (Number(request.roleId) === 7 ? 'copy' : 'use');

/** Safe end-of-game progress; targets, borrowed animals and skill payloads stay private. */
export function postgamePreparation(room) {
  const skills = room.current?.skills ?? [];
  const participants = [], pandaReviews = [];
  for (const participant of [...(room.players ?? []), room.god].filter(Boolean)) {
    const god = participant.id === room.god?.id;
    const selected = god ? room.current?.god?.borrowedRoleId : room.current?.picks?.[participant.id];
    const roleId = Number(typeof selected === 'object' ? selected?.roleId : selected);
    const source = {
      playerId: god ? room.current?.god?.boundPlayerId ?? null : participant.id,
      roleId, kind: 'use', payload: {},
      ...(god ? { actorType: 'god', ownerId: participant.id } : {}),
    };
    const own = skills.filter(request => request.status !== 'rejected' && (god
      ? request.actorType === 'god' && request.ownerId === participant.id
      : request.actorType !== 'god' && request.playerId === participant.id));
    const uses = own.filter(request => requestKind(request) !== 'copy');
    const copied = roleId === 7 && own.some(request => request.status === 'approved' && requestKind(request) === 'copy');
    let required = false, status = 'unnecessary';
    if (Number.isInteger(roleId) && roleId >= 1 && roleId <= 23 && (roleId !== 7 || copied)) {
      const effective = roleForSkill(room, source);
      const rank = (room.current?.rankings ?? []).indexOf(source.playerId) + 1;
      const eliminationRound = effective === 2 ? eliminationRoundFor(room, source.playerId) : undefined;
      const earlyGodElephant = god && effective === 2 && room.roundNumber === 1 && eliminationRound != null && Number(eliminationRound) < GOD_FIRST_EFFECT_ROUND;
      const eligible = skillStagesFor(room, source).includes('post') && !earlyGodElephant &&
        (effective !== 2 || rank >= 4 && rank <= 8) && (!god || !!source.playerId);
      const approved = uses.filter(request => request.status === 'approved');
      const pending = uses.filter(request => request.status === 'pending');
      if (effective === 20) {
        // Panda is an automatic passive. Its judge review is optional and never
        // asks its owner to submit the passive for a second time.
        for (const request of approved) pandaReviews.push({ id: participant.id, name: participant.name ?? '', kind: god ? 'god' : 'player', requestId: request.id });
      }
      if (eligible) {
        required = true;
        const limit = skillUseLimit(room, source);
        if (pending.length) status = 'pending';
        else if (approved.length >= limit) status = 'approved';
        else status = 'waiting';
      } else if (approved.length) status = 'approved';
    }
    participants.push({ id: participant.id, name: participant.name ?? '', kind: god ? 'god' : 'player', status, required });
  }
  const required = participants.filter(participant => participant.required);
  const waitingIds = required.filter(participant => participant.status === 'waiting').map(participant => participant.id);
  const pendingCount = required.filter(participant => participant.status === 'pending').length;
  return {
    participants,
    requiredCount: required.length,
    submittedCount: required.filter(participant => ['pending', 'approved'].includes(participant.status)).length,
    confirmedCount: required.filter(participant => participant.status === 'approved').length,
    waitingIds, pendingCount,
    pandaReviewCount: pandaReviews.length, pandaReviews,
    hasPostgame: waitingIds.length > 0 || pendingCount > 0 || pandaReviews.length > 0,
    ready: !waitingIds.length && !pendingCount,
  };
}
