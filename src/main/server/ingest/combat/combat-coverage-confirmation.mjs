import { randomUUID } from 'node:crypto';
import { combatCoverageCandidates } from '#server/engine/rules/adapters/coverage-requests.mjs';
import { coverageIdentity, currentCombatCoverage, invalidateCombatCoverage as invalidateUnifiedCoverage, COMBAT_COVERAGE_VERSION } from '#server/ingest/combat/combat-coverage-state.mjs';
import { invalidatePostgameCoverage, withdrawPostgameCoverage } from '#server/engine/postgame-coverage-state.mjs';

export function invalidateCombatCoverage(room, options) {
  invalidateUnifiedCoverage(room, options); invalidatePostgameCoverage(room, options);
}

export function combatCoverageRequirements(room, viewer) {
  const candidates = combatCoverageCandidates(room);
  const retired = Object.values(room.current?.combatCoverageLedger?.current ?? {})
    .filter(saved => !candidates.some(row => coverageIdentity(row) === coverageIdentity(saved)))
    .map(saved => ({ ...saved, canConfirm: false, reason: 'coverage_activation_unavailable' }));
  return [...candidates, ...retired].filter(row => viewer.isJudge || row.actorType !== 'god' && row.ownerId === viewer.playerId)
    .map(row => {
      const saved = room.current?.combatCoverageLedger?.current?.[coverageIdentity(row)];
      return { requestId: row.requestId, slot: row.slot, metric: row.metric, animalKey: row.animalKey,
        fromRound: row.fromRound, throughRound: row.throughRound, noTrigger: row.noTrigger,
        canConfirm: viewer.isJudge && row.canConfirm, reason: row.reason,
        confirmed: Boolean(saved && currentCombatCoverage(room, saved)),
        ...(viewer.isJudge ? { digest: row.digest } : {}) };
    });
}

export function reviewCombatCoverage(room, payload, actor, fail,
  { at = () => new Date().toISOString(), createId = randomUUID } = {}) {
  if (actor?.role !== 'judge') fail('只能由裁判确认完整战斗范围', 403);
  if (!payload || Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'slot', 'digest', 'decision',
    'confirmedComplete', 'noTrigger', 'note'].includes(key))) fail('完整战斗范围核对包含不支持的字段', 400);
  if (!['confirm', 'withdraw'].includes(payload.decision)) fail('请选择确认或撤回', 400);
  if (payload.note !== undefined && (typeof payload.note !== 'string' || payload.note.length > 500)) fail('核对说明最多500字', 400);
  const candidates = combatCoverageCandidates(room).filter(row => row.requestId === payload.requestId && row.slot === payload.slot);
  const candidate = candidates.length === 1 ? candidates[0] : null;
  const identity = coverageIdentity(payload), previousSaved = room.current?.combatCoverageLedger?.current?.[identity];
  const withdrawal = payload.decision === 'withdraw' && previousSaved && payload.digest === previousSaved.digest;
  if (!withdrawal && (!candidate || payload.digest !== candidate.digest)) fail('战斗事实或完整范围已更新，请刷新后核对', 409);
  if (payload.decision === 'confirm' && (!candidate.canConfirm || payload.confirmedComplete !== true
    || typeof payload.noTrigger !== 'boolean' || payload.noTrigger !== candidate.noTrigger))
    fail('请先补齐当前有限范围的真实事实，并明确确认实际触发情况', 409);
  invalidateCombatCoverage(room, { at });
  const ledger = room.current.combatCoverageLedger ??= { current: {}, history: [] }, key = identity;
  const previous = ledger.current[key];
  const selected = withdrawal ? previousSaved : candidate;
  if (previous?.decision === payload.decision && previous.digest === selected.digest && !previous.invalidatedAt
    && previous.note === (payload.note ?? '').trim()) return previous;
  const saved = { ...structuredClone(selected), id: createId(), decision: payload.decision,
    coverageVersion: COMBAT_COVERAGE_VERSION,
    previousConfirmationId: previous?.id ?? null, note: (payload.note ?? '').trim(),
    reviewedAt: at(), reviewedBy: { name: actor.name, role: actor.role } };
  ledger.current[key] = saved; ledger.history.push(structuredClone(saved));
  if (payload.decision === 'withdraw') withdrawPostgameCoverage(room, payload.requestId, { at });
  return saved;
}

/** A public judge's existing final-check command can attest the same module
 * candidate. Automatic domain actions keep their original ingest authority. */
export function confirmPostgameCoverage(room, check, actor, fail, options) {
  if (actor?.role !== 'judge') return null;
  const candidates = combatCoverageCandidates(room).filter(row => row.requestId === check.skillRequestId);
  if (!candidates.length) return null; // An inactive grant has no evidence window.
  // The existing postgame check verifies its own accepted kill facts. It does
  // not require the optional whole-window coverage proof. Keep that command
  // usable without manufacturing a coverage confirmation (adjustment 2 G3).
  if (candidates.length !== 1 || !candidates[0].canConfirm) return null;
  const candidate = candidates[0];
  // The old checkbox describes ability activation; a first kill before a God
  // grant can be physical evidence while the old checkbox correctly says zero.
  if (check.noTrigger !== candidate.noTrigger) return null;
  const saved = reviewCombatCoverage(room, { requestId: candidate.requestId, slot: candidate.slot,
    digest: candidate.digest, decision: 'confirm', confirmedComplete: true, noTrigger: candidate.noTrigger }, actor, fail, options);
  saved.sourceCheckId = check.id;
  const history = room.current.combatCoverageLedger.history.findLast(row => row.id === saved.id);
  if (history) history.sourceCheckId = check.id;
  return saved;
}
