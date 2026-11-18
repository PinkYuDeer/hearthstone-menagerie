import { factPlayerId, factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { factRecordRows, factInput, factReviewState, factWithdrawn } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { active } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { provenObservations, intervalInterrupted } from '#server/ingest/storage/continuity.mjs';
import { isCombatStartObservation, observedOpponent } from '#server/engine/rules/adapters/ingest-observations.mjs';

const qualities = new Set(['complete', 'partial', 'observed', 'observed_partial']);
const bindingIssues = new Set(['log_local_binding', 'manual_identity_binding']);
const gamePlayerId = value => Number.isSafeInteger(value) && value >= 0;
const loss = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A hero attack proves actual life/armor loss, not the attack's upper bound.
 * Core's explicit empty-board proof is the only zero-damage tie accepted here.
 * The caller binds both game player IDs and excludes previously dead opponents.
 */
export function combatResultBoundaryValue(event) {
  if (event?.kind !== 'combat_result' || event.phase !== 'combat'
      || !Number.isSafeInteger(event.gameRound) || event.gameRound < 1 || event.gameRound > 100) return null;
  const p = event.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)
      || p.round !== undefined && p.round !== event.gameRound
      || !gamePlayerId(p.localPlayerId) || !gamePlayerId(p.opponentPlayerId) || p.localPlayerId === p.opponentPlayerId
      || !qualities.has(p.quality) || !Array.isArray(p.issues) || p.issues.some(issue => !bindingIssues.has(issue))
      || Object.hasOwn(p, 'ghost') && typeof p.ghost !== 'boolean' || typeof p.lethal !== 'boolean'
      || ![p.healthLost, p.armorLost, p.damageApplied].every(loss)
      || !Number.isFinite(p.healthLost + p.armorLost) || p.healthLost + p.armorLost !== p.damageApplied) return null;
  const source = p.source;
  if (p.outcome === 'tie') {
    if (source?.kind !== 'combat_board_clear' || source.evidence !== 'observed_both_boards_eliminated'
        || p.damageApplied !== 0 || p.lethal !== false) return null;
  } else if (p.outcome === 'win' || p.outcome === 'loss') {
    if (source?.kind !== 'hero_attack') return null;
    if (source.evidence === 'observed_hero_attack_prevented') {
      if (p.damageApplied !== 0 || p.lethal !== false) return null;
    } else if (source.evidence !== 'observed_hero_attack_result' || p.damageApplied === 0) return null;
  } else return null;
  return { opponentPlayerId: p.opponentPlayerId, outcome: p.outcome,
    healthLost: p.healthLost, armorLost: p.armorLost, damageApplied: p.damageApplied,
    lethal: p.lethal, ghost: p.ghost ?? null };
}

/** Damage attribution excludes a ghost; ending the owner's recruit window does
 * not. Both callers still require the same original Core result proof. */
export function actualBattleValue(event) {
  const result = combatResultBoundaryValue(event);
  return result && result.ghost !== true ? { ...result, ghost: false } : null;
}

const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

const currentRecord = row => active(row) && !factWithdrawn(row)
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(factReviewState(row));

const battleKeys = (room, context = {}) => [...new Map(recordKeys('battleReports', row => currentRecord(row)
  && withinProjection(row, context) && factInput(row).outcome != null
  && (context.subjectId == null || factPlayerId(row) === context.subjectId))(room)
  .map(row => [JSON.stringify([row.playerId, row.gameRound]), { playerId: row.playerId, gameRound: row.gameRound }])).values()];

function battles(room, key, predicate = () => true, context = {}) {
  return factRecordRows(room, 'battleClaims').filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function battleResult(room, key, context = {}) {
  const query = Object.fromEntries(Object.entries(keyObject(key)).filter(([name]) => name !== 'requestId'));
  const current = battles(room, {}, row => factInput(row).outcome != null
    && (context.subjectId == null || factPlayerId(row) === context.subjectId), context);
  const matched = current.filter(row => selected(row, query));
  const rows = context.subjectId == null ? matched
    : current.filter(row => matched.some(item => factGameRound(item) === factGameRound(row)));
  const result = mergeRows(rows, row => ['win', 'loss', 'tie'].includes(factInput(row).outcome)
    ? { id: JSON.stringify([factPlayerId(row), factInput(row).opponentId, factGameRound(row)]), playerId: factPlayerId(row),
      opponentId: factInput(row).opponentId, gameRound: factGameRound(row), outcome: factInput(row).outcome } : null,
  'battleReports', references(room, 'battleReports'));
  return result;
}

function automaticResults(room, snapshot) {
  const openings = provenObservations(room, snapshot, 'combatOpenings', (record, gameRound) => {
    if (!isCombatStartObservation(record)) return null;
    const observation = observedOpponent(room, record, gameRound);
    return observation && { ...observation, intervalId: record.sourceContext?.intervalId ?? null };
  });
  const results = provenObservations(room, snapshot, 'combatResults', (record, gameRound) => {
    const v = record.value;
    // A ghost still has a real battle result, but cannot prove a living target's loss.
    if (!combatResultProven(record, gameRound)) return null;
    const observation = observedOpponent(room, record, gameRound);
    return observation && { ...observation,
      ...(observation.partial ? { partial: { ...observation.partial, outcome: v.outcome, lethal: v.lethal } } : {}),
      outcome: v.outcome, lethal: v.lethal,
      intervalId: record.sourceContext?.intervalId ?? null };
  });
  const completed = results.map(result => {
    const opponentId = result.value?.opponentId ?? result.partial?.opponentId;
    if (opponentId == null) return result;
    const source = snapshot.sources.find(row => row.sourceId === result.sourceId);
    const related = openings.filter(row => row.sourceId === result.sourceId && result.intervalId != null
      && row.intervalId === result.intervalId && row.key.playerId === result.key.playerId
      && row.key.gameRound === result.key.gameRound && row.seq < result.seq
      && !intervalInterrupted(snapshot, source, row.seq, result.seq, result.intervalId, ['combatOpenings', 'combatResults']));
    const reliable = related.filter(row => row.state === 'known');
    const disagrees = result.state === 'conflict' || related.some(row => row.state === 'conflict')
      || related.some(row => (row.value?.opponentId ?? row.partial?.opponentId) != null
        && (row.value?.opponentId ?? row.partial?.opponentId) !== opponentId)
      || reliable.some(row => result.state === 'known' && row.value.ghost !== result.value.ghost)
      || new Set(reliable.map(row => row.value.ghost)).size > 1;
    const proof = result.state === 'known' ? result.value : reliable[0]?.value;
    return { ...result, refs: [...result.refs, ...related.flatMap(row => row.refs)],
      state: disagrees ? 'conflict' : proof ? 'known' : 'unknown',
      reason: disagrees ? 'combat_result_opening_disagrees' : 'combat_opponent_ghost_unproven',
      value: disagrees || !proof ? null : { opponentId, outcome: result.outcome, ghost: proof.ghost,
        lethal: result.lethal } };
  });
  // Other primary openings may contradict a result's physical opponent/ghost.
  // They cannot provide its missing outcome or bridge another source's gap.
  const openingPartials = openings.map(row => ({ ...row, value: null,
    state: row.state === 'conflict' ? 'conflict' : 'unknown',
    partial: row.state === 'known' ? row.value : row.partial,
    reason: 'combat_result_missing' }));
  return [...completed, ...openingPartials];
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

/** The stored result itself proves its boundary. Identities are already mapped to room players, so numeric
 * stand-ins keep the strict validator without treating a missing ghost as false. */
export const combatResultProven = (record, gameRound) => !!combatResultBoundaryValue({ kind: record.value?.kind,
  gameRound, phase: record.phase, payload: { ...record.value, localPlayerId: 0, opponentPlayerId: 1 } });

export default defineFact({
  automatic: { extract: automaticResults },
  manual: manualInput({ title: '战斗胜负', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), outcome: field('enum', '胜负', { options: ['win', 'loss', 'tie'],
      optionLabels: { win: '胜', loss: '负', tie: '平' } }),
      ghost: field('boolean', '对手是否为幽灵'),
      lethal: field('boolean', '本场输家是否被战斗击杀', { optional: true }) },
    check: (_room, key, value) => key.playerId !== value.opponentId
      && !(value.outcome === 'tie' && value.lethal === true),
    project: (value, key) => ({ ...value, ...key, id: JSON.stringify([key.playerId, value.opponentId, key.gameRound]) }) }),
  "kind":"battle.result","scope":"turnPlayer","shape":{"outcome":"win|loss|tie","opponentId":"player"},"boundary":"combatResult","coverage":"battles","visibility":"judge","sources":{"manual":{"formKey":"skill-battle","authority":"judge"},"ingest":{"claimKinds":["battle.result"],"sections":["battles","combatOpenings"]}},"merge":"humanOverAuto",
  read: battleResult, keys: battleKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('battles'),
});
