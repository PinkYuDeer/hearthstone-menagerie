import { executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import { observedFact, factInput } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys, integer, roomScope, sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { ingestObservations, isCombatStartObservation } from '#server/engine/rules/adapters/ingest-observations.mjs';
import { openingInterrupted } from '#server/ingest/rules/ingest-opening-proof.mjs';

const upgradeKeys = recordKeys('formalExecutionEvidence', row =>
  ['upgrade_tavern', 'do_not_upgrade_tavern'].includes(row.requirement));

function tavernUpgrade(room, key) {
  const rows = (executionEvidenceRows(room)).filter(row => selected(observedFact(row), key) && integer(row.gameRound)
    && row.playerId != null && ['upgrade_tavern', 'do_not_upgrade_tavern'].includes(row.requirement)
    && (row.scope == null || sameScope(row.scope, roomScope(room))))
    .map(({ verdict, ...row }) => observedFact({ ...row, status: row.withdrawn || verdict === 'withdrawn' ? 'withdrawn' : row.status }));
  return mergeRows(rows, record => {
    const row = factInput(record);
    const d = row.details;
    const comparison = validTier(d?.fromTier) && validTier(d?.toTier) && d.windowClosed === true;
    const explicit = d?.explicitEvent === true && d.upgraded === true;
    if (!comparison && !explicit) return null;
    const upgraded = explicit || d.toTier > d.fromTier;
    return { playerId: row.playerId, gameRound: row.gameRound, upgraded,
      fromTier: comparison ? d.fromTier : null, toTier: comparison ? d.toTier : null,
      explicitEvent: explicit, closed: d.windowClosed === true, cannotUpgrade: d.cannotUpgrade === true };
  }, 'formalExecutionEvidence', { refs: row => sourceRefs(room, row, 'formalExecutionEvidence') });
}

const validTier = value => Number.isSafeInteger(value) && value >= 1 && value <= 7;
const sameTurn = (left, right) => left.playerId === right.playerId && left.gameRound === right.gameRound;

function explicitUpgrade(record, gameRound) {
  const v = record.value;
  if (v?.action !== 'upgrade_tavern') return null;
  const tierChange = v.kind === 'tavern_upgraded'
    && ['hero_player_tech_level_change', 'hero_tavern_tier_change'].includes(v.evidence);
  const activityChange = v.kind === 'player_activity'
    && ['persistent_player_tech_level_increase', 'persistent_tavern_tier_increase'].includes(v.evidence);
  if (!tierChange && !activityChange) return null;
  const from = tierChange ? v.fromTier : v.fromValue, to = tierChange ? v.toTier : v.toValue;
  const key = { playerId: record.playerId, gameRound };
  if (!['recruit', 'combat'].includes(record.phase) || v.round != null && v.round !== gameRound
    || record.missing?.length || !validTier(from) || !validTier(to) || to <= from)
    return { key, state: 'unknown', value: null, reason: 'upgrade_event_incomplete' };
  // Several upgrades, including duplicate Core event shapes, prove one boolean.
  // Their intermediate tiers remain in the sealed event, not conflicting facts.
  return { key, state: 'known', value: { upgraded: true, fromTier: null, toTier: null, explicitEvent: true } };
}

function combatTier(record, gameRound) {
  if (!isCombatStartObservation(record)) return null;
  const v = record.value, key = { playerId: record.playerId, gameRound };
  const own = v.players?.filter(player => player.playerId === record.playerId) ?? [];
  const tavernTier = own.length === 1 ? own[0].tavernTier : null;
  const valid = v.localPlayerId === record.playerId && (v.round == null || v.round === gameRound)
    && validTier(tavernTier) && record.sourceContext?.intervalId != null;
  return { key, state: valid ? 'known' : 'unknown', value: valid ? tavernTier : null,
    intervalId: record.sourceContext?.intervalId ?? null, reason: 'combat_start_tier_incomplete' };
}

function automaticUpgrades(room, snapshot) {
  const explicit = ingestObservations(room, snapshot, 'activities', explicitUpgrade);
  const levels = ingestObservations(room, snapshot, 'combatOpenings', combatTier);
  const comparisons = [];
  for (const current of levels) {
    if (explicit.some(row => row.state === 'known' && sameTurn(row.key, current.key))) continue;
    const previous = levels.filter(row => row.sourceId === current.sourceId && row.key.playerId === current.key.playerId
      && row.key.gameRound === current.key.gameRound - 1 && row.intervalId === current.intervalId && row.seq < current.seq);
    const source = snapshot.sources.find(row => row.sourceId === current.sourceId);
    if (!previous.length) {
      comparisons.push({ ...current, state: 'unknown', value: null, reason: 'previous_combat_start_missing' });
      continue;
    }
    for (const before of previous) {
      const reliable = current.state === 'known' && before.state === 'known'
        && !openingInterrupted(snapshot, source, before.seq, current.seq, ['combatOpenings']);
      comparisons.push({ ...current, refs: [...before.refs, ...current.refs],
        state: reliable ? 'known' : 'unknown', reason: 'combat_start_comparison_incomplete',
        value: reliable ? { upgraded: current.value > before.value, fromTier: before.value,
          toTier: current.value, explicitEvent: false } : null });
    }
  }
  return [...explicit, ...comparisons];
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticUpgrades },
  manual: manualInput({ title: '战斗开始酒馆升级', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { upgraded: field('boolean', '是否发生升级'), fromTier: field('integer', '上回合等级', { min: 1, max: 7, nullable: true }),
      toTier: field('integer', '当前等级', { min: 1, max: 7, nullable: true }),
      explicitEvent: field('boolean', '是否有明确升级事件') },
    check: (_room, _key, value) => value.explicitEvent && value.upgraded
      || value.fromTier != null && value.toTier != null && value.upgraded === (value.toTier > value.fromTier),
    project: (value, key) => ({ ...key, ...value, closed: true, cannotUpgrade: false }) }),
  "kind":"tavern.upgrade","scope":"turnPlayer","shape":{"upgraded":"boolean","fromTier":"integer|null","toTier":"integer|null"},"boundary":"combatStart","coverage":"activities","visibility":"judge","sources":{"manual":{"formKey":"upgrade","authority":"judge"},"ingest":{"claimKinds":["player.tavern_tier"],"sections":["players","activities","combatOpenings"]}},"merge":"humanOverAuto",
  read: tavernUpgrade, keys: upgradeKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('activities'),
});
