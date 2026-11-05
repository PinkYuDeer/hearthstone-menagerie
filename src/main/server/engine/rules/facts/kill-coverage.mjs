/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { keyObject, known, unknown, conflict, integer, roomScope, sameScope, requestedBounds } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { readCombatCoverage } from '#server/ingest/combat/combat-coverage-state.mjs';
import { readPostgameCoverage } from '#server/engine/postgame-coverage-state.mjs';
import { terminal } from '#server/engine/rules/facts/game-terminal.mjs';
import { legacyElimination as elimination } from '#server/engine/rules/facts/elimination-round.mjs';

export function killCoverage(room, key = {}, context = {}) {
  const humanCoverage = readCombatCoverage(room, keyObject(key));
  if (humanCoverage) return humanCoverage;
  const { requestId, metric = 'kills' } = keyObject(key), ledger = room.current?.ingestCombatLedger;
  const unified = Object.values(room.current?.combatCoverageLedger?.current ?? {})
    .some(saved => saved.requestId === requestId && saved.metric === metric);
  const postgameCoverage = !unified && readPostgameCoverage(room, keyObject(key), {
    terminal: () => context.get ? context.get('game.terminal', { kind: 'rules' }) : terminal(room),
    elimination: playerId => context.get ? context.get('eliminationRound', { playerId }) : elimination(room, { playerId }) });
  if (postgameCoverage) return postgameCoverage;
  if (!sameScope(ledger?.scope, roomScope(room))) return unknown('combat_coverage_scope');
  const rows = (ledger.evaluations ?? []).filter(row => row.requestId === requestId && row.metric === metric);
  if (rows.length > 1) return conflict('combat_coverage_duplicate');
  const row = rows[0], verdict = row?.verdict;
  if (!verdict) return unknown('combat_coverage_missing');
  const scope = ledger.manualScopes?.[`${requestId}:${metric}`];
  // A valid check already returned its bounded authority above. A persisted
  // evaluation cannot broaden that range or revive a rejected/stale source.
  const checkRefs = new Set((room.current?.postgameCombatChecks ?? []).filter(check => check.skillRequestId === requestId)
    .map(check => `human-combat:${check.id}`));
  const checkBacked = scope?.recordType === 'postgame_check'
    || verdict.evidence?.refs?.some(ref => checkRefs.has(ref))
    || ['kills', 'ren'].includes(metric) && verdict.reason === 'combat_human_scope_confirmed';
  if (row.authority === 'human' && checkBacked) return unknown('postgame_coverage_stale', 'human');
  if (verdict.state === 'conflict') return conflict('combat_coverage_conflict');
  if (verdict.window?.closed !== true || verdict.evidence?.complete !== true
    || !['satisfied', 'no_trigger', 'not_applicable'].includes(verdict.state)) return unknown('combat_coverage_open');
  // Human confirmations bind to a fingerprint; domain writes invalidate them before this reader runs.
  if (row.invalidatedAt || row.status === 'suspended' || row.manualScope?.invalidatedAt) return unknown('combat_coverage_stale');
  return known({ ...verdict.window, complete: true, noTrigger: verdict.state === 'no_trigger',
    notApplicable: verdict.state === 'not_applicable', refs: verdict.evidence.refs ?? [] }, row.authority ?? 'ingestCombatLedger');
}
export const coverageKeys = room => [...(room.current?.ingestCombatLedger?.evaluations ?? []),
  ...(room.current?.postgameCombatChecks ?? []).flatMap(row => ['kills', 'ren'].map(metric => ({ requestId: row.skillRequestId, metric }))),
  ...Object.values(room.current?.combatCoverageLedger?.current ?? {})]
  .map(({ requestId, metric }) => ({ requestId, metric }));
export function coverageFor(room, window = {}, key = {}, context = {}) {
  const result = killCoverage(room, { ...key, requestId: key.requestId ?? context.requestId }, context);
  if (result.state !== 'known') return result;
  const { fromRound, throughRound } = result.value;
  const bounds = requestedBounds(window);
  if (!integer(fromRound) || !integer(throughRound) || throughRound < fromRound
    || bounds.from != null && fromRound > bounds.from || bounds.until != null && throughRound < bounds.until)
    return unknown('requested_window_not_covered');
  return result;
}

export function metricCoverage(metric) {
  return (room, window, key, context) => coverageFor(room, window, { ...keyObject(key), metric }, context);
}

export default defineFact({
  manual: manualInput({ title: '基础战斗事实覆盖范围',
    key: { playerId: playerField('选手'), metric: field('enum', '事实类别', {
      options: ['kills', 'damage', 'battles', 'survival', 'courage', 'activities', 'selections'],
      optionLabels: { kills: '击杀', damage: '伤害', battles: '战斗结果', survival: '生还', courage: '生命与伤害',
        activities: '招募行为', selections: '主动选择' } }),
      fromRound: roundField('起始回合'), throughRound: roundField('已核对到回合') },
    value: { closed: field('boolean', '范围是否闭合'), complete: field('boolean', '该范围是否完整'),
      noTrigger: field('boolean', '该范围是否无记录') },
    check: (_room, key) => key.throughRound >= key.fromRound }),
  ...{"kind":"kill.coverage","scope":"game","shape":{"closed":"boolean","complete":"boolean","noTrigger":"boolean"},"boundary":"effectWindow","coverage":"kills","visibility":"judge","sources":{"manual":{"formKey":"combat-complete","authority":"judge"},"ingest":{"claimKinds":["kill.actor","battle.result"],"sections":["battles","eliminations"]}},"merge":"humanOverAuto"},
  read: killCoverage, keys: coverageKeys, sourceModule: import.meta.url, readCoverage: coverageFor,
});
