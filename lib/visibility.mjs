import { isEffectiveCombatRecord } from './ingest-combat-state.mjs';
import { ROLE_SKILL_STAGES, roleForSkill, godSkillEffectState, PASSIVE_ROLE_IDS, bearImmunityWindows, isArmorSkill, isLegacyArmorReport, runtimeSkillEffect, eliminationRoundFor, GOD_FIRST_EFFECT_ROUND, GOD_ROLE_ID, ANIMAL_ROLE_COUNT, abilityRoleFor } from './skills.mjs';
import { isAnimal, roleIdForAnimal } from './animal-keys.mjs';
import { pregamePreparation } from './pregame.mjs';
import { postgamePreparation } from './postgame.mjs';
import { collaborationAwaitingAcknowledgement } from './execution.mjs';

// HTTP/SSE views deliberately differ from the engine's complete audit snapshot.
const STATUS_FIELDS = ['id', 'playerId', 'actorType', 'ownerId', 'roleId', 'kind', 'status', 'createdAt', 'resolvedAt'];

function selected(value, fields) {
  return Object.fromEntries(fields.filter(key => value[key] !== undefined).map(key => [key, structuredClone(value[key])]));
}

// 变色龙的伪装形态在结算前只对本人与裁判可见；公开视图仍显示变色龙。
const pickedRole = pick => Number(typeof pick === 'object' ? pick?.roleId : pick);
const chameleonPlayer = (room, playerId) => isAnimal(pickedRole(room.current.picks?.[playerId]), 'chameleon');

function projectChameleon(room, viewer, revealed) {
  // Only current holders appear, so clients can treat an entry as a held chameleon.
  const draws = room.current.chameleon && Object.fromEntries(Object.entries(room.current.chameleon).filter(([ownerId, draw]) => draw?.actorType === 'god'
    ? ownerId === room.god?.id && isAnimal(pickedRole(room.current.god?.borrowedRoleId), 'chameleon') : chameleonPlayer(room, ownerId)));
  if (!draws) return undefined;
  if (viewer.isJudge || revealed) return structuredClone(draws);
  const own = viewer.playerId && draws[viewer.playerId]?.actorType !== 'god' ? draws[viewer.playerId] : null;
  return own ? { [viewer.playerId]: structuredClone(own) } : {};
}

function publicCopiedRoleId(room, request) {
  if (!request || request.actorType === 'god' || Number(request.roleId) !== 7 || request.status !== 'approved' || (request.kind ?? request.payload?.mode) !== 'copy') return null;
  // Copying a chameleon copies its secret form; the public still sees only a parrot.
  if (chameleonPlayer(room, request.payload?.targetId)) return null;
  const roleId = Number(request.payload?.copiedRoleId ?? room.current.picks?.[request.payload?.targetId]);
  return Number.isInteger(roleId) && roleId >= 1 && roleId <= ANIMAL_ROLE_COUNT && roleId !== 7 ? roleId : null;
}

export function roomViewer(engine, room, actor) {
  const isJudge = !!actor && engine.isJudge(room, actor);
  const player = actor?.role === 'player' ? room.players.find(item => item.sessionToken === actor.token && (item.membership ?? 'active') === 'active' && Number.isInteger(item.seat) && item.seat >= 1 && item.seat <= 8) : null;
  return { isJudge, playerId: player?.id ?? null, token: actor?.token ?? null };
}

export function ownsSkill(request, viewer) {
  return request.actorType !== 'god' && !!viewer.playerId && request.playerId === viewer.playerId;
}

export function canCollaborate(request, viewer) {
  return !!viewer.playerId && ((request.requiredEvidenceFromIds ?? []).includes(viewer.playerId) || ['pending', 'approved'].includes(request.status) && (request.collaboration?.playerIds ?? []).includes(viewer.playerId));
}

export function canSubmitSkillEvidence(request, viewer) {
  if (viewer.isJudge || ownsSkill(request, viewer)) return true;
  if (!canCollaborate(request, viewer)) return false;
  // Some recipients only give instructions and acknowledge knowledge. They
  // must not gain screenshot/reply access from that additional notification.
  return request.collaboration?.evidencePlayerIds == null || request.collaboration.evidencePlayerIds.includes(viewer.playerId);
}

function isConfirmed(room) {
  return (room.rounds ?? []).some(round => round.number === room.roundNumber && !!round.confirmedAt);
}

function attachmentUrls(value, viewer) {
  if (!value || typeof value !== 'object') return;
  if (value.url && value.requestId && value.mimeType && value.uploadedBy && viewer.token) {
    const url = new URL(value.url, 'http://localhost');
    url.searchParams.set('token', viewer.token);
    value.url = `${url.pathname}${url.search}`;
  }
  for (const entry of Object.values(value)) if (entry && typeof entry === 'object') attachmentUrls(entry, viewer);
}

function projectCollaboration(result, request, viewer) {
  if (viewer.isJudge || ownsSkill(request, viewer)) return result;
  const collaboration = request.collaboration;
  const isCollaborator = canCollaborate(request, viewer);
  const requiredEvidenceFromIds = (request.requiredEvidenceFromIds ?? []).includes(viewer.playerId) ? [viewer.playerId] : [];
  if (Object.hasOwn(result, 'requiredEvidenceFromIds')) result.requiredEvidenceFromIds = requiredEvidenceFromIds;
  if (Object.hasOwn(result, 'evidenceRequired')) result.evidenceRequired = !!request.evidenceRequired && requiredEvidenceFromIds.length > 0;
  delete result.acknowledgedAt;
  delete result.collaboration;
  if (collaboration && isCollaborator && collaboration.playerIds.includes(viewer.playerId)) {
    const completed = (collaboration.completedPlayerIds ?? []).includes(viewer.playerId);
    const completion = (collaboration.completions ?? []).find(item => item.playerId === viewer.playerId);
    const acknowledged = (collaboration.acknowledgedPlayerIds ?? []).includes(viewer.playerId);
    const acknowledgement = (collaboration.acknowledgements ?? []).find(item => item.playerId === viewer.playerId);
    const evidencePlayerIds = (collaboration.evidencePlayerIds ?? collaboration.playerIds).includes(viewer.playerId) ? [viewer.playerId] : [];
    result.collaboration = {
      ...(collaboration.mode ? { mode: collaboration.mode } : {}),
      ...(collaboration.autoCompleteOnAcknowledgement !== undefined ? { autoCompleteOnAcknowledgement: collaboration.autoCompleteOnAcknowledgement } : {}),
      playerIds: [viewer.playerId], evidencePlayerIds, requireEvidence: !!collaboration.requireEvidence && evidencePlayerIds.length > 0,
      prompt: collaboration.prompt, notifiedAt: collaboration.notifiedAt,
      ...(collaboration.judgeNotificationConfirmation ? { judgeNotificationConfirmation: {
        confirmedAt: collaboration.judgeNotificationConfirmation.confirmedAt,
        confirmedBy: selected(collaboration.judgeNotificationConfirmation.confirmedBy ?? {}, ['name', 'role']),
        missingPlayerIds: collaboration.judgeNotificationConfirmation.missingPlayerIds?.includes(viewer.playerId) ? [viewer.playerId] : [],
      } } : {}),
      acknowledgedPlayerIds: acknowledged ? [viewer.playerId] : [],
      acknowledgedAt: acknowledged ? acknowledgement?.acknowledgedAt ?? collaboration.notifiedAt : null,
      acknowledged,
      completedPlayerIds: completed ? [viewer.playerId] : [],
      completedAt: completed ? completion?.completedAt ?? collaboration.completedAt ?? collaboration.notifiedAt : null,
      completed,
    };
    result.collaborationPrompt = collaboration.prompt;
  }
  return result;
}

function projectLionExecutionAudit(request, viewer) {
  if (!Array.isArray(request.lionExecutionHistory)) return request;
  if (!viewer.isJudge) delete request.lionExecutionHistory;
  else request.lionExecutionHistory = request.lionExecutionHistory.map(item => ({
    ...selected(item, ['at', 'reason', 'evidenceDigest', 'executionConfirmed', 'executionStatus', 'executionEliminationId']),
    ...(item.collaboration ? { collaboration: selected(item.collaboration,
      ['playerIds', 'acknowledgedPlayerIds', 'completedPlayerIds', 'notifiedAt', 'completedAt', 'mode']) } : {}),
  }));
  return request;
}

function projectSkill(room, request, viewer, confirmed, revealed) {
  let effectiveRole = Number(request.roleId);
  try { effectiveRole = roleForSkill(room, request); } catch { /* Preserve redacted legacy requests. */ }
  // Koi rolls are generated by the server in postgame. Publish the complete
  // roll to every player so each browser can show the same animation and
  // result, while retaining the usual private audit fields for other skills.
  const publicKoiRoll = effectiveRole === 28 && request.status === 'approved' && ['postgame', 'settlement'].includes(room.phase) && request.koiRoll;
  if (publicKoiRoll) {
    return { ...structuredClone(request), visibility: 'full', replies: [], judgeUpdates: [] };
  }
  if (confirmed || viewer.isJudge || ownsSkill(request, viewer)) return projectCollaboration({ ...structuredClone(request), visibility: 'full' }, request, viewer);
  if (revealed) {
    // Settlement reveals the scoring decision, not other participants' private
    // replies and screenshots. Evidence permissions remain unchanged until the
    // round is confirmed; collaborators keep only their own evidence view.
    const result = { ...structuredClone(request), visibility: 'full', replies: [], judgeUpdates: [] };
    if (canCollaborate(request, viewer)) {
      result.replies = (request.replies ?? []).filter(reply => reply.playerId === viewer.playerId).map(reply => ({
        ...selected(reply, ['id', 'playerId', 'name', 'role', 'note', 'attachments', 'createdAt', 'evidenceRevision']), evidenceForIds: [],
      }));
      result.evidenceSubmitted = (request.replies ?? []).some(reply => (reply.evidenceRevision ?? 0) === (request.evidenceRevision ?? 0) && reply.attachments?.length && (reply.playerId === viewer.playerId || (reply.role === 'judge' && reply.evidenceForIds?.includes(viewer.playerId))));
    }
    return projectCollaboration(result, request, viewer);
  }
  const status = { ...selected(request, STATUS_FIELDS), visibility: 'status' };
  if (request.actorType !== 'god' && chameleonPlayer(room, request.playerId)) status.roleId = roleIdForAnimal('chameleon');
  if (request.actorType === 'god') {
    delete status.playerId;
    status.roleId = GOD_ROLE_ID;
    status.kind = 'use';
  }
  if (!canCollaborate(request, viewer)) return status;
  return projectCollaboration({
    ...status, visibility: 'collaboration', evidenceRequired: !!request.evidenceRequired, evidenceRevision: request.evidenceRevision ?? 0,
    requiredEvidenceFromIds: (request.requiredEvidenceFromIds ?? []).includes(viewer.playerId) ? [viewer.playerId] : [],
    collaborationPrompt: request.collaboration?.prompt ?? '请为裁判提交本次技能确认所需的截图。',
    replies: (request.replies ?? []).filter(reply => reply.playerId === viewer.playerId).map(reply => ({
      ...selected(reply, ['id', 'playerId', 'name', 'role', 'note', 'attachments', 'createdAt', 'evidenceRevision']), evidenceForIds: [],
    })),
    evidenceSubmitted: (request.replies ?? []).some(reply => (reply.evidenceRevision ?? 0) === (request.evidenceRevision ?? 0) && reply.attachments?.length && (reply.playerId === viewer.playerId || (reply.role === 'judge' && reply.evidenceForIds?.includes(viewer.playerId)))),
  }, request, viewer);
}

function publicSkillStates(room, viewer = {}, revealed = false) {
  const result = {};
  const stage = ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room.phase];
  for (const participant of [...room.players, room.god].filter(Boolean)) {
    const god = participant.id === room.god?.id;
    const requests = (room.current.skills ?? []).filter(request => god ? request.actorType === 'god' : request.actorType !== 'god' && request.playerId === participant.id);
    const selectedRole = god ? room.current.god?.borrowedRoleId : room.current.picks?.[participant.id];
    const copy = requests.find(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) === 'copy');
    const disguised = isAnimal(pickedRole(selectedRole), 'chameleon');
    const knowsDisguise = revealed || viewer.isJudge || !god && viewer.playerId === participant.id;
    const actingRole = disguised && knowsDisguise ? abilityRoleFor(room, god ? { actorType: 'god', ownerId: participant.id } : { playerId: participant.id }, selectedRole) ?? selectedRole : selectedRole;
    const roleId = disguised && !knowsDisguise ? selectedRole : copy?.payload?.copiedRoleId ?? publicCopiedRoleId(room, copy) ?? actingRole;
    const passive = PASSIVE_ROLE_IDS.includes(Number(roleId));
    let status;
    if (requests.some(request => request.status === 'pending')) status = 'pending';
    else if (requests.some(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy')) status = 'approved';
    else {
      const subjectId = god ? room.current.god?.boundPlayerId : participant.id;
      const rank = subjectId ? (room.current.rankings ?? []).indexOf(subjectId) + 1 : 0;
      const ineligibleElephant = Number(roleId) === 2 && rank >= 1 && rank <= 3;
      const canDeclare = !!stage && !passive && ROLE_SKILL_STAGES[roleId]?.includes(stage) && !ineligibleElephant && !(god && room.phase !== 'pregame' && !subjectId);
      // A first-game God starts at round nine, after the koala's rounds 1-7.
      const lateGodKoala = god && room.roundNumber === 1 && isAnimal(roleId, 'koala');
      status = canDeclare && !lateGodKoala ? room.phase === 'playing' ? 'unused' : 'ready' : 'unnecessary';
    }
    const awaitingAcknowledgement = room.phase === 'pregame' && requests.some(request => request.status === 'approved' && collaborationAwaitingAcknowledgement(request));
    if (awaitingAcknowledgement) status = 'pending';
    let label = awaitingAcknowledgement ? '等待目标确认收到' : { pending: '待裁判确认', approved: '已经发动', ready: '等待发动', unused: '未发动', unnecessary: '无需发动' }[status];
    const knowsAbility = revealed || viewer.isJudge || viewer.playerId === participant.id || !god && !disguised && (Number(selectedRole) !== 7 || publicCopiedRoleId(room, copy) != null);
    if (status === 'approved' && god && !room.current.god?.boundPlayerId) label = '等待共生';
    else if (passive && knowsAbility && status === 'approved') label = room.phase === 'pregame' ? '无需发动' : '已生效';
    if (Number(roleId) === 2 && knowsAbility) {
      const subjectId = god ? room.current.god?.boundPlayerId : participant.id;
      const rank = subjectId ? (room.current.rankings ?? []).indexOf(subjectId) + 1 : 0;
      const timing = subjectId ? eliminationRoundFor(room, subjectId) : undefined;
      const firstGod = god && room.roundNumber === 1;
      status = rank >= 4 ? 'approved' : 'unnecessary';
      label = !subjectId && god ? room.phase === 'pregame' ? '无需发动' : '等待共生' : !rank ? '淘汰时自动生效' : rank <= 3 ? '前 3 名不生效' : firstGod && timing == null ? '待登记淘汰回合' : firstGod && timing < GOD_FIRST_EFFECT_ROUND ? '本局未生效' : '已生效';
    }
    result[participant.id] = { status, label };
  }
  return result;
}

function damageReportSource(room, report) {
  const candidates = (room.current.skills ?? []).filter(request => {
    if (request.playerId !== report.playerId || request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') return false;
    try { return isArmorSkill(room, request); }
    catch { return false; }
  });
  const source = report.skillRequestId
    ? candidates.find(request => request.id === report.skillRequestId)
    : candidates.length === 1 ? candidates[0] : null;
  const god = report.actorType === 'god' || report.ownerId === room.god?.id || source?.actorType === 'god' || (!source && !report.skillRequestId && candidates.some(request => request.actorType === 'god'));
  return { source, god };
}

function projectDamageReport(room, report, viewer, revealed) {
  if (revealed || viewer.isJudge) return { ...structuredClone(report), visibility: 'full' };
  const { source, god } = damageReportSource(room, report);
  const owned = !god && source && ownsSkill(source, viewer) && (report.ownerId == null || report.ownerId === viewer.playerId);
  if (owned) return { ...structuredClone(report), visibility: 'full' };
  const result = { ...selected(report, ['id', 'playerId', 'status', 'createdAt', 'resolvedAt']), visibility: 'status' };
  if (god) {
    delete result.playerId;
    result.actorType = 'god';
    result.ownerId = room.god?.id;
  }
  return result;
}

function projectAchievementReports(reports, viewer) {
  // Coin-cap facts remain private after approval and archival. Public achievement
  // awards are produced separately from these source values and review history.
  return (reports ?? []).filter(report => viewer.isJudge || !!viewer.playerId && report.playerId === viewer.playerId)
    .map(report => ({ ...structuredClone(report), visibility: 'full' }));
}

function visibleDuckBindings(room, viewer, revealed) {
  const playerIds = new Set(room.players.map(player => player.id));
  const seen = new Set();
  const result = [];
  const addBindings = (sourceRoom, publicRelationships, allowedBindings = null) => {
    for (const request of sourceRoom.current.skills ?? []) {
      if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy' || request.effectStatus === 'ineffective' || request.executionStatus === 'missed_window') continue;
      const sourceId = request.playerId, targetId = request.payload?.targetId;
      if (!playerIds.has(sourceId) || !playerIds.has(targetId) || sourceId === targetId) continue;
      if (allowedBindings && !allowedBindings.has(JSON.stringify([sourceId, targetId]))) continue;
      try {
        if (roleForSkill(sourceRoom, request) !== 19) continue;
        if (request.actorType === 'god' && (sourceRoom.current.god?.boundPlayerId !== sourceId || godSkillEffectState(sourceRoom, request).effectStatus !== 'active')) continue;
      } catch { continue; }
      if (!viewer.isJudge && !publicRelationships && viewer.playerId !== sourceId && viewer.playerId !== targetId) continue;
      const key = JSON.stringify([sourceId, targetId].sort());
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ playerIds: [sourceId, targetId] });
    }
  };
  addBindings(room, revealed);
  // Duck pairings are a current-round visual effect. Once settlement confirms
  // the round, nextRound() clears current.skills and the old pairing must not
  // leak into the following ban, pick, or pregame screens.
  return result;
}

export function projectRoom(room, viewer = {}) {
  const result = structuredClone(room);
  for (const section of [result.current, ...(result.rounds ?? [])])
    if (section?.combatEvents) section.combatEvents = section.combatEvents.filter(isEffectiveCombatRecord);
  for (const section of [result.current, ...result.rounds ?? []]) {
    if (!section) continue;
    delete section.lionSurvivorBoards;
    delete section.formalLionTargets;
    delete section.ingestLionLedger;
    delete section.ingestLionReviews;
  }
  const confirmed = isConfirmed(room);
  const revealed = confirmed || room.phase === 'settlement';
  const ownRequestIds = new Set((room.current.skills ?? []).filter(request => ownsSkill(request, viewer)).map(request => request.id));
  result.current.skills = (room.current.skills ?? []).map(request => {
    const projected = projectSkill(room, request, viewer, confirmed, revealed);
    projectLionExecutionAudit(projected, viewer);
    // A confirmed copy publicly identifies the animal, independently of the
    // copied ability's targets, declarations, replies and evidence permissions.
    const copiedRoleId = publicCopiedRoleId(room, request);
    if (copiedRoleId != null) projected.copiedRoleId = copiedRoleId;
    if (projected.visibility === 'collaboration' && projected.collaboration?.mode === 'two_step') {
      // Recipients need the notified ability's name, including copied and
      // borrowed skills, without exposing the declaration's private payload.
      try { projected.notificationRoleId = roleForSkill(room, request); } catch { /* Keep old notices readable. */ }
    }
    if (viewer.isJudge || revealed || ownsSkill(request, viewer)) {
      try {
        const runtime = runtimeSkillEffect(room, request);
        projected.runtimeEffect = viewer.isJudge || revealed ? runtime : selected(runtime, ['roleId', 'sourceId', 'originalTargetId', 'targetIds', 'commandingPlayerId', 'effectRound', 'effectiveFromRound', 'reflectionCount', 'reflected', 'restrictionReversals', 'immune', 'ineffective', 'summary']);
      } catch { /* Malformed old audit records remain readable. */ }
    }
    if (!viewer.isJudge && !revealed) delete projected.runtimeEffectSignature;
    return projected;
  });
  for (const round of result.rounds ?? []) {
    round.skills = (round.skills ?? []).map(request => projectCollaboration(projectLionExecutionAudit(request, viewer), request, viewer));
    round.achievementReports = projectAchievementReports(round.achievementReports, viewer);
  }
  result.current.achievementReports = projectAchievementReports(room.current.achievementReports, viewer);
  result.current.skillStates = publicSkillStates(room, viewer, revealed);
  const chameleon = projectChameleon(room, viewer, revealed);
  if (chameleon === undefined) delete result.current.chameleon;
  else result.current.chameleon = chameleon;
  const publicBearCopies = new Set((room.current.skills ?? []).filter(request => publicCopiedRoleId(room, request) === 11).map(request => request.playerId));
  const immunityByPlayer = new Map();
  for (const window of bearImmunityWindows(room)) {
    const pick = room.current.picks?.[window.playerId];
    const publicBear = window.actorType !== 'god' && (Number(typeof pick === 'object' ? pick?.roleId : pick) === 11 || publicBearCopies.has(window.playerId));
    if (!viewer.isJudge && !revealed && !publicBear && !(window.actorType !== 'god' && viewer.playerId === window.playerId)) continue;
    immunityByPlayer.set(window.playerId, Math.min(immunityByPlayer.get(window.playerId) ?? Infinity, window.fromRound));
  }
  result.current.skillTargetImmunity = [...immunityByPlayer].map(([playerId, fromRound]) => ({ playerId, fromRound }));
  if (room.phase === 'pregame') result.current.preparation = pregamePreparation(room);
  delete result.current.postgameCombatChecks;
  if (['postgame', 'settlement'].includes(room.phase)) {
    result.current.postgamePreparation = postgamePreparation(room);
    // Even an optional-review count can disclose God's borrowed panda. Only
    // judges need that adjudication list; all other progress remains safe.
    if (!viewer.isJudge) {
      delete result.current.postgamePreparation.pandaReviews;
      delete result.current.postgamePreparation.pandaReviewCount;
      result.current.postgamePreparation.combatChecks = result.current.postgamePreparation.combatChecks
        .filter(check => check.kind !== 'god' && check.playerId === viewer.playerId);
      result.current.postgamePreparation.combatWaitingIds = result.current.postgamePreparation.combatChecks
        .filter(check => check.status === 'waiting').map(check => check.skillRequestId);
      result.current.postgamePreparation.combatPendingCount = result.current.postgamePreparation.combatChecks
        .filter(check => check.status === 'pending').length;
      result.current.postgamePreparation.armorChecks = result.current.postgamePreparation.armorChecks
        .filter(check => check.kind !== 'god' && check.playerId === viewer.playerId);
      result.current.postgamePreparation.armorReady = result.current.postgamePreparation.armorChecks
        .every(check => check.status === 'approved');
    }
  }
  result.current.duckBindings = visibleDuckBindings(room, viewer, revealed);
  result.current.damageReports = (room.current.damageReports ?? []).filter(report => report.status !== 'pending' || !isLegacyArmorReport(room, report)).map(report => projectDamageReport(room, report, viewer, revealed));
  result.current.combatReports = (room.current.combatReports ?? []).filter(report => viewer.isJudge || revealed || report.playerId === viewer.playerId).map(report => ({ ...structuredClone(report), visibility: 'full' }));
  result.current.battleReports = (room.current.battleReports ?? []).filter(report => viewer.isJudge || revealed || report.actorType !== 'god' && report.ownerId === viewer.playerId && ownRequestIds.has(report.skillRequestId)).map(report => ({ ...structuredClone(report), visibility: 'full' }));
  if (!viewer.isJudge && !revealed) {
    result.current.notices = (room.current.notices ?? []).filter(notice => Number(notice.roleId) === 26 ? notice.targetIds?.includes(viewer.playerId) : ownRequestIds.has(notice.requestId)).map(notice => {
      const safe = structuredClone(notice);
      delete safe.reflectionRequestIds;
      delete safe.reflectionLayers;
      return safe;
    });
    // A recipient's calculated score and trace can disclose another skill's
    // target even if its request has already been redacted.
    result.current.skillResults = [];
    result.current.skillTrace = [];
    result.current.godResult = null;
    result.current.adjustments = {};
    result.current.notes = {};
    result.current.timingRequiredPlayerIds = [];
    result.current.timingMissingPlayerIds = [];
    result.current.god = { effectStartRound: room.current.god?.effectStartRound, bindingStatus: room.current.god?.boundPlayerId ? 'bound' : 'unbound' };
    const visibleReportIds = new Set(result.current.damageReports.filter(report => report.visibility === 'full').map(report => report.id));
    result.current.combatEvents = (room.current.combatEvents ?? []).filter(isEffectiveCombatRecord).filter(event => !event.reportId || visibleReportIds.has(event.reportId)).map(event => selected(event, ['id', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'createdAt']));
  }
  if (!viewer.isJudge) {
    const fields = ['id', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'createdAt'];
    result.current.combatEvents = (result.current.combatEvents ?? []).map(event => selected(event, fields));
    for (const round of result.rounds ?? []) round.combatEvents = (round.combatEvents ?? []).map(event => selected(event, fields));
  }
  for (const section of [result.current, ...(result.rounds ?? [])]) {
    if (!section) continue;
    delete section.ingestCombatLedger;
    if (section.combatEvents) section.combatEvents = section.combatEvents.filter(isEffectiveCombatRecord);
    for (const field of ['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'postgameCombatChecks'])
      for (const record of section[field] ?? []) {
        if (field === 'damageReports' && !viewer.isJudge
          && !(record.actorType !== 'god' && (record.ownerId ?? record.playerId) === viewer.playerId))
          delete record.manualRevisionHistory;
        delete record.ingestCombat;
      }
  }
  attachmentUrls(result, viewer);
  return result;
}

export function canViewAttachment(room, attachment, viewer) {
  if (viewer.isJudge) return true;
  const current = (room.current.skills ?? []).find(request => request.id === attachment.requestId);
  if (current && !isConfirmed(room)) {
    return ownsSkill(current, viewer) || (canCollaborate(current, viewer) && attachment.uploadedBy?.role === 'player' && attachment.uploadedBy.playerId === viewer.playerId);
  }
  // Confirmed evidence is part of the now-public round history. Unreferenced
  // temporary uploads never become public simply because the round ended.
  return (room.rounds ?? []).some(round => !!round.confirmedAt && (round.skills ?? []).some(request => request.id === attachment.requestId && (request.replies ?? []).some(reply => (reply.attachments ?? []).some(item => item.id === attachment.id))));
}

export function projectAttachment(attachment, viewer) {
  const result = structuredClone(attachment);
  attachmentUrls(result, viewer);
  return result;
}
