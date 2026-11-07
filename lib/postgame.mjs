import { postgameCombatFacts } from './postgame-combat-facts.mjs';
export { postgameCombatFacts };
import { isEffectiveCombatRecord } from './ingest-combat-state.mjs';
import { roleForSkill, skillStagesFor, skillUseLimit, PASSIVE_ROLE_IDS, ANIMAL_ROLE_COUNT, godSkillEffectState, finishedGameRoundFor, validateSkillBattleReport, abilityRoleFor } from './skills.mjs';
import { lionPendingTargets } from './lion-rule.mjs';
import { eliminationRoundFor } from './skills.mjs';
import { isAnimal } from './animal-keys.mjs';
import { dungBeetleBallot, dungBeetleInactiveReason } from './dung-beetle.mjs';

const requestKind = request => request.kind ?? request.payload?.mode ?? (Number(request.roleId) === 7 ? 'copy' : 'use');

export function postgameCombatChecks(room) {
  return (room.current?.skills ?? []).filter(request => request.status === 'approved' && requestKind(request) !== 'copy' &&
    [18, 24].includes(roleForSkill(room, request))).map(request => {
      const facts = postgameCombatFacts(room, request);
      const saved = (room.current?.postgameCombatChecks ?? []).filter(isEffectiveCombatRecord).find(check => check.skillRequestId === request.id);
      const current = saved?.fingerprint === facts.fingerprint && saved.noTrigger === !facts.hasTrigger;
      return { skillRequestId: request.id, participantId: request.actorType === 'god' ? request.ownerId : request.playerId,
        playerId: request.playerId, roleId: roleForSkill(room, request), kind: request.actorType === 'god' ? 'god' : 'player',
        required: true, status: current && ['pending', 'approved'].includes(saved.status) ? saved.status : 'waiting',
        hasTrigger: facts.hasTrigger, noTrigger: current ? saved.noTrigger : !facts.hasTrigger,
        hasPendingCombat: facts.hasPendingCombat, trigger: facts.trigger, triggerEvents: facts.triggerEvents, ineffectiveReason: facts.ineffectiveReason,
        ...(saved ? { submittedAt: saved.createdAt, resolvedAt: saved.resolvedAt, judgeNote: saved.judgeNote ?? '', stale: !current } : {}) };
    });
}

/** A champion must explicitly report armor, including zero, for every Five Virtues use. */
export function postgameArmorChecks(room) {
  const winnerId = room.current?.rankings?.[0];
  const finalRound = finishedGameRoundFor(room);
  return (room.current?.skills ?? []).filter(request => request.status === 'approved' && requestKind(request) !== 'copy' &&
    roleForSkill(room, request) === 24 && request.playerId === winnerId &&
    godSkillEffectState(room, request).effectStatus !== 'ineffective').map(request => {
      const reports = (room.current?.battleReports ?? []).filter(isEffectiveCombatRecord).filter(report => report.skillRequestId === request.id &&
        report.metric === 'armored_win' && ['pending', 'approved'].includes(report.status));
      const current = reports.find(report => {
        try {
          validateSkillBattleReport(room, request, report);
          return report.playerId === request.playerId &&
            (report.subjectId == null || report.subjectId === request.playerId) &&
            (report.actorType == null || (report.actorType === 'god') === (request.actorType === 'god')) &&
            (report.ownerId == null || report.ownerId === (request.actorType === 'god' ? request.ownerId : request.playerId));
        } catch { return false; }
      });
      const saved = current ?? reports.at(-1);
      return { skillRequestId: request.id, participantId: request.actorType === 'god' ? request.ownerId : request.playerId,
        playerId: request.playerId, kind: request.actorType === 'god' ? 'god' : 'player', required: true,
        status: current?.status ?? 'waiting', armor: saved?.armor ?? null,
        gameRound: finalRound ?? current?.gameRound ?? null,
        ...(saved ? { reportId: saved.id, stale: !current } : {}) };
    });
}

/** Every dung beetle declaration needs five public named votes before settlement. */
export function postgameBeetleChecks(room) {
  return (room.current?.skills ?? []).filter(request => ['pending', 'approved'].includes(request.status) && requestKind(request) !== 'copy' && (() => {
    try { return isAnimal(roleForSkill(room, request), 'dung-beetle'); } catch { return false; }
  })() && godSkillEffectState(room, request).effectStatus !== 'ineffective').map(request => {
    const god = request.actorType === 'god';
    const inactiveReason = dungBeetleInactiveReason(godSkillEffectState(room, request).effectStartRound ?? 1, request.playerId ? eliminationRoundFor(room, request.playerId) ?? null : null);
    const ballot = dungBeetleBallot(room, request);
    return { skillRequestId: request.id, participantId: god ? request.ownerId : request.playerId, subjectId: request.playerId ?? null,
      kind: god ? 'god' : 'player', declarationStatus: request.status, required: !inactiveReason, inactiveReason,
      tavernTier: request.status === 'approved' ? request.payload?.tavernTier ?? null : null,
      voters: ballot.voters, yesCount: ballot.yesCount, noCount: ballot.noCount, missingVoterIds: ballot.missingVoterIds,
      status: inactiveReason || ballot.complete ? 'approved' : 'waiting' };
  });
}

/** Safe end-of-game progress; targets, borrowed animals and skill payloads stay private. */
export function postgamePreparation(room) {
  const skills = room.current?.skills ?? [];
  const settlementBlockers = lionPendingTargets(room);
  const combatChecks = postgameCombatChecks(room);
  const armorChecks = postgameArmorChecks(room);
  const beetleChecks = postgameBeetleChecks(room);
  const beetleReady = beetleChecks.every(check => check.status === 'approved');
  const participants = [], pandaReviews = [];
  for (const participant of [...(room.players ?? []), room.god].filter(Boolean)) {
    const god = participant.id === room.god?.id;
    const selected = god ? room.current?.god?.borrowedRoleId : room.current?.picks?.[participant.id];
    // A chameleon reports as its confirmed form.
    const roleId = Number(abilityRoleFor(room, god ? { actorType: 'god', ownerId: participant.id } : { playerId: participant.id }, selected));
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
    if (Number.isInteger(roleId) && roleId >= 1 && roleId <= ANIMAL_ROLE_COUNT && (roleId !== 7 || copied)) {
      const effective = roleForSkill(room, source);
      const eligible = !PASSIVE_ROLE_IDS.includes(effective) && skillStagesFor(room, source).includes('post') && (!god || !!source.playerId);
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
    const ownChecks = [...combatChecks, ...armorChecks].filter(check => check.participantId === participant.id);
    if (ownChecks.length) {
      required = true;
      if (ownChecks.some(check => check.status === 'pending') || status === 'pending') status = 'pending';
      else if (ownChecks.some(check => check.status === 'waiting') || status === 'waiting') status = 'waiting';
      else status = 'approved';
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
    combatChecks, combatWaitingIds: combatChecks.filter(check => check.status === 'waiting').map(check => check.skillRequestId),
    combatPendingCount: combatChecks.filter(check => check.status === 'pending').length,
    combatReady: combatChecks.every(check => check.status === 'approved'),
    armorChecks, armorReady: armorChecks.every(check => check.status === 'approved'),
    beetleChecks, beetleReady,
    pandaReviewCount: pandaReviews.length, pandaReviews,
    settlementPendingCount: settlementBlockers.length, settlementReady: !settlementBlockers.length,
    hasPostgame: waitingIds.length > 0 || pendingCount > 0 || settlementBlockers.length > 0 || !beetleReady,
    ready: !waitingIds.length && !pendingCount && !settlementBlockers.length && beetleReady,
  };
}
