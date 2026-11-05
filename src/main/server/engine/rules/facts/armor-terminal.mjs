import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalFactKey } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { terminal } from '#server/engine/rules/adapters/fact-readers/timing.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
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

function currentArmorContext(room, row, context) {
  if (row.armorContext == null) return true;
  const finish = context?.get ? context.get('game.terminal', { kind: 'rules' }) : terminal(room, { kind: 'rules' });
  if (finish.state === 'conflict') return false;
  const end = finish.state === 'known' ? finish.value : null;
  const ranks = context?.get ? (room.players ?? []).map(player => ({ id: player.id,
    outcome: context.get('placement.final', { playerId: player.id }) })) : null;
  const pair = ranks ? [1, 2].map(rank => ranks.find(item => item.outcome.state === 'known' && item.outcome.value === rank)?.id ?? null)
    : [room.current?.rankings?.[0] ?? null, room.current?.rankings?.[1] ?? null];
  return row.armorContext === JSON.stringify([...pair, end])
    || end != null && Number(row.gameRound) === end && row.armorContext === JSON.stringify([...pair, null]);
}

const terminalArmorKeys = (room, context = {}) => recordKeys('battleReports', row => currentRecord(row)
  && row.metric === 'armored_win' && currentArmorContext(room, row, context))(room);

function battles(room, key, predicate = () => true, context = {}) {
  return (room.current?.battleReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function terminalArmor(room, key, context = {}) {
  return mergeRows(battles(room, key, row => row.metric === 'armored_win' && currentArmorContext(room, row, context), context), row => integer(row.armor, 0)
    ? { playerId: row.playerId, gameRound: row.gameRound, armor: row.armor } : null, 'battleReports', references(room, 'battleReports'));
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '战斗结束护甲', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { armor: countField('战斗结束护甲') } }),
  ...{"kind":"armor.terminal","scope":"turnPlayer","shape":{"armor":"integer","gameRound":"integer"},"boundary":"combatResult","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"terminal-armor","authority":"judge"},"ingest":{"claimKinds":["player.armor"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: terminalArmor, keys: terminalArmorKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('armor'),
});
