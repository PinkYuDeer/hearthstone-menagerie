import { originalSource, sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { automaticFactSignatureMaterial } from '#server/engine/rules/automatic-observations.mjs';
import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
import {
  factRecords, factRecordRows, factClaim, factSource, factReview, factSignatureMaterial, placementValues, eliminationValues,
} from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** Physical dependency fingerprints; no prior score, effect or rule-state caches. */
import { createHash } from 'node:crypto';
import { canonical, canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

export const coverageHash = value => createHash('sha256').update(canonicalText(value)).digest('hex');
export const coverageScope = roomScope;
export function currentCoverageConfirmation(room, candidate) {
  const identity = JSON.stringify([candidate.requestId, candidate.slot]);
  const saved = decisionRecords(room)?.coverageDecisions?.current?.[identity];
  return coverageActive(room) && candidate.canConfirm === true && !!saved && saved.decision === 'confirm' && !saved.invalidatedAt
    && saved.reviewedBy?.role === 'judge' && (room.roster?.judges ?? []).some(judge => saved.reviewedBy.id != null
      ? judge.id === saved.reviewedBy.id : judge.name === saved.reviewedBy.name)
    && Number.isSafeInteger(candidate.fromRound) && Number.isSafeInteger(candidate.throughRound)
    && candidate.fromRound >= 1 && candidate.throughRound >= candidate.fromRound && candidate.throughRound <= 100
    && saved.fingerprint === candidate.fingerprint && saved.digest === candidate.digest
    && coverageHash(saved.scope) === coverageHash(coverageScope(room))
    && ['requestId', 'slot', 'metric', 'subjectId', 'ownerId', 'fromRound', 'throughRound', 'noTrigger']
      .every(key => saved[key] === candidate[key]);
}
/** Read an explicit finite judge attestation from record leaves only. No
 * candidate regeneration or animal runtime is permitted at this fact boundary. */
export function recordedCoverage(room, bounds, { playerId, metric }) {
  if (!coverageActive(room)) return null;
  const candidates = Object.values(decisionRecords(room)?.coverageDecisions?.current ?? {}).filter(row => {
    if (row.subjectId !== playerId || row.metric !== metric || row.decision !== 'confirm' || row.invalidatedAt
      || row.canConfirm !== true || !Number.isSafeInteger(row.fromRound) || !Number.isSafeInteger(row.throughRound)
      || row.fromRound < 1 || row.throughRound > 100 || row.fromRound > bounds.from || row.throughRound < bounds.until
      || !row.dependencies || row.fingerprint !== coverageFingerprint(room, row.dependencies)
      || coverageHash(row.scope) !== coverageHash(coverageScope(room))) return false;
    const original = Object.fromEntries(['requestId', 'slot', 'metric', 'animalKey', 'ownerId', 'actorType', 'subjectId',
      'fromRound', 'throughRound', 'noTrigger', 'canConfirm', 'reason', 'scope', 'fingerprint', 'dependencies']
      .filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
    return row.digest === coverageHash(original) && row.reviewedBy?.role === 'judge'
      && (room.roster?.judges ?? []).some(judge => row.reviewedBy.id != null ? judge.id === row.reviewedBy.id : judge.name === row.reviewedBy.name);
  });
  if (!candidates.length) return null;
  return { state: 'known', source: 'human', value: { fromRound: bounds.from, throughRound: bounds.until,
    closed: true, complete: true, noTrigger: candidates.every(row => row.noTrigger) },
  refs: candidates.map(row => ({ kind: 'kill.coverage', source: 'human', authority: 'human',
    identity: { confirmationId: row.id }, key: { requestId: row.requestId, slot: row.slot } })) };
}
export const coverageActive = room => ['playing', 'postgame', 'settlement'].includes(room.meta?.phase)
  && !room.games?.some(row => row.number === room.meta?.gameNumber && row.confirmedAt);
const select = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
const rows = values => (values ?? []).map(value => canonical(value)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
// A full-upload seal can change while its individual physical observations do not.
const audit = new Set(['name', 'note', 'judgeNote', 'summary', 'label', 'recordedBy', 'submittedBy', 'resolvedBy',
  'reviewedBy', 'createdAt', 'resolvedAt', 'updatedAt', 'snapshotDigest', 'snapshotId']);
const domain = value => Array.isArray(value) ? value.map(domain) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([key]) => !audit.has(key))
    .map(([key, child]) => [key, key === 'reviewedAt' ? Boolean(child) : domain(child)])) : value;

/** Exact legacy semantic hash domain only. This material never becomes a room record or reader input. */
const digestRecords = (room, collection, signatureFacts) => factRecordRows(room, collection).map(record => {
  const claim = factClaim(record), source = factSource(record);
  const input = claim ? signatureFacts?.[collection]?.[factRecords(room)[collection].indexOf(claim)] ?? claim
    : originalSource(room, source);
  const { sourceEligibility, ...review } = factReview(record) ?? {};
  const material = { ...(source ? originalSource(room, source) : {}), ...input, ...review };
  for (const key of ['manualHistory', 'manualRevisionHistory', 'history']) {
    if (!input[key] || !review?.[key]) continue;
    material[key] = input[key].map((entry, index) => ({ ...entry, ...review[key][index],
      ...(entry.previous || review[key][index]?.previous
        ? { previous: { ...entry.previous, ...review[key][index]?.previous } } : {}) }));
  }
  return material;
});

export function coverageFingerprint(room, dependencies) {
  const current = room.current ?? {};
  // Finite reviews also depend on the physical endpoints that bound their range.
  const kinds = new Set([...dependencies.factKinds, 'game.terminal', 'eliminationRound', 'placement.final']);
  const factRows = values => rows(domain((values ?? []).filter(row => kinds.has(row.kind))));
  // Signature material is the exact original source domain, never a business input.
  const attestation = sourcesOf(room, 'settlement-attestation')[0], early = sourcesOf(room, 'early-end')[0];
  const ledger = attestation ? originalSource(room, attestation) : undefined;
  const earlyEnd = early ? originalSource(room, early) : undefined;
  const pool = automaticFactSignatureMaterial(room);
  const facts = factSignatureMaterial(room), manual = facts?.settlementOwnership;
  const ownership = Object.fromEntries(['placements', 'slots', 'eliminations'].map(group =>
    [group, { ...ledger?.ownership?.[group], ...manual?.[group] }]));
  const settlement = ledger || manual?.scope ? { scope: ledger?.scope ?? manual.scope,
    ownership: select(ownership, ['placements', 'slots', 'eliminations']),
    acceptedFacts: select(ledger?.acceptedFacts, ['placements',
      ...(kinds.has('board.recruitStart') ? ['roundStartBoards'] : [])]) } : undefined;
  const declarations = declarationUses(room).map(use => {
    const review = declarationReview(room, use);
    return { ...select(use, ['id', 'playerId', 'ownerId', 'actorType', 'animalKey', 'kind', 'sourceUseId']),
      payload: { ...use.payload, ...(use.payload.copiedAnimalKey != null ? { mode: use.kind } : {}), ...review?.payload },
      ...select(review, ['status', 'approvedAt', 'judgeUpdates']),
      ...(use.submittedAt != null ? { createdAt: use.submittedAt } : {}),
      ...(use.beforeBinding != null ? { declaredBeforeBinding: use.beforeBinding } : {}),
      ...(use.submittedPhase != null ? { declarationPhase: use.submittedPhase } : {}),
      ...(use.withdrawal?.active ? { withdrawn: true } : {}),
      ...(use.withdrawal?.at != null ? { withdrawnAt: use.withdrawal.at } : {}),
      ...(use.withdrawal?.causeUseId != null ? { withdrawnWithRequestId: use.withdrawal.causeUseId } : {}) };
  });
  return coverageHash({ dependencies, scope: coverageScope(room), picks: current.records?.draft?.picks,
    declarations: rows(declarations.map(row => ({ ...domain(row), createdAt: row.createdAt }))),
    god: { borrowedAnimalKey: current.records?.draft?.godAnimalKey ?? null, manualBinding: decisionRecords(room)?.godBinding ?? null },
    roster: rows((room.roster.players ?? []).map(row => ({ id: row.id }))), physicalRankings: placementValues(room),
    eliminationRounds: eliminationValues(room), ruleFacts: factRows(facts?.entries),
    settlement: domain(settlement),
    ingestFactPool: pool ? { scope: pool.scope, facts: factRows(pool.facts) } : undefined,
    combat: rows(domain(digestRecords(room, 'combatEvents', facts))),
    claims: rows(domain(digestRecords(room, 'combatClaims', facts))),
    battles: kinds.has('battle.result') || kinds.has('survival.killable') || kinds.has('battle.courage') ? rows(domain(digestRecords(room, 'battleClaims', facts))) : [],
    damage: kinds.has('damage') ? rows(domain(digestRecords(room, 'damageClaims', facts))) : [],
    earlyEnd: { ...(earlyEnd !== undefined ? { earlyGameEndObservations: earlyEnd } : {}),
      ...(Object.hasOwn(decisionRecords(room) ?? {}, 'earlyEndDecision')
        ? { manualEarlyGameEnd: decisionRecords(room).earlyEndDecision } : {}),
      ...(Object.hasOwn(decisionRecords(room) ?? {}, 'earlyEndGeneration')
        ? { manualEarlyGameEndGeneration: decisionRecords(room).earlyEndGeneration } : {}) } });
}
