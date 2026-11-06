import { isEffectiveCombatRecord } from '#server/ingest/combat/ingest-combat-state.mjs';
import { projectSettlementFacts } from '#server/engine/settlement-facts.mjs';
import { projectRuleFacts, ruleFactForms } from '#server/engine/rule-fact-actions.mjs';
import { ROLE_SKILL_STAGES, roleForSkill, godSkillEffectState, PASSIVE_ROLE_IDS, bearImmunityWindows, isArmorSkill, isLegacyArmorReport, runtimeSkillEffect, eliminationRoundFor, GOD_FIRST_EFFECT_ROUND, GOD_ROLE_ID, ANIMAL_ROLE_COUNT } from '#server/engine/skills.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';
import { collaborationAwaitingAcknowledgement } from '#server/engine/execution.mjs';
import { visibleRegistrationRequirement, visibleRegistrationRecord } from '#server/engine/formal/formal-registration-visibility.mjs';
import { settlementReviewCurrentValue } from '#server/ingest/settlement/ingest-settlement-display.mjs';
import { godBindingNotRequired, manualEarlyGameEndCandidate, manualEarlyGameEndAccepted } from '#server/ingest/settlement/ingest-game-termination.mjs';
import { projectHeroSelectionVisibility } from '#server/engine/hero-selection-visibility.mjs';
import { projectRoomDisplayNames, projectRoomGameNames } from '#server/tournament/room-game-names.mjs';
import { combatCoverageRequirements } from '#server/ingest/combat/combat-coverage-confirmation.mjs';

// HTTP/SSE views deliberately differ from the engine's complete audit snapshot.
const STATUS_FIELDS = ['id', 'playerId', 'actorType', 'ownerId', 'roleId', 'kind', 'status', 'createdAt', 'resolvedAt'];

function selected(value, fields) {
  return Object.fromEntries(fields.filter(key => value[key] !== undefined).map(key => [key, structuredClone(value[key])]));
}

function publicCopiedRoleId(room, request) {
  if (!request || request.actorType === 'god' || Number(request.roleId) !== 7 || request.status !== 'approved' || (request.kind ?? request.payload?.mode) !== 'copy') return null;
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
      ...(collaboration.receiptWindow ? { receiptWindow: structuredClone(collaboration.receiptWindow) } : {}),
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
    const roleId = copy?.payload?.copiedRoleId ?? publicCopiedRoleId(room, copy) ?? selectedRole;
    const passive = PASSIVE_ROLE_IDS.includes(Number(roleId));
    let status;
    if (requests.some(request => request.status === 'pending')) status = 'pending';
    else if (requests.some(request => request.status === 'approved' && (request.kind ?? request.payload?.mode) !== 'copy')) status = 'approved';
    else {
      const subjectId = god ? room.current.god?.boundPlayerId : participant.id;
      const rank = subjectId ? (room.current.rankings ?? []).indexOf(subjectId) + 1 : 0;
      const ineligibleElephant = Number(roleId) === 2 && rank >= 1 && rank <= 3;
      const canDeclare = !!stage && !passive && ROLE_SKILL_STAGES[roleId]?.includes(stage) && !ineligibleElephant && !(god && room.phase !== 'pregame' && !subjectId);
      status = canDeclare ? room.phase === 'playing' ? 'unused' : 'ready' : 'unnecessary';
    }
    const awaitingAcknowledgement = room.phase === 'pregame' && requests.some(request => request.status === 'approved' && collaborationAwaitingAcknowledgement(request));
    if (awaitingAcknowledgement) status = 'pending';
    let label = awaitingAcknowledgement ? '等待目标确认收到' : { pending: '待裁判确认', approved: '已经发动', ready: '等待发动', unused: '未发动', unnecessary: '无需发动' }[status];
    const knowsAbility = revealed || viewer.isJudge || viewer.playerId === participant.id || !god && (Number(selectedRole) !== 7 || publicCopiedRoleId(room, copy) != null);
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

export function projectIngestCompanion(formal, viewer, options = {}) {
  if (!formal) return formal;
  // Public display values are separate from internal evidence/provenance and
  // retry state. Newly added internal fields stay private by default.
  const result = selected(formal, ['enabled', 'version', 'roomRound', 'simulated', 'tutorialMode',
    'connections', 'party', 'matchmaking', 'liveStage', 'selectionPreviews', 'gameNames', 'connectedSources', 'acceptedSources',
    'ownCapture', 'requirements', 'registrations', 'manualReceipts', 'upgradeAssessments', 'executionPenalties',
    'executionConflicts', 'targetConflicts', 'issues', 'reviewRequired', 'pregameReady', 'review']);
  result.gameObserved = !!formal.gameUuid;
  if (result.gameNames) result.gameNames = projectRoomGameNames(result.gameNames, viewer);
  for (const key of ['upgradeAssessments', 'executionPenalties', 'executionConflicts'])
    if (result[key]) result[key] = result[key].filter(item => viewer.isJudge || !!viewer.playerId && item.playerId === viewer.playerId);
  if (!viewer.isJudge) delete result.targetConflicts;
  if (result.requirements) result.requirements = result.requirements.map(item => visibleRegistrationRequirement(item, viewer)).filter(Boolean);
  for (const key of ['registrations', 'manualReceipts'])
    if (result[key]) result[key] = result[key].map(item => visibleRegistrationRecord(item, viewer)).filter(Boolean);
  if (formal.coinCaps) result.coinCaps = formal.coinCaps
    .filter(row => viewer.isJudge || !!viewer.playerId && row.playerId === viewer.playerId)
    .map(row => selected(row, ['playerId', 'coinCap', 'gameRound', 'final', 'state', 'source']));
  if (formal.gameClock) result.gameClock = selected(formal.gameClock, ['gameRound', 'phase']);
  if (formal.gameOver) result.gameOver = selected(formal.gameOver, ['at', 'localPlayerId', 'placement', 'simulated']);
  if (formal.rosterStatus) result.rosterStatus = { ...selected(formal.rosterStatus, ['gameRound', 'observedAt']),
    players: (formal.rosterStatus.players ?? []).map(row => selected(row, ['playerId', 'gameRank', 'eliminated',
      'eliminationRound', 'health', 'armor', 'tavernTier', 'heroCardId', 'heroName', 'heroPowerCardId', 'heroPowerName',
      'heroPowers', 'questRewards', 'lesserTrinketDbId', 'greaterTrinketDbId', 'darkGifts', 'darkGiftsUnknown',
      'darkGiftsRound', 'place', 'placeRound', 'leaderboardPlace', 'leaderboardPlaceRound', 'triples', 'tribe', 'tribeRound', 'nativeTribe'])) };
  for (const row of result.rosterStatus?.players ?? []) if (row.nativeTribe)
    row.nativeTribe = selected(row.nativeTribe, ['state', 'tribe', 'count', 'source', 'sourceRound', 'observedRound',
      'firstObservedAt', 'changedObservedAt', 'observedAt']);
  if (formal.battles) result.battles = Object.fromEntries(Object.entries(formal.battles).map(([key, row]) => [key,
    selected(row, ['gameRound', 'playerId', 'opponentPlayerId', 'result', 'damage', 'killerPlayerId', 'ghost',
      'publicOpponentPlayerId', 'damageTaken', 'damageDealt', 'died'])]));
  return projectHeroSelectionVisibility(result, viewer, options);
}

const ingestReviewFields = ['id', 'eventId', 'requestId', 'reportType', 'reportId', 'playerId', 'opponentId',
  'gameRound', 'killerId', 'victimId', 'reason', 'digest', 'status', 'approved', 'note', 'resolvedAt', 'resolvedBy',
  'requirement', 'canKeep', 'canUseCurrent', 'decision', 'reviewedAt', 'reviewedBy', 'version', 'kind', 'recordType', 'recordId', 'evidenceDigest', 'state'];

export function projectRoom(room, viewer = {}) {
  const result = structuredClone(room);
  result.ruleFactForms = ruleFactForms(viewer);
  for (const section of [result.current, ...(result.rounds ?? [])])
    if (section?.combatEvents) section.combatEvents = section.combatEvents.filter(isEffectiveCombatRecord);
  if (result.formalCompanion) result.formalCompanion = projectIngestCompanion(result.formalCompanion, viewer, { phase: room.phase });
  for (const section of [result.current, ...result.rounds ?? []]) {
    if (!section) continue;
    delete section.ingestOpeningRegistrations;
    delete section.ingestSettlementLedger;
    delete section.ingestLionLedger;
    delete section.lionSurvivorBoards;
    delete section.formalLionTargets;
    if (!viewer.isJudge) delete section.ingestLionReviews;
    else if (section.ingestLionReviews) section.ingestLionReviews = section.ingestLionReviews.map(review => selected(review,
      ['id', 'requestId', 'playerId', 'gameRound', 'state', 'status', 'reason', 'evidenceDigest', 'currentTargetId', 'previousTargetId', 'canUseCurrent', 'canKeep']));
    if (section.formalCompanion) section.formalCompanion = projectIngestCompanion(section.formalCompanion, viewer,
      section === result.current ? { phase: room.phase } : {});
    for (const key of ['ingestCombatReviews', 'ingestBattleReviews', 'ingestRuleReviews', 'ingestSettlementReviews']) {
      if (!viewer.isJudge) delete section[key];
      else if (section[key]) section[key] = section[key].map(record => {
        const currentValue = key === 'ingestSettlementReviews' && settlementReviewCurrentValue(room, record);
        return { ...selected(record, ingestReviewFields),
          ...(currentValue ? { currentValue } : {}),
          ...(record.currentCounts ? { currentCounts: selected(record.currentCounts, ['selfCount', 'opponentCount', 'opponentId', 'notApplicable']) } : {}) };
      });
    }
  }
  const privateRecords=['formalExecutionEvidence','formalExecutionPenalties','formalUpgradeAssessments'];
  for(const section of [result.current,...result.rounds??[]]) for(const key of privateRecords) {
    if(section?.[key]) section[key]=section[key].filter(record=>viewer.isJudge || record.playerId===viewer.playerId);
  }
  const confirmed = isConfirmed(room);
  const revealed = confirmed || room.phase === 'settlement';
  const ownRequestIds = new Set((room.current.skills ?? []).filter(request => ownsSkill(request, viewer)).map(request => request.id));
  result.current.skills = (room.current.skills ?? []).map(request => {
    const projected = projectSkill(room, request, viewer, confirmed, revealed);
    projectLionExecutionAudit(projected, viewer);
    if(!viewer.isJudge) delete projected.formalTargetConflicts;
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
    round.skills = (round.skills ?? []).map(request => {
      projectLionExecutionAudit(request, viewer);
      if(!viewer.isJudge) delete request.formalTargetConflicts;
      return projectCollaboration(request, request, viewer);
    });
    round.achievementReports = projectAchievementReports(round.achievementReports, viewer);
  }
  result.current.achievementReports = projectAchievementReports(room.current.achievementReports, viewer);
  result.current.skillStates = publicSkillStates(room, viewer, revealed);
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
      delete safe.restrictionReversals;
      delete safe.executionEffects;
      delete safe.effectSegments;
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
    delete section.earlyGameEndObservations;
    delete section.earlyGameEndConfirmation;
    delete section.manualEarlyGameEndGeneration;
    if (!viewer.isJudge) {
      delete section.manualEarlyGameEnd;
      delete section.manualEarlyGameEndHistory;
    }
    section.ruleFacts = projectRuleFacts(section, viewer);
    delete section.ruleFactOperations;
    delete section.ingestFactPool;
    section.settlementFacts = projectSettlementFacts(section, viewer, { revealed: section !== result.current || revealed });
    delete section.settlementFactOperations;
    delete section.ingestRuleObservations;
    delete section.manualRuleHistory;
    delete section.ingestCombatLedger;
    delete section.combatCoverageLedger;
    delete section.postgameCombatCheckHistory;
    delete section.ingestHawkLedger;
    delete section.ingestCoinCapLedger;
    if (section.combatEvents) section.combatEvents = section.combatEvents.filter(isEffectiveCombatRecord);
    for (const field of ['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'postgameCombatChecks'])
      for (const record of section[field] ?? []) {
        if (field === 'damageReports' && !viewer.isJudge
          && !(record.actorType !== 'god' && (record.ownerId ?? record.playerId) === viewer.playerId))
          delete record.manualRevisionHistory;
        delete record.ingestCombat;
        delete record.coverageBaseline;
        delete record.ingestPufferfishTrigger;
        delete record.ingestPufferfish;
        delete record.ingestPufferfishManualTrigger;
      }
    for (const request of section.skills ?? []) for (const key of Object.keys(request))
      if (key.startsWith('ingestHawk')) delete request[key];
  }
  result.current.god ??= {};
  result.current.combatCoverageRequirements = combatCoverageRequirements(room, viewer);
  result.current.god.bindingNotRequired = godBindingNotRequired(room);
  const earlyEnd = viewer.isJudge && manualEarlyGameEndCandidate(room);
  if (earlyEnd) result.current.earlyGameEndConfirmation = { ...earlyEnd, confirmed: manualEarlyGameEndAccepted(room) };
  projectRoomDisplayNames(result, viewer);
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
