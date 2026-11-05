import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalFactKey } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { active } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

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

const battleKeys = (room, context = {}) => [...new Map(recordKeys('battleReports', row => currentRecord(row)
  && withinProjection(row, context) && row.outcome != null
  && (context.subjectId == null || row.playerId === context.subjectId))(room)
  .map(row => [JSON.stringify([row.playerId, row.gameRound]), { playerId: row.playerId, gameRound: row.gameRound }])).values()];

function battles(room, key, predicate = () => true, context = {}) {
  return (room.current?.battleReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function battleResult(room, key, context = {}) {
  const query = Object.fromEntries(Object.entries(keyObject(key)).filter(([name]) => name !== 'requestId'));
  const current = battles(room, {}, row => row.outcome != null
    && (context.subjectId == null || row.playerId === context.subjectId), context);
  const matched = current.filter(row => selected(row, query));
  const rows = context.subjectId == null ? matched
    : current.filter(row => matched.some(item => item.gameRound === row.gameRound));
  const result = mergeRows(rows, row => ['win', 'loss', 'tie'].includes(row.outcome)
    ? { id: JSON.stringify([row.playerId, row.opponentId, row.gameRound]), playerId: row.playerId,
      opponentId: row.opponentId, gameRound: row.gameRound, outcome: row.outcome } : null,
  'battleReports', references(room, 'battleReports'));
  return result;
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '战斗胜负', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), outcome: field('enum', '胜负', { options: ['win', 'loss', 'tie'],
      optionLabels: { win: '胜', loss: '负', tie: '平' } }),
      ghost: field('boolean', '对手是否为幽灵') },
    check: (_room, key, value) => key.playerId !== value.opponentId,
    project: (value, key) => ({ ...value, ...key, id: JSON.stringify([key.playerId, value.opponentId, key.gameRound]) }) }),
  ...{"kind":"battle.result","scope":"turnPlayer","shape":{"outcome":"win|loss|tie","opponentId":"player"},"boundary":"combatResult","coverage":"battles","visibility":"judge","sources":{"manual":{"formKey":"skill-battle","authority":"judge"},"ingest":{"claimKinds":["battle.result"],"sections":["battles"]}},"merge":"humanOverAuto"},
  read: battleResult, keys: battleKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('battles'),
});
