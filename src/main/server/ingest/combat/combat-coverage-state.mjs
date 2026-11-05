/** Persisted human coverage authority. No animal formulas or fact-reader imports. */
import { createHash } from 'node:crypto';
import { canonical } from '#server/engine/rules/shared/immutable.mjs';

export const coverageHash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
// Bump when changing coverage rules/parameters or the meaning of fact readers.
export const COMBAT_COVERAGE_VERSION = 2;
export const coverageIdentity = ({ requestId, slot }) => JSON.stringify([requestId, slot]);
const select = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
const rows = values => (values ?? []).map(value => canonical(value)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const auditOnly = new Set(['name', 'note', 'judgeNote', 'summary', 'label', 'recordedBy', 'submittedBy', 'resolvedBy',
  'reviewedBy', 'createdAt', 'resolvedAt', 'updatedAt']);
const domain = value => Array.isArray(value) ? value.map(domain) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([key]) => !auditOnly.has(key))
    .map(([key, child]) => [key, key === 'reviewedAt' ? Boolean(child) : domain(child)])) : value;
export const coverageScope = room => ({ roomId: room.id, roomRound: room.roundNumber,
  attemptId: room.current?.companionAttemptId ?? null,
  gameUuid: room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null });
export const coverageActive = room => room.workflowVersion === 2 && String(room.current?.rulesVersion) === '1013'
  && ['playing', 'postgame', 'settlement'].includes(room.phase)
  && !room.rounds?.some(row => (row.number ?? row.roundNumber) === room.roundNumber && row.confirmedAt);

/** Only domain inputs are fingerprinted. Revision, notices, presence, cached
 * scores and this confirmation ledger cannot invalidate or approve coverage. */
export function coverageFingerprint(room, dependencies) {
  const current = room.current ?? {};
  // Another animal declaration can establish the actual terminal/death time.
  const declarations = (current.skills ?? [])
    .map(row => select(row, ['id', 'playerId', 'ownerId', 'actorType', 'roleId', 'kind', 'payload', 'status',
      'withdrawn', 'withdrawnAt', 'withdrawnWithRequestId', 'sourceUseId', 'createdAt', 'approvedAt',
      'declaredBeforeBinding', 'declarationPhase', 'judgeUpdates']));
  const kinds = new Set(dependencies.factKinds), ledger = current.ingestCombatLedger;
  return coverageHash({ version: COMBAT_COVERAGE_VERSION, dependencies, scope: coverageScope(room), picks: current.picks,
    declarations: rows(declarations.map(row => ({ ...domain(row), createdAt: row.createdAt }))),
    god: select(current.god, ['borrowedRoleId', 'boundPlayerId', 'effectStartRound',
      'boundAtGameRound', 'alivePlayerIds', 'rankingsAtBinding', 'bindingSource']),
    roster: rows((room.players ?? []).map(row => ({ id: row.id }))), rankings: current.rankings,
    eliminationRounds: current.eliminationRounds, settlement: domain(select(current.ingestSettlementLedger,
      ['scope', 'acceptedFacts', 'ownership', 'proof', 'conflicts'])), settlementReviews: rows(domain(current.ingestSettlementReviews)),
    combat: rows(domain(current.combatEvents)), claims: rows(domain(current.combatReports)),
    battles: kinds.has('battle.result') || kinds.has('survival.killable') || kinds.has('battle.courage') ? rows(domain(current.battleReports)) : [],
    damage: kinds.has('damage') ? rows(domain(current.damageReports)) : [],
    puffer: Object.fromEntries(Object.entries(current).filter(([key]) => key.startsWith('pufferfish'))),
    earlyEnd: select(current, ['manualEarlyGameEnd', 'manualEarlyGameEndGeneration', 'earlyGameEndObservations']),
    proof: ledger && { scope: ledger.scope, proof: ledger.proof,
      raw: rows(domain((ledger.rawEvaluations ?? []).filter(row => row.requestId === dependencies.requestId))) } });
}

export function currentCombatCoverage(room, saved) {
  if (saved?.sourceCheckId) {
    const checks = (room.current?.postgameCombatChecks ?? []).filter(check => check.id === saved.sourceCheckId
      && check.skillRequestId === saved.requestId && check.status === 'approved' && !check.invalidatedAt
      && (!check.ingestCombat ? check.submittedBy?.role !== 'system'
        : check.ingestCombat.state === 'active' && check.ingestCombat.authority === 'human'));
    if (checks.length !== 1) return false;
  }
  return coverageActive(room) && saved?.decision === 'confirm' && !saved.invalidatedAt
    && saved.coverageVersion === COMBAT_COVERAGE_VERSION
    && saved.fingerprint === coverageFingerprint(room, saved.dependencies)
    && coverageHash(saved.scope) === coverageHash(coverageScope(room));
}

/** Reader defense is immediate and pure, even before a mutation reconciles its history. */
export function readCombatCoverage(room, { requestId, metric = 'kills' } = {}) {
  const matches = Object.values(room.current?.combatCoverageLedger?.current ?? {}).filter(saved =>
    saved.requestId === requestId && saved.metric === metric && currentCombatCoverage(room, saved));
  if (!matches.length) return null;
  if (matches.length !== 1) return { state: 'conflict', value: null, source: 'human', reason: 'human_coverage_duplicate', refs: [] };
  const saved = matches[0];
  return { state: 'known', value: { closed: true, complete: true, noTrigger: saved.noTrigger,
    fromRound: saved.fromRound, throughRound: saved.throughRound }, source: 'human',
  refs: [{ source: 'human', identity: { confirmationId: saved.id, requestId },
    key: { requestId, metric }, recordType: 'combatCoverageConfirmation', recordId: saved.id }] };
}

/** A changed-then-restored input must require a new human act. Getters never write. */
export function invalidateCombatCoverage(room, { at = () => new Date().toISOString() } = {}) {
  const ledger = room.current?.combatCoverageLedger;
  if (!ledger) return false;
  let changed = false;
  for (const saved of Object.values(ledger.current ?? {})) {
    if (saved.decision !== 'confirm' || saved.invalidatedAt || currentCombatCoverage(room, saved)) continue;
    saved.invalidatedAt = at(); saved.invalidatedReason = 'combat_coverage_dependencies_changed';
    (ledger.history ??= []).push({ ...structuredClone(saved), decision: 'invalidated' }); changed = true;
  }
  return changed;
}
