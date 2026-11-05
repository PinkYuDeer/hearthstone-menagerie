import { known, unknown, conflict, integer, keyObject, canonicalOwner, acceptedFact, roomScope, sameScope,
  active, human, rosterKeys, roundNumber, mergeRows, requestedBounds, effectiveFactEvents } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { legacyEliminationRound, legacyTerminalState, requestAnimal } from '#server/engine/rules/adapters/fact-readers/legacy-timing.mjs';
import { currentIngestGameClock } from '#server/ingest/integration/ingest-game-clock.mjs';
import { acceptedEarlyEnd, manualEarlyEnd } from '#server/engine/rules/adapters/fact-readers/termination.mjs';
import { combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';
import { readCombatCoverage } from '#server/ingest/combat/combat-coverage-state.mjs';
import { readPostgameCoverage } from '#server/engine/postgame-coverage-state.mjs';

export { rosterKeys };
export function placement(room, key) {
  const { playerId } = keyObject(key), owner = canonicalOwner(room, 'placements', playerId);
  if (owner?.authority === 'human' && owner.value === null) return unknown('human_cleared', 'human');
  const rank = (room.current?.rankings ?? []).indexOf(playerId) + 1;
  if (rank) {
    if (room.current.rankings.filter(id => id === playerId).length > 1) return conflict('duplicate_placement', 'rankings');
    return known(rank, owner?.authority ?? 'rankings');
  }
  if (owner?.authority === 'human') return unknown('human_placement_missing', 'human');
  return acceptedFact(room, room.current?.ingestSettlementLedger?.acceptedFacts?.placements?.[playerId], value => integer(value, 1, 8));
}
export function elimination(room, key) {
  const { playerId, compatibility = false } = keyObject(key), owner = canonicalOwner(room, 'eliminations', playerId);
  // Ownership clears the scalar ingest timing, not independent manual combat
  // records. Ranking/undo actions also create null ownership without deleting a kill.
  const cleared = owner?.authority === 'human' && owner.value === null;
  try {
    const confirmed = room.current?.eliminationRounds?.[playerId];
    const automatic = confirmed != null && combatEliminationTiming(room, playerId)?.authority === 'ingest_auto';
    if (!compatibility && (confirmed == null || automatic)) {
      const deaths = effectiveFactEvents(room).filter(row => row.lethal !== false && row.victimId === playerId
        && (!cleared || human(row)));
      // An automatic scalar cannot bypass human-over-auto or turn unresolved
      // independent death evidence into a known time through the legacy reader.
      if (automatic && !deaths.length) return known(roundNumber(confirmed), 'ingest_auto');
      const elephants = deaths.length ? [] : (room.current?.skills ?? []).filter(row => row.status === 'approved' && !row.automatic
        && row.playerId === playerId && (row.kind ?? row.payload?.mode) !== 'copy' && row.payload?.gameRound != null
        && requestAnimal(room, row) === 'elephant');
      if (cleared && !deaths.length && !elephants.length) return unknown('human_cleared', 'human');
      const rows = deaths.length ? deaths : elephants;
      const manual = rows.filter(human), candidates = manual.length ? manual : rows;
      const readRound = row => {
        const value = roundNumber(deaths.length ? row.gameRound : row.payload.gameRound);
        if (!integer(value)) throw new TypeError('invalid_elimination_round');
        return value;
      };
      if (!deaths.length) return mergeRows(candidates, readRound, 'elephant_declarations');
      // D4 resolves different death rounds by their earliest time. mergeRows still
      // checks evidence status and human authority before returning that value.
      return mergeRows(candidates, () => Math.min(...candidates.map(readRound),
        ...(automatic ? [roundNumber(confirmed)] : [])), 'combatEvents');
    }
    const value = legacyEliminationRound(room, playerId);
    return value == null ? unknown('elimination_round_missing') : known(value,
      room.current?.eliminationRounds?.[playerId] != null ? owner?.authority ?? 'eliminationRounds' : 'combat_or_elephant');
  } catch { return conflict('elimination_round_invalid'); }
}
export function terminal(room, key = {}) {
  const { kind = 'rules' } = keyObject(key);
  if (kind === 'clock') {
    const clock = currentIngestGameClock(room);
    return clock ? known(clock, 'game.clock') : unknown('game_clock_missing');
  }
  if (kind === 'manualEarlyEnd') return manualEarlyEnd(room);
  if (kind === 'acceptedEarlyEnd') return acceptedEarlyEnd(room);
  if (kind !== 'rules') return unknown('terminal_kind_unknown');
  try {
    const { round, eliminatedWinnerId } = legacyTerminalState(room);
    return round == null ? unknown('rule_terminal_missing') : known(round, 'rule_terminal',
      eliminatedWinnerId ? { eliminatedWinnerId } : {});
  } catch { return conflict('rule_terminal_invalid'); }
}
export const terminalKeys = () => ['rules', 'clock', 'manualEarlyEnd', 'acceptedEarlyEnd'].map(kind => ({ kind }));
export function pufferPlacement(room, key = {}) {
  const before = room.current?.pufferfishPreRankings;
  if (!Array.isArray(before)) return unknown('puffer_pre_explosion_board_missing');
  if (before.length !== 8 || new Set(before).size !== 8 || before.some(id => !(room.players ?? []).some(p => p.id === id)))
    return conflict('puffer_pre_explosion_board_invalid');
  const { playerId } = keyObject(key);
  if (playerId != null && !before.includes(playerId)) return unknown('player_not_in_puffer_board');
  return known(playerId == null ? [...before] : before.indexOf(playerId) + 1, 'pufferfishPreRankings');
}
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
export const currentRecords = (room, field) => (room.current?.[field] ?? []).filter(active);
