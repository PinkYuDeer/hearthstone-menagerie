import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalFactKey } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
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

const damageRows = (room, context) => [...(room.current?.damageReports ?? []).filter(currentRecord).flatMap(row =>
  (row.entries ?? []).map((entryData, entry) => ({ ...row, factCollection: 'damageReports', reportId: row.id, entry, entryData,
    requestId: row.skillRequestId ?? row.requestId, gameRound: entryData.gameRound, killerId: entryData.killerId,
    occurrence: entryData.occurrence ?? row.entries.slice(0, entry + 1).filter(other => other.gameRound === entryData.gameRound).length }))),
...effectiveFactEvents(room, context).filter(row => currentRecord(row) && row.damage != null).map(row => ({ ...row, factCollection: 'combatEvents',
  eventId: row.id, entry: 0, occurrence: row.occurrence ?? 1, playerId: row.victimId, requestId: row.skillRequestId ?? row.requestId }))]
  .filter(row => withinProjection(row, context));

const damageKeys = (room, context) => [...new Map(damageRows(room, context).filter(row => !row.noTrigger).map(row =>
  Number.isSafeInteger(row.gameRound) ? [JSON.stringify([row.playerId, row.gameRound, row.occurrence]),
    { playerId: row.playerId, gameRound: row.gameRound, occurrence: row.occurrence }]
    : [JSON.stringify([row.reportId, row.entry, row.id]), { reportId: row.reportId, entry: row.entry, id: row.id,
      playerId: row.playerId }])).values()];

function damage(room, key = {}, context = {}) {
  const { entryId, entryIdentity, ...locator } = keyObject(key);
  const filter = locator.reportId != null && entryId == null && entryIdentity == null ? { entry: 0, ...locator } : locator;
  const current = damageRows(room, context).filter(row => !row.noTrigger);
  const matched = current.filter(row => selected(row, filter)
    && (entryId == null || row.entryData?.id === entryId)
    && (entryIdentity == null || row.entryData != null
      && JSON.stringify(damageIdentity(row.entryData)) === JSON.stringify(canonicalFactKey(entryIdentity))));
  const rows = current.filter(row => matched.some(other => row.playerId === other.playerId
    && row.gameRound === other.gameRound && row.occurrence === other.occurrence));
  const result = mergeRows(rows, row => {
    const value = row.factCollection === 'damageReports' ? row.entryData : row;
    return { playerId: row.playerId, gameRound: row.gameRound, occurrence: row.occurrence,
      killerId: value.killerId ?? null, damage: value.damage ?? null, outcome: value.outcome ?? 'loss' };
  }, 'damageReports', references(room, 'damageReports'));
  if (result.state !== 'known') return result;
  const hit = result.value;
  if (!Number.isSafeInteger(hit.gameRound))
    return { ...result, state: 'unknown', value: null, reason: 'damage_timing_missing' };
  if (!['win', 'tie'].includes(hit.outcome) && (!Number.isFinite(hit.damage) || hit.damage < 0))
    return { ...result, state: 'unknown', value: null, reason: 'damage_value_missing' };
  return result;
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '实际损失', legacyKey: key => ({ ...key, occurrence: key.occurrence ?? (key.entry ?? 0) + 1 }),
    key: { playerId: playerField('损失者'), gameRound: roundField(),
      occurrence: field('integer', '同回合次序', { min: 1, max: 100 }) },
    value: { killerId: playerField('伤害来源'), damage: countField('实际损失数值'),
      outcome: field('enum', '战斗胜负', { options: ['win', 'loss', 'tie'], optionLabels: { win: '胜', loss: '负', tie: '平' } }) },
    check: (_room, key, value) => key.playerId !== value.killerId }),
  ...{"kind":"damage","scope":"event","shape":{"playerId":"player","gameRound":"integer|null","damage":"integer|null"},"boundary":"combatResult","coverage":"damage","visibility":"judge","sources":{"manual":{"formKey":"damage","authority":"judge"},"ingest":{"claimKinds":["battle.damage"],"sections":["battles"]}},"merge":"humanOverAuto"},
  read: damage, keys: damageKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('damage'),
});
