import { factInput, factSource, factClaim, factReviewState, factId, factPlayerId, factGameRound, factRequestId } from '#server/engine/rules/shared/fact-records.mjs';
import { canonicalFactKey, human, uniqueRefs } from './common.mjs';
import { sourceEvidence } from './source-inputs.mjs';

export const diceReferences = lock => [{ kind: 'lock.dice',
  identity: { useId: lock.useId, id: lock.id ?? null }, key: { useId: lock.useId },
  source: lock.authority ?? lock.source ?? 'recorded', visibility: 'public' }];
export function resolutionReferences(row) {
  if (row.provenance?.recordId == null) return [];
  const panda = row.kind === 'pandaRuling';
  return [{ kind: panda ? 'panda.ruling' : 'viper.target', source: row.authority ?? 'recorded', visibility: 'judge',
    identity: { recordId: row.provenance.recordId },
    key: panda ? { instanceId: row.instanceId } : { useId: row.useId, hitIndex: row.hitIndex } }];
}
const damageIdentity = entry => canonicalFactKey(Object.fromEntries(['killerId', 'gameRound', 'damage', 'outcome']
  .map(name => [name, entry[name] ?? null])));

/** O identities/keys are finalized at admission/conversion. F uses its own original coordinates. */
export function sourceRefs(room, record, collection) {
  const row = factInput(record), source = factSource(record), requestId = factRequestId(record);
  let identity, key;
  if (source && !factClaim(record)) {
    const reference = record.entryMeasurement?.reference ?? source.reference;
    identity = reference.identity;
    key = reference.key;
    // Domain-derived fact query key: damage projects a combat event onto the damaged player.
    if (record.factCollection === 'combatEvents') key = Object.fromEntries(['id', 'eventId', 'entry', 'playerId',
      'killerId', 'gameRound', 'requestId'].filter(name => row[name] != null).map(name => [name, row[name]]));
  } else {
    identity = { ...(collection === 'combatEvents' ? { eventId: factId(record) } : { reportId: row.reportId ?? factId(record) }),
      ...(requestId != null ? { requestId } : {}) };
    if (collection === 'damageReports') {
      if (row.entryData.id != null) identity.entryId = row.entryData.id;
      else identity.entry = damageIdentity(row.entryData);
    }
    if (identity.eventId == null && identity.reportId == null) Object.assign(identity,
      { playerId: factPlayerId(record) ?? null, killerId: row.killerId ?? null, victimId: row.victimId ?? null,
        gameRound: factGameRound(record) ?? null, metric: row.metric ?? null });
    key = { ...Object.fromEntries(['id', 'reportId', 'eventId', 'entry', 'playerId', 'killerId', 'victimId',
      'gameRound', 'opponentId', 'metric'].filter(name => row[name] != null).map(name => [name, row[name]])),
    ...(factId(record) == null && row.reportId == null && row.factCollection ? { factCollection: row.factCollection } : {}),
    ...(requestId != null ? { requestId } : {}) };
    if (collection === 'damageReports') {
      delete key.entry;
      Object.assign(key, row.entryData.id != null ? { entryId: row.entryData.id } : { entryIdentity: identity.entry });
    }
  }
  const evidenceRefs = uniqueRefs(source ? sourceEvidence(room, source) : (record.record ?? record).decision?.evidenceRefs ?? []);
  return [{ identity: canonicalFactKey(identity), key: canonicalFactKey(key), source: human(record) ? 'human' : collection,
    ...(evidenceRefs.length ? { evidenceRefs } : {}),
    ...(collection === 'damageReports' ? { qualification: { judgeApproved: factReviewState(record) === 'approved',
      timing: row.entryData.gameRound == null ? 'request_window' : 'recorded', damageProvided: row.entryData.damage != null } } : {}) }];
}
