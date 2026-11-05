import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { contentHash } from "#server/ingest/service/store.mjs";
import { godSkillEffectState, roleForSkill, runtimeSkillEffect } from "#server/engine/skills.mjs";
import { validateIngestPangolinSnapshotScope } from "./ingest-pangolin-rule.mjs";
import { combatPrimary } from "#server/ingest/combat/ingest-combat-common.mjs";

// Numeric identities stay at this historical rules-version adapter boundary.
const ANIMALS_BY_VERSION = { '1013': { 8: 'cat', 9: 'rabbit' } };
const requirements = ['upgrade_tavern', 'do_not_upgrade_tavern'];
const counts = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
const capacityIssues = new Set(['coverage_gap', 'round_start_unobserved', 'player_definition_incomplete', 'spectator_perspective',
  'maximum_tavern_tier_conflicting', 'round_resource_reset_pending', 'round_temporary_resource_reset_pending', 'estimate_out_of_range']);
const integer = (value, min = 0, max = 1000) => Number.isSafeInteger(value) && value >= min && value <= max;
const text = value => typeof value === 'string' && value.length > 0;
const unique = values => [...new Set(values)].sort();
const hash = value => contentHash(JSON.parse(JSON.stringify(value)));
const freeze = value => {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
};

export function ingestTavernUpgradeAnimalKey(room, request) {
  try { return (request.kind ?? request.payload?.mode) !== 'copy'
    ? ANIMALS_BY_VERSION[room.current?.rulesVersion]?.[roleForSkill(room, request)] ?? null : null; }
  catch { return null; }
}
export const isIngestTavernUpgradeRequest = (room, request) => ingestTavernUpgradeAnimalKey(room, request) !== null;
export const validateIngestTavernUpgradeSnapshotScope = validateIngestPangolinSnapshotScope;

function primary(room, snapshot, source, record, gameRound, playerId, ownView = true) {
  const context = record.sourceContext, local = context?.localPlayerId;
  const owner = room.players.find(player => !player.managed && player.id === local);
  return Boolean(record.value && owner && (!ownView || local === playerId) && record.playerId === playerId
    && context.localRole === 'player' && context.perspectiveOwner === local
    && combatPrimary(room, snapshot, source, { round: gameRound }, record, ownView)
    && (!owner.accountId || owner.accountId === source.accountId)
    && integer(record.seq, 1, Number.MAX_SAFE_INTEGER) && record.seq <= source.throughSeq
    && source.throughSeq === snapshot.sourceWatermarks[source.sourceId]
    && record.observedRound === gameRound && text(record.proof?.eventId)
    && !(record.missing ?? []).some(issue => ['phase:unknown', 'observedRound:mismatch', 'quality:incomplete'].includes(issue)));
}
const ref = (source, record) => ({ sourceId: source.sourceId, seq: record.seq, eventId: record.proof.eventId,
  intervalId: record.sourceContext?.intervalId ?? null });
const relevantMissing = (record, fields) => (record.missing ?? []).some(issue => fields.some(field => issue.startsWith(`${field}:`)));
const quality = value => value.complete !== false && !['unknown', 'incomplete', 'coverage_gap', 'partial'].includes(value.quality);

function terminalBoundaries(room, snapshot, playerId, gameRound) {
  const result = [];
  for (const source of snapshot.sources) for (const round of source.rounds ?? []) if (round.round < gameRound) {
    for (const record of round.players ?? []) if (primary(room, snapshot, source, record, round.round, playerId, false)
      && quality(record.value) && record.value.placementStatus !== 'observed_leaderboard'
      && ['LOST', 'CONCEDED'].includes(record.value.playState)) result.push({ ...ref(source, record), round: round.round });
    for (const record of round.sections?.boundaries ?? []) if (primary(room, snapshot, source, record, round.round, playerId)
      && record.phase === 'complete' && record.value.kind === 'game_ended'
      && (record.value.gameUuid == null || record.value.gameUuid === snapshot.gameUuid
        || record.value.gameUuid === record.sourceContext.gameUuid)) result.push({ ...ref(source, record), round: round.round });
  }
  return result.sort((a, b) => a.eventId.localeCompare(b.eventId));
}

function upgradeObservations(room, snapshot, playerId, gameRound) {
  const result = [];
  for (const source of snapshot.sources) for (const round of source.rounds ?? []) if (round.round === gameRound)
    for (const record of round.sections?.activities ?? []) {
      const value = record.value, fromTier = value?.fromTier ?? value?.fromValue, toTier = value?.toTier ?? value?.toValue;
      if (primary(room, snapshot, source, record, gameRound, playerId) && record.phase === 'recruit'
        && ['tavern_upgraded', 'player_activity'].includes(value.kind) && ['upgrade_tavern', 'upgrade'].includes(value.action)
        && text(value.evidence) && quality(value) && integer(fromTier, 1, 7) && integer(toTier, 1, 7) && toTier > fromTier
        && !relevantMissing(record, ['kind', 'action', 'evidence', 'fromValue', 'toValue', 'fromTier', 'toTier']))
        result.push({ ...ref(source, record), fromTier, toTier });
    }
  return result.sort((a, b) => a.eventId.localeCompare(b.eventId));
}

function ownUpgradeWindows(room, snapshot, playerId, gameRound) {
  const windows = [], boundaries = [], rejected = [];
  for (const source of snapshot.sources) for (const round of source.rounds ?? []) if (round.round === gameRound) {
    const starts = [], ends = [];
    for (const record of round.players ?? []) if (primary(room, snapshot, source, record, gameRound, playerId)
      && quality(record.value) && !relevantMissing(record, ['boundary', 'tavernTier'])) {
      const value = record.value;
      if (record.phase === 'recruit' && value.boundary === 'round_start' && integer(value.tavernTier, 1, 7))
        starts.push({ ...ref(source, record), tier: value.tavernTier });
      if (record.phase === 'combat' && value.boundary === 'combat_setup_complete' && integer(value.tavernTier, 1, 7))
        ends.push({ ...ref(source, record), tier: value.tavernTier });
    }
    for (const section of ['combatOpenings', 'protections', 'boundaries']) for (const record of round.sections?.[section] ?? []) {
      if (!primary(room, snapshot, source, record, gameRound, playerId) || !quality(record.value)
        || relevantMissing(record, ['quality', 'trigger', 'complete', 'kind'])) continue;
      const value = record.value;
      if (!(record.phase === 'combat' && value.trigger === 'combat_setup_complete'
        || record.phase === 'complete' && section === 'boundaries' && value.kind === 'game_ended'
          && (value.gameUuid == null || value.gameUuid === snapshot.gameUuid
            || value.gameUuid === record.sourceContext.gameUuid))) continue;
      const player = value.players?.find(item => item.playerId === playerId)
        ?? (value.localProtection?.playerId === playerId ? value.localProtection : null);
      const tier = player?.tavernTier ?? value.tavernTier;
      if (snapshot.conflicts.some(item => item.sourceId === source.sourceId && item.round === gameRound
        && item.section === section && item.seq === record.seq)) continue;
      ends.push({ ...ref(source, record), tier: integer(tier, 1, 7) ? tier : null, section });
    }
    for (const end of ends) boundaries.push(end);
    for (const start of starts) for (const end of ends) if (start.seq < end.seq && end.tier !== null) {
      const relevant = item => item.sourceId === source.sourceId && item.round === gameRound
        && (item.seq == null || item.seq >= start.seq && item.seq <= end.seq);
      const issues = snapshot.missing.filter(item => relevant(item)
        && (!item.section || ['activities', 'continuity', 'players', 'boundaries'].includes(item.section))
        && !(item.section === 'players' && ['health:', 'armor:', 'endHealth:'].some(field => item.reason?.startsWith(field)))
        && !(item.section === 'boundaries' && item.reason === 'section_missing'));
      const rejectedEnds = snapshot.missing.some(item => relevant(item) && item.section === end.section && item.seq === end.seq
        && ['quality:', 'trigger:', 'complete:', 'kind:', 'tavernTier:', 'localProtection.tavernTier:'].some(field => item.reason?.startsWith(field)));
      const conflicts = snapshot.conflicts.filter(item => relevant(item)
        && ['activities', 'continuity', 'players', 'boundaries'].includes(item.section));
      const interrupted = (source.rounds ?? []).some(segment => (segment.sections?.continuity ?? []).some(record => {
        const from = record.value?.appliesFromSeq ?? record.seq, through = record.value?.appliesThroughSeq ?? record.seq;
        return from <= end.seq && through >= start.seq;
      }));
      const rejectedContinuity = snapshot.missing.some(item => item.sourceId === source.sourceId && item.section === 'continuity'
        && (item.seq == null || item.seq >= start.seq && item.seq <= end.seq));
      const coverage = round.sectionCoverage?.activities;
      if (!Array.isArray(round.sections?.activities) || coverage?.observed == null || coverage.accepted !== round.sections.activities.length
          || start.intervalId !== end.intervalId || interrupted || rejectedContinuity || rejectedEnds || issues.length || conflicts.length) {
        rejected.push({ start, end, reason: interrupted ? 'continuity_gap' : 'window_coverage' }); continue;
      }
      windows.push({ start, end, fromTier: start.tier, toTier: end.tier });
    }
  }
  return { windows, boundaries: boundaries.sort((a, b) => a.eventId.localeCompare(b.eventId)), rejected };
}

// Tavern tiers are public, monotone stats. One authenticated participant can
// prove another player's whole recruit window without that player's private
// activities or hand. Both boundaries must belong to the same source interval;
// a latest tier or a later round alone cannot supply the missing boundary.
function publicUpgradeWindows(room, snapshot, playerId, gameRound) {
  const windows = [], boundaries = [], rejected = [];
  for (const source of snapshot.sources) for (const round of source.rounds ?? []) if (round.round === gameRound) {
    const starts = [], ends = [];
    for (const record of round.players ?? []) {
      if (!primary(room, snapshot, source, record, gameRound, playerId, false)
        || !quality(record.value) || relevantMissing(record, ['boundary', 'tavernTier'])
        || !integer(record.value.tavernTier, 1, 7)) continue;
      const item = { ...ref(source, record), tier: record.value.tavernTier };
      if (record.phase === 'recruit' && record.value.boundary === 'round_start') starts.push(item);
      if (record.phase === 'combat' && ['round_start', 'combat_setup_complete'].includes(record.value.boundary)) ends.push(item);
    }
    for (const record of round.sections?.protections ?? []) {
      const local = record.sourceContext?.localPlayerId, value = record.value;
      if (!primary(room, snapshot, source, record, gameRound, local)
        || record.phase !== 'combat' || !quality(value)
        || !['combat_phase_start', 'combat_setup_complete'].includes(value.trigger)
        || relevantMissing(record, ['quality', 'trigger', 'complete', 'players'])) continue;
      const players = value.players?.filter(item => item.playerId === playerId) ?? [];
      if (players.length === 1 && integer(players[0].tavernTier, 1, 7))
        ends.push({ ...ref(source, record), tier: players[0].tavernTier });
    }
    boundaries.push(...ends);
    for (const start of starts) for (const end of ends) if (start.seq < end.seq) {
      const intersects = record => (record.value?.appliesFromSeq ?? record.seq) <= end.seq
        && (record.value?.appliesThroughSeq ?? record.seq) >= start.seq;
      const interrupted = (source.rounds ?? []).some(segment => (segment.sections?.continuity ?? []).some(intersects))
        || snapshot.missing.some(item => item.sourceId === source.sourceId && item.section === 'continuity'
          && item.reason !== 'section_missing' && (item.seq == null || item.seq >= start.seq && item.seq <= end.seq));
      const conflicted = snapshot.conflicts.some(item => item.sourceId === source.sourceId && item.round === gameRound
        && ['players', 'protections', 'continuity'].includes(item.section)
        && (item.seq == null || item.seq >= start.seq && item.seq <= end.seq));
      if (start.intervalId !== end.intervalId || interrupted || conflicted) {
        rejected.push({ start, end, reason: interrupted ? 'continuity_gap' : 'window_coverage' }); continue;
      }
      windows.push({ start, end, fromTier: start.tier, toTier: end.tier, publicTierWindow: true });
    }
  }
  return { windows, boundaries, rejected };
}

function assessmentFromRecord(room, snapshot, source, record, playerId, gameRound) {
  if (!primary(room, snapshot, source, record, gameRound, playerId) || record.phase !== 'recruit') return null;
  const d = record.value;
  if (!['round_start', 'trinket_selection_completed'].includes(d.trigger) || typeof d.canUpgrade !== 'boolean'
    || !Array.isArray(d.evidence) || !d.evidence.length || !d.evidence.every(text)
    || d.evidence.some(item => capacityIssues.has(item))) return null;
  const maximum = d.quality === 'observed_maximum_tier' && d.evidence.includes('maximum_tavern_tier_observed')
    && integer(d.tavernTier, 1, 7) && integer(d.maximumTavernTier, 1, 7) && d.tavernTier >= d.maximumTavernTier;
  const shortfall = maximum ? null : d.upgradeCost - d.availableCoins - d.boardMinionCount - d.handMinionCount
    - d.coinSpellCount - d.bloodCoinSpellCount - 2 * d.corruptedCoinSpellCount;
  if (maximum ? d.canUpgrade !== false : d.quality !== 'observed_complete' || !integer(d.upgradeCost)
    || !integer(d.availableCoins) || counts.some(key => !integer(d[key], 0, 100))
    || d.boardComplete !== true || d.handComplete !== true || !Number.isSafeInteger(d.shortfall)
    || d.shortfall !== shortfall || d.canUpgrade !== (shortfall <= 0)) return null;
  if (!maximum && d.evidence.some(item => ['upgrade_cost_unknown', 'available_coins_unknown', 'board_incomplete', 'hand_incomplete'].includes(item))) return null;
  if (relevantMissing(record, maximum ? ['trigger', 'quality', 'evidence', 'canUpgrade', 'tavernTier', 'maximumTavernTier']
    : ['trigger', 'quality', 'evidence', 'canUpgrade', 'upgradeCost', 'availableCoins', ...counts, 'shortfall', 'boardComplete', 'handComplete'])) return null;
  if (!maximum && !d.canUpgrade && !validResourceProof(d, record)) return null;
  return { ...ref(source, record), trigger: d.trigger, quality: d.quality, canUpgrade: d.canUpgrade,
    upgradeCost: maximum ? null : d.upgradeCost, availableCoins: maximum ? null : d.availableCoins,
    ...Object.fromEntries(counts.map(key => [key, d[key] ?? null])), shortfall,
    tavernTier: d.tavernTier ?? null, maximumTavernTier: maximum ? d.maximumTavernTier : null,
    atMaximumTier: maximum, evidence: [...d.evidence] };
}

// Filled only by the trusted reducer's entity-classification proof. No raw hand
// crosses the fixed-snapshot boundary; counts alone cannot prove inability.
function validResourceProof(value, record) {
  const proof = value.resourceProof;
  return proof?.version === 1 && proof.validated === true && proof.complete === true
    && proof.playerId === value.playerId && Array.isArray(proof.missing) && !proof.missing.length
    && /^[a-f0-9]{64}$/.test(proof.inputDigest ?? '') && proof.inputProof?.eventId === record.proof.eventId
    && counts.every(key => proof.counts?.[key] === value[key]);
}

function frozenUpgradeAssessment(room, snapshot, playerId, gameRound) {
  const candidates = [], pending = [], completed = [], related = [];
  for (const source of snapshot.sources) for (const round of source.rounds ?? []) if (round.round === gameRound) {
    for (const record of round.sections?.affordability ?? []) {
      if (record.playerId !== playerId || record.sourceContext?.localPlayerId !== playerId) continue;
      if (!['round_start', 'trinket_selection_completed'].includes(record.value?.trigger)) continue;
      related.push({ ...ref(source, record), value: record.value });
      const item = assessmentFromRecord(room, snapshot, source, record, playerId, gameRound);
      if (item) candidates.push(item);
    }
    const selections = (round.sections?.selections ?? []).filter(record => record.playerId === playerId
      && record.value?.category === 'trinket' && primary(room, snapshot, source, record, gameRound, playerId));
    for (const record of selections) {
      if (['selection_picked', 'selection_completed'].includes(record.value.kind)
        && record.value.quality === 'server_confirmed') completed.push(ref(source, record));
      else pending.push(ref(source, record));
    }
  }
  const trinkets = candidates.filter(item => item.trigger === 'trinket_selection_completed'
    && pending.every(selection => selection.sourceId !== item.sourceId
      || completed.some(pick => pick.sourceId === item.sourceId && pick.seq > selection.seq && pick.seq <= item.seq)));
  const selected = trinkets.length ? trinkets : pending.length ? [] : candidates;
  const semantic = item => Object.fromEntries(['trigger', 'quality', 'canUpgrade', 'upgradeCost', 'availableCoins', ...counts,
    'shortfall', 'tavernTier', 'maximumTavernTier', 'atMaximumTier'].map(key => [key, item[key]]));
  const conflict = new Set(selected.map(item => hash(semantic(item)))).size > 1;
  const selectedTrigger = trinkets.length ? 'trinket_selection_completed' : 'round_start';
  return { assessment: selected.length && !conflict ? { ...semantic(selected[0]),
    evidenceFactIds: unique(selected.map(item => item.eventId)), ownerPlayerIds: [playerId] } : null,
  conflict, refs: [...related.filter(item => item.value.trigger === selectedTrigger).map(item => `affordability:${hash(item)}`),
    ...pending.map(item => `trinket_pending:${hash(item)}`), ...completed.map(item => `trinket_completed:${hash(item)}`)], pending };
}

/** A pure, target/window-scoped evaluation over a server-private fixed seal. */
export function evaluateIngestTavernUpgrade({ room, snapshot, requestId, playerId, gameRound } = {}) {
  if (!room?.current || !text(requestId) || !text(playerId) || !integer(gameRound, 1, 100)) throw new TypeError('invalid_tavern_upgrade_rule_input');
  const request = room.current.skills.find(item => item.id === requestId), rulesVersion = String(room.current.rulesVersion ?? 'unknown');
  const prior = (room.current.formalExecutionEvidence ?? []).filter(item => item.requestId === requestId
    && item.playerId === playerId && item.gameRound === gameRound && requirements.includes(item.requirement));
  const animalKey = ingestTavernUpgradeAnimalKey(room, request)
    ?? ANIMALS_BY_VERSION[rulesVersion]?.[request?.roleId] ?? prior[0]?.details?.animalKey ?? 'rabbit';
  const refs = [`scope:${hash({ roomId: room.id, roomRound: room.roundNumber, gameUuid: room.formalCompanion?.gameUuid,
    attemptId: room.current.companionAttemptId ?? null, rosterDigest: snapshot?.rosterDigest ?? null })}`];
  const missing = [], conflicts = [], actions = [], reviewPlans = [];
  let state = 'pending_evidence', reason = 'execution_window_unproven', effect = null, god = null, requirement = null;
  let closedBy = null, upgraded = false, fromTier = null, toTier = null, endedBeforeRound = null, assessment = null, applicable = false;
  const scope = validateIngestTavernUpgradeSnapshotScope(room, snapshot);
  if (scope.length) { missing.push(...scope); reason = 'snapshot_scope_unproven'; }
  else if (!ANIMALS_BY_VERSION[rulesVersion]) { missing.push('rules_version:unsupported'); reason = 'unsupported_rules_version'; }
  else if (!request || !isIngestTavernUpgradeRequest(room, request) || request.status === 'rejected') {
    state = 'not_applicable'; reason = 'declaration_not_applicable';
  } else if (request.status !== 'approved') { missing.push('declaration:approved'); reason = 'declaration_not_approved'; }
  else {
    effect = runtimeSkillEffect(room, request); god = godSkillEffectState(room, request);
    if (gameRound !== effect.effectRound || gameRound < (god.effectStartRound ?? 1)) {
      state = 'not_applicable'; reason = 'outside_actual_effect_window';
    } else if (effect.awaitingBinding || god.awaitingBinding) { missing.push('declaration:god_binding'); reason = 'awaiting_god_binding'; }
    else if (effect.ineffective) { state = 'not_applicable'; reason = 'ineffective_declaration'; }
    else if (effect.immune || !effect.targetIds.includes(playerId)) { state = 'not_applicable'; reason = 'not_actual_target_or_immune'; }
    else {
      applicable = true;
      const reversed = effect.restrictionReversals?.some(item => item.targetId === playerId && item.reversed) === true;
      requirement = (animalKey === 'rabbit') !== reversed ? 'upgrade_tavern' : 'do_not_upgrade_tavern';
      const upgrades = upgradeObservations(room, snapshot, playerId, gameRound);
      const ownCoverage = ownUpgradeWindows(room, snapshot, playerId, gameRound);
      const publicCoverage = publicUpgradeWindows(room, snapshot, playerId, gameRound);
      const coverage = { windows: [...ownCoverage.windows, ...publicCoverage.windows],
        boundaries: [...ownCoverage.boundaries, ...publicCoverage.boundaries],
        rejected: [...ownCoverage.rejected, ...publicCoverage.rejected] };
      const terminals = terminalBoundaries(room, snapshot, playerId, gameRound);
      const capacity = requirement === 'upgrade_tavern' ? frozenUpgradeAssessment(room, snapshot, playerId, gameRound) : null;
      assessment = capacity?.assessment ?? null;
      for (const item of upgrades) refs.push(item.eventId, `upgrade:${hash(item)}`);
      for (const item of coverage.windows) refs.push(item.start.eventId, item.end.eventId, `window:${hash(item)}`);
      for (const item of coverage.boundaries) refs.push(item.eventId);
      for (const item of terminals) refs.push(item.eventId, `terminal:${hash(item)}`);
      refs.push(...(capacity?.refs ?? []));
      const activityConflicts = snapshot.conflicts.filter(item => item.round === gameRound && item.section === 'activities'
        && upgrades.some(upgrade => upgrade.sourceId === item.sourceId && upgrade.seq === item.seq));
      if (terminals.length && (upgrades.length || coverage.boundaries.length || assessment)) {
        state = 'conflict'; reason = 'execution_after_proven_terminal'; conflicts.push('execution:after_terminal');
      } else if (terminals.length) {
        state = 'not_applicable'; reason = 'player_ended_before_effect'; endedBeforeRound = Math.min(...terminals.map(item => item.round)); closedBy = terminals[0].eventId;
      } else if (activityConflicts.length || upgrades.some(upgrade => coverage.windows.some(window => window.end.sourceId === upgrade.sourceId
        && window.end.seq > upgrade.seq && window.toTier < upgrade.toTier))) {
        state = 'conflict'; reason = 'contradictory_upgrade_observations'; conflicts.push('upgrade:contradictory');
      } else if (new Set(coverage.windows.map(item => `${item.fromTier}:${item.toTier}`)).size > 1
        || coverage.windows.some(item => item.toTier < item.fromTier)) {
        state = 'conflict'; reason = 'contradictory_tavern_window'; conflicts.push('window:tavern_tier');
      } else if (upgrades.length) {
        upgraded = true; fromTier = Math.min(...upgrades.map(item => item.fromTier)); toTier = Math.max(...upgrades.map(item => item.toTier));
        closedBy = coverage.boundaries[0]?.eventId ?? null;
        state = requirement === 'upgrade_tavern' ? 'satisfied' : 'violated'; reason = 'observed_tavern_upgrade';
      } else if (assessment && coverage.windows.some(window => window.fromTier !== assessment.tavernTier)) {
        state = 'conflict'; reason = 'frozen_capacity_tier_mismatch'; conflicts.push('affordability:tavern_tier');
      } else if (capacity?.conflict) {
        state = 'conflict'; reason = 'contradictory_frozen_upgrade_capacity'; conflicts.push('affordability:boundary');
      } else {
        const window = coverage.windows.find(item => item.publicTierWindow) ?? coverage.windows[0];
        if (window) { fromTier = window.fromTier; toTier = window.toTier; closedBy = window.end.eventId; }
        if (window && fromTier !== toTier) {
          upgraded = true; state = requirement === 'upgrade_tavern' ? 'satisfied' : 'violated'; reason = 'public_tavern_tier_increased';
        }
        else if (window && requirement === 'do_not_upgrade_tavern') { state = 'satisfied'; reason = 'complete_window_without_upgrade'; }
        else if (assessment && !assessment.canUpgrade) { state = 'satisfied'; reason = 'frozen_cannot_upgrade'; }
        else if (window && assessment?.canUpgrade) { state = 'violated'; reason = 'complete_affordable_window_without_upgrade'; }
        else { missing.push(...(!window ? ['recruit_window:complete'] : []), ...(requirement === 'upgrade_tavern' && !assessment ? ['affordability:frozen_boundary'] : []));
          if (window && requirement === 'upgrade_tavern' && !assessment) reason = 'frozen_upgrade_capacity_unproven'; }
      }
    }
  }
  refs.push(`declaration:${hash({ rulesVersion, request: request ? { id: request.id, playerId: request.playerId,
    roleId: request.roleId, actorType: request.actorType, kind: request.kind, status: request.status,
    payload: Object.fromEntries(['mode', 'copiedRoleId', 'gameRound', 'effectiveRound'].filter(key => Object.hasOwn(request.payload ?? {}, key)).map(key => [key, request.payload[key]])) } : null,
  playerId, gameRound, effect: effect ? { sourceId: effect.sourceId, actualTarget: effect.targetIds.includes(playerId),
    effectRound: effect.effectRound, ineffective: effect.ineffective, immune: effect.immune,
    reversed: effect.restrictionReversals?.find(item => item.targetId === playerId)?.reversed ?? false,
    reflectionRequestIds: effect.restrictionReversals?.find(item => item.targetId === playerId)?.reflectionRequestIds ?? [],
    effectStartRound: god?.effectStartRound ?? null, awaitingBinding: god?.awaitingBinding ?? false } : null })}`);
  const verdict = createAnimalVerdict({ animalKey, rulesVersion, declarationId: request?.id ?? null, state,
    window: { scope: 'round', fromRound: gameRound, throughRound: gameRound, closed: closedBy !== null, closedBy },
    evidence: { refs: unique(refs), complete: closedBy !== null && ['satisfied', 'violated', 'not_applicable'].includes(state),
      missing: unique(missing), conflicts: unique(conflicts) }, reason });
  const judged = prior.some(item => (item.source === 'judge' || item.reviewedAt) && (requirement === null || item.requirement === requirement));
  const previous = prior.filter(item => item.source !== 'judge' && !item.reviewedAt && ['satisfied', 'violation', 'not_applicable', 'conflict'].includes(item.verdict));
  const domainVerdict = state === 'satisfied' ? 'satisfied' : state === 'violated' ? 'violation' : endedBeforeRound !== null ? 'not_applicable' : null;
  const cannotUpgrade = requirement === 'upgrade_tavern' && !upgraded && assessment?.canUpgrade === false;
  const capacityDigest = assessment && !upgraded ? hash(assessment) : null;
  const details = { animalKey, windowClosed: closedBy !== null, upgraded, ...(fromTier !== null ? { fromTier, toTier } : {}),
    ...(cannotUpgrade ? { cannotUpgrade: true, assessmentTrigger: assessment.trigger } : {}),
    ...(capacityDigest ? { capacityDigest } : {}),
    ...(endedBeforeRound !== null ? { notApplicable: true, observedEndRound: endedBeforeRound } : {}),
    boundary: endedBeforeRound !== null ? 'player_ended_before_effect' : 'recruit_to_combat',
    ...(closedBy ? { boundaryRef: closedBy } : {}), evidenceDigest: verdict.evidence.digest };
  const changed = previous.some(item => item.requirement !== requirement || item.verdict !== domainVerdict
    || item.details?.upgraded !== upgraded || Boolean(item.details?.cannotUpgrade) !== Boolean(cannotUpgrade)
    || (item.details?.windowClosed === true || upgraded) && (item.details?.fromTier !== (fromTier ?? undefined) || item.details?.toTier !== (toTier ?? undefined))
    || (item.details?.capacityDigest ?? null) !== capacityDigest
    || item.details?.windowClosed === true && closedBy === null
    || domainVerdict === 'not_applicable' && item.details?.observedEndRound !== endedBeforeRound);
  const recovering = domainVerdict && previous.length && previous.every(item => item.verdict === 'conflict' && item.requirement === requirement);
  if (assessment) {
    const saved = (room.current.formalUpgradeAssessments ?? []).find(item => item.requestId === requestId && item.playerId === playerId && item.gameRound === gameRound);
    const next = { ...assessment, evidenceDigest: verdict.evidence.digest };
    if (!saved || Object.entries(next).some(([key, value]) => JSON.stringify(saved[key]) !== JSON.stringify(value)))
      actions.push({ type: 'record_formal_upgrade_affordability', requestId, playerId, gameRound, assessment: next });
  }
  if (!judged && !recovering && (previous.length && changed || state === 'conflict')) {
    const same = previous.every(item => item.requirement === requirement), scoped = applicable && requirement !== null && same;
    reviewPlans.push({ requestId, playerId, gameRound, requirement: same ? requirement : previous[0]?.requirement ?? requirement,
      reason: `tavern_upgrade_evidence_${state}`, digest: verdict.evidence.digest,
      action: scoped ? { type: 'record_formal_execution_conflict', requestId, playerId, gameRound, requirement, conflictDigest: verdict.evidence.digest } : null });
  } else if (!judged && domainVerdict && (!previous.length || recovering || previous.some(item => item.details?.windowClosed !== details.windowClosed)))
    actions.push({ type: 'record_formal_execution_evidence', requestId, playerId, gameRound, requirement, verdict: domainVerdict, details });
  return freeze({ animalKey, playerId, gameRound, requirement, verdict,
    coverage: { boundary: 'recruit_to_combat', scope: 'observed_recruit_window', closed: closedBy !== null,
      upgraded, fromTier, toTier, endedBeforeRound }, assessment, actions, reviewPlans });
}
