import { automaticObservationField } from '#server/engine/rules/shared/observation-inputs.mjs';
import { decisionRecords, executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import {
  factRecords, factRecordRows, factInput, factReview, factObservation, factReviewState, observedFact, placementValues,
  eliminationValues,
} from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { createHash } from 'node:crypto';
import { KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import {
  known, unknown, integer, roomScope, sameScope, acceptedFact, active, effectiveEvents,
} from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

const hash = value => createHash('sha256').update(canonicalText(value)).digest('hex');
const roster = room => (room.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && integer(player.seat, 1, 8)).map(row => row.id);
export function acceptedEarlyEnd(room) {
  const before = KERNEL_PARAMS.symbiosisFirstRound, scope = roomScope(room),
    data = automaticObservationField(room, scope, 'ingestSettlementLedger').value;
  const proof = data?.proof, facts = data?.acceptedFacts, ids = roster(room);
  const missing = () => unknown('accepted_early_end_unproven');
  if (room.roundNumber !== 1 || ids.length !== 8 || !scope.gameUuid
    || !sameScope(data?.scope, scope) || !sameScope(proof?.scope, scope)
    || !/^[a-f0-9]{64}$/.test(proof?.snapshotRef?.digest ?? '') || !facts || proof.conflicts?.length) return missing();
  const ranks = new Map(), deaths = new Map();
  for (const id of ids) {
    const place = acceptedFact(room, facts.placements?.[id], value => integer(value, 1, 8));
    if (place.state !== 'known' || placementValues(room)[place.value - 1] !== id) return missing();
    ranks.set(id, place.value);
    const death = acceptedFact(room, facts.eliminations?.[id], value => integer(value, 1, before - 1));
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
    || Object.entries(facts.roundStartBoards ?? {}).some(([round, row]) => Number(round) > terminal
      && ['accepted', 'conflict'].includes(row.status))) return missing();
  return known({ gameRound: terminal, complete: true }, 'accepted_early_end');
}
export function manualEarlyGameEndCandidate(room) {
  const before = KERNEL_PARAMS.symbiosisFirstRound, scope = roomScope(room),
    data = automaticObservationField(room, scope, 'ingestSettlementLedger').value;
  const ids = roster(room), rankings = placementValues(room), manual = factRecords(room)?.settlementOwnership;
  if (room.roundNumber !== 1 || !['playing', 'postgame', 'settlement'].includes(room.phase)
    || !room.current?.records?.draft?.godAnimalKey || room.current.god?.boundPlayerId || !scope.gameUuid
    || !sameScope(manual?.scope, scope) || data && !sameScope(data.scope, scope)
    || ids.length !== 8 || rankings?.length !== 8
    || new Set(rankings).size !== 8 || rankings.some(id => !ids.includes(id))) return null;
  const deaths = eliminationValues(room);
  for (const [index, id] of rankings.entries()) {
    const place = manual.placements?.[id], slot = manual.slots?.[index + 1];
    if (place?.authority !== 'human' || place.value !== index + 1 || slot?.authority !== 'human' || slot.value !== id
      || index > 0 && (!integer(deaths[id], 1, before - 1) || manual.eliminations?.[id]?.authority !== 'human'
        || manual.eliminations[id].value !== deaths[id])) return null;
  }
  const gameRound = deaths[rankings[1]], observed = automaticObservationField(room, scope, 'earlyGameEndObservations').value;
  if (deaths[rankings[0]] != null || rankings.slice(1).some(id => deaths[id] > gameRound)
    || observed && (!sameScope(observed.scope, scope) || observed.knownRound > gameRound)) return null;
  const facts = data?.acceptedFacts ?? {};
  if (data?.proof?.conflicts?.length || Object.entries(facts.roundStartBoards ?? {}).some(([r, row]) => Number(r) > gameRound
    && ['accepted', 'conflict'].includes(row.status))) return null;
  for (const id of ids) for (const [kind, expected] of [['placements', rankings.indexOf(id) + 1], ['eliminations', deaths[id]]]) {
    const fact = facts[kind]?.[id];
    if (fact && (fact.dispute || fact.status === 'conflict' || fact.status === 'accepted' && fact.value !== expected)) return null;
  }
  const records = [...effectiveEvents(room), ...['battleClaims', 'damageClaims'].flatMap(collection => factRecordRows(room, collection)),
    ...executionEvidenceRows(room).map(observedFact)]
    .filter(row => active(row) && !['withdrawn', 'rejected'].includes(factReviewState(row) ?? factInput(row).verdict));
  if (records.some(record => { const row = factInput(record);
    return Number(row.gameRound) > gameRound || row.lethal !== false && row.victimId === rankings[0]
      || row.lethal !== false && row.victimId && integer(deaths[row.victimId]) && row.gameRound !== deaths[row.victimId]; })) return null;
  // The hash keeps the original ownership payload; F's scope is validated above.
  const ownership = Object.fromEntries(['placements', 'slots', 'eliminations'].map(group =>
    [group, { ...data?.ownership?.[group], ...manual[group] }]));
  const evidenceDigest = hash({ scope, rulesVersion: room.current.records?.draft?.rulesVersion, roster: ids, rankings, deaths, ownership,
    generation: decisionRecords(room)?.earlyEndGeneration ?? 0, knownRound: observed?.knownRound ?? 0,
    borrowedAnimalKey: room.current.records?.draft?.godAnimalKey, godDeclarations: declarationUses(room).filter(row => row.actorType === 'god')
      .map(row => ({ id: row.id, status: declarationReview(room, row)?.status, playerId: row.playerId, animalKey: row.animalKey,
        ownerId: row.ownerId, kind: row.kind, payload: { ...row.payload,
          ...(row.payload.copiedAnimalKey != null ? { mode: row.kind } : {}), ...declarationReview(room, row)?.payload } })),
    records: records.map(record => ({ ...factObservation(record), ...factInput(record), ...factReview(record) })) });
  return { gameRound, evidenceDigest };
}
export function manualEarlyEnd(room) {
  const saved = decisionRecords(room)?.earlyEndDecision, current = manualEarlyGameEndCandidate(room);
  return saved?.decision === 'confirm' && !saved.invalidatedAt && current && sameScope(saved.scope, roomScope(room))
    && saved.evidenceDigest === current.evidenceDigest ? known(current, 'human') : unknown('manual_early_end_unproven');
}
