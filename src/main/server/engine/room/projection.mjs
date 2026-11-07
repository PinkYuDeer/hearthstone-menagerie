/** Pure projection of the executor's one final derivation. No record writes. */
import { projectSkillNotices } from '#server/engine/rules/adapters/notice-projection.mjs';
import { projectPreparation } from '#server/engine/rules/kernel/preparation.mjs';
import { canAdvance } from '#server/engine/rules/kernel/lifecycle.mjs';
import { settlementWriteback } from '#server/engine/rules/adapters/settlement-writeback.mjs';

const allowed = new Set(['current.obligations', 'current.notices', 'current.preparation', 'current.postgamePreparation',
  'current.rankings', 'current.skillResults', 'current.skillTrace', 'current.godResult', 'current.ruleProjection',
  'current.god.boundPlayerId', 'current.god.effectStartRound']);
export function assertProjectionPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)
      || Object.keys(patch).some(key => !allowed.has(key))) throw new TypeError('Projector can only return projection fields');
}
const plainOutcome = outcome => ({ state: outcome.state, value: outcome.value, reason: outcome.reason ?? null });
export function projectRoom(room, derivation) {
  const rankings = Array(room.players.length).fill(null);
  for (const row of derivation.placements) if (row.outcome.state === 'known') rankings[row.outcome.value - 1] = row.playerId;
  // The adapter's binding came from this derivation's record-only input; it is
  // never taken from the room's previous public God projection.
  const binding = derivation.scoreInputs.bindings?.god;
  const godRoom = { ...room, current: { ...room.current, god: {
    borrowedRoleId: room.current.god?.borrowedRoleId ?? null, boundPlayerId: binding?.boundPlayerId ?? null } } };
  const written = settlementWriteback(godRoom, derivation);
  const prepared = { ...derivation, obligationState: derivation.obligationState };
  const pre = projectPreparation(godRoom, prepared, 'pre', { isJudge: true });
  const post = projectPreparation(godRoom, prepared, 'post', { isJudge: true });
  const transitions = [['draft', 'pregame'], ['pregame', 'playing'], ['playing', 'postgame'],
    ['playing', 'settlement'], ['postgame', 'settlement'], ['settlement', 'committed']];
  const gates = Object.fromEntries(transitions.map(([from, to]) => [`${from}->${to}`, canAdvance(godRoom, prepared, from, to)]));
  return { 'current.obligations': derivation.obligationState,
    'current.notices': projectSkillNotices(room, derivation, { isJudge: true }),
    'current.preparation': pre, 'current.postgamePreparation': post,
    'current.rankings': rankings, 'current.skillResults': written.skillResults,
    'current.skillTrace': written.skillTrace, 'current.godResult': written.godResult,
    'current.god.boundPlayerId': binding?.boundPlayerId ?? null,
    'current.god.effectStartRound': derivation.instances.find(row => row.origin === 'symbiosis')?.grantWindow.from ?? null,
    'current.ruleProjection': { terminal: plainOutcome(derivation.terminal), gates,
      settlementState: derivation.settlement.state,
      needs: derivation.needs.map(row => ({ kind: row.query.kind, state: row.state, reason: row.reason })),
      diagnostics: derivation.diagnostics.map(row => ({ code: row.code })),
      god: { boundPlayerId: binding?.boundPlayerId ?? null },
      obligations: derivation.obligationState } };
}
