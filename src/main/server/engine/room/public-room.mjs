/** Read-only DTO boundary. Detailed skill status enums are implemented in step 8. */
import { GOD_ROLE_ID } from '#server/engine/rules/ruleset.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { projectHeroSelectionVisibility } from '#server/engine/hero-selection-visibility.mjs';
import { projectRoomGameNames, projectRoomDisplayNames } from '#server/tournament/room-game-names.mjs';
import { visibleRegistrationRequirement, visibleRegistrationRecord } from '#server/engine/formal/formal-registration-visibility.mjs';
const clone = structuredClone;
const selected = (value, fields) => Object.fromEntries(fields.filter(key => Object.hasOwn(value ?? {}, key))
  .map(key => [key, clone(value[key])]));
const owns = (use, viewer) => !!viewer.playerId && use.actorType !== 'god' && use.playerId === viewer.playerId;
const sourceActive = row => row.ingestCombat == null || row.ingestCombat.state === 'active';
const basicCombat = ['id', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'createdAt'];
const sourceAnnotations = ['ingestCombat', 'coverageBaseline', 'ingestPufferfishTrigger', 'ingestPufferfish', 'ingestPufferfishManualTrigger'];
function cleanSources(row) {
  const result = clone(row);
  for (const key of sourceAnnotations) delete result[key];
  return result;
}
function reportSource(section, report, godId) {
  const use = (section.skills ?? []).find(row => row.id === report.skillRequestId && row.status === 'approved'
    && row.playerId === report.playerId && (row.kind ?? row.payload?.mode) !== 'copy');
  const god = report.actorType === 'god' || report.ownerId === godId || use?.actorType === 'god';
  return { use, god };
}
function damageDTO(section, report, viewer, revealed, godId) {
  const { use, god } = reportSource(section, report, godId);
  let armorSource = false;
  if (use) {
    // This is identity lookup only, not a second rule derivation or old rule
    // fallback. A label or a forged report owner cannot grant evidence access.
    try { armorSource = animalForUse({ current: section }, use) === 'hedgehog'; } catch { /* Unknown source stays status-only. */ }
  }
  const owned = !god && armorSource && owns(use, viewer) && (report.ownerId == null || report.ownerId === viewer.playerId);
  let result = viewer.isJudge || revealed || owned ? { ...cleanSources(report), visibility: 'full' }
    : { ...selected(report, ['id', 'playerId', 'status', 'createdAt', 'resolvedAt']), visibility: 'status' };
  if (!viewer.isJudge && !owned) delete result.manualRevisionHistory;
  if (!viewer.isJudge && !revealed && god) { delete result.playerId; result.actorType = 'god'; result.ownerId = godId; }
  return result;
}
function reportsDTO(section, viewer, revealed, confirmed, godId) {
  const ownIds = new Set((section.skills ?? []).filter(use => owns(use, viewer)).map(use => use.id));
  section.combatReports = (section.combatReports ?? []).filter(row => viewer.isJudge || revealed || row.playerId === viewer.playerId)
    .map(row => ({ ...cleanSources(row), visibility: 'full' }));
  section.battleReports = (section.battleReports ?? []).filter(row => viewer.isJudge || revealed
    || row.actorType !== 'god' && row.ownerId === viewer.playerId && ownIds.has(row.skillRequestId))
    .map(row => ({ ...cleanSources(row), visibility: 'full' }));
  section.damageReports = (section.damageReports ?? []).map(row => damageDTO(section, row, viewer, revealed, godId));
  const fullDamage = new Set(section.damageReports.filter(row => row.visibility === 'full').map(row => row.id));
  section.combatEvents = (section.combatEvents ?? []).filter(sourceActive).filter(row => viewer.isJudge || revealed
    || !row.reportId || fullDamage.has(row.reportId)).map(row => viewer.isJudge ? cleanSources(row) : selected(row, basicCombat));
  if (confirmed) section.postgameCombatChecks = (section.postgameCombatChecks ?? []).map(cleanSources);
  else delete section.postgameCombatChecks;
}
function skillDTO(use, viewer, revealed, confirmed, bindings, publicAttachments, publicReplies) {
  const result = clone(use), own = owns(use, viewer);
  const work = Object.values(bindings ?? {}).filter(row => row.useId === use.id && ['open', 'completed'].includes(row.state)
    && row.slot.startsWith('execution:'));
  const collaborator = !!viewer.playerId && work.some(row => row.kind === 'notify' && row.state === 'completed'
    && row.audience.includes(viewer.playerId));
  const ownReply = reply => reply.role === 'player' && reply.playerId === viewer.playerId;
  if (!viewer.isJudge && !own && !confirmed) {
    result.replies = collaborator ? (use.replies ?? []).filter(ownReply).map(reply => ({
      ...selected(reply, ['id', 'playerId', 'name', 'role', 'note', 'attachments', 'createdAt', 'evidenceRevision']), evidenceForIds: [] })) : [];
    if (!revealed) {
      const safe = selected(result, ['id', 'playerId', 'actorType', 'ownerId', 'roleId', 'kind', 'status', 'createdAt', 'resolvedAt', 'replies']);
      Object.keys(result).forEach(key => { delete result[key]; }); Object.assign(result, safe);
      if (use.actorType === 'god') { result.roleId = GOD_ROLE_ID; result.kind = 'use'; delete result.playerId; }
    }
    delete result.judgeUpdates;
    if (collaborator) {
      result.evidenceRequired = work.some(row => row.kind === 'evidence' && row.audience.includes(viewer.playerId));
      result.evidenceRevision = use.evidenceRevision ?? 0;
      // A judge may attest evidenceForIds without granting access to that
      // judge's screenshot. This flag is not an attachment permission.
      result.evidenceSubmitted = (use.replies ?? []).some(reply => reply.evidenceRevision === (use.evidenceRevision ?? 0)
        && reply.attachments?.length && (ownReply(reply) || reply.role === 'judge' && reply.evidenceForIds?.includes(viewer.playerId)));
    }
  }
  if (!viewer.isJudge && !own) delete result.judgeUpdates;
  for (const key of Object.keys(result)) if (key.startsWith('ingestHawk')) delete result[key];
  if (!viewer.isJudge) { delete result.lionExecutionHistory; delete result.formalTargetConflicts; }
  else if (Array.isArray(result.lionExecutionHistory)) result.lionExecutionHistory = result.lionExecutionHistory.map(row => ({
    ...selected(row, ['at', 'reason', 'evidenceDigest', 'executionConfirmed', 'executionStatus', 'executionEliminationId']),
    ...(row.collaboration ? { collaboration: selected(row.collaboration,
      ['playerIds', 'acknowledgedPlayerIds', 'completedPlayerIds', 'notifiedAt', 'completedAt', 'mode']) } : {}) }));
  if (confirmed && !viewer.isJudge && !own) result.replies = (result.replies ?? []).filter(reply =>
    publicReplies.has(JSON.stringify([use.id, reply.id])));
  for (const reply of result.replies ?? []) {
    delete reply.obligationBindings;
    if (!viewer.isJudge && !own && !confirmed) reply.attachments = (reply.attachments ?? []).filter(attachment =>
      attachment.requestId === use.id && attachment.uploadedBy?.role === 'player'
      && attachment.uploadedBy.playerId === viewer.playerId);
    if (confirmed && !viewer.isJudge) reply.attachments = (reply.attachments ?? []).filter(attachment =>
      publicAttachments.has(JSON.stringify([use.id, attachment.id])));
  }
  if (result.collaboration) delete result.collaboration.deliveryId;
  return result;
}

/** Counts index only the visible detail, while readiness stays the global gate.
 * A bound player is not the owner of a hidden God declaration or its evidence. */
function preparationDTO(preparation, viewer, section, obligations) {
  if (!preparation) return;
  const participants = (preparation.participants ?? []).filter(row => row.kind !== 'god');
  const required = participants.filter(row => row.required);
  Object.assign(preparation, { participants, requiredCount: required.length,
    submittedCount: required.filter(row => ['pending', 'approved'].includes(row.status)).length,
    confirmedCount: required.filter(row => row.status === 'approved').length,
    pendingCount: required.filter(row => row.status === 'pending').length,
    waitingIds: required.filter(row => row.status === 'waiting').map(row => row.id) });
  if (Object.hasOwn(preparation, 'reviewPendingCount')) preparation.reviewPendingCount = required.filter(person =>
    (section.skills ?? []).some(use => use.actorType !== 'god' && use.playerId === person.id && use.status === 'pending')).length;
  if (Object.hasOwn(preparation, 'awaitingAcknowledgementCount')) {
    const playerUses = new Set((section.skills ?? []).filter(use => use.actorType !== 'god').map(use => use.id));
    preparation.awaitingAcknowledgementCount = new Set(Object.values(obligations ?? {}).filter(row => row.state === 'open'
      && row.kind === 'acknowledge' && row.blocks.includes('pregame->playing') && playerUses.has(row.useId))
      .map(row => row.useId ?? row.instanceId)).size;
  }
  if (Object.hasOwn(preparation, 'combatChecks')) {
    preparation.combatChecks = preparation.combatChecks.filter(row => row.kind !== 'god'
      && row.actorType !== 'god' && row.playerId === viewer.playerId);
    preparation.combatWaitingIds = preparation.combatChecks.filter(row => row.status === 'waiting').map(row => row.skillRequestId);
    preparation.combatPendingCount = preparation.combatChecks.filter(row => row.status === 'pending').length;
  }
  if (Object.hasOwn(preparation, 'armorChecks')) preparation.armorChecks = preparation.armorChecks.filter(row =>
    row.kind !== 'god' && row.actorType !== 'god' && row.playerId === viewer.playerId);
  if (Object.hasOwn(preparation, 'settlementPendingCount')) preparation.settlementPendingCount = Object.values(obligations ?? {})
    .filter(row => row.kind === 'fact' && row.state === 'open' && viewer.playerId != null
      && row.visibility.includes(viewer.playerId)).length;
  delete preparation.pandaReviews; delete preparation.pandaReviewCount;
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const rootFields = ['id', 'title', 'joinCode', 'judgeName', 'plannedRounds', 'baseScores', 'orderBasis', 'workflowVersion',
  'revision', 'roundNumber', 'phase', 'createdAt', 'players', 'formerPlayers', 'judges', 'god', 'seatHistory',
  'lastMembershipChange', 'lastJudgeChange', 'hostPlayerName', 'settings', 'betaTest', 'liveTest', 'rounds', 'current',
  'totals', 'winnerIds', 'standingStats', 'ruleFactForms', 'testBotsAvailable', 'animalRefresh', 'demo', 'tutorial',
  'rulesVersion', 'ruleVersion', 'finishedAt', 'updatedAt', 'formalCompanion'];
const sectionFields = ['rulesVersion', 'draftWorkflowVersion', 'bans', 'banConfirmed', 'picks', 'pickReady', 'pickReadinessOverride',
  'drawStartedAt', 'animalDrawConfirmed', 'animalRefreshes', 'companionAttemptId', 'companionAttemptStartedAt', 'eliminationRounds',
  'adjustments', 'notes', 'skills', 'combatEvents', 'combatReports', 'battleReports', 'damageReports', 'achievementReports',
  'postgameCombatChecks', 'referees', 'ruleFacts', 'settlementFacts', 'manualEarlyGameEnd', 'manualEarlyGameEndHistory',
  'formalExecutionEvidence', 'formalExecutionPenalties', 'formalUpgradeAssessments', 'god', 'postgameSkipped', 'adjustment',
  'ruleVersion', 'rulesVersionAssignment', 'confirmedAt', 'draftTurnId', 'lockedPickIds', 'banOrder', 'pickOrder',
  'animalRefreshOpensAt', 'rankings', 'notices', 'skillResults', 'skillTrace', 'godResult', 'results', 'preparation',
  'postgamePreparation', 'skillStates', 'skillTargetImmunity', 'duckBindings', 'timingRequiredPlayerIds', 'timingMissingPlayerIds',
  'combatCoverageRequirements', 'earlyGameEndConfirmation', 'formalCompanion', 'number'];
function retainFields(value, fields) {
  const allowed = new Set(fields);
  for (const key of Object.keys(value)) if (!allowed.has(key)) delete value[key];
}
function settlementFactsDTO(section, viewer, revealed) {
  return (section.settlementFacts ?? []).flatMap(record => {
    if (viewer.isJudge || viewer.playerId && record.submitter?.playerId === viewer.playerId)
      return [{ ...clone(record), visibility: 'full' }];
    if (!revealed || record.status !== 'approved') return [];
    return [{ ...selected(record, ['id', 'schema', 'source', 'roundNumber', 'rulesVersion', 'submitter', 'fact', 'status',
      'version', 'createdAt', 'updatedAt', 'review']), visibility: 'confirmed' }];
  });
}
const registrationFields = ['id', 'key', 'kind', 'type', 'status', 'state', 'playerId', 'playerIds', 'actorType', 'ownerId',
  'roleId', 'animalKey', 'requestId', 'skillRequestId', 'reportType', 'gameRound', 'fact', 'payload', 'details', 'complete',
  'shared', 'visibility', 'missingPlayerIds', 'manualPlayerIds', 'registrationForms', 'canComplete', 'canKeep', 'canUseCurrent',
  'canConfirmAfterElimination', 'title', 'label', 'summary', 'reason', 'message', 'actionType', 'createdAt', 'updatedAt',
  'reviewedAt', 'reviewedBy', 'review', 'note', 'source', 'requirement', 'evidenceDigest', 'evidenceRequired', 'version', 'schema'];
function registrationDTO(row, viewer, requirement = false) {
  const safe = selected(row, registrationFields);
  return requirement ? visibleRegistrationRequirement(safe, viewer) : visibleRegistrationRecord(safe, viewer);
}
function selectionCardDTO(card) {
  const safe = selected(card, ['cardId', 'entityId', 'locked', 'name', 'imageId', 'text']);
  for (const key of ['effects', 'powers']) if (Array.isArray(card[key])) safe[key] = card[key]
    .map(value => selected(value, ['cardId', 'name', 'text', 'imageId']));
  if (card.quest) safe.quest = { ...selected(card.quest, ['progress', 'total', 'completed']),
    ...(card.quest.reward ? { reward: selected(card.quest.reward, ['cardId', 'name', 'text', 'imageId']) } : {}) };
  return safe;
}
function formalDTO(formal, viewer, phase) {
  if (!formal) return formal;
  const result = selected(formal, ['enabled', 'version', 'roomRound', 'simulated', 'tutorialMode', 'connections', 'party',
    'matchmaking', 'liveStage', 'issues', 'reviewRequired', 'pregameReady', 'review']);
  result.gameObserved = !!formal.gameUuid || formal.gameObserved === true;
  if (formal.gameNames) result.gameNames = projectRoomGameNames(formal.gameNames, viewer);
  if (formal.gameClock) result.gameClock = selected(formal.gameClock, ['gameRound', 'phase']);
  if (formal.gameOver) result.gameOver = selected(formal.gameOver, ['at', 'localPlayerId', 'placement', 'simulated']);
  if (Number.isSafeInteger(formal.connectedSources) && formal.connectedSources >= 0) result.connectedSources = formal.connectedSources;
  if (Number.isSafeInteger(formal.acceptedSources) && formal.acceptedSources >= 0) result.acceptedSources = formal.acceptedSources;
  if (typeof formal.ownCapture === 'string') result.ownCapture = formal.ownCapture;
  if (formal.coinCaps) result.coinCaps = formal.coinCaps.filter(row => viewer.isJudge || viewer.playerId && row.playerId === viewer.playerId)
    .map(row => selected(row, ['playerId', 'coinCap', 'gameRound', 'final', 'state', 'source']));
  if (formal.rosterStatus) result.rosterStatus = { ...selected(formal.rosterStatus, ['gameRound', 'observedAt']),
    players: (formal.rosterStatus.players ?? []).map(row => {
      const safe = selected(row, ['playerId', 'gameRank', 'eliminated', 'eliminationRound', 'health', 'armor', 'tavernTier',
        'heroCardId', 'heroName', 'heroPowerCardId', 'heroPowerName', 'lesserTrinketDbId', 'greaterTrinketDbId', 'darkGiftsUnknown',
        'darkGiftsRound', 'place', 'placeRound', 'leaderboardPlace', 'leaderboardPlaceRound', 'triples', 'tribeRound']);
      for (const [field, fields] of [['heroPowers', ['dbId', 'cardId']], ['questRewards', ['source', 'dbId', 'cardId', 'completed']],
        ['darkGifts', ['cardId', 'count']]]) if (Array.isArray(row[field])) safe[field] = row[field].map(item => selected(item, fields));
      if (object(row.tribe)) safe.tribe = selected(row.tribe, ['tribe', 'count']);
      else if (typeof row.tribe === 'string') safe.tribe = row.tribe;
      if (row.nativeTribe) safe.nativeTribe = selected(row.nativeTribe, ['state', 'tribe', 'count', 'source', 'sourceRound',
        'observedRound', 'firstObservedAt', 'changedObservedAt', 'observedAt']);
      return safe;
    }) };
  if (formal.battles) result.battles = Object.fromEntries(Object.entries(formal.battles).map(([key, row]) => [key,
    selected(row, ['gameRound', 'playerId', 'opponentPlayerId', 'result', 'damage', 'killerPlayerId', 'ghost',
      'publicOpponentPlayerId', 'damageTaken', 'damageDealt', 'died'])]));
  if (formal.selectionPreviews) result.selectionPreviews = { ...selected(formal.selectionPreviews, ['roomId', 'roundNumber', 'simulated']),
    players: (formal.selectionPreviews.players ?? []).filter(row => viewer.isJudge || viewer.playerId && row.playerId === viewer.playerId)
      .map(row => ({ ...selected(row, ['playerId', 'displayName', 'category', 'choiceId', 'gameRound', 'phase', 'status', 'at', 'expiresAt', 'selectionKey']),
        candidates: (row.candidates ?? []).map(selectionCardDTO), selected: (row.selected ?? []).map(selectionCardDTO) })) };
  if (formal.requirements) result.requirements = formal.requirements.map(row => registrationDTO(row, viewer, true)).filter(Boolean);
  for (const key of ['registrations', 'manualReceipts']) if (formal[key])
    result[key] = formal[key].map(row => registrationDTO(row, viewer)).filter(Boolean);
  for (const key of ['upgradeAssessments', 'executionPenalties', 'executionConflicts']) if (formal[key]) result[key] = formal[key]
    .filter(row => viewer.isJudge || viewer.playerId && row.playerId === viewer.playerId).map(row => selected(row, registrationFields));
  if (viewer.isJudge && formal.targetConflicts) result.targetConflicts = formal.targetConflicts.map(row => selected(row, registrationFields));
  return projectHeroSelectionVisibility(result, viewer, { phase });
}
const privateCurrent = ['obligations', 'obligationRecords', 'ruleProjection', 'ruleFactOperations',
  'settlementFactOperations', 'locks', 'ingestFactPool', 'ingestRuleObservations', 'notificationConfirmations',
  'executionConfirmations', 'declarationWaivers', 'combatCoverageLedger', 'manualRuleHistory',
  'manualEarlyGameEndGeneration', 'earlyGameEndObservations'];
function sectionDTO(section, viewer, revealed, { confirmed = false, godId, publicAttachments, publicReplies, phase } = {}) {
  if (!section) return;
  const obligations = section.obligations;
  reportsDTO(section, viewer, revealed, confirmed, godId);
  if (!viewer.isJudge) {
    preparationDTO(section.preparation, viewer, section, section.obligations);
    preparationDTO(section.postgamePreparation, viewer, section, section.obligations);
  }
  for (const key of privateCurrent) delete section[key];
  for (const key of Object.keys(section)) if (key.startsWith('ingest')) delete section[key];
  delete section.physicalRankings;
  if (!viewer.isJudge) {
    for (const key of ['formalExecutionEvidence', 'formalExecutionPenalties', 'formalUpgradeAssessments',
      'formalLionTargets', 'lionSurvivorBoards', 'postgameCombatCheckHistory', 'referees']) delete section[key];
    section.achievementReports = (section.achievementReports ?? []).filter(row => row.playerId === viewer.playerId);
    delete section.manualEarlyGameEnd; delete section.manualEarlyGameEndHistory; delete section.earlyGameEndConfirmation;
    if (section.god) delete section.god.manualBinding;
  }
  section.ruleFacts = viewer.isJudge ? clone(section.ruleFacts ?? []) : [];
  section.settlementFacts = settlementFactsDTO(section, viewer, revealed);
  if (section.formalCompanion) section.formalCompanion = formalDTO(section.formalCompanion, viewer, phase);
  section.skills = (section.skills ?? []).map(use => skillDTO(use, viewer, revealed, confirmed, obligations, publicAttachments, publicReplies));
  section.notices = (section.notices ?? []).filter(notice => viewer.isJudge || revealed
    || notice.actorType !== 'god' && notice.sourceId === viewer.playerId).map(notice => {
    if (viewer.isJudge || revealed) return notice;
    const { reflectionRequestIds: _ids, reflectionLayers: _layers, effectSegments: _segments,
      executionEffects: _effects, restrictionReversals: _reversals, ...safe } = notice;
    return safe;
  });
  if (section.god) retainFields(section.god, ['borrowedRoleId', 'chosenAt', 'boundAtGameRound', 'bindingSource', 'boundAt',
    'rankingsAtBinding', 'alivePlayerIds', 'bindingAutomatic', 'boundPlayerId', 'effectStartRound', 'bindingNotRequired',
    'bindingStatus', 'judgeName', 'automatic', ...(viewer.isJudge ? ['manualBinding'] : [])]);
  if (!viewer.isJudge && !revealed) {
    // Results and traces can disclose another skill's target even when its
    // request was redacted, so every current-result exit follows one policy.
    section.skillResults = []; section.skillTrace = []; section.godResult = null;
    if (Object.hasOwn(section, 'results')) section.results = [];
    section.adjustments = {}; section.notes = {};
    section.timingRequiredPlayerIds = []; section.timingMissingPlayerIds = [];
    section.god = { effectStartRound: section.god?.effectStartRound,
      bindingStatus: section.god?.boundPlayerId ? 'bound' : 'unbound' };
  }
  retainFields(section, sectionFields);
}
export function publicRoom(room, actor = { role: 'observer' }) {
  const result = selected(room, rootFields), viewer = { isJudge: actor.role === 'judge', playerId: actor.playerId ?? null };
  delete result.judgeSessionToken; delete result.offlineDepartures; delete result.betaGameAttempts;
  const personFields = ['id', 'name', 'seat', 'lastSeat', 'membership', 'number', 'connected', 'pendingSeatRelease',
    'autoDepartedAt', 'lineageIds', 'joinedAt', 'gameNameDisplay', 'managed', 'testBot', 'betaPlaceholderName', 'betaIdentityRound', 'displayName'];
  for (const field of ['players', 'formerPlayers']) if (result[field]) result[field] = result[field].map(person => selected(person, personFields));
  if (result.god) result.god = selected(result.god, ['id', 'name', 'roleId', 'automatic']);
  projectRoomDisplayNames(result, viewer);
  if (result.formalCompanion) result.formalCompanion = formalDTO(result.formalCompanion, viewer, result.phase);
  result.ruleFactForms = viewer.isJudge ? FACT_DEFINITIONS.filter(fact => fact.manual).map(fact => ({ kind: fact.kind,
    title: fact.manual.title, lifecycle: fact.lifecycle, boundary: fact.boundary, fields: clone(fact.manual.fields) })) : [];
  const confirmed = (room.rounds ?? []).some(round => round.number === room.roundNumber && !!round.confirmedAt);
  const publicAttachments = new Set((room.rounds ?? []).filter(round => round.confirmedAt).flatMap(round =>
    (round.skills ?? []).flatMap(use => (use.replies ?? []).flatMap(reply => (reply.attachments ?? [])
      .filter(attachment => attachment.requestId === use.id).map(attachment => JSON.stringify([use.id, attachment.id]))))));
  const publicReplies = new Set((room.rounds ?? []).filter(round => round.confirmedAt).flatMap(round =>
    (round.skills ?? []).flatMap(use => (use.replies ?? []).map(reply => JSON.stringify([use.id, reply.id])))));
  const revealed = confirmed || ['settlement', 'finished'].includes(result.phase);
  const evidence = { godId: result.god?.id, publicAttachments, publicReplies };
  sectionDTO(result.current, viewer, revealed, { ...evidence, confirmed, phase: result.phase });
  for (const round of result.rounds ?? []) sectionDTO(round, viewer, true,
    { ...evidence, confirmed: !!round.confirmedAt, phase: round.phase ?? (round.confirmedAt ? 'finished' : result.phase) });
  return result;
}
