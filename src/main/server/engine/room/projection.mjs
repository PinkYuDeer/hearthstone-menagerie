/** Pure projection of the executor's one final derivation. No record writes. */
import { projectSkillNotices } from '#server/engine/room/projections/notice-projection.mjs';
import { projectExecutionStates } from '#server/engine/room/projections/execution-state-projection.mjs';
import { projectRoomStates } from '#server/engine/room/projections/room-state-projection.mjs';
import { projectIngestStates } from '#server/engine/room/projections/ingest-state-projection.mjs';
import { projectCombatCoverageCandidates } from '#server/engine/room/projections/coverage-requests.mjs';
import { currentCoverageConfirmation } from '#server/engine/rules/kernel/coverage-records.mjs';
import { manualEarlyGameEndCandidate, manualEarlyEnd } from '#server/engine/room/projections/early-end.mjs';
import { projectPreparation } from '#server/engine/rules/kernel/preparation.mjs';
import { canAdvance } from '#server/engine/rules/kernel/lifecycle.mjs';
import { symbiosisWindow } from '#server/engine/rules/kernel/grants.mjs';
import { coverageFingerprint, coverageScope } from '#server/engine/rules/kernel/coverage-records.mjs';
import { postgameReviewDependencies } from '#server/engine/rules/kernel/coverage-reviews.mjs';
import { reviewScope } from '#server/engine/rules/shared/postgame-obligations.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { standingStats, compareStanding, standingWinners } from '#server/engine/standings.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { confirmedRound } from '#server/engine/room/records/persistence.mjs';

const finite = (value, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`Settlement ${label} must be finite`);
  return value;
};

function godRow(room, results) {
  const god = room?.roster?.god;
  if (!god) return null;
  const current = room.current?.god ?? {};
  const automatic = god.automatic;
  const source = automatic ? null : results.find(row => row.playerId === current.boundPlayerId);
  return immutable({
    ...(source ?? { rank: null, baseScore: 0, skillScore: 0, skillDelta: 0, adjustment: 0, penaltyScore: 0,
      finalScore: 0, note: '本局未确认共生，不计积分', trace: [] }),
    kind: 'god', playerId: god.id, judgeName: god.name ?? null,
    borrowedAnimalKey: room.current?.records?.draft?.godAnimalKey ?? null, boundPlayerId: current.boundPlayerId ?? null,
    ...(automatic ? { automatic: true } : {}),
  });
}

/** Pure settlement output mapper shared by the live room projection and archive rederivation. */
export function settlementWriteback(room, derivation) {
  const settlement = derivation?.settlement;
  if (!settlement || !Array.isArray(settlement.preview)) throw new TypeError('Settlement derivation required');
  const ids = new Set((room?.roster?.players ?? []).map(row => row.id));
  const skillResults = settlement.preview.map(row => {
    if (!ids.has(row.playerId)) throw new TypeError('Settlement result player missing from room');
    return immutable({ playerId: row.playerId, rank: row.rank, baseScore: finite(row.baseScore, 'baseScore'),
      skillScore: finite(row.skillScore, 'skillScore'), skillDelta: finite(row.skillDelta ?? row.skillScore, 'skillDelta'),
      adjustment: finite(row.adjustment, 'adjustment'), penaltyScore: finite(row.penaltyScore, 'penaltyScore'),
      finalScore: finite(row.finalScore, 'finalScore'), note: row.note ?? '', trace: row.trace ?? [] });
  });
  return immutable({ skillResults, skillTrace: settlement.trace ?? [], godResult: godRow(room, skillResults) });
}

const allowed = new Set(['current.obligations', 'current.notices', 'current.preparation', 'current.postgamePreparation',
  'current.rankings', 'current.skillResults', 'current.skillTrace', 'current.godResult', 'current.ruleProjection',
  'current.god.boundPlayerId', 'current.god.effectStartRound', 'totals', 'winnerIds',
  'current.banOrder', 'current.pickOrder', 'current.draftTurnId', 'current.lockedPickIds', 'current.animalRefreshOpensAt',
  'current.timingRequiredPlayerIds', 'current.timingMissingPlayerIds', 'current.shareBindings', 'current.shareBindingsState',
  'current.skillTargetImmunity', 'current.skillTargetImmunityState', 'current.skillTargetImmunityOutcomes',
  'current.god.bindingNotRequired', 'current.combatCoverageRequirements', 'current.earlyGameEndConfirmation',
  'current.postgameSkipped']);
export function assertProjectionPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)
      || Object.keys(patch).some(key => !allowed.has(key))) throw new TypeError('Projector can only return projection fields');
}
const plainOutcome = outcome => ({ state: outcome.state, value: outcome.value, reason: outcome.reason ?? null });
export function cumulativeTotals(room) {
  const people = [...(room.roster.players ?? []), ...(room.roster?.formerPlayers ?? []), ...(room.roster?.god ? [room.roster?.god] : [])];
  return Object.fromEntries(people.map(person => {
    const lineage = new Set([person.id, ...(person.lineageIds ?? [])]);
    let total = 0;
    for (const round of room.games ?? []) {
      const scores = [...(round.results ?? []), ...(round.godResult ? [round.godResult] : [])];
      for (const score of scores) if (lineage.has(score.playerId) && Number.isFinite(score.finalScore)) total += score.finalScore;
    }
    return [person.id, total];
  }));
}
/** A finished room has no live gates. Its immutable settlements are the only score source. */
export function projectFinishedRoom(room) {
  const archived = confirmedRound(room), binding = archived?.records?.decisions?.godBinding;
  const god = archived?.god, godResult = archived?.godResult ?? null;
  const boundPlayerId = Object.hasOwn(godResult ?? {}, 'boundPlayerId') ? godResult.boundPlayerId
    : Object.hasOwn(god ?? {}, 'boundPlayerId') ? god.boundPlayerId : binding?.playerId ?? null;
  const games = (room.games ?? []).filter(round => round.confirmedAt && Array.isArray(round.results) && round.results.length);
  const totals = games.length ? cumulativeTotals({ ...room, games }) : {};
  return { totals, winnerIds: games.length ? standingWinners({ ...room, games, totals }) : [],
    current: { records: room.current.records, obligations: {}, notices: [],
      rankings: archived?.rankings ?? [], skillResults: archived?.results ?? [], skillTrace: archived?.skillTrace ?? [], godResult,
      god: { boundPlayerId,
        boundAtGameRound: god?.boundAtGameRound ?? binding?.gameRound ?? null,
        ...(Object.hasOwn(god ?? {}, 'effectStartRound') ? { effectStartRound: god.effectStartRound } : {}) } } };
}
function draftProjection(room, totals) {
  const stats = standingStats({ ...room, totals });
  const order = room.meta?.gameNumber > 1 ? [...room.roster.players].sort((left, right) =>
    compareStanding(stats[left.id], stats[right.id]) || (left.number ?? left.seat ?? 0) - (right.number ?? right.seat ?? 0))
    .map(player => player.id) : [];
  const banOrder = order.slice(0, 3);
  const lockedPickIds = banOrder.filter(id => room.current.records.draft.banConfirmations?.[id]);
  return { 'current.pickOrder': order, 'current.banOrder': banOrder,
    'current.lockedPickIds': lockedPickIds,
    'current.draftTurnId': room.meta?.phase === 'ban' ? banOrder.find(id => !room.current.records.draft.banConfirmations?.[id]) ?? null : null,
    'current.animalRefreshOpensAt': room.meta?.gameNumber === 1 && room.current.records.draft.drawStartedAt
      && !Number.isNaN(Date.parse(room.current.records.draft.drawStartedAt))
      ? new Date(Date.parse(room.current.records.draft.drawStartedAt) + 7200).toISOString() : null };
}
function refreshRestrictions(room, derivation, notices) {
  const sources = declarationUses(room).filter(use => declarationReview(room, use)?.status !== 'rejected' && !use.withdrawal.active)
    .map(use => ({ useId: use.id, animalKey: use.animalKey, status: declarationReview(room, use)?.status }));
  for (const review of room.current.records.decisions.declarationReviews) if (review.abilityRef && review.status !== 'rejected')
    sources.push({ useId: review.id, animalKey: review.abilityRef.animalKey, status: review.status });
  return sources.map(source => {
    const links = derivation.links.links.filter(link => link.use.id === source.useId);
    const aliases = derivation.activations.filter(activation => !activation.use
      && activation.source?.anchorUseId === source.useId);
    const provenance = links.length === 1 ? links[0].identity : links.length === 0 && aliases.length === 1 ? aliases[0].source : null;
    const instance = provenance && derivation.instances.find(row => row.instanceId === provenance.instanceId);
    const effects = derivation.effects.filter(row => (row.source.useId ?? row.source.anchorUseId) === source.useId);
    const notice = notices.find(row => row.requestId === source.useId);
    const targetIds = [...new Set([...(notice?.targetIds ?? []), ...effects.map(row => row.recipient).filter(Boolean)])];
    const originalTargetIds = [...new Set([...(notice?.originalTargetIds ?? []), notice?.originalTargetId,
      ...effects.map(row => row.originalRecipient)].filter(Boolean))];
    return { useId: source.useId, animalKey: instance ? instance.animalKey : source.animalKey,
      targetIds, originalTargetIds, unknown: source.status !== 'approved' || !provenance
        || derivation.needs.some(row => row.query.key?.requestId === source.useId) };
  });
}
function postgameChecks(room, derivation) {
  const rows = derivation.obligations.filter(row => row.kind === 'postgameCheck' && row.slot === 'combat');
  return rows.map(work => {
    const instance = derivation.instances.find(row => row.instanceId === work.instanceId);
    const useId = work.useId ?? work.instanceId;
    const detail = derivation.preparationInputs.checks.find(row => row.instanceId === work.instanceId && row.slot === 'combat') ?? {};
    // The range and trigger are the obligation's own projected scope, the one its review must match
    // (a pufferfish blast's projected terminal and deaths end it; user decision 2026-11-10).
    const terminal = derivation.facts.get('game.terminal', { kind: 'rules' });
    const { targetId } = loadAnimal(instance.animalKey).records?.reviewInputs?.(room, null,
      { source: { subjectId: instance.subject }, content: work.content }) ?? {};
    const target = targetId == null ? null : derivation.facts.get('eliminationRound', { playerId: targetId });
    const scope = reviewScope(work.content), observed = work.content.review?.triggerEvents ?? [];
    return /** @satisfies {import('./records/rule-projection-types.js').PostgameCheck} */ ({ useId, instanceId: instance.instanceId, ownerId: instance.owner, subjectId: instance.subject,
      animalKey: instance.animalKey, actorType: instance.origin === 'symbiosis' ? 'god' : 'player', scope: coverageScope(room),
      fromRound: scope.fromRound, throughRound: scope.throughRound,
      fingerprint: coverageFingerprint(room, postgameReviewDependencies(useId)), hasTrigger: !scope.noTrigger,
      hasPendingCombat: detail.hasPendingCombat === true,
      observedState: work.content.observations?.some(row => row.state === 'conflict') ? 'conflict'
        : work.content.observations?.some(row => row.state !== 'known') ? 'unknown' : 'known',
      terminalState: terminal.state, targetState: target?.state ?? null, triggerEvents: observed,
      refs: [...terminal.refs, ...(target?.refs ?? [])], obligationKey: work.key, digest: work.digest,
      generation: derivation.obligationState[work.key]?.generation ?? 1 });
  });
}
export function projectRoom(room, derivation) {
  const rankings = Array(room.roster.players.length).fill(null);
  for (const row of derivation.placements) if (row.outcome.state === 'known') rankings[row.outcome.value - 1] = row.playerId;
  // The adapter's binding came from this derivation's record-only input; it is
  // never taken from the room's previous public God projection.
  const binding = derivation.game.binding;
  const godRoom = { ...room, current: { ...room.current, god: {
    boundPlayerId: binding?.boundPlayerId ?? null } } };
  const written = settlementWriteback(godRoom, derivation);
  const prepared = { ...derivation, obligationState: derivation.obligationState };
  const incompleteLobby = room.meta?.phase === 'lobby' && room.roster.players.length < 8;
  const pre = { ...projectPreparation(godRoom, prepared, 'pre', { isJudge: true }),
    ...(incompleteLobby ? { ready: false } : {}) };
  const post = { ...projectPreparation(godRoom, prepared, 'post', { isJudge: true }),
    ...(incompleteLobby ? { ready: false, settlementReady: false } : {}) };
  post.combatChecks = post.combatChecks.map(check => check.skillRequestId == null
    ? { ...check, skillRequestId: derivation.preparationInputs.checks.find(row => row.slot === 'combat'
      && row.playerId === check.playerId && row.participantId === check.participantId)?.instanceId ?? null } : check);
  const transitions = [['draft', 'pregame'], ['pregame', 'playing'], ['playing', 'postgame'],
    ['playing', 'settlement'], ['postgame', 'settlement'], ['settlement', 'committed']];
  const gates = Object.fromEntries(transitions.map(([from, to]) => [`${from}->${to}`, canAdvance(godRoom, prepared, from, to)]));
  const physical = derivation.facts.withProjection({ eliminations: [], placements: [], terminal: null });
  const physicalReadings = kind => room.roster.players.map(({ id: playerId }) =>
    ({ playerId, outcome: plainOutcome(physical.get(kind, { playerId })) }));
  const projectedNotices = projectSkillNotices(room, derivation, { isJudge: true, includeClosed: true });
  const executionStates = projectExecutionStates(room, derivation, { notices: projectedNotices });
  const notices = projectedNotices.filter(notice => !notice.windowClosed);
  const totals = cumulativeTotals(room), roomStates = projectRoomStates(room, derivation);
  const earlyEnd = manualEarlyGameEndCandidate(room), ingestStates = projectIngestStates(room, derivation);
  return { ...draftProjection(room, totals), totals,
    'current.timingRequiredPlayerIds': roomStates.timingRequiredPlayerIds,
    'current.timingMissingPlayerIds': roomStates.timingMissingPlayerIds,
    'current.shareBindings': roomStates.shareBindings, 'current.shareBindingsState': roomStates.shareBindingsState,
    'current.skillTargetImmunity': roomStates.skillTargetImmunity,
    'current.skillTargetImmunityState': roomStates.skillTargetImmunityState,
    'current.skillTargetImmunityOutcomes': roomStates.skillTargetImmunityOutcomes,
    'current.god.bindingNotRequired': roomStates.god.bindingNotRequired,
    'current.combatCoverageRequirements': projectCombatCoverageCandidates(room, derivation)
      .map(candidate => ({ ...candidate, confirmed: currentCoverageConfirmation(room, candidate) })),
    'current.earlyGameEndConfirmation': earlyEnd ? { ...earlyEnd, confirmed: manualEarlyEnd(room).state === 'known' } : null,
    winnerIds: room.meta?.phase === 'finished' ? standingWinners({ ...room, totals }) : [],
    'current.obligations': derivation.obligationState,
    'current.notices': notices,
    'current.postgameSkipped': room.meta?.phase === 'settlement' && room.current.records.decisions.phaseTransitions?.at(-1)?.to === 'settlement'
      && room.current.records.decisions.phaseTransitions.at(-1).from === 'playing',
    'current.preparation': pre, 'current.postgamePreparation': post,
    'current.rankings': rankings, 'current.skillResults': written.skillResults,
    'current.skillTrace': written.skillTrace, 'current.godResult': written.godResult,
    'current.god.boundPlayerId': binding?.boundPlayerId ?? null,
    'current.god.effectStartRound': derivation.instances.find(row => row.origin === 'symbiosis')?.grantWindow.from
      ?? symbiosisWindow(room).from,
    'current.ruleProjection': /** @satisfies {import('./records/rule-projection-types.js').RuleProjection} */ ({ terminal: plainOutcome(derivation.terminal), gates, executionStates, ...ingestStates,
      settlementState: derivation.settlement.state,
      suppression: derivation.suppression ?? { scope: null, windows: [], interruptions: [], needs: [] },
      lifecycle: { placements: derivation.placements, terminal: derivation.terminal, needs: derivation.needs,
        diagnostics: derivation.diagnostics,
        ...(derivation.physicalConflicts?.length ? { physicalConflicts: derivation.physicalConflicts } : {}),
        preparationInputs: { bindingNotRequired: derivation.preparationInputs.bindingNotRequired,
          requiredTimings: derivation.preparationInputs.requiredTimings,
          selections: derivation.preparationInputs.selections ?? [] },
        settlement: { state: derivation.settlement.state, results: derivation.settlement.results } },
      settlementArchive: { results: written.skillResults, godResult: written.godResult, skillTrace: written.skillTrace },
      postgameChecks: postgameChecks(room, derivation),
      executionPenalties: derivation.penalties,
      needs: derivation.needs.map(row => ({ kind: row.query.kind, state: row.state, reason: row.reason })),
      diagnostics: derivation.diagnostics.map(row => ({ code: row.code })),
      god: { boundPlayerId: binding?.boundPlayerId ?? null, boundAtGameRound: binding?.boundAtGameRound ?? null,
        bindingSource: binding?.bindingSource ?? null, alivePlayerIds: binding?.alivePlayerIds ?? null,
        rankingsAtBinding: binding?.rankingsAtBinding ?? null, pendingEvidence: roomStates.god.pendingEvidence },
      physicalEliminations: physicalReadings('eliminationRound'), physicalPlacements: physicalReadings('placement.final'),
      refreshRestrictions: refreshRestrictions(room, derivation, notices),
      obligations: derivation.obligationState }) };
}
