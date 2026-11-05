/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField, countField } from '#server/engine/rules/facts/manual-input.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { mergeRows, integer, selected, keyObject, withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { currentRecord } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';

const sortedTribes = value => Array.isArray(value) ? value.toSorted() : value;
const observations = (room, context) => (room.current?.battleReports ?? [])
  .filter(row => currentRecord(row) && withinProjection(row, context) && (row.selfCount != null || row.opponentCount != null))
  .map(row => ({ ...row, tribes: sortedTribes(row.tribes ?? (room.current?.skills ?? [])
    .find(use => use.id === (row.skillRequestId ?? row.requestId))?.payload?.tribes) }));
export const tribeKeys = (room, context = {}) => [...new Map(observations(room, context)
  .filter(row => context.subjectId == null || row.playerId === context.subjectId)
  .map(row => ({ playerId: row.playerId, gameRound: row.gameRound, opponentId: row.opponentId,
    ...(row.tribes ? { tribes: row.tribes } : {}) })).map(key => [JSON.stringify(key), key])).values()];

/** Historical reports identify what was counted through their original declaration.
 * This is measurement metadata; it never limits which ability may read the count. */
export function tribeCount(room, key, context = {}) {
  const { requestId: _requestId, ...query } = keyObject(key);
  if (query.tribes) query.tribes = sortedTribes(query.tribes);
  const current = observations(room, context).filter(row => query.playerId != null || context.subjectId == null
    || row.playerId === context.subjectId);
  const matched = current.filter(row => selected(row, query));
  const rows = context.subjectId == null ? matched : current.filter(row => matched.some(value =>
    row.playerId === value.playerId && row.opponentId === value.opponentId && row.gameRound === value.gameRound
    && JSON.stringify(row.tribes) === JSON.stringify(value.tribes)));
  return mergeRows(rows, row => integer(row.selfCount, 0) && integer(row.opponentCount, 0)
    ? { id: JSON.stringify([row.playerId, row.opponentId, row.gameRound, ...(row.tribes ? [row.tribes] : [])]), playerId: row.playerId,
      opponentId: row.opponentId, gameRound: row.gameRound, tribes: row.tribes,
      selfCount: row.selfCount, opponentCount: row.opponentCount } : null,
  'battleReports', { refs: row => sourceRefs(room, row, 'battleReports') });
}

export default defineFact({
  manual: manualInput({ title: '开战种族数量', key: { playerId: playerField('选手'), gameRound: roundField(),
      tribes: field('array', '种族集合', { minItems: 1, maxItems: 20, unique: true, unordered: true, items: field('text', '种族') }) },
    value: { opponentId: playerField('实际对手'), selfCount: countField('本人种族数量'), opponentCount: countField('对手种族数量') },
    check: (_room, key, value) => key.playerId !== value.opponentId,
    project: (value, key) => ({ ...value, ...key, id: JSON.stringify([key.playerId, value.opponentId, key.gameRound, key.tribes]) }) }),
  ...{"kind":"tribe.count","scope":"turnPlayer","shape":{"selfCount":"integer","opponentCount":"integer"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"peacock-counts","authority":"judge"},"ingest":{"claimKinds":["battle.pair"],"sections":["battles","combatOpenings","buildObservations"]}},"merge":"humanOverAuto"},
  read: tribeCount, keys: tribeKeys, sourceModule: import.meta.url,
});
