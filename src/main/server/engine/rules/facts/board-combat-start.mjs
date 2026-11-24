/**
 * 取证约束：
 * `board.combatStart` 保存同一完整开场的双方阵容，校验实体/位置唯一性、归属、完整性及时间别名；不拼半板，不把尸体阵容镜
 * 像为已死选手本人战斗。种族与星级使用精确build的验签目录和同帧原始CARDRACE/TECH_LEVEL，日志优先；动态主种族不拼旧双种族
 * ，客户端元数据不能冒充日志。
 */
/** R1.5 通用开战阵容。只保存同一原子开场的物理信息，不选择动物或种族集合。 */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, ordinalField, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { unknown, integer, canonicalFactKey } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations, intervalInterrupted, primaryObservation, observationRef } from '#server/ingest/storage/continuity.mjs';
import { isCombatStartObservation, observedOpponent } from '#server/engine/rules/facts/opponent-actual.mjs';

const races = /** @type {const} */ (['ABERRATION', 'ALL', 'BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MECHANICAL',
  'MURLOC', 'NAGA', 'PIRATE', 'QUILBOAR', 'TOTEM', 'UNDEAD']);
const signature = value => JSON.stringify(canonicalFactKey(value));
const sorted = values => values.toSorted((a, b) => signature(a).localeCompare(signature(b)));
const sha = value => /^[a-f0-9]{64}$/.test(value ?? '');
const tier = value => integer(value, 1, 7);
const boardSignature = board => signature(sorted(board.map(entity => ({ ...entity,
  cardType: entity.cardType === '4' ? 'MINION' : entity.cardType, zone: entity.zone === '1' ? 'PLAY' : entity.zone }))));

function trustedCatalog(room, snapshot, source, opening, getter) {
  const observations = [];
  for (const round of source.rounds) for (const record of round.sections.buildObservations ?? []) {
    if (record.seq > opening.seq || record.value.kind !== 'game_build_observed'
      || !primaryObservation(room, snapshot, source, record, round.round)
      || intervalInterrupted(snapshot, source, record.seq, opening.seq,
        opening.sourceContext.intervalId, ['buildObservations', 'combatOpenings'])) continue;
    observations.push(record);
  }
  const refs = observations.map(record => ({ source: 'automatic', identity: observationRef(source, record),
    evidenceRefs: [{ ...observationRef(source, record), snapshotDigest: snapshot.digest }] }));
  const builds = [...new Set(observations.map(record => String(record.value.build ?? '')))];
  if (builds.length !== 1 || !/^[1-9][0-9]{0,11}$/.test(builds[0]))
    return { state: builds.length > 1 ? 'conflict' : 'unknown', refs, reason: 'board_build_unproven' };
  let catalog;
  try { catalog = getter?.(builds[0]); } catch { catalog = null; }
  if (!catalog || String(catalog.build) !== builds[0] || !integer(catalog.revision, 1, Number.MAX_SAFE_INTEGER)
    || !sha(catalog.payloadSha256) || !sha(catalog.sourceSha256) || !Object.isFrozen(catalog)
    || !catalog.cards || !Object.isFrozen(catalog.cards) || catalog.cards instanceof Map)
    return { state: 'unknown', refs, reason: 'board_verified_catalog_missing' };
  const dependency = Object.fromEntries(['build', 'revision', 'payloadSha256', 'sourceSha256']
    .map(name => [name, catalog[name]]));
  return { state: 'known', catalog, dependency, refs };
}

function unitRaces(entity, catalog) {
  const metadata = entity.metadata ?? {}, definition = catalog.cards[entity.cardId];
  const unproven = { value: null, conflict: false };
  if (!definition || !Object.isFrozen(definition)
    || metadata.gameBuild != null && String(metadata.gameBuild) !== String(catalog.build)) return unproven;
  if (metadata.raceSource != null
    && !['catalog', 'log_primary_tag', 'log_primary_tag_with_catalog_races'].includes(metadata.raceSource)) return unproven;
  const valid = values => Array.isArray(values) && values.every(value => races.includes(value));
  const hasRaw = Object.hasOwn(entity.tags ?? {}, 'CARDRACE'), raw = entity.tags?.CARDRACE;
  const claimsLog = ['log_primary_tag', 'log_primary_tag_with_catalog_races'].includes(metadata.raceSource);
  if (claimsLog && !hasRaw) return unproven;
  if (hasRaw && !races.includes(raw) && !['BLANK', 'INVALID'].includes(raw)) return unproven;
  if (claimsLog && metadata.race !== raw) return { value: null, conflict: true };
  // A dynamic primary replaces the static tribes. The same primary permits
  // the verified multi-tribe definition; metadata.races never supplies truth.
  const values = !hasRaw || raw === definition.race ? definition.races
    : ['BLANK', 'INVALID'].includes(raw) ? [] : [raw];
  return { value: valid(values) ? [...new Set(values)].sort() : null, conflict: false };
}

function unitTier(entity, catalog) {
  const metadata = entity.metadata ?? {}, definition = catalog.cards[entity.cardId];
  const expected = definition?.tavernTier;
  const hasRaw = Object.hasOwn(entity.tags ?? {}, 'TECH_LEVEL'), raw = entity.tags?.TECH_LEVEL;
  const actual = typeof raw === 'number' ? raw : /^\d+$/.test(raw ?? '') ? Number(raw) : null;
  const claimsLog = metadata.tavernTierSource === 'log_tag';
  const missing = hasRaw && !tier(actual) || claimsLog && (!hasRaw || !tier(metadata.tavernTier))
    || metadata.tavernTierSource != null && !['log_tag', 'catalog'].includes(metadata.tavernTierSource);
  const conflict = claimsLog && hasRaw && tier(actual) && tier(metadata.tavernTier) && actual !== metadata.tavernTier;
  // Log TECH_LEVEL is the actual value, including a hotfix or dynamic change.
  // Client catalog metadata cannot override it, even with a matching build.
  return { value: missing || conflict ? null : hasRaw ? actual : tier(expected) ? expected : null, missing, conflict };
}

function boardShape(board, owner) {
  return Array.isArray(board) && board.length <= 7 && Object.keys(board).length === board.length
    && new Set(board.map(entity => entity.entityId)).size === board.length
    && new Set(board.map(entity => entity.position)).size === board.length
    && board.every(entity => integer(entity.entityId, 1, Number.MAX_SAFE_INTEGER)
      && integer(entity.position, 1, 7) && entity.controller === owner && typeof entity.cardId === 'string'
      && entity.cardId.length > 0 && ['MINION', '4'].includes(entity.cardType)
      && ['PLAY', '1'].includes(entity.zone) && entity.definitionComplete === true);
}

function automaticBoard(room, snapshot, options) {
  const candidates = provenObservations(room, snapshot, 'combatOpenings', (record, gameRound) => {
    if (!isCombatStartObservation(record)) return null;
    return { key: { playerId: record.playerId, gameRound }, record, state: 'unknown', value: null };
  });
  return candidates.map(candidate => {
    const { record, key } = candidate, v = record.value;
    const source = snapshot.sources.find(row => row.sourceId === candidate.sourceId);
    const pair = observedOpponent(room, record, key.gameRound);
    const done = (state, value, reason, extra = {}) => {
      const { record: _record, ...metadata } = candidate;
      return { ...metadata, state, value, reason, ...extra };
    };
    const complete = (value, extra = {}) => {
      if (value.corpse !== null) return done('known', value, undefined, extra);
      const { corpse: _corpse, ...partial } = value;
      return done('unknown', null, 'opponent_corpse_unproven', { ...extra, partial });
    };
    if (candidate.reason || !pair || pair.state !== 'known' && pair.reason !== 'opponent_corpse_unproven')
      return done(pair?.state === 'conflict' ? 'conflict' : 'unknown', null, candidate.reason ?? pair?.reason);
    const pairing = pair.value ?? { ...pair.partial, corpse: null };
    const flags = ['friendlyBoardComplete', 'localBoardComplete'];
    const ownField = Object.hasOwn(v, 'friendlyBoard') ? 'friendlyBoard' : 'board';
    const own = v[ownField], opponent = v.opponentBoard;
    const aliasesAgree = !Object.hasOwn(v, 'friendlyBoard') || !Object.hasOwn(v, 'board')
      || Array.isArray(v.friendlyBoard) && Array.isArray(v.board)
        && boardSignature(v.friendlyBoard) === boardSignature(v.board);
    const deadSelf = v.players?.some(player => player.playerId === key.playerId
      && (typeof player.health === 'number' && player.health <= 0 || ['LOST', 'CONCEDED', 'DEAD'].includes(player.playState)));
    const invalid = v.phase != null && v.phase !== 'combat'
      || v.observedRound != null && v.observedRound !== key.gameRound || deadSelf
      || (record.missing ?? []).some(issue => /^(round|observedRound|phase|localPlayerId|opponentPlayerId):/.test(issue)
      || [...flags, 'opponentBoardComplete'].some(name => issue.startsWith(`${name}:`) && !issue.endsWith(':unproven'))
      || [ownField, 'opponentBoard'].some(name => issue.startsWith(`${name}:`)
        || issue.startsWith(`${name}.`) && (/\.(entityId|controller|position|cardId|cardType|zone|definitionComplete):/.test(issue)
          || /\.metadata(\.(race|raceSource|gameBuild|tavernTier|tavernTierSource|catalogBuild|catalogSourceSha256))?:invalid$/.test(issue)
          || /\.tags:(invalid|missing|unknown)$/.test(issue)
          || /\.tags\.(TECH_LEVEL|CARDRACE):invalid$/.test(issue))));
    if (!aliasesAgree || invalid || !flags.some(name => v[name] === true)
      || flags.some(name => Object.hasOwn(v, name) && v[name] !== true) || v.opponentBoardComplete !== true
      || !boardShape(own, key.playerId) || !boardShape(opponent, pairing.opponentId)
      || new Set([...own, ...opponent].map(entity => entity.entityId)).size !== own.length + opponent.length)
      return done('unknown', null, 'atomic_combat_boards_unproven', { partial: pairing });
    if (!own.length && !opponent.length)
      return complete({ ...pairing, friendlyBoard: [], opponentBoard: [] });
    const trusted = trustedCatalog(room, snapshot, source, record, options.getVerifiedCardCatalog);
    const refs = [...candidate.refs, ...trusted.refs];
    if (trusted.state !== 'known') return done(trusted.state, null, trusted.reason, { refs, partial: pairing });
    refs.push({ source: 'automatic', identity: observationRef(source, record), catalogDependency: trusted.dependency });
    let conflict = false, missing = false;
    const convert = board => board.map(entity => {
      const checkedRaces = unitRaces(entity, trusted.catalog), checked = unitTier(entity, trusted.catalog);
      missing ||= checkedRaces.value === null || checked.missing;
      conflict ||= checked.conflict || checkedRaces.conflict;
      return { tribes: checkedRaces.value, tavernTier: checked.value };
    }).toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const value = { ...pairing, friendlyBoard: convert(own), opponentBoard: convert(opponent) };
    if (!conflict && !missing) return complete(value, { refs });
    return done(conflict ? 'conflict' : 'unknown', null,
      conflict ? 'board_card_metadata_disagrees' : 'board_card_races_unproven', { refs, partial: pairing });
  });
}

/** @param {string} label */
const boardField = label => field('array', label, { maxItems: 7, unordered: true,
  items: field('object', '随从', { fields: {
    tribes: field('array', '种族', { maxItems: races.length, unordered: true, unique: true,
      items: field('enum', '种族', { options: races }) }),
    tavernTier: ordinalField('随从星级', 1, 7, { nullable: true }),
  } }) });

export default defineFact({
  kind: 'board.combatStart', scope: 'turnPlayer', boundary: 'combatStart', coverage: null,
  shape: { opponentId: 'player', corpse: 'boolean|null', friendlyBoard: 'minion[]', opponentBoard: 'minion[]' },
  visibility: 'owner_private', merge: 'humanOverAuto', sourceModule: import.meta.url,
  sources: { manual: { formKey: 'combat-board', authority: 'judge' },
    ingest: { sections: ['combatOpenings', 'buildObservations'] } },
  manual: manualInput({ title: '开战双方完整阵容', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), corpse: field('boolean', '是否打尸体（对手已出局）', { nullable: true }),
      friendlyBoard: boardField('本人阵容'), opponentBoard: boardField('对手阵容') },
    check: (_room, key, value) => key.playerId !== value.opponentId }),
  automatic: { extract: automaticBoard }, read: () => unknown('combat_board_missing'), keys: () => [],
});
