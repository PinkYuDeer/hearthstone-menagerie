/**
 * 取证约束：
 * `tribe.count` 从通用阵容按公开中文种族集合推导，双种族/全种族每只计一次，中立独立计数；不按声明选择来源或内置尸体资格
 * 。人工计数优先，列表按物理坐标去重，引用保留基础阵容。
 */
import { factPlayerId, factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { factRecordRows, factInput, observedFact } from '#server/engine/rules/shared/fact-records.mjs';
/** Source: rule-engine architecture §15.2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField, countField } from '#server/engine/rules/facts/manual-input.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { mergeRows, integer, selected, keyObject, withinProjection, known, unknown, human }
  from '#server/engine/rules/facts/support/common.mjs';
import { currentRecord } from '#server/engine/rules/facts/support/qualification.mjs';
import { whole } from '#server/engine/rules/shared/windows.mjs';

const sortedTribes = value => Array.isArray(value) ? value.toSorted() : value;
const observations = (room, context) => factRecordRows(room, 'battleClaims')
  .filter(row => currentRecord(row) && withinProjection(row, context) && integer(factGameRound(row))
    && factPlayerId(row) != null && factInput(row).opponentId != null && factPlayerId(row) !== factInput(row).opponentId
    && (factInput(row).selfCount != null || factInput(row).opponentCount != null) && selectedTribes(factInput(row).tribes))
  .map(record => ({ record, value: { ...factInput(record), tribes: sortedTribes(factInput(record).tribes) } }));
const reportedTribeKeys = (room, context = {}) => [...new Map(observations(room, context)
  .filter(row => context.subjectId == null || factPlayerId(row) === context.subjectId)
  .map(row => ({ playerId: factPlayerId(row), gameRound: factGameRound(row), opponentId: factInput(row).opponentId,
    ...(factInput(row).tribes ? { tribes: factInput(row).tribes } : {}) })).map(key => [JSON.stringify(key), key])).values()];

/** A report must identify its measured tribes itself. A mutable declaration
 * cannot supply missing physical coordinates after the observation. */
function reportedTribeCount(room, key, context = {}) {
  const { requestId: _requestId, ...query } = keyObject(key);
  if (query.tribes) query.tribes = sortedTribes(query.tribes);
  const current = observations(room, context).filter(row => query.playerId != null || context.subjectId == null
    || factPlayerId(row) === context.subjectId);
  const matched = current.filter(row => selected(row, query));
  const rows = context.subjectId == null ? matched : current.filter(row => matched.some(value =>
    factPlayerId(row) === factPlayerId(value) && factInput(row).opponentId === factInput(value).opponentId && factGameRound(row) === factGameRound(value)
    && JSON.stringify(factInput(row).tribes) === JSON.stringify(factInput(value).tribes)));
  return mergeRows(rows, row => integer(factInput(row).selfCount, 0) && integer(factInput(row).opponentCount, 0)
    ? { id: JSON.stringify([factPlayerId(row), factInput(row).opponentId, factGameRound(row), ...(factInput(row).tribes ? [factInput(row).tribes] : [])]), playerId: factPlayerId(row),
      opponentId: factInput(row).opponentId, gameRound: factGameRound(row), tribes: factInput(row).tribes,
      selfCount: factInput(row).selfCount, opponentCount: factInput(row).opponentCount } : null,
  'battleReports', { refs: row => sourceRefs(room, row, 'battleReports') });
}

const tribeNames = { '野兽': 'BEAST', '恶魔': 'DEMON', '龙': 'DRAGON', '元素': 'ELEMENTAL', '机械': 'MECHANICAL',
  '鱼人': 'MURLOC', '畸变怪': 'ABERRATION', '海盗': 'PIRATE', '野猪人': 'QUILBOAR', '亡灵': 'UNDEAD',
  '中立': 'NEUTRAL', '纳迦': 'NAGA', '图腾': 'TOTEM' };
const selectedTribes = values => Array.isArray(values) && values.length > 0
  && values.every(value => Object.hasOwn(tribeNames, value))
  ? new Set(values.map(value => tribeNames[value])) : null;

export function tribeKeys(room, context = {}) {
  const reported = reportedTribeKeys(room, context), tribes = sortedTribes(context.query?.tribes);
  if (!selectedTribes(tribes) || !context.observe) return reported;
  const playerId = context.query?.playerId ?? context.subjectId;
  const boards = context.observe('board.combatStart', context.window ?? whole(), playerId == null ? {} : { playerId });
  const physical = boards.items.flatMap(row => row.refs.map(ref => ref.key))
    .filter(key => key?.playerId != null && integer(key.gameRound))
    .map(({ playerId, gameRound }) => ({ playerId, gameRound, tribes }));
  const keys = [...reported, ...physical].map(({ playerId, gameRound, tribes }) => ({ playerId, gameRound, tribes }));
  return [...new Map(keys.map(key => [JSON.stringify(key), key])).values()];
}

/** An arbitrary set is counted from physical minions. Dual/all-tribe minions
 * contribute once, and no declaration, ability threshold or corpse policy enters. */
export function tribeCount(room, key, context = {}) {
  const { requestId: _requestId, ...query } = keyObject(key);
  if (query.tribes) query.tribes = sortedTribes(query.tribes);
  const reported = reportedTribeCount(room, query, context);
  if (!context.get || query.tribes == null || observations(room, context).some(row => selected(row, query) && human(row)))
    return reported;
  const tribes = selectedTribes(query.tribes);
  if (!tribes) return unknown('tribe_set_unrecognized', 'board.combatStart');
  const board = context.get('board.combatStart', { playerId: query.playerId ?? context.subjectId, gameRound: query.gameRound });
  // The temporary old adapter remains readable before a generic pool exists.
  // An active pool's missing/conflicting board never falls back to old caches.
  if (board.state !== 'known') return board.source === null && reported.state === 'known' ? reported : board;
  const count = values => values.filter(row => row.tribes.length === 0 ? tribes.has('NEUTRAL')
    : row.tribes.some(tribe => tribes.has(tribe) || tribe === 'ALL' && [...tribes].some(value => value !== 'NEUTRAL'))).length;
  const playerId = board.value.playerId, gameRound = board.value.gameRound, opponentId = board.value.opponentId;
  const value = { id: JSON.stringify([playerId, opponentId, gameRound, query.tribes]), playerId, gameRound, opponentId,
    tribes: query.tribes, selfCount: count(board.value.friendlyBoard), opponentCount: count(board.value.opponentBoard) };
  return { ...(selected(observedFact(value), query) ? known(value, board.source) : unknown('tribe_coordinates_unmatched', board.source)),
    refs: board.refs };
}

export default defineFact({
  manual: manualInput({ title: '开战种族数量', key: { playerId: playerField('选手'), gameRound: roundField(),
      tribes: field('array', '种族集合', { minItems: 1, maxItems: 20, unique: true, unordered: true,
        items: field('enum', '种族', { options: /** @type {(keyof typeof tribeNames)[]} */ (Object.keys(tribeNames)) }) }) },
    value: { opponentId: playerField('实际对手'), selfCount: countField('本人种族数量'), opponentCount: countField('对手种族数量') },
    check: (_room, key, value) => key.playerId !== value.opponentId,
    project: (value, key) => ({ ...value, ...key, id: JSON.stringify([key.playerId, value.opponentId, key.gameRound, key.tribes]) }) }),
  "kind":"tribe.count","scope":"turnPlayer","shape":{"selfCount":"integer","opponentCount":"integer"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"tribe-counts","authority":"judge"},"ingest":{"sections":["combatOpenings","buildObservations"]}},"merge":"humanOverAuto",
  read: tribeCount, keys: tribeKeys, sourceModule: import.meta.url,
  derived: true, inputKinds: ['board.combatStart'],
});
