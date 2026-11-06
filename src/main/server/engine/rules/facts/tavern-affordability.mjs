import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { ingestObservations, ingestWindowInterrupted } from '#server/engine/rules/adapters/ingest-observations.mjs';
import { openingRef } from '#server/ingest/rules/ingest-opening-proof.mjs';

const resourceCounts = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
const capacityIssues = new Set(['coverage_gap', 'round_start_unobserved', 'player_definition_incomplete', 'spectator_perspective',
  'maximum_tavern_tier_conflicting', 'round_resource_reset_pending', 'round_temporary_resource_reset_pending', 'estimate_out_of_range']);
const sameTurn = (a, b) => a.playerId === b.playerId && a.gameRound === b.gameRound;

const capacityBoundary = (record, gameRound) => record.phase === 'recruit' && record.value.playerId === record.playerId
  && (record.value.round == null || record.value.round === gameRound) && record.sourceContext.intervalId != null
  && !(record.missing ?? []).some(issue => /^(round|trigger)([.:])/.test(issue));

function capacityValue(record, gameRound) {
  const v = record.value;
  if (!capacityBoundary(record, gameRound) || !Array.isArray(v.evidence) || !v.evidence.length
    || v.evidence.some(issue => capacityIssues.has(issue))) return null;
  const missing = fields => (record.missing ?? []).some(issue => fields.some(field => issue.startsWith(`${field}:`)));
  const maximum = v.quality === 'observed_maximum_tier' && v.evidence.includes('maximum_tavern_tier_observed')
    && integer(v.tavernTier, 1, 7) && integer(v.maximumTavernTier, 1, 7) && v.tavernTier >= v.maximumTavernTier;
  if (maximum) return v.canUpgrade === false && !missing(['round', 'trigger', 'quality', 'evidence', 'canUpgrade',
    'tavernTier', 'maximumTavernTier']) ? { canUpgrade: false, exceptionAccepted: true, shortfall: null } : null;
  const proof = v.resourceProof;
  if (v.quality !== 'observed_complete' || typeof v.canUpgrade !== 'boolean' || !integer(v.upgradeCost, 0, 1000)
    || !integer(v.availableCoins, 0, 1000) || resourceCounts.some(name => !integer(v[name], 0, 100))
    || v.boardComplete !== true || v.handComplete !== true || !Number.isSafeInteger(v.shortfall)
    || missing(['round', 'trigger', 'quality', 'evidence', 'canUpgrade', 'upgradeCost', 'availableCoins',
      ...resourceCounts, 'shortfall', 'boardComplete', 'handComplete', 'resourceProof'])) return null;
  if (proof?.version !== 1 || proof.validated !== true || proof.complete !== true || proof.playerId !== record.playerId
    || !Array.isArray(proof.missing) || proof.missing.length || !/^[a-f0-9]{64}$/.test(proof.inputDigest ?? '')
    || proof.inputProof?.eventId !== record.proof.eventId || resourceCounts.some(name => proof.counts?.[name] !== v[name])) return null;
  const shortfall = v.upgradeCost - v.availableCoins - v.boardMinionCount - v.handMinionCount
    - v.coinSpellCount - v.bloodCoinSpellCount - 2 * v.corruptedCoinSpellCount;
  if (v.shortfall !== shortfall || v.canUpgrade !== (shortfall <= 0)) return null;
  return { canUpgrade: v.canUpgrade, exceptionAccepted: !v.canUpgrade, shortfall: Math.max(0, shortfall) };
}

function selectedTrinketIds(row) {
  const v = row.record.value, ids = Array.isArray(v.selected) ? v.selected : v.selected == null ? [] : [v.selected];
  if (row.state !== 'known' || !ids.length) return null;
  const selected = ids.map(id => id && typeof id === 'object' ? id.entityId : id);
  if (selected.some(id => typeof id !== 'string' && !Number.isSafeInteger(id))) return null;
  return JSON.stringify(selected.map(id => `${typeof id}:${id}`).sort());
}

const pickedTrinketIds = row => row.record.value.kind === 'selection_picked' && row.record.value.quality === 'server_confirmed'
  ? selectedTrinketIds(row) : null;

function automaticCapacity(room, snapshot) {
  const candidates = ingestObservations(room, snapshot, 'affordability', (record, gameRound) => {
    const trigger = record.value.trigger;
    if (!['round_start', 'trinket_selection_completed'].includes(trigger) || !capacityBoundary(record, gameRound)) return null;
    const value = capacityValue(record, gameRound);
    return { key: { playerId: record.playerId, gameRound }, trigger, state: value ? 'known' : 'unknown', value,
      intervalId: record.sourceContext.intervalId ?? null, reason: 'capacity_boundary_unproven' };
  });
  const choices = ingestObservations(room, snapshot, 'selections', (record, gameRound) => {
    if (record.value.category !== 'trinket' || record.phase !== 'recruit' || record.sourceContext.intervalId == null
      || record.value.round != null && record.value.round !== gameRound || record.missing?.includes('round:invalid')) return null;
    const valid = record.value.choiceId != null && record.value.complete !== false
      && !(record.missing ?? []).some(issue => /^(round|choiceId|kind|quality|selected)([.:])/.test(issue));
    return { key: { playerId: record.playerId, gameRound }, state: valid ? 'known' : 'unknown', value: null, record,
      intervalId: record.sourceContext.intervalId ?? null };
  });
  return candidates.flatMap(candidate => {
    const related = choices.filter(row => sameTurn(row.key, candidate.key));
    const afterTrinket = related.length > 0 || candidates.some(row => sameTurn(row.key, candidate.key)
      && row.trigger === 'trinket_selection_completed');
    if (afterTrinket !== (candidate.trigger === 'trinket_selection_completed')) return [];
    const source = snapshot.sources.find(row => row.sourceId === candidate.sourceId);
    const own = related.filter(row => row.sourceId === candidate.sourceId);
    const coverage = source.rounds.find(row => row.round === candidate.key.gameRound)?.sectionCoverage.selections;
    const rejected = !coverage || coverage.observed === null || coverage.observed !== coverage.accepted
      || snapshot.missing.some(item => item.sourceId === candidate.sourceId && item.round === candidate.key.gameRound
        && item.section === 'selections' && item.reason !== 'section_missing');
    const groups = new Map();
    for (const row of own) {
      const id = row.record.value.choiceId;
      const rows = groups.get(id) ?? []; rows.push(row); groups.set(id, rows);
    }
    // Choice IDs persist for metadata enrichment. Retain older packets even
    // when their quality is bad, so filtering cannot move a choice to this turn.
    const earlier = source.rounds.filter(round => round.round !== candidate.key.gameRound)
      .flatMap(round => round.sections.selections).filter(record => record.playerId === candidate.key.playerId
        && record.sourceContext.intervalId === candidate.intervalId && groups.has(record.value.choiceId)
        && record.seq < Math.min(...groups.get(record.value.choiceId).map(row => row.seq)));
    const conflicting = [...groups.values()].some(rows => new Set(rows.map(selectedTrinketIds).filter(Boolean)).size > 1);
    const complete = !rejected && !earlier.length && (!afterTrinket || groups.size > 0 && [...groups.values()].every(rows => {
      const picks = rows.filter(row => row.seq < candidate.seq && pickedTrinketIds(row) !== null);
      return rows.every(row => row.state === 'known' && row.intervalId === candidate.intervalId) && picks.length > 0
        && rows.every(row => row.record.value.kind === 'selection_picked' || row.record.value.selected?.length > 0
          || picks.some(pick => pick.seq > row.seq));
    }));
    const start = Math.min(candidate.seq, ...own.map(row => row.seq));
    const interrupted = ingestWindowInterrupted(snapshot, source, start, candidate.seq, candidate.intervalId,
      ['affordability', 'selections']);
    return [{ ...candidate, state: conflicting ? 'conflict'
      : candidate.state === 'known' && complete && !interrupted ? 'known' : 'unknown',
      value: !conflicting && complete && !interrupted ? candidate.value : null,
      refs: [...candidate.refs, ...own.flatMap(row => row.refs), ...earlier.map(record => ({
        source: 'ingest_auto', authority: 'ingest_auto', identity: openingRef(source, record),
        evidenceRefs: [{ ...openingRef(source, record), snapshotDigest: snapshot.digest }],
      }))],
      ...(conflicting ? { reason: 'capacity_trinket_choice_disagrees' } : {}) }];
  });
}

const affordabilityKeys = recordKeys('formalUpgradeAssessments');

function tavernAffordability(room, key) {
  const exceptions = (room.current?.skills ?? []).filter(request => request.status === 'approved'
    && !request.withdrawn && !request.withdrawnAt && !request.withdrawnWithRequestId).flatMap(request => {
    const revision = request.evidenceRevision ?? 0;
    return (request.judgeUpdates ?? []).filter(update => update.kind === 'rabbit_unable_to_upgrade'
      && request.collaboration?.verifiedCannotUpgradePlayerIds?.includes(update.playerId)
      && (update.evidenceRevision ?? 0) === revision
      && (request.replies ?? []).some(reply => (reply.evidenceRevision ?? 0) === revision && reply.attachments?.length
        && (reply.playerId === update.playerId || reply.evidenceForIds?.includes(update.playerId))))
      .map(update => ({ requestId: request.id, playerId: update.playerId,
        gameRound: update.gameRound ?? request.payload?.effectiveRound,
        source: 'judge', status: 'approved', canUpgrade: false, exceptionAccepted: true, confirmedException: true }));
  });
  const rows = [...(room.current?.formalUpgradeAssessments ?? []), ...exceptions].filter(row => selected(row, key));
  const manual = rows.filter(human), candidates = manual.length ? manual : rows;
  const valueOf = row => {
    if (row.confirmedException) return { playerId: row.playerId, gameRound: row.gameRound,
      canUpgrade: false, exceptionAccepted: true, shortfall: null };
    if (typeof row.canUpgrade !== 'boolean' || row.suspended || row.invalidatedAt) return null;
    const maximum = row.atMaximumTier === true || integer(row.maximumTavernTier, 1, 7) && row.tavernTier >= row.maximumTavernTier;
    const counts = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
    if (!maximum && (!integer(row.upgradeCost, 0, 1000) || !integer(row.availableCoins, 0, 1000)
      || counts.some(field => !integer(row[field], 0, 1000)))) return null;
    return { ...Object.fromEntries(['playerId', 'gameRound', 'canUpgrade', 'trigger', 'upgradeCost', 'availableCoins', ...counts,
      'shortfall', 'tavernTier', 'maximumTavernTier', 'atMaximumTier', 'acceptedCannotUpgrade'].map(field => [field, row[field] ?? null])),
    exceptionAccepted: row.canUpgrade === false && row.acceptedCannotUpgrade !== false };
  };
  const assessments = candidates.filter(row => !row.confirmedException);
  const detail = mergeRows(assessments, valueOf, 'formalUpgradeAssessments');
  if (!candidates.some(row => row.confirmedException) || detail.state === 'conflict') return detail;
  // A screenshot establishes the same exception, without repeating the budget
  // fields. Compare the ruling, retaining the complete assessment when present.
  const result = mergeRows(candidates, row => {
    const value = valueOf(row);
    return value && { playerId: value.playerId, gameRound: value.gameRound,
      canUpgrade: value.canUpgrade, exceptionAccepted: value.exceptionAccepted };
  }, 'formalUpgradeAssessments');
  return result.state === 'known' ? { ...result, value: detail.state === 'known'
    ? detail.value : { ...result.value, shortfall: null } } : result;
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticCapacity },
  manual: manualInput({ title: '招募资源与升本能力', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { canUpgrade: field('boolean', '是否具备升本资源'), exceptionAccepted: field('boolean', '裁判是否确认不能升本'),
      shortfall: field('integer', '资源缺口', { min: 0, max: 1_000_000, nullable: true }) },
    check: (_room, _key, value) => !value.canUpgrade || !value.exceptionAccepted }),
  ...{"kind":"tavern.affordability","scope":"turnPlayer","shape":{"canUpgrade":"boolean","exceptionAccepted":"boolean","shortfall":"integer|null"},"boundary":"recruitStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"upgrade-affordability","authority":"judge"},"ingest":{"claimKinds":["player.tavern_tier"],"sections":["affordability","selections"]}},"merge":"humanOverAuto"},
  read: tavernAffordability, keys: affordabilityKeys, sourceModule: import.meta.url,
});
