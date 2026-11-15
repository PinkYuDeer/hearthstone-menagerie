import { automaticObservationField, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { factInput, factObservation, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
import { canonicalFactKey, human, uniqueRefs, roomScope, sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

/** Canonical references for records already qualified by their read boundary. */
export const diceReferences = lock => [{ kind: 'lock.dice',
  identity: { useId: lock.useId, id: lock.id ?? null }, key: { useId: lock.useId },
  source: lock.authority ?? lock.source ?? 'recorded', visibility: 'public' }];

export function resolutionReferences(row) {
  if (row.provenance?.recordId == null) return [];
  const panda = row.kind === 'pandaRuling';
  return [{ kind: panda ? 'panda.ruling' : 'viper.target',
    source: row.authority ?? 'recorded', visibility: 'judge',
    identity: { recordId: row.provenance.recordId },
    key: panda ? { instanceId: row.instanceId } : { useId: row.useId, hitIndex: row.hitIndex } }];
}

const damageIdentity = entry => canonicalFactKey(Object.fromEntries(['killerId', 'gameRound', 'damage', 'outcome']
  .map(name => [name, entry[name] ?? null])));
export function sourceRefs(room, record, collection) {
  const row = factInput(record), observation = factObservation(record);
  const requestId = row.skillRequestId ?? row.requestId;
  const identity = { ...(collection === 'combatEvents' ? { eventId: row.id } : { reportId: row.reportId ?? row.id }),
    ...(requestId != null ? { requestId } : {}) };
  if (collection === 'damageReports') {
    if (row.entryData.id != null) identity.entryId = row.entryData.id;
    else identity.entry = damageIdentity(row.entryData);
  }
  // Historical records may predate ids; use their business coordinates, never array order.
  if (identity.eventId == null && identity.reportId == null) Object.assign(identity,
    Object.fromEntries(['playerId', 'killerId', 'victimId', 'gameRound', 'metric'].map(name => [name, row[name] ?? null])));
  const key = { ...Object.fromEntries(['id', 'reportId', 'eventId', 'entry', 'playerId', 'killerId', 'victimId',
    'gameRound', 'opponentId', 'metric'].filter(name => row[name] != null).map(name => [name, row[name]])),
  ...(row.id == null && row.reportId == null && row.factCollection ? { factCollection: row.factCollection } : {}),
  ...(requestId != null ? { requestId } : {}) };
  if (collection === 'damageReports') {
    delete key.entry;
    Object.assign(key, row.entryData.id != null ? { entryId: row.entryData.id } : { entryIdentity: identity.entry });
  }
  const ledger = automaticObservationField(room, observationScope(room), 'ingestCombatLedger').value;
  const registrations = sameScope(ledger?.scope, roomScope(room)) ? Object.values(ledger.registrations ?? {})
    .filter(saved => saved.recordId === row.id && saved.logicalKey === observation?.ingestCombat?.logicalKey) : [];
  const evidenceRefs = uniqueRefs([...(observation?.evidenceRefs ?? []), ...(observation?.ingestCombat?.evidenceRefs ?? []),
    ...registrations.flatMap(saved => saved.appliedPlan?.evidenceRefs ?? [])]);
  return [{ identity: canonicalFactKey(identity), key: canonicalFactKey(key), source: human(record) ? 'human' : collection,
    ...(evidenceRefs.length ? { evidenceRefs } : {}),
    ...(collection === 'damageReports' ? { qualification: { judgeApproved: factReviewState(record) === 'approved',
      timing: row.entryData.gameRound == null ? 'request_window' : 'recorded', damageProvided: row.entryData.damage != null } } : {}) }];
}
