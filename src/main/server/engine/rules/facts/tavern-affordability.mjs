/**
 * 取证约束：
 * 升本资源取招募开始冻结帧；饰品选择完成后的同源连续帧替换该边界。真实私有实体由服务端分类并绑定事件/计数证明，裸计数不
 * 证明资源；原始手牌不进入事实值。未闭合选择、旧回合补报和选项矛盾不能生成豁免；满本须明确上限观察，资源盈余归为零缺口。
 * 可靠无法升本沿用现行豁免语义，不生成裁判回执。
 */
import { sourcesOf } from '#server/engine/rules/shared/source-inputs.mjs';
import { factInput, factPlayerId, factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { selected } from '#server/engine/rules/facts/support/common.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { human, executionScopeMatches } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations, intervalInterrupted, observationRef } from '#server/ingest/storage/continuity.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';

const resourceCounts = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
const capacityIssues = new Set(['coverage_gap', 'round_start_unobserved', 'player_definition_incomplete', 'spectator_perspective',
  'maximum_tavern_tier_conflicting', 'round_resource_reset_pending', 'round_temporary_resource_reset_pending', 'estimate_out_of_range']);
const sameTurn = (a, b) => a.playerId === b.playerId && a.gameRound === b.gameRound;
const reachedMaximumTier = row => integer(row.tavernTier, 1, 7) && integer(row.maximumTavernTier, 1, 7)
  && row.tavernTier >= row.maximumTavernTier;

function measureCapacity(row, maximum, countLimit = 1000) {
  if (maximum) return { canUpgrade: false, shortfall: null };
  if (!integer(row.upgradeCost, 0, 1000) || !integer(row.availableCoins, 0, 1000)
    || resourceCounts.some(name => !integer(row[name], 0, countLimit))) return null;
  const shortfall = row.upgradeCost - row.availableCoins - row.boardMinionCount - row.handMinionCount
    - row.coinSpellCount - row.bloodCoinSpellCount - 2 * row.corruptedCoinSpellCount;
  return { canUpgrade: shortfall <= 0, shortfall };
}

function factValue(capacity, acceptException) {
  const { canUpgrade = false, shortfall = null } = capacity ?? {};
  return { canUpgrade, exceptionAccepted: !canUpgrade && acceptException, shortfall: shortfall === null ? null : Math.max(0, shortfall) };
}

function recordedCapacity(row, maximum, decision, fallback = false) {
  const capacity = measureCapacity(row, maximum);
  return capacity || decision === true ? factValue(capacity, decision ?? fallback) : null;
}

/**
 * @type {(assessment: Record<string, unknown>, acceptedCannotUpgrade?: unknown) =>
 *   { canUpgrade: boolean, exceptionAccepted: boolean, shortfall: number | null } | null}
 */
export const manualUpgradeAffordability = (assessment, acceptedCannotUpgrade) => {
  const maximum = assessment.atMaximumTier === true && reachedMaximumTier(assessment);
  return recordedCapacity(assessment, maximum, maximum || acceptedCannotUpgrade === true);
};

const capacityBoundary = (record, gameRound) => record.phase === 'recruit' && record.value.playerId === record.playerId
  && (record.value.round == null || record.value.round === gameRound) && record.sourceContext.intervalId != null
  && !(record.missing ?? []).some(issue => /^(round|trigger)([.:])/.test(issue));

function capacityValue(record, gameRound) {
  const v = record.value;
  if (!capacityBoundary(record, gameRound) || !Array.isArray(v.evidence) || !v.evidence.length
    || v.evidence.some(issue => capacityIssues.has(issue))) return null;
  const missing = fields => (record.missing ?? []).some(issue => fields.some(field => issue.startsWith(`${field}:`)));
  const maximum = v.quality === 'observed_maximum_tier' && v.evidence.includes('maximum_tavern_tier_observed') && reachedMaximumTier(v);
  const capacity = measureCapacity(v, maximum, 100);
  if (maximum) return v.canUpgrade === false && !missing(['round', 'trigger', 'quality', 'evidence', 'canUpgrade',
    'tavernTier', 'maximumTavernTier']) ? factValue(capacity, true) : null;
  const proof = v.resourceProof;
  if (v.quality !== 'observed_complete' || !capacity || v.shortfall !== capacity.shortfall || v.canUpgrade !== capacity.canUpgrade
    || v.boardComplete !== true || v.handComplete !== true
    || missing(['round', 'trigger', 'quality', 'evidence', 'canUpgrade', 'upgradeCost', 'availableCoins',
      ...resourceCounts, 'shortfall', 'boardComplete', 'handComplete', 'resourceProof'])) return null;
  if (proof?.version !== 1 || proof.validated !== true || proof.complete !== true || proof.playerId !== record.playerId
    || !Array.isArray(proof.missing) || proof.missing.length || !/^[a-f0-9]{64}$/.test(proof.inputDigest ?? '')
    || proof.inputProof?.eventId !== record.proof.eventId || resourceCounts.some(name => proof.counts?.[name] !== v[name])) return null;
  return factValue(capacity, true);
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
  const candidates = provenObservations(room, snapshot, 'affordability', (record, gameRound) => {
    const trigger = record.value.trigger;
    if (!['round_start', 'trinket_selection_completed'].includes(trigger) || !capacityBoundary(record, gameRound)) return null;
    const value = capacityValue(record, gameRound);
    return { key: { playerId: record.playerId, gameRound }, trigger, state: value ? 'known' : 'unknown', value,
      intervalId: record.sourceContext.intervalId ?? null, reason: 'capacity_boundary_unproven' };
  });
  const choices = provenObservations(room, snapshot, 'selections', (record, gameRound) => {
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
    const interrupted = intervalInterrupted(snapshot, source, start, candidate.seq, candidate.intervalId,
      ['affordability', 'selections']);
    return [{ ...candidate, state: conflicting ? 'conflict'
      : candidate.state === 'known' && complete && !interrupted ? 'known' : 'unknown',
      value: !conflicting && complete && !interrupted ? candidate.value : null,
      refs: [...candidate.refs, ...own.flatMap(row => row.refs), ...earlier.map(record => ({
        source: 'automatic', authority: 'automatic', identity: observationRef(source, record),
        evidenceRefs: [{ ...observationRef(source, record), snapshotDigest: snapshot.digest }],
      }))],
      ...(conflicting ? { reason: 'capacity_trinket_choice_disagrees' } : {}) }];
  });
}

const affordabilityRows = room => sourcesOf(room, 'upgrade-assessment').map(source => ({ source, claim: null, review: null }));
const affordabilityKeys = room => [...new Map(affordabilityRows(room)
  .filter(row => factPlayerId(row) != null && integer(factGameRound(row)))
  .map(row => [JSON.stringify([factPlayerId(row), factGameRound(row)]),
    { playerId: factPlayerId(row), gameRound: factGameRound(row) }])).values()];
function tavernAffordability(room, key) {
  const rows = affordabilityRows(room).filter(row => factPlayerId(row) != null && integer(factGameRound(row))
    && selected(row, key) && executionScopeMatches(room, row));
  const valueOf = record => {
    const row = factInput(record);
    if (row.suspended || row.invalidatedAt) return null;
    const manual = human(record), decision = manual && typeof row.acceptedCannotUpgrade === 'boolean'
      && (row.reviewedEvidenceDigest == null || row.reviewedEvidenceDigest === row.evidenceDigest)
      ? row.acceptedCannotUpgrade : null;
    // A judge's independent exception is an input, not an automatic default.
    // Unreviewed companion summaries still need their immutable raw commitment.
    const commitment = /^[a-f0-9]{64}$/.test(row.evidenceDigest ?? '')
      || Array.isArray(row.evidenceFactIds) && row.evidenceFactIds.length > 0;
    if (!manual && (!commitment || !['round_start', 'trinket_selection_completed'].includes(row.trigger)
      || !['observed_complete', 'observed_maximum_tier'].includes(row.quality))) return null;
    const capacity = recordedCapacity(row, row.atMaximumTier === true || reachedMaximumTier(row), decision, !manual);
    return capacity && { playerId: factPlayerId(record), gameRound: factGameRound(record), ...capacity };
  };
  return mergeRows(rows, valueOf, 'formalUpgradeAssessments',
    { refs: row => sourceRefs(room, row, 'formalUpgradeAssessments') });
}

/** Source: rule-engine architecture §15.2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticCapacity },
  manual: manualInput({ title: '招募资源与升本能力', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { canUpgrade: field('boolean', '是否具备升本资源'), exceptionAccepted: field('boolean', '裁判是否确认不能升本'),
      shortfall: field('integer', '资源缺口', { min: 0, max: 1_000_000, nullable: true }) },
    check: (_room, _key, value) => !value.canUpgrade || !value.exceptionAccepted }),
  "kind":"tavern.affordability","scope":"turnPlayer","shape":{"canUpgrade":"boolean","exceptionAccepted":"boolean","shortfall":"integer|null"},"boundary":"recruitStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"upgrade-affordability","authority":"judge"},"ingest":{"sections":["affordability","selections"]}},"merge":"humanOverAuto",
  read: tavernAffordability, keys: affordabilityKeys, sourceModule: import.meta.url,
});
