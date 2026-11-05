import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalFactKey } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { effectiveFactEvents } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { active } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const damageIdentity = entry => canonicalFactKey(Object.fromEntries(['killerId', 'gameRound', 'damage', 'outcome']
  .map(name => [name, entry[name] ?? null])));

function sourceRefs(room, row, collection) {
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
  const ledger = room.current?.ingestCombatLedger;
  const registrations = sameScope(ledger?.scope, roomScope(room)) ? Object.values(ledger.registrations ?? {})
    .filter(saved => saved.recordId === row.id && saved.logicalKey === row.ingestCombat?.logicalKey) : [];
  const evidenceRefs = uniqueRefs([...(row.evidenceRefs ?? []), ...(row.ingestCombat?.evidenceRefs ?? []),
    ...registrations.flatMap(saved => saved.appliedPlan?.evidenceRefs ?? [])]);
  return [{ identity: canonicalFactKey(identity), key: canonicalFactKey(key), source: human(row) ? 'human' : collection,
    ...(evidenceRefs.length ? { evidenceRefs } : {}),
    ...(collection === 'damageReports' ? { qualification: { judgeApproved: row.status === 'approved',
      timing: row.entryData.gameRound == null ? 'request_window' : 'recorded', damageProvided: row.entryData.damage != null } } : {}) }];
}

const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

const currentRecord = row => active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(row.status);

const killRows = (room, context) => [...effectiveFactEvents(room, context).filter(row => row.lethal !== false)
  .map(row => ({ ...row, factCollection: 'combatEvents' })),
...(room.current?.combatReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && row.lethal !== false
  && ['pending', 'conflict'].includes(row.status)).map(row => ({ ...row, factCollection: 'combatReports' }))];

const combatKeys = (room, context) => killRows(room, context).map(row => ({
  id: row.id, requestId: row.skillRequestId ?? row.requestId, playerId: row.playerId, gameRound: row.gameRound,
  opponentId: row.opponentId, killerId: row.killerId, victimId: row.victimId, metric: row.metric,
}));

function kill(room, key, context = {}) {
  const rows = killRows(room, context).filter(row => selected(row, key));
  return mergeRows(rows, row => ({ id: row.id, killerId: row.killerId, victimId: row.victimId,
    gameRound: row.gameRound, lethal: true, alivePlayerIds: row.alivePlayerIds ?? null,
    ...Object.fromEntries(['ingestEvidenceVersion', 'ingestKillCoverageThroughRound']
      .filter(name => Object.hasOwn(row, name)).map(name => [name, row[name]])) }), 'combatEvents', references(room, 'combatEvents'));
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '实际击杀', key: { victimId: playerField('被击杀者'), gameRound: roundField() },
    value: { killerId: playerField('击杀者'), lethal: field('boolean', '是否致死') },
    check: (_room, key, value) => value.lethal === true && key.victimId !== value.killerId,
    project: (value, key) => ({ ...key, ...value, id: JSON.stringify(['kill', key.victimId, key.gameRound]) }) }),
  ...{"kind":"kill","scope":"event","shape":{"killerId":"player","victimId":"player","gameRound":"integer","lethal":"boolean"},"boundary":"combatResult","coverage":"kills","visibility":"judge","sources":{"manual":{"formKey":"combat","authority":"judge"},"ingest":{"claimKinds":["kill.actor","battle.result"],"sections":["battles","eliminations"]}},"merge":"humanOverAuto"},
  read: kill, keys: combatKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('kills'),
});
