import { sourcesOf, originalSource, assessmentScopeMatches } from '#server/engine/rules/shared/source-inputs.mjs';
import { decisionRecords, executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import {
  factRecords, factSignatureMaterial, factRecordRows, factInput, factReview, factSource, factClaim, factGameRound, factReviewState, placementValues,
  eliminationValues,
} from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { createHash } from 'node:crypto';
import { KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';
import {
  known, unknown, integer, roomScope, sameScope, acceptedFact, active, effectiveEvents,
} from '#server/engine/rules/facts/support/common.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

const hash = value => createHash('sha256').update(canonicalText(value)).digest('hex');
const roster = room => (room.roster.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && integer(player.seat, 1, 8)).map(row => row.id);
export function acceptedEarlyEnd(room) {
  const before = KERNEL_PARAMS.symbiosisFirstRound, scope = roomScope(room),
    attestation = sourcesOf(room, 'settlement-attestation')[0];
  const proof = attestation?.data, facts = sourcesOf(room, 'accepted-physical'), ids = roster(room);
  const missing = () => unknown('accepted_early_end_unproven');
  if (room.meta?.gameNumber !== 1 || ids.length !== 8 || !scope.gameUuid
    || attestation?.data.container !== 'object' || attestation.data.scopeClaim.kind !== 'coordinates'
    || !assessmentScopeMatches(attestation.data.scopeClaim, scope) || !sameScope(proof?.scope, scope)
    || !/^[a-f0-9]{64}$/.test(proof?.snapshotRef?.digest ?? '') || !facts || proof.conflicts?.length) return missing();
  const ranks = new Map(), deaths = new Map();
  for (const id of ids) {
    const place = acceptedFact(room, facts.find(row => row.data.factKind === 'placement.final' && row.binding.playerId === id), value => integer(value, 1, 8));
    if (place.state !== 'known' || placementValues(room)[place.value - 1] !== id) return missing();
    ranks.set(id, place.value);
    const death = acceptedFact(room, facts.find(row => row.data.factKind === 'eliminationRound' && row.binding.playerId === id), value => integer(value, 1, before - 1));
    if (place.value > 1) {
      if (death.state !== 'known') return missing();
      deaths.set(id, death.value);
    }
    const outcomes = (proof.verifiedOutcomes ?? []).filter(row => row.playerId === id);
    if (!outcomes.length || outcomes.some(row => row.rank !== place.value || place.value > 1
      && row.eliminationRound !== death.value || !row.evidenceRefs?.length)) return missing();
  }
  const terminal = deaths.get(ids.find(id => ranks.get(id) === 2));
  if (new Set(ranks.values()).size !== 8 || !integer(terminal, 1, before - 1) || [...deaths.values()].some(r => r > terminal)
    || facts.some(row => row.data.factKind === 'board.recruitStart' && row.coordinates.gameRound > terminal
      && ['accepted', 'conflict'].includes(row.sourceState.status))) return missing();
  return known({ gameRound: terminal, complete: true }, 'accepted_early_end');
}
export function manualEarlyGameEndCandidate(room) {
  const before = KERNEL_PARAMS.symbiosisFirstRound, scope = roomScope(room),
    attestation = sourcesOf(room, 'settlement-attestation')[0];
  const ids = roster(room), rankings = placementValues(room), manual = factRecords(room)?.settlementOwnership;
  if (room.meta?.gameNumber !== 1 || !['playing', 'postgame', 'settlement'].includes(room.meta?.phase)
    || !room.current?.records?.draft?.godAnimalKey || room.current.god?.boundPlayerId || !scope.gameUuid
    || !sameScope(manual?.scope, scope) || attestation?.data.container === 'object'
      && (attestation.data.scopeClaim.kind !== 'coordinates' || !assessmentScopeMatches(attestation.data.scopeClaim, scope))
    || ids.length !== 8 || rankings?.length !== 8
    || new Set(rankings).size !== 8 || rankings.some(id => !ids.includes(id))) return null;
  const deaths = eliminationValues(room);
  for (const [index, id] of rankings.entries()) {
    const place = manual.placements?.[id], slot = manual.slots?.[index + 1];
    if (place?.authority !== 'human' || place.value !== index + 1 || slot?.authority !== 'human' || slot.value !== id
      || index > 0 && (!integer(deaths[id], 1, before - 1) || manual.eliminations?.[id]?.authority !== 'human'
        || manual.eliminations[id].value !== deaths[id])) return null;
  }
  const gameRound = deaths[rankings[1]], observed = sourcesOf(room, 'early-end')[0]?.data;
  if (deaths[rankings[0]] != null || rankings.slice(1).some(id => deaths[id] > gameRound)
    || observed && (!sameScope(observed.scope, scope) || observed.knownRound > gameRound)) return null;
  const facts = sourcesOf(room, 'accepted-physical');
  if (attestation?.data.conflicts?.length || facts.some(row => row.data.factKind === 'board.recruitStart'
    && row.coordinates.gameRound > gameRound && ['accepted', 'conflict'].includes(row.sourceState.status))) return null;
  for (const id of ids) for (const [kind, expected] of [['placements', rankings.indexOf(id) + 1], ['eliminations', deaths[id]]]) {
    const fact = facts.find(row => row.data.factKind === (kind === 'placements' ? 'placement.final' : 'eliminationRound')
      && row.binding.playerId === id);
    if (fact && (fact.sourceState.reportedDispute === 'always' || fact.sourceState.status === 'conflict'
      || fact.sourceState.status === 'accepted' && fact.data.value !== expected)) return null;
  }
  const records = [...effectiveEvents(room), ...['battleClaims', 'damageClaims'].flatMap(collection => factRecordRows(room, collection)),
    ...executionEvidenceRows(room)]
    .filter(row => active(row) && !['withdrawn', 'rejected'].includes(factSource(row)?.kind === 'execution-assessment'
      ? factInput(row).terminationStatus : factReviewState(row) ?? factInput(row).verdict));
  if (records.some(record => { const row = factInput(record);
    return factGameRound(record) > gameRound || row.lethal !== false && row.victimId === rankings[0]
      || row.lethal !== false && row.victimId && integer(deaths[row.victimId]) && factGameRound(record) !== deaths[row.victimId]; })) return null;
  // Hash-only material restores only unchanged, explicitly recorded F normalization patches.
  const signatureFacts = factSignatureMaterial(room), signatureManual = signatureFacts.settlementOwnership;
  const signatureJudge = row => Object.fromEntries(Object.entries(row ?? {}).filter(([key]) => key !== 'sourceEligibility'));
  const signatureClaim = record => {
    const claim = factClaim(record);
    if (!claim) return factSource(record) ? {} : signatureJudge(factInput(record));
    for (const collection of ['combatEvents', 'battleClaims', 'damageClaims']) {
      const index = (factRecords(room)[collection] ?? []).indexOf(claim);
      if (index >= 0) return signatureFacts[collection][index];
    }
    throw new TypeError('Unbound fact signature claim');
  };
  const physicalDeaths = sourcesOf(room, 'physical-deaths')[0],
    automaticDeathMaterial = physicalDeaths ? originalSource(room, physicalDeaths) ?? {} : {},
    manualDeathMaterial = signatureFacts.eliminationRounds ?? {};
  const deathMaterial = Object.fromEntries(Object.keys(deaths).map(id => [id,
    Object.hasOwn(signatureManual.eliminations ?? {}, id) ? manualDeathMaterial[id] ?? null
      : Object.hasOwn(manualDeathMaterial, id) ? manualDeathMaterial[id] : automaticDeathMaterial[id]]));
  // The hash keeps original ownership payloads; qualification used the typed inputs above.
  const ownership = Object.fromEntries(['placements', 'slots', 'eliminations'].map(group =>
    [group, { ...Object.fromEntries(sourcesOf(room, 'source-ownership').filter(input => input.data.category === group)
      .map(input => [input.reference.key.key, originalSource(room, input)])), ...signatureManual[group] }]));
  const evidenceDigest = hash({ scope, rulesVersion: room.current.records?.draft?.rulesVersion, roster: ids, rankings, deaths: deathMaterial, ownership,
    generation: decisionRecords(room)?.earlyEndGeneration ?? 0, knownRound: observed?.knownRound ?? 0,
    borrowedAnimalKey: room.current.records?.draft?.godAnimalKey, godDeclarations: declarationUses(room).filter(row => row.actorType === 'god')
      .map(row => ({ id: row.id, status: declarationReview(room, row)?.status, playerId: row.playerId, animalKey: row.animalKey,
        ownerId: row.ownerId, kind: row.kind, payload: { ...row.payload,
          ...(row.payload.copiedAnimalKey != null ? { mode: row.kind } : {}), ...declarationReview(room, row)?.payload } })),
    // Proof-only original material preserves the existing digest signature domain.
    records: records.map(record => ({ ...(factSource(record) ? originalSource(room, factSource(record)) : {}),
      ...signatureClaim(record), ...signatureJudge(factReview(record)) })) });
  return { gameRound, evidenceDigest };
}
export function manualEarlyEnd(room) {
  const saved = decisionRecords(room)?.earlyEndDecision, current = manualEarlyGameEndCandidate(room);
  return saved?.decision === 'confirm' && !saved.invalidatedAt && current && sameScope(saved.scope, roomScope(room))
    && saved.evidenceDigest === current.evidenceDigest ? known(current, 'human') : unknown('manual_early_end_unproven');
}
