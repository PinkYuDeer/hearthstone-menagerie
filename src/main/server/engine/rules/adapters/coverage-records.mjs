/** Physical dependency fingerprints; no prior score, effect or rule-state caches. */
import { createHash } from 'node:crypto';
import { canonical } from '#server/engine/rules/shared/immutable.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

export const coverageHash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export const coverageScope = roomScope;
export function currentCoverageConfirmation(room, candidate) {
  const identity = JSON.stringify([candidate.requestId, candidate.slot]);
  const saved = room.current?.combatCoverageLedger?.current?.[identity];
  return coverageActive(room) && candidate.canConfirm === true && !!saved && saved.decision === 'confirm' && !saved.invalidatedAt
    && saved.reviewedBy?.role === 'judge' && (room.judges ?? []).some(judge => saved.reviewedBy.id != null
      ? judge.id === saved.reviewedBy.id : judge.name === saved.reviewedBy.name)
    && Number.isSafeInteger(candidate.fromRound) && Number.isSafeInteger(candidate.throughRound)
    && candidate.fromRound >= 1 && candidate.throughRound >= candidate.fromRound && candidate.throughRound <= 100
    && saved.fingerprint === candidate.fingerprint && saved.digest === candidate.digest
    && coverageHash(saved.scope) === coverageHash(coverageScope(room))
    && ['requestId', 'slot', 'metric', 'subjectId', 'ownerId', 'fromRound', 'throughRound', 'noTrigger']
      .every(key => saved[key] === candidate[key]);
}
export const coverageActive = room => room.workflowVersion === 2 && String(room.current?.rulesVersion) === '1013'
  && ['playing', 'postgame', 'settlement'].includes(room.phase)
  && !room.rounds?.some(row => (row.number ?? row.roundNumber) === room.roundNumber && row.confirmedAt);
const select = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
const rows = values => (values ?? []).map(value => canonical(value)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const audit = new Set(['name', 'note', 'judgeNote', 'summary', 'label', 'recordedBy', 'submittedBy', 'resolvedBy',
  'reviewedBy', 'createdAt', 'resolvedAt', 'updatedAt']);
const domain = value => Array.isArray(value) ? value.map(domain) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([key]) => !audit.has(key))
    .map(([key, child]) => [key, key === 'reviewedAt' ? Boolean(child) : domain(child)])) : value;

export function coverageFingerprint(room, dependencies) {
  const current = room.current ?? {}, kinds = new Set(dependencies.factKinds);
  const declarations = (current.skills ?? []).map(row => select(row, ['id', 'playerId', 'ownerId', 'actorType', 'roleId',
    'kind', 'payload', 'status', 'withdrawn', 'withdrawnAt', 'withdrawnWithRequestId', 'sourceUseId',
    'createdAt', 'approvedAt', 'declaredBeforeBinding', 'declarationPhase', 'judgeUpdates']));
  return coverageHash({ dependencies, scope: coverageScope(room), picks: current.picks,
    declarations: rows(declarations.map(row => ({ ...domain(row), createdAt: row.createdAt }))),
    god: select(current.god, ['borrowedRoleId', 'manualBinding', 'boundPlayerId', 'boundAtGameRound', 'alivePlayerIds']),
    roster: rows((room.players ?? []).map(row => ({ id: row.id }))), physicalRankings: current.physicalRankings,
    eliminationRounds: current.eliminationRounds, ruleFacts: rows(domain(current.ruleFacts)),
    settlement: domain(select(current.ingestSettlementLedger, ['scope', 'ownership', 'acceptedFacts'])),
    ingestFactPool: domain(current.ingestFactPool), combat: rows(domain(current.combatEvents)),
    claims: rows(domain(current.combatReports)),
    battles: kinds.has('battle.result') || kinds.has('survival.killable') || kinds.has('battle.courage') ? rows(domain(current.battleReports)) : [],
    damage: kinds.has('damage') ? rows(domain(current.damageReports)) : [],
    earlyEnd: select(current, ['manualEarlyGameEnd', 'manualEarlyGameEndGeneration', 'earlyGameEndObservations']) });
}
