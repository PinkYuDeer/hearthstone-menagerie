/** Public snapshot and HTTP visibility blocks moved from tournament/visibility. */
import { isEffectiveCombatRecord } from '#server/ingest/combat/ingest-combat-state.mjs';
import { ruleFactForms } from '#server/engine/rule-fact-actions.mjs';
import { evidenceNeeds } from '#server/engine/rules/adapters/evidence-needs.mjs';
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { immunityGrants } from '#server/engine/rules/interactions/immunity.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { animalForUse, symbiosisWindow, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { declarationAvailable, isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { collaborationAwaitingAcknowledgement } from '#server/engine/rules/kernel/execution-requests.mjs';
import { visibleRegistrationRequirement, visibleRegistrationRecord } from '#server/engine/room/registration-visibility.mjs';
import { settlementReviewCurrentValue } from '#server/ingest/settlement/ingest-settlement-display.mjs';
import { projectAbilityInputs } from '#server/engine/rules/adapters/ability-input-projection.mjs';
import { projectIngestCompanionDisplay } from '#server/ingest/integration/ingest-companion-projection.mjs';
import { projectHeroSelectionVisibility } from '#server/engine/hero-selection-visibility.mjs';
import { projectRoomDisplayNames, projectRoomGameNames } from '#server/tournament/room-game-names.mjs';
import { activePlayer } from '#server/engine/rules/kernel/lifecycle.mjs';
import { standingStats } from '#server/engine/standings.mjs';
import { confirmedRound } from '#server/engine/room/records/persistence.mjs';
import { coverageActive } from '#server/engine/rules/adapters/coverage-records.mjs';
import { projectCollaboration as obligationCollaboration } from '#server/engine/rules/adapters/collaboration-projection.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { factRecordRows, eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
import { sourcesOf, sourceValue } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { archivedRuleContext } from '#server/engine/archived-rule-context.mjs';
import { registeredRecordFields } from '#server/engine/room/records/animal-review-proofs.mjs';
const clone = structuredClone;
function observationCarrier(room, section) {
  return section === room.current ? room : archivedRuleContext(room, section);
}
function carryObservationBoundary(target, room) {
  if (Object.hasOwn(room, 'observationInputs')) Object.defineProperty(target, 'observationInputs',
    { value: room.observationInputs, enumerable: false });
  return target;
}
/** Closed originals are read only here, for the retired page protocol, never for a rule input. */
function pageLegacyValues(room, kind) {
  const boundary = room.observationInputs;
  if (!boundary?.sourceInputs || typeof boundary.resolveSourceValue !== 'function') return {};
  const values = new Map();
  for (const source of room.current.records.observations?.sources ?? []) {
    if (source.kind !== kind) continue;
    let envelope;
    try { envelope = sourceValue(room, { source, path: ['payload'] }); }
    catch (error) { if (error instanceof TypeError) continue; throw error; }
    if (envelope && typeof envelope === 'object' && Object.hasOwn(envelope, 'field')
      && typeof envelope.field === 'string' && Object.hasOwn(envelope, 'value')) values.set(envelope.field, clone(envelope.value));
  }
  return Object.fromEntries(values);
}
function pageCompanion(room) {
  const formal = pageLegacyValues(room, 'legacy_unique_formal');
  for (const source of sourcesOf(room, 'context')) Object.assign(formal, clone(source.data));
  for (const source of sourcesOf(room, 'clock')) for (const [key, field] of [
    ['clock', 'gameClock'], ['binding', 'gameClockBinding'], ['revision', 'gameClockRevision']])
    if (Object.hasOwn(source.data, key)) formal[field] = clone(source.data[key]);
  return Object.keys(formal).length ? formal : null;
}
function pageObservation(room, source) {
  if (['legacy_automatic', 'legacy_unique_formal'].includes(source.origin.source.kind)) {
    const original = sourceValue(room, source.origin);
    if (original && typeof original === 'object' && !Array.isArray(original)) return clone(original);
  }
  const result = { ...clone(source.data), ...clone(source.coordinates), ...clone(source.metadata ?? {}) };
  for (const key of ['scopeClaim', 'terminationStatus', 'triggerEvidence', 'replaySeed']) delete result[key];
  const key = source.reference.key;
  const id = key.id ?? key.reportId ?? key.eventId ?? source.reference.identity.reportId ?? source.reference.identity.eventId;
  if (id != null) result.id = id;
  for (const [input, output] of [['useId', 'skillRequestId'], ['requestId', 'requestId'], ['playerId', 'playerId'], ['ownerId', 'ownerId'], ['actorType', 'actorType'], ['animalKey', 'animalKey']])
    if (Object.hasOwn(source.binding, input)) result[output] = clone(source.binding[input]);
  if (source.sourceState.status !== null) result.status = source.sourceState.status;
  if (source.sourceState.withdrawal === 'withdrawn') result.withdrawn = true;
  if (Object.hasOwn(source.reference, 'version')) result.version = source.reference.version;
  return result;
}
/** This is the only translation from persisted record classes to the existing page DTO. */
function pageFactRecord({ claim, review, observation }) {
  const result = { ...clone(observation ?? {}), ...clone(claim ?? {}), ...clone(review ?? {}) };
  for (const field of ['history', 'revisions', 'manualHistory', 'manualRevisionHistory']) {
    const observations = observation?.[field] ?? [], inputs = claim?.[field] ?? [], states = review?.[field] ?? [];
    if (!inputs.length && !states.length && !observations.length) continue;
    const primary = inputs.length ? inputs : observations.length ? observations : states;
    const usedObservations = new Set(), usedStates = new Set();
    result[field] = primary.map((input, index) => {
      const oi = input?.id ? observations.findIndex(row => row?.id === input.id) : index;
      const ji = input?.id ? states.findIndex(row => row?.id === input.id) : index;
      const source = oi >= 0 ? observations[oi] : undefined, state = ji >= 0 ? states[ji] : undefined;
      if (source) usedObservations.add(oi);
      if (state) usedStates.add(ji);
      const merged = { ...clone(source ?? {}), ...clone(input ?? {}), ...clone(state ?? {}) };
      if (source?.previous || input?.previous || state?.previous)
        merged.previous = { ...clone(source?.previous ?? {}), ...clone(input?.previous ?? {}), ...clone(state?.previous ?? {}) };
      return merged;
    });
    if (primary !== observations) for (const [index, source] of observations.entries())
      if (source && !usedObservations.has(index)) result[field].push(clone(source));
    if (primary !== states) for (const [index, state] of states.entries())
      if (state && !usedStates.has(index)) result[field].push(clone(state));
  }
  if (review?.observationHistory?.length) result.manualHistory = [...(result.manualHistory ?? []), ...clone(review.observationHistory)];
  if (review?.observationRevisions?.length) result.revisions = [...(result.revisions ?? []), ...clone(review.observationRevisions)];
  delete result.observationHistory;
  delete result.observationRevisions;
  const snapshot = review?.eventSnapshot ?? observation?.eventSnapshot;
  if (claim?.eventSnapshot || snapshot) result.eventSnapshot = { ...clone(claim?.eventSnapshot ?? {}),
    ...clone(snapshot?.observation ?? {}), ...clone(snapshot?.review ?? {}) };
  return result;
}
function pageFacts(room, section, collection) {
  const observed = observationCarrier(room, section);
  const rows = factRecordRows(observed, collection).map(row => pageFactRecord({ ...row,
    observation: { ...(row.source ? pageObservation(observed, row.source) : {}), ...clone(row.projection ?? {}) } }));
  // A withdrawn direct observation has a J audit snapshot, never a fabricated F claim.
  if (collection === 'combatClaims') {
    const ids = new Set(rows.map(row => row.id));
    for (const review of section.records.decisions?.reportReviews?.combatClaims ?? []) {
      if (ids.has(review.id) || review.sourceType !== 'directCombatWithdrawal' || review.status !== 'withdrawn'
        || !review.eventSnapshot?.observation) continue;
      rows.push(pageFactRecord({ claim: null, review, observation: review.eventSnapshot.observation }));
    }
  }
  return rows;
}
function projectRuleFacts(section, viewer) { return viewer.isJudge ? clone(section.records.facts.entries) : []; }
function projectSettlementFacts(room, section, viewer, { revealed = false } = {}) {
  return pageFacts(room, section, 'settlementClaims').flatMap(record => {
    if (viewer.isJudge || viewer.playerId && record.submitter.playerId === viewer.playerId)
      return [{ ...record, visibility: 'full' }];
    if (!revealed || record.status !== 'approved') return [];
    const { id, schema, source, roundNumber, rulesVersion, submitter, fact, status, version, createdAt, updatedAt, review } = record;
    return [{ id, schema, source, roundNumber, rulesVersion, submitter, fact, status, version,
      createdAt, updatedAt, review, visibility: 'confirmed' }];
  });
}
const validAnimal = value => { try { animalKeyOf(value); return true; } catch { return false; } };
const grantsAbilities = (key, options = {}) => validAnimal(key) && isGrantProvider(key, options);
const requestKind = request => request.kind;
const definitionForRole = (role, options = {}) => {
  try { return animalDefinitionFor(role, options); } catch { return null; }
};
const declarationDefinition = (room, source, options = {}) => {
  try { return definitionForRole(animalForUse(room, abilitySource(room, source), options), options); } catch { return null; }
};
const selectedAbility = (room, source, options = {}) => {
  try { return resolveSelectedAbility(room, abilitySource(room, source), options); } catch { return null; }
};

function pageMeta(room, { summary = false } = {}) {
  const settings = room.meta?.settings, { orderBasis, ...pageSettings } = settings ?? {}, testMode = room.meta?.testMode;
  return {
    ...(Object.hasOwn(room.meta ?? {}, 'title') ? { title: room.meta.title } : {}),
    ...(Object.hasOwn(room.meta ?? {}, 'joinCode') ? { joinCode: room.meta.joinCode } : {}),
    ...(!summary && Object.hasOwn(room.meta ?? {}, 'createdAt') ? { createdAt: room.meta.createdAt } : {}),
    ...(!summary && Object.hasOwn(room.meta ?? {}, 'revision') ? { revision: room.meta.revision } : {}),
    ...(Object.hasOwn(room.meta ?? {}, 'phase') ? { phase: room.meta.phase } : {}),
    ...(Object.hasOwn(room.meta ?? {}, 'gameNumber') ? { roundNumber: room.meta.gameNumber } : {}),
    ...(Object.hasOwn(room.meta ?? {}, 'plannedGames') ? { plannedRounds: room.meta.plannedGames } : {}),
    ...(!summary && Object.hasOwn(room.meta ?? {}, 'baseScores') ? { baseScores: room.meta.baseScores } : {}),
    ...(!summary && settings ? { settings: pageSettings, ...(Object.hasOwn(settings, 'orderBasis') ? { orderBasis } : {}) } : {}),
    ...(!summary && Object.hasOwn(testMode ?? {}, 'live') ? { liveTest: testMode.live } : {}),
    ...(!summary && Object.hasOwn(testMode ?? {}, 'demo') ? { demo: testMode.demo } : {}),
    ...(!summary && Object.hasOwn(testMode ?? {}, 'tutorial') ? { tutorial: testMode.tutorial } : {}),
    ...(!summary && Object.hasOwn(room.meta ?? {}, 'testRoom') ? { betaTest: room.meta.testRoom } : {}),
  };
}

/** The retired page's room-list DTO shares this module's only metadata translation. */
export function publicRoomSummary(room) {
  const { id } = room, players = room.roster.players;
  const { joinCode, title, roundNumber, phase, ...metadata } = pageMeta(room, { summary: true });
  const summary = { id, joinCode, title, phase, roundNumber, occupied: players.filter(activePlayer).length, ...metadata };
  if (room.meta?.testRoom?.enabled) summary.betaTest = { enabled: true };
  if (phase === 'finished') {
    const stats = standingStats(room), winnerIds = new Set(room.winnerIds ?? []);
    summary.winners = [...players, ...(room.roster?.god ? [room.roster?.god] : [])].filter(player => winnerIds.has(player.id))
      .map(player => ({ id: player.id, name: player.name, score: stats[player.id].total }));
  }
  return summary;
}

function publicSnapshot(room, options = {}) {
  // The single deep clone happens in projectVisibleRoom(); this pass only builds
  // a shallow record-shaped view and never mutates nested values.
  const result = carryObservationBoundary({ ...room, ...pageMeta(room), players: room.roster.players,
    ...(Object.hasOwn(room.roster?.creator ?? {}, 'name') ? { judgeName: room.roster.creator.name } : {}),
    ...(Object.hasOwn(room.roster ?? {}, 'hostName') ? { hostPlayerName: room.roster.hostName } : {}),
    ...(Object.hasOwn(room.roster ?? {}, 'formerPlayers') ? { formerPlayers: room.roster.formerPlayers } : {}),
    ...(Object.hasOwn(room.roster ?? {}, 'seatHistory') ? { seatHistory: room.roster.seatHistory } : {}),
    ...(Object.hasOwn(room.roster ?? {}, 'lastMembershipChange') ? { lastMembershipChange: room.roster.lastMembershipChange } : {}),
    ...(Object.hasOwn(room.roster ?? {}, 'judges') ? { judges: room.roster.judges } : {}),
    ...(Object.hasOwn(room.roster ?? {}, 'god') ? { god: room.roster.god == null ? room.roster.god
      : selected(room.roster.god, ['id', 'name', 'automatic']) } : {}),
    current: { ...room.current } }, room);
  delete result.meta;
  delete result.roster;
  delete result.judgeSessionToken;
  if (room.meta?.phase === 'finished') {
    const archived = confirmedRound(room);
    Object.assign(result.current, { rankings: clone(archived?.rankings ?? []), results: clone(archived?.results ?? []),
      skillResults: clone(archived?.results ?? []), skillTrace: clone(archived?.skillTrace ?? []), godResult: clone(archived?.godResult ?? null) });
  } else if (room.meta?.phase === 'settlement') result.current.rankings = room.current.skillResults.toSorted((left, right) => left.rank - right.rank).map(row => row.playerId);
  result.standingStats = standingStats(room);
  delete result.offlineDepartures;
  delete result.betaGameAttempts;
  result.players = (result.players ?? []).map(({ sessionToken, ...player }) => player);
  result.formerPlayers = (result.formerPlayers ?? []).map(({ sessionToken, ...player }) => player);
  result.seatHistory = clone(result.seatHistory ?? {});
  result.judges = (result.judges ?? []).map(({ id, name, joinedAt }) => ({ id, name, joinedAt }));

  const timingRelevant = room.meta?.gameNumber === 1 && !!room.current.god?.boundPlayerId;
  result.current.timingRequiredPlayerIds = timingRelevant ? clone(room.current.timingRequiredPlayerIds ?? []) : [];
  result.current.timingMissingPlayerIds = timingRelevant ? clone(room.current.timingMissingPlayerIds ?? []) : [];
  if (['postgame', 'settlement'].includes(room.meta?.phase)) result.current.postgamePreparation = postgamePreparation(room, options);
  return result;
}

function postgamePreparation(room, options = {}) {
  const skills = pageSkills(room, options);
  // Stage 04 supplies checks and blockers without deleted lion/blast/ledger caches.
  const projection = room.current.postgamePreparation;
  const combatChecks = clone(projection?.combatChecks ?? null);
  const armorChecks = clone(projection?.armorChecks ?? null);
  const settlementPendingCount = projection?.settlementPendingCount ?? null;
  const participants = [], pandaReviews = [];
  for (const participant of [...(room.roster.players ?? []), room.roster?.god].filter(Boolean)) {
    const god = participant.id === room.roster?.god?.id;
    const selected = god ? room.current?.records.draft.godAnimalKey : room.current?.records.draft.picks?.[participant.id];
    const source = {
      playerId: god ? room.current?.god?.boundPlayerId ?? null : participant.id,
      animalKey: selected, kind: 'use', payload: {},
      ...(god ? { actorType: 'god', ownerId: participant.id } : {}),
    };
    const own = skills.filter(request => request.status !== 'rejected' && (god
      ? request.actorType === 'god' && request.ownerId === participant.id
      : request.actorType !== 'god' && request.playerId === participant.id));
    const effective = selectedAbility(room, source, options);
    const uses = own.filter(request => requestKind(request, options) !== 'copy');
    const provider = grantsAbilities(effective, options);
    const copied = provider && own.some(request => request.status === 'approved' && requestKind(request, options) === 'copy');
    let required = false, status = 'unnecessary';
    if (effective != null && (!provider || copied)) {
      const definition = declarationDefinition(room, source, options);
      const eligible = definition && !isPassiveAnimal(definition) && definition.declare.stages.includes('post') && (!god || !!source.playerId);
      const approved = uses.filter(request => request.status === 'approved');
      const pending = uses.filter(request => request.status === 'pending');
      if (definition?.registrations?.some(registration => registration.command === 'adjudicate_panda')) {
        // Panda is already active; simultaneous-elimination review is optional.
        for (const request of approved) pandaReviews.push({ id: participant.id, name: participant.name ?? '', kind: god ? 'god' : 'player', requestId: request.id });
      }
      if (eligible) {
        required = true;
        const limit = definition.declare.charges;
        if (pending.length) status = 'pending';
        else if (approved.length >= limit) status = 'approved';
        else status = 'waiting';
      } else if (approved.length) status = 'approved';
    }
    // The skip list the judge confirms is the declaration list prepare_settlement checks; a
    // waiting postgame check keeps the participant waiting but is not a missing declaration.
    const declarationWaiting = required && status === 'waiting';
    const ownChecks = [...(combatChecks ?? []), ...(armorChecks ?? [])].filter(check =>
      (check.participantId ?? (check.kind === 'god' ? room.roster?.god?.id : check.playerId)) === participant.id);
    if (ownChecks.length) {
      required = true;
      if (ownChecks.some(check => check.status === 'pending') || status === 'pending') status = 'pending';
      else if (ownChecks.some(check => check.status === 'waiting') || status === 'waiting') status = 'waiting';
      else status = 'approved';
    }
    participants.push({ id: participant.id, name: participant.name ?? '', kind: god ? 'god' : 'player', status, required, declarationWaiting });
  }
  for (const review of projection?.pandaReviews ?? [])
    if (!pandaReviews.some(item => item.id === review.id && item.requestId === review.requestId)) pandaReviews.push(clone(review));
  const required = participants.filter(participant => participant.required);
  const waiting = required.filter(participant => participant.status === 'waiting');
  const waitingIds = required.filter(participant => participant.declarationWaiting).map(participant => participant.id);
  const pendingCount = required.filter(participant => participant.status === 'pending').length;
  for (const participant of participants) delete participant.declarationWaiting;
  return {
    participants,
    requiredCount: required.length,
    submittedCount: required.filter(participant => ['pending', 'approved'].includes(participant.status)).length,
    confirmedCount: required.filter(participant => participant.status === 'approved').length,
    waitingIds, pendingCount,
    combatChecks, combatWaitingIds: combatChecks?.filter(check => check.status === 'waiting').map(check => check.skillRequestId) ?? null,
    combatPendingCount: combatChecks?.filter(check => check.status === 'pending').length ?? null,
    combatReady: projection?.combatReady ?? null,
    armorChecks, armorReady: projection?.armorReady ?? null,
    pandaReviewCount: pandaReviews.length, pandaReviews,
    settlementPendingCount, settlementReady: projection?.settlementReady ?? null,
    hasPostgame: waiting.length > 0 || pendingCount > 0 ? true : settlementPendingCount == null ? null : settlementPendingCount > 0,
    ready: waiting.length || pendingCount ? false : settlementPendingCount == null ? null : !settlementPendingCount,
  };
}

// HTTP/SSE views deliberately differ from the engine's complete audit snapshot.
const STATUS_FIELDS = ['id', 'playerId', 'actorType', 'ownerId', 'animalKey', 'kind', 'status', 'createdAt', 'resolvedAt'];

function selected(value, fields) {
  return Object.fromEntries(fields.filter(key => value[key] !== undefined).map(key => [key, structuredClone(value[key])]));
}

function publicCopiedAnimalKey(room, request, options = {}) {
  if (!request || request.actorType === 'god' || request.status !== 'approved'
    || request.kind !== 'copy') return null;
  const provider = selectedAbility(room, request, options);
  if (provider == null || !isGrantProvider(provider, options)) return null;
  const roleId = request.payload?.copiedAnimalKey;
  return validAnimal(roleId) && definitionForRole(roleId, options)?.interactions.copy !== 'forbidden' ? roleId : null;
}

export function ownsSkill(request, viewer) {
  return request != null && request.actorType !== 'god' && !!viewer.playerId && request.playerId === viewer.playerId;
}

export function canCollaborate(request, viewer) {
  return !!viewer.playerId && ((request.requiredEvidenceFromIds ?? []).includes(viewer.playerId) || ['pending', 'approved'].includes(request.status) && (request.collaboration?.playerIds ?? []).includes(viewer.playerId));
}

export function canSubmitSkillEvidence(room, request, viewer) {
  const review = pageSkills(room).find(row => row.id === request.id), source = abilitySource(room, request);
  if (viewer.isJudge || source && ownsSkill(source, viewer)) return true;
  if (!review || !canCollaborate(review, viewer)) return false;
  // Some recipients only give instructions and acknowledge knowledge. They
  // must not gain screenshot/reply access from that additional notification.
  return review.collaboration?.evidencePlayerIds == null || review.collaboration.evidencePlayerIds.includes(viewer.playerId);
}

function isConfirmed(room) {
  return (room.games ?? []).some(round => round.number === room.meta?.gameNumber && !!round.confirmedAt);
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

function projectSkill(room, request, viewer, confirmed, revealed, options = {}) {
  let effectiveRole = request.animalKey;
  try { effectiveRole = pageRole(room, request, options); } catch { /* Unresolved history cannot classify a copied ability. */ }
  // Koi rolls are generated by the server in postgame. Publish the complete
  // roll to every player so each browser can show the same animation and
  // result, while retaining the usual private audit fields for other skills.
  const publicKoiRoll = definitionForRole(effectiveRole, options)?.random?.dice && request.status === 'approved'
    && ['postgame', 'settlement'].includes(room.meta?.phase) && request.koiRoll;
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
    delete status.animalKey;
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

function knowsParticipantAbility(room, participant, viewer, revealed, options) {
  const god = participant.id === room.roster?.god?.id;
  const selectedRole = god ? room.current.records.draft.godAnimalKey : room.current.records.draft.picks?.[participant.id];
  const copy = pageSkills(room, options).find(request => request.status === 'approved'
    && request.kind === 'copy' && (god
      ? request.actorType === 'god' && request.ownerId === participant.id
      : request.actorType !== 'god' && request.playerId === participant.id));
  return revealed || viewer.isJudge || viewer.playerId === participant.id
    || !god && (!definitionForRole(selectedRole, options)?.selection && !grantsAbilities(selectedRole, options)
      || publicCopiedAnimalKey(room, copy, options) != null);
}

function privatePreparation(preparation, room, viewer, revealed, options) {
  if (!preparation || viewer.isJudge || revealed) return preparation;
  const hidden = new Set([...(room.roster.players ?? []), room.roster?.god].filter(Boolean).filter(person => {
    const selectedRole = person.id === room.roster?.god?.id ? room.current.records.draft.godAnimalKey : room.current.records.draft.picks?.[person.id];
    return definitionForRole(selectedRole, options)?.selection
      && !knowsParticipantAbility(room, person, viewer, revealed, options);
  }).map(person => person.id));
  if (!hidden.size) return preparation;
  // Every hidden participant gets the same shape even when that form has no
  // work. Counts must not retain a hidden participant's contribution either.
  preparation.participants = (preparation.participants ?? []).map(person => hidden.has(person.id)
    ? { ...selected(person, ['id', 'name', 'kind']), status: 'private', required: null } : person);
  const required = preparation.participants.filter(person => person.required);
  preparation.requiredCount = required.length;
  preparation.submittedCount = required.filter(person => ['pending', 'approved'].includes(person.status)).length;
  preparation.confirmedCount = required.filter(person => person.status === 'approved').length;
  preparation.pendingCount = required.filter(person => person.status === 'pending').length;
  preparation.waitingIds = preparation.waitingIds?.filter(id => !hidden.has(id)) ?? [];
  const visibleCheck = check => !hidden.has(check.participantId ?? (check.kind === 'god' ? room.roster?.god?.id : check.playerId));
  for (const field of ['combatChecks', 'armorChecks'])
    if (Array.isArray(preparation[field])) preparation[field] = preparation[field].filter(visibleCheck);
  if (Array.isArray(preparation.combatChecks)) {
    preparation.combatWaitingIds = preparation.combatChecks.filter(check => check.status === 'waiting').map(check => check.skillRequestId);
    preparation.combatPendingCount = preparation.combatChecks.filter(check => check.status === 'pending').length;
  }
  // These global values cannot be split by participant from the DTO. Unknown
  // is preferable to exposing a hidden form through a readiness/count oracle.
  for (const field of ['reviewPendingCount', 'awaitingAcknowledgementCount', 'combatReady', 'armorReady',
    'settlementPendingCount', 'settlementReady', 'hasPostgame', 'ready'])
    if (Object.hasOwn(preparation, field)) preparation[field] = null;
  return preparation;
}

function publicSkillStates(room, viewer = {}, revealed = false, options = {}) {
  const result = {}, instances = deriveGrants(room, options);
  const stage = ({ pregame: 'pre', playing: 'during', postgame: 'post' })[room.meta?.phase];
  for (const participant of [...room.roster.players, room.roster?.god].filter(Boolean)) {
    const god = participant.id === room.roster?.god?.id;
    const requests = pageSkills(room, options).filter(request => god ? request.actorType === 'god' : request.actorType !== 'god' && request.playerId === participant.id);
    const selectedRole = god ? room.current.records.draft.godAnimalKey : room.current.records.draft.picks?.[participant.id];
    const copy = requests.find(request => request.status === 'approved' && request.kind === 'copy');
    const source = { animalKey: selectedRole, playerId: god ? room.current.god?.boundPlayerId : participant.id,
      ...(god ? { actorType: 'god', ownerId: participant.id } : {}) };
    const effective = selectedAbility(room, source, options);
    const roleId = copy?.payload?.copiedAnimalKey ?? publicCopiedAnimalKey(room, copy, options) ?? effective;
    const definition = definitionForRole(roleId, options);
    const hasSelection = !!definitionForRole(selectedRole, options)?.selection;
    const knowsAbility = knowsParticipantAbility(room, participant, viewer, revealed, options);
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

function damageReportSource(room, report, options = {}) {
  const candidates = pageSkills(room, options).filter(request => {
    if (request.playerId !== report.playerId || request.status !== 'approved' || request.kind === 'copy') return false;
    try {
      const definition = definitionForRole(pageRole(room, request, options), options);
      const source = declarationUses(room).find(use => use.id === request.id) ?? declarationReview(room, request);
      return definition?.records?.isArmorSkill?.(room, source)
        ?? definition?.registrations?.some(row => row.command === 'report_skunk_damage') ?? false;
    }
    catch { return false; }
  });
  const source = report.skillRequestId
    ? candidates.find(request => request.id === report.skillRequestId)
    : candidates.length === 1 ? candidates[0] : null;
  const referenced = pageSkills(room, options).find(request => request.id === report.skillRequestId);
  const god = report.actorType === 'god' || report.ownerId === room.roster?.god?.id || referenced?.actorType === 'god' || source?.actorType === 'god' || (!source && !report.skillRequestId && candidates.some(request => request.actorType === 'god'));
  return { source, god };
}

function projectDamageReport(room, report, viewer, revealed, options) {
  if (revealed || viewer.isJudge) return { ...structuredClone(report), visibility: 'full' };
  const { source, god } = damageReportSource(room, report, options);
  const owned = !god && source && ownsSkill(source, viewer) && (report.ownerId == null || report.ownerId === viewer.playerId);
  if (owned) return { ...structuredClone(report), visibility: 'full' };
  const result = { ...selected(report, ['id', 'playerId', 'status', 'createdAt', 'resolvedAt']), visibility: 'status' };
  if (god) {
    delete result.playerId;
    result.actorType = 'god';
    result.ownerId = room.roster?.god?.id;
  }
  return result;
}

function projectAchievementReports(reports, viewer) {
  // Coin-cap facts remain private after approval and archival. Public achievement
  // awards are produced separately from these source values and review history.
  return (reports ?? []).filter(report => viewer.isJudge || !!viewer.playerId && report.playerId === viewer.playerId)
    .map(report => ({ ...structuredClone(report), visibility: 'full' }));
}

function visibleDuckBindings(room, viewer, revealed, options = {}) {
  const playerIds = new Set(room.roster.players.map(player => player.id));
  const seen = new Set();
  const result = [];
  const addBindings = (sourceRoom, publicRelationships, allowedBindings = null) => {
    for (const request of pageSkills(sourceRoom, options)) {
      if (request.status !== 'approved' || request.kind === 'copy' || request.effectStatus === 'ineffective') continue;
      const sourceId = request.playerId, targetId = request.payload?.targetId;
      if (!playerIds.has(sourceId) || !playerIds.has(targetId) || sourceId === targetId) continue;
      if (allowedBindings && !allowedBindings.has(JSON.stringify([sourceId, targetId]))) continue;
      try {
        if (definitionForRole(pageRole(sourceRoom, request, options), options)?.finalize?.slot !== 'share') continue;
        if (request.actorType === 'god' && sourceRoom.current.god?.boundPlayerId !== sourceId) continue;
        if (sourceRoom.current.duckBindings == null) continue;
        if (!sourceRoom.current.duckBindings.some(binding => binding.playerIds.includes(sourceId) && binding.playerIds.includes(targetId))) continue;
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
  // the round, nextRound() clears declaration receipts and the old pairing must not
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

function projectVisibleRoom(room, viewer = {}, cloneSource = room, options = {}) {
  // `room` is the read view (private containers are read by reference below);
  // `cloneSource` omits them so the output clone carries only public data.
  const result = structuredClone(cloneSource);
  if (room.current.ruleProjection?.executionPenalties?.length)
    result.current.formalExecutionPenalties = clone(room.current.ruleProjection.executionPenalties);
  result.ruleFactForms = ruleFactForms(viewer);
  // 待补证: the derivation's unmet needs, judges only (stage 09 task 4).
  if (viewer.isJudge) result.current.evidenceNeeds = evidenceNeeds(room);
  else delete result.current.evidenceNeeds;
  const physicalConflicts = room.current.ruleProjection?.lifecycle?.physicalConflicts;
  if (viewer.isJudge && physicalConflicts?.length) result.current.physicalConflicts = clone(physicalConflicts);
  else delete result.current.physicalConflicts;
  if (viewer.isJudge && room.observationInputs && (room.observationInputs.snapshot || room.observationInputs.sourceInputs?.length)) {
    result.current.viperTargetConflicts = clone(room.current.ruleProjection?.viperTargetConflicts ?? []);
    result.current.ingestReviews = clone(room.current.ruleProjection?.ingestReviews ?? []);
  } else {
    delete result.current.viperTargetConflicts;
    delete result.current.ingestReviews;
  }
  for (const section of [result.current, ...(result.rounds ?? [])])
    if (section?.combatEvents) section.combatEvents = section.combatEvents.filter(isEffectiveCombatRecord);
  if (result.formalCompanion) result.formalCompanion = projectIngestCompanion({ ...result.formalCompanion,
    ...(room.current.ruleProjection?.coinCaps?.length ? { coinCaps: room.current.ruleProjection.coinCaps } : {}),
    ...(room.current.ruleProjection?.executionPenalties?.length ? { executionPenalties: room.current.ruleProjection.executionPenalties } : {}),
    // Roster/battles/game state are projected from admitted sealed evidence on
    // every read instead of a copied display cache. The retired registration
    // lists keep their DTO shape as empty projections until the page forms move
    // to ruleFactForms/coverage requirements (stage 08 batch 3).
    ...(projectIngestCompanionDisplay(room) ?? {}),
    requirements: [], registrations: [], manualReceipts: [], upgradeAssessments: [] }, viewer, { phase: room.meta?.phase });
  for (const section of [result.current, ...result.rounds ?? []]) {
    if (!section) continue;
    const source = section === result.current ? room.current
      : (room.games ?? []).find(round => round.number === section.number && round.confirmedAt === section.confirmedAt);
    const observed = observationCarrier(room, source);
    const observations = source.records.observations;
    if (observations?.attempt?.id !== undefined) section.companionAttemptId = observations.attempt.id;
    if (observations?.attempt?.startedAt !== undefined) section.companionAttemptStartedAt = observations.attempt.startedAt;
    const companion = section !== result.current ? pageCompanion(observed) : null;
    if (companion) section.formalCompanion = without(companion, new Set(['foxBindingsRejected', 'godBindingRejected']));
    if (source?.records.facts.abilityInputs) section.abilityInputs = projectAbilityInputs(room, source, viewer, options);
    for (const [field, collection] of Object.entries({ combatEvents: 'combatEvents', combatReports: 'combatClaims',
      battleReports: 'battleClaims', damageReports: 'damageClaims', achievementReports: 'achievementClaims',
      postgameCombatChecks: 'coverageClaims' })) section[field] = pageFacts(room, source, collection);
    section.eliminationRounds = clone(eliminationValues(observed));
    section.ruleFacts = projectRuleFacts(source, viewer);
    pageDecisions(section, source, observed);
    for (const key of ['ruleFactOperations', 'settlementFactOperations'])
      if (source.records.receipts?.[key] !== undefined) section[key] = clone(source.records.receipts[key]);
    const draft = source.records.draft;
    Object.assign(section, { rulesVersion: draft.rulesVersion, bans: clone(draft.bans), banConfirmed: clone(draft.banConfirmations),
      picks: clone(draft.picks), pickReady: clone(draft.pickConfirmations), drawStartedAt: draft.drawStartedAt,
      animalDrawConfirmed: clone(draft.drawConfirmations), animalRefreshes: clone(draft.refreshes),
      abilitySelections: projectAbilitySelections(room, source, viewer) });
    section.god = { ...section.god, borrowedAnimalKey: draft.godAnimalKey, chosenAt: draft.godChosenAt };
    delete section.records;
    for (const key of ['obligations', 'obligationRecords', 'ruleProjection', 'physicalRankings', 'locks',
      'notificationConfirmations', 'executionConfirmations', 'declarationWaivers']) delete section[key];
    delete section.ingestOpeningRegistrations;
    delete section.ingestSettlementLedger;
    delete section.ingestLionLedger;
    delete section.lionSurvivorBoards;
    delete section.formalLionTargets;
    if (!viewer.isJudge) delete section.ingestLionReviews;
    else if (section.ingestLionReviews) section.ingestLionReviews = section.ingestLionReviews.map(review => selected(review,
      ['id', 'requestId', 'playerId', 'gameRound', 'state', 'status', 'reason', 'evidenceDigest', 'currentTargetId', 'previousTargetId', 'canUseCurrent', 'canKeep']));
    if (section.formalCompanion) section.formalCompanion = projectIngestCompanion(section.formalCompanion, viewer,
      section === result.current ? { phase: room.meta?.phase } : {});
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
  const revealed = confirmed || room.meta?.phase === 'settlement';
  const ownRequestIds = new Set(pageSkills(room, options).filter(request => ownsSkill(request, viewer)).map(request => request.id));
  result.current.skills = pageSkills(room, options).map(request => {
    const projected = projectSkill(room, request, viewer, confirmed, revealed, options);
    projectLionExecutionAudit(projected, viewer);
    if(!viewer.isJudge) delete projected.formalTargetConflicts;
    // A confirmed copy publicly identifies the animal, independently of the
    // copied ability's targets, declarations, replies and evidence permissions.
    const copiedAnimalKey = publicCopiedAnimalKey(room, request, options);
    if (copiedAnimalKey != null) projected.copiedAnimalKey = copiedAnimalKey;
    if (projected.visibility === 'collaboration' && projected.collaboration?.mode === 'two_step') {
      // Recipients need the notified ability's name, including copied and
      // borrowed skills, without exposing the declaration's private payload.
      try { projected.notificationAnimalKey = pageRole(room, request, options); } catch { /* Keep old notices readable. */ }
    }
    if (viewer.isJudge || revealed || ownsSkill(request, viewer)) {
      try {
        const runtime = projectedRuntime(room, request, options);
        projected.runtimeEffect = runtime == null ? null : viewer.isJudge || revealed ? runtime : selected(runtime, ['animalKey', 'sourceId', 'originalTargetId', 'targetIds', 'commandingPlayerId', 'effectRound', 'effectiveFromRound', 'reflectionCount', 'reflected', 'restrictionReversals', 'immune', 'ineffective', 'summary']);
      } catch { /* Malformed old audit records remain readable. */ }
    }
    if (!viewer.isJudge && !revealed) delete projected.runtimeEffectSignature;
    return projected;
  });
  for (const round of result.rounds ?? []) {
    const source = room.games.find(item => item.number === round.number && item.confirmedAt === round.confirmedAt);
    round.skills = pageSkills(observationCarrier(room, source), options).map(request => {
      projectLionExecutionAudit(request, viewer);
      if(!viewer.isJudge) delete request.formalTargetConflicts;
      return projectCollaboration(request, request, viewer);
    });
    round.achievementReports = projectAchievementReports(round.achievementReports, viewer);
  }
  result.current.achievementReports = projectAchievementReports(result.current.achievementReports, viewer);
  result.current.skillStates = publicSkillStates(room, viewer, revealed, options);
  const publicBearCopies = new Set(pageSkills(room, options).filter(request =>
    definitionForRole(publicCopiedAnimalKey(room, request, options), options)?.intercept?.slot === 'immunity').map(request => request.playerId));
  const immunityByPlayer = new Map();
  for (const window of publicBearImmunityWindows(room, options)) {
    const pick = room.current.records.draft.picks?.[window.playerId];
    const publicBear = window.actorType !== 'god'
      && (definitionForRole(pick, options)?.intercept?.slot === 'immunity' || publicBearCopies.has(window.playerId));
    if (!viewer.isJudge && !revealed && !publicBear && !(window.actorType !== 'god' && viewer.playerId === window.playerId)) continue;
    immunityByPlayer.set(window.playerId, Math.min(immunityByPlayer.get(window.playerId) ?? Infinity, window.fromRound));
  }
  result.current.skillTargetImmunity = [...immunityByPlayer].map(([playerId, fromRound]) => ({ playerId, fromRound }));
  if (!viewer.isJudge && !revealed) {
    delete result.current.skillTargetImmunityState;
    delete result.current.skillTargetImmunityOutcomes;
    delete result.current.duckBindingsState;
  }
  if (room.meta?.phase === 'pregame') result.current.preparation = clone(room.current.preparation);
  delete result.current.postgameCombatChecks;
  if (['postgame', 'settlement'].includes(room.meta?.phase)) {
    result.current.postgamePreparation = postgamePreparation(room, options);
  }
  // The new layer stores this projection in every phase. Its private review
  // details must use the same viewer filter before and during play as afterward.
  if (!viewer.isJudge && result.current.postgamePreparation) {
    delete result.current.postgamePreparation.pandaReviews;
    delete result.current.postgamePreparation.pandaReviewCount;
    result.current.postgamePreparation.combatChecks = result.current.postgamePreparation.combatChecks
      ?.filter(check => check.kind !== 'god' && check.playerId === viewer.playerId) ?? null;
    result.current.postgamePreparation.combatWaitingIds = result.current.postgamePreparation.combatChecks
      ?.filter(check => check.status === 'waiting').map(check => check.skillRequestId) ?? null;
    result.current.postgamePreparation.combatPendingCount = result.current.postgamePreparation.combatChecks
      ?.filter(check => check.status === 'pending').length ?? null;
    result.current.postgamePreparation.armorChecks = result.current.postgamePreparation.armorChecks
      ?.filter(check => check.kind !== 'god' && check.playerId === viewer.playerId) ?? null;
    result.current.postgamePreparation.armorReady = result.current.postgamePreparation.armorChecks
      ?.every(check => check.status === 'approved') ?? null;
  }
  for (const field of ['preparation', 'postgamePreparation'])
    result.current[field] = privatePreparation(result.current[field], room, viewer, revealed, options);
  result.current.duckBindings = visibleDuckBindings(room, viewer, revealed, options);
  result.current.damageReports = (result.current.damageReports ?? []).map(report => projectDamageReport(room, report, viewer, revealed, options));
  result.current.combatReports = (result.current.combatReports ?? []).filter(report => viewer.isJudge || revealed || report.playerId === viewer.playerId).map(report => ({ ...structuredClone(report), visibility: 'full' }));
  result.current.battleReports = (result.current.battleReports ?? []).filter(report => viewer.isJudge || revealed || report.actorType !== 'god' && report.ownerId === viewer.playerId && ownRequestIds.has(report.skillRequestId)).map(report => ({ ...structuredClone(report), visibility: 'full' }));
  if (!viewer.isJudge && !revealed) {
    result.current.notices = (room.current.notices ?? []).filter(notice => notice.survivingPlayerIds != null ? notice.targetIds?.includes(viewer.playerId) : ownRequestIds.has(notice.requestId)).map(notice => {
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
    const visibleReportIds = new Set([...result.current.damageReports.filter(report => report.visibility === 'full'),
      ...result.current.combatReports].map(report => report.id));
    result.current.combatEvents = (result.current.combatEvents ?? []).filter(isEffectiveCombatRecord).filter(event => {
      const reportIds = [...(event.reportIds ?? []), ...(event.reportId ? [event.reportId] : [])];
      return event.directRecorded || !reportIds.length || reportIds.some(id => visibleReportIds.has(id));
    }).map(event => selected(event, ['id', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'createdAt']));
  }
  if (!viewer.isJudge) {
    const fields = ['id', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'createdAt'];
    result.current.combatEvents = (result.current.combatEvents ?? []).map(event => selected(event, fields));
    for (const round of result.rounds ?? []) round.combatEvents = (round.combatEvents ?? []).map(event => selected(event, fields));
  }
  const privateReportFields = ['ingestCombat', 'coverageBaseline', ...registeredRecordFields('combatReviewAudit', options)];
  for (const section of [result.current, ...(result.rounds ?? [])]) {
    if (!section) continue;
    delete section.earlyGameEndObservations;
    delete section.earlyGameEndConfirmation;
    delete section.manualEarlyGameEndGeneration;
    if (!viewer.isJudge) {
      delete section.manualEarlyGameEnd;
      delete section.manualEarlyGameEndHistory;
    }

    delete section.ruleFactOperations;
    delete section.ingestFactPool;
    delete section.ingestEvidence;
    delete section.ingestReviewDecisions;
    const source = section === result.current ? room.current
      : room.games.find(round => round.number === section.number && round.confirmedAt === section.confirmedAt);
    section.settlementFacts = projectSettlementFacts(room, source, viewer, { revealed: section !== result.current || revealed });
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
        if (field === 'damageReports' && !viewer.isJudge) {
          const sourceRoom = observationCarrier(room, source);
          const { source: declaration, god } = damageReportSource(sourceRoom, record, options);
          if (god || !declaration || !ownsSkill(declaration, viewer) || record.ownerId != null && record.ownerId !== viewer.playerId)
            delete record.manualRevisionHistory;
        }
        for (const value of [record, record.eventSnapshot].filter(Boolean))
          for (const field of privateReportFields) delete value[field];
      }
    for (const request of section.skills ?? []) for (const key of Object.keys(request))
      if (key.startsWith('ingestHawk')) delete request[key];
  }
  for (const section of [result.current, ...(result.rounds ?? [])])
    for (const request of section.skills ?? []) for (const reply of request.replies ?? []) delete reply.obligationBindings;
  if (!viewer.isJudge) for (const section of [result.current, ...(result.rounds ?? [])])
    if (section.god) delete section.god.manualBinding;
  // Old code already leaked unreferenced temporary replies after confirmation.
  // Confirmation publishes archive references, never unrelated live audit input.
  if (confirmed && !viewer.isJudge) {
    const replies = new Set((room.games ?? []).filter(round => round.confirmedAt).flatMap(round =>
      (round.records.receipts?.declarationReceipts ?? []).flatMap(use => (use.replies ?? []).map(reply => JSON.stringify([use.id, reply.id])))));
    const attachments = new Set((room.games ?? []).filter(round => round.confirmedAt).flatMap(round =>
      (round.records.receipts?.declarationReceipts ?? []).flatMap(use => (use.replies ?? []).flatMap(reply => (reply.attachments ?? [])
        .filter(attachment => attachment.requestId === use.id).map(attachment => JSON.stringify([use.id, attachment.id]))))));
    for (const use of result.current.skills ?? []) {
      if (!ownsSkill(use, viewer)) use.replies = (use.replies ?? []).filter(reply => replies.has(JSON.stringify([use.id, reply.id])));
      for (const reply of use.replies ?? []) reply.attachments = (reply.attachments ?? [])
        .filter(attachment => attachments.has(JSON.stringify([use.id, attachment.id])));
    }
  }
  result.current.god ??= {};
  // Inactive coverage with no retired ledger entries returns before the old
  // candidate reader touches deleted fields. Preserve that safe empty branch.
  const inactiveEmptyCoverage = !coverageActive(room)
    && Object.keys(room.current.records.decisions.coverageDecisions.current ?? {}).length === 0;
  result.current.combatCoverageRequirements = inactiveEmptyCoverage ? []
    : (room.current.combatCoverageRequirements ?? []).filter(item => viewer.isJudge
      || item.actorType !== 'god' && !!viewer.playerId && item.ownerId === viewer.playerId).map(item => ({
      ...selected(item, ['requestId', 'slot', 'metric', 'animalKey', 'fromRound', 'throughRound', 'noTrigger', 'reason']),
      canConfirm: viewer.isJudge === true && item.canConfirm === true, confirmed: item.confirmed === true,
      ...(viewer.isJudge ? { digest: item.digest } : {}) }));
  result.current.god.bindingNotRequired = room.meta?.gameNumber === 1 && room.current.god?.bindingNotRequired === true;
  if (viewer.isJudge && room.meta?.gameNumber === 1 && ['playing', 'postgame', 'settlement'].includes(room.meta?.phase)
    && room.current.records.draft.godAnimalKey && !room.current.god?.boundPlayerId)
    result.current.earlyGameEndConfirmation = clone(room.current.earlyGameEndConfirmation ?? null);
  projectRoomDisplayNames(result, viewer, pageCompanion(room)?.gameNames ?? {});
  attachmentUrls(result, viewer);
  return result;
}


function projectedRuntime(room, request, options = {}) {
  const roleId = pageRole(room, request, options), data = request.payload ?? {};
  const definition = definitionForRole(roleId, options);
  const sourceId = request.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : request.playerId;
  const originalTargetId = data.targetId ?? null;
  const base = { animalKey: roleId, sourceId, originalTargetId, targetIds: originalTargetId == null ? [] : [originalTargetId],
    reflectionRequestIds: [], reflectionLayers: [], restrictionReversals: [], reflectionCount: 0,
    reflected: false, immune: false, ineffective: false, summary: request.summary ?? '' };
  // The original runtime returns this safe block before reading any retired cache.
  if (request.kind === 'copy' || !definition?.execution || definition.interactions.reflection !== 'constraint') return base;
  return clone(room.current.ruleProjection?.executionStates?.[request.id]
    ?? room.current.notices?.find(notice => notice.requestId === request.id) ?? null);
}

function publicBearImmunityWindows(room, options = {}) {
  if (Array.isArray(room.current.skillTargetImmunity)) return room.current.skillTargetImmunity;
  return immunityGrants(deriveGrants(room, options), options).map(grant => ({
    playerId: grant.subject, fromRound: grant.grantWindow.from,
    actorType: grant.origin === 'symbiosis' ? 'god' : 'player',
    ...(grant.origin === 'symbiosis' ? { ownerId: grant.owner } : {}),
  }));
}
const deletedCurrent = new Set(['autoWinnerId', 'pufferfishAdditionalEliminations', 'pufferfishAutomaticEliminations',
  'pufferfishEffectSignature', 'pufferfishEndedRound', 'pufferfishEventId', 'pufferfishLivingPlayerIds',
  'pufferfishPlayerId', 'pufferfishReversed', 'pufferfishSurvivingPlayerIds']);
const deletedSkill = new Set(['effectiveAnimalKey', 'executionConfirmed', 'executionStatus', 'runtimeEffectSignature',
  'lionSelection', 'lionTargetState', 'lionTargetId', 'lionTargetReason', 'executionEliminationId',
  'ingestFoxSuspended', 'ingestLionSuspended', 'executionWorkflowVersion']);
// The single deep clone happens in publicSnapshot(); this pass only builds the
// record-shaped top-level view, so untouched field values can be shared.
const without = (value, omitted) => Object.fromEntries(Object.keys(value ?? {}).filter(key => !omitted.has(key))
  .map(key => [key, value[key]]));
/** Only this page boundary assembles the retired decision DTO. */
function pageDecisions(target, source, observed) {
  const automatic = pageLegacyValues(observed, 'legacy_automatic');
  const decisions = source.records.decisions;
  for (const [output, key] of Object.entries({ adjustments: 'scoreAdjustments', notes: 'scoreNotes',
    pickReadinessOverride: 'pickReadinessOverride', referees: 'referees', declarationWaivers: 'declarationWaivers',
    combatCoverageLedger: 'coverageDecisions', postgameCombatCheckHistory: 'coverageReviewHistory',
    manualEarlyGameEnd: 'earlyEndDecision', manualEarlyGameEndHistory: 'earlyEndHistory',
    manualEarlyGameEndGeneration: 'earlyEndGeneration', manualRuleHistory: 'ruleHistory', postgameTransitions: 'phaseTransitions' }))
    if (decisions[key] != null) target[output] = clone(decisions[key]);
  target.god = { ...target.god, manualBinding: clone(decisions.godBinding ?? null) };
  const observations = decisions.observationReviews ?? {};
  target.ingestReviewDecisions = clone(observations.ingestReviewDecisions ?? []);
  for (const key of ['formalExecutionEvidence', 'ingestSettlementReviews']) {
    const originals = automatic[key];
    const rows = clone(originals ?? []);
    if (key === 'formalExecutionEvidence') for (const input of sourcesOf(observed, 'execution-assessment')) {
      const record = pageObservation(observed, input);
      if (!rows.some(row => row.id === record.id)) rows.push(record);
    }
    for (const review of observations[key] ?? []) {
      const index = rows.findIndex(row => row.id === review.id);
      if (index < 0) rows.push(clone(review)); else rows[index] = { ...rows[index], ...clone(review) };
    }
    if (rows.length || originals !== undefined) target[key] = rows;
  }
  const penaltyReviews = decisions.executionPenaltyReviews ?? [];
  if (automatic.formalExecutionPenalties || penaltyReviews.length) {
    target.formalExecutionPenalties = (automatic.formalExecutionPenalties ?? []).map(record => ({
      ...clone(record), ...clone(penaltyReviews.find(review => review.id === record.id) ?? {}) }));
  }
}
function recordSnapshot(room) {
  const result = carryObservationBoundary(without(room, new Set(['current', 'formalCompanion', 'observationInputs'])), room);
  const companion = pageCompanion(room);
  if (companion) result.formalCompanion = without(companion, new Set(['foxBindingsRejected', 'godBindingRejected']));
  result.current = without(room.current, new Set([...deletedCurrent, 'skills', 'ingestSettlementLedger', 'ingestCombatLedger', 'formalExecutionPenalties']));
  const penalties = pageLegacyValues(room, 'legacy_automatic').formalExecutionPenalties;
  if (penalties) result.current.formalExecutionPenalties = penalties
    .map(penalty => without(penalty, new Set(['suppressedByAssessment', 'suppressedByConflict', 'suppressedByTargetConflict', 'suppressedByLionTarget'])));
  result.current.god ??= {};
  result.current.skills = (room.current?.records.receipts?.declarationReceipts ?? []).map(use => {
    const request = without(use, new Set([...deletedSkill, 'collaboration', 'foxWindow']));
    return request;
  });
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
function pageReview(review) {
  return { ...clone(selected(review, ['id', 'payload', 'status', 'resolvedAt', 'approvedAt', 'judgeNote', 'judgeUpdates',
    'evidenceRequired', 'evidenceRevision', 'approvedOrder', 'interruption'])),
    ...(review.reviewAuthority != null ? { autoAccepted: review.reviewAuthority === 'system' } : {}) };
}
/** This module alone translates declaration and review records to the page DTO. */
function pageSkills(room, options = {}) {
  const uses = declarationUses(room), reviews = room.current.records.decisions.declarationReviews ?? [];
  const executions = room.current.records.receipts?.declarationReceipts ?? [];
  const requests = uses.map(use => {
    const review = declarationReview(room, use) ?? {};
    const execution = executions.find(row => row.id === use.id);
    const request = { replies: [], ...clone(execution ?? {}), ...pageReview(review),
      ...selected(use, ['id', 'playerId', 'ownerId', 'actorType', 'animalKey', 'kind', 'revision', 'sourceUseId']),
      payload: { ...clone(use.payload), ...clone(review.payload ?? {}) } };
    for (const [input, output] of [['submittedAt', 'createdAt'], ['submittedPhase', 'declarationPhase'],
      ['beforeBinding', 'declaredBeforeBinding'], ['submittedGameRound', 'declaredRound']])
      if (Object.hasOwn(use, input)) request[output] = use[input];
    if (use.origin === 'server') request.automatic = true;
    if (use.originReason != null) request.automaticReason = use.originReason;
    if (use.withdrawal.active) Object.assign(request, { withdrawn: true,
      ...('at' in use.withdrawal ? { withdrawnAt: use.withdrawal.at } : {}),
      ...('actor' in use.withdrawal ? { withdrawnBy: clone(use.withdrawal.actor) } : {}),
      ...('reason' in use.withdrawal ? { withdrawalReason: use.withdrawal.reason } : {}),
      ...('causeUseId' in use.withdrawal ? { withdrawnWithRequestId: use.withdrawal.causeUseId } : {}) });
    return request;
  });
  for (const review of reviews) if (review.abilityRef && !uses.some(use => use.id === review.id))
    requests.push({ replies: [], ...clone(executions.find(row => row.id === review.id) ?? {}),
      ...pageReview(review), ...clone(review.abilityRef) });
  for (const request of requests) {
    const rolls = room.current.records.declarations.diceRolls.filter(row => row.useId === request.id);
    if (request.kind !== 'copy' && rolls.length === 1) {
      try {
        if (definitionForRole(pageRole(room, request, options), options)?.random?.dice)
          request.koiRoll = clone(selected(rolls[0], ['id', 'dice', 'rolledAt', 'source']));
      } catch { /* A malformed declaration never grants another animal a roll. */ }
    }
    const notice = room.current.notices?.find(row => row.requestId === request.id);
    const state = room.current.ruleProjection?.executionStates?.[request.id];
    if (state) for (const key of ['executionStatus', 'executionConfirmed', 'effectiveAnimalKey', 'targetIds',
      'awaitingBinding', 'effectStartRound', 'effectStatus', 'ineffectiveReason', 'immune', 'ineffective',
      'awaitingTarget', 'awaitingArmor', 'windowClosed', 'receiptWindow', 'lionSelection', 'lionTargetState',
      'lionTargetId', 'hawkArmorState', 'foxWindow']) if (Object.hasOwn(state, key)) request[key] = clone(state[key]);
    const projected = obligationCollaboration(room.current.obligations ?? {}, request.id, {
      prompt: notice?.summary ?? state?.summary ?? '', receiptWindow: state?.receiptWindow ?? notice?.receiptWindow,
      executionConfirmations: room.current.records.receipts?.executionConfirmations ?? [],
      roomScope: { roomId: room.id, roomRound: room.meta?.gameNumber, attemptId: room.current.records.observations.attempt?.id ?? room.current.records.observations.scope?.attemptId ?? null,
        gameUuid: room.current.records.observations.scope?.roomRound === room.meta?.gameNumber
          ? room.current.records.observations.scope.gameUuid ?? null : null },
      judgeIds: (room.roster?.judges ?? []).map(judge => judge.id) });
    if (projected) {
      request.collaboration = projected;
      request.requiredEvidenceFromIds = projected.requireEvidence ? projected.evidencePlayerIds : [];
      request.evidenceRequired = projected.requireEvidence;
    }
  }
  return requests;
}
// Private containers the public projection only reads or deletes. They are passed
// by reference: the deep clone must not pay for data that never reaches the output.
const PUBLIC_CLONE_OMIT = Object.freeze(['ruleProjection', 'obligations', 'obligationRecords', 'physicalRankings',
  'notificationConfirmations', 'declarationWaivers', 'ingestOpeningRegistrations', 'ingestLionLedger',
  'lionSurvivorBoards', 'formalLionTargets', 'postgameCombatChecks', 'locks', 'executionConfirmations',
  'ingestFactPool', 'ingestEvidence', 'abilityInputs', 'records']);
export function publicRoom(room, actor = { role: 'observer' }, options = {}) {
  const input = recordSnapshot(room);
  const viewer = { isJudge: actor.role === 'judge', playerId: actor.playerId ?? null, token: actor.token ?? null };
  const snapshot = publicSnapshot(input, options);
  const { games, ...publicFields } = snapshot;
  const cloneSource = { ...publicFields, current: { ...snapshot.current } };
  delete cloneSource.observationInputs;
  for (const key of PUBLIC_CLONE_OMIT) delete cloneSource.current[key];
  cloneSource.rounds = (games ?? []).map(round => { const { records: _records, observationInputs: _inputs, ...fields } = round; return fields; });
  return projectVisibleRoom(carryObservationBoundary({ ...snapshot, meta: input.meta, roster: input.roster }, input), viewer, cloneSource, options);
}

/** Evidence attachments stay private until the round is confirmed; a
 * confirmed archive reference is public history. */
export function canViewAttachment(room, attachment, viewer) {
  if (viewer.isJudge) return true;
  const current = pageSkills(room).find(row => row.id === attachment.requestId);
  if (current && !isConfirmed(room)) {
    const source = abilitySource(room, current);
    return ownsSkill(source, viewer) || (canCollaborate(current, viewer)
      && attachment.uploadedBy?.role === 'player' && attachment.uploadedBy.playerId === viewer.playerId);
  }
  return (room.games ?? []).some(round => !!round.confirmedAt && (round.records.receipts?.declarationReceipts ?? []).some(request => request.id === attachment.requestId
    && (request.replies ?? []).some(reply => (reply.attachments ?? []).some(item => item.id === attachment.id))));
}

export function projectAttachment(attachment, viewer) {
  const result = structuredClone(attachment);
  attachmentUrls(result, viewer);
  return result;
}

/** The page DTO is the sole output translation of draft records. */
function projectAbilitySelections(room, section, viewer = {}) {
  const revealed = !!section.confirmedAt || section === room.current && ['settlement', 'finished'].includes(room.meta?.phase);
  return Object.fromEntries(Object.entries(section.records.draft.abilitySelections).filter(([ownerId, record]) =>
    viewer.isJudge || revealed || record.actorType !== 'god' && viewer.playerId === ownerId).map(([ownerId, record]) => [ownerId, {
    ...selected(record, ['animalKey', 'actorType', 'options', 'chosenAnimalKey', 'status', 'drawnAt', 'chosenAt', 'confirmedAt', 'confirmedBy']),
    history: (record.history ?? []).map(row => selected(row, ['animalKey', 'actorRole', 'actorId', 'at'])),
  }]));
}
