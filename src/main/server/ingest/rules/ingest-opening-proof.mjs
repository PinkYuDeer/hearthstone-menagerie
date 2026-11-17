import { contentHash } from "#server/ingest/service/store.mjs";
import { combatPrimary } from "#server/ingest/combat/ingest-combat-common.mjs";

export const hashOpening = value => contentHash(JSON.parse(JSON.stringify(value)));
export const openingInteger = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
export const openingUnique = values => [...new Set(values)].sort();
const text = value => typeof value === 'string' && value.length > 0;
const players = room => room.roster.players.filter(player => !player.managed);
const qualities = new Set(['complete', 'observed_complete', 'combat_setup_complete', 'observed_setup_boundary', 'log_local_binding', 'manual_identity_binding']);
const tribes = { '野兽': 'BEAST', '恶魔': 'DEMON', '龙': 'DRAGON', '元素': 'ELEMENTAL', '机械': 'MECHANICAL', '鱼人': 'MURLOC',
  '畸变怪': 'ABERRATION', '海盗': 'PIRATE', '野猪人': 'QUILBOAR', '亡灵': 'UNDEAD', '中立': 'NEUTRAL' };
const races = new Set([...Object.values(tribes).filter(race => race !== 'NEUTRAL'), 'NAGA', 'TOTEM', 'ALL']);
export const openingRef = (source, record) => ({ sourceId: source.sourceId, seq: record.seq,
  eventId: record.proof?.eventId ?? null, intervalId: record.sourceContext?.intervalId ?? null });

export function openingPrimary(room, snapshot, source, record, gameRound, ownView = true) {
  const c = record.sourceContext, local = c?.localPlayerId, owner = players(room).find(player => player.id === local);
  return Boolean(owner && (!ownView || record.playerId === local) && c.localRole === 'player' && c.perspectiveOwner === local
    // The sealed snapshot already classified this exact event against either
    // the shared game UUID or its authenticated complete-roster agent alias.
    && combatPrimary(room, snapshot, source, { round: gameRound }, record, ownView)
    && (!owner.accountId || owner.accountId === source.accountId)
    && openingInteger(record.seq, 1, source.throughSeq) && source.throughSeq === snapshot.sourceWatermarks[source.sourceId]
    && record.observedRound === gameRound && text(record.proof?.eventId)
    && !(record.missing ?? []).some(issue => ['phase:unknown', 'observedRound:mismatch', 'quality:incomplete'].includes(issue)));
}

export function openingInterrupted(snapshot, source, start, end, sections = []) {
  const inRange = item => item.sourceId === source.sourceId && (item.seq == null || item.seq >= start && item.seq <= end);
  return source.rounds.some(round => (round.sections?.continuity ?? []).some(record =>
    (record.value?.appliesFromSeq ?? record.seq) <= end && (record.value?.appliesThroughSeq ?? record.seq) >= start))
    || snapshot.missing.some(item => inRange(item) && item.section === 'continuity' && item.reason !== 'section_missing')
    || snapshot.conflicts.some(item => inRange(item) && ['continuity', ...sections].includes(item.section));
}

const living = value => value && !(typeof value.health === 'number' && value.health <= 0) && !['LOST', 'CONCEDED', 'DEAD'].includes(value.playState)
  && (typeof value.health === 'number' && value.health > 0 || ['PLAYING', 'ALIVE'].includes(value.playState));

export function openingPair(room, snapshot, playerId, gameRound) {
  const observations = [], early = [], actual = [], missing = [], rejectedTerminal = [];
  for (const source of snapshot.sources) for (const round of source.rounds) if (round.round === gameRound)
    for (const record of round.sections?.pairings ?? []) {
      const v = record.value, local = v?.localPlayerId, opponent = v?.opponentPlayerId;
      if (!v || local !== playerId && opponent !== playerId || !openingPrimary(room, snapshot, source, record, gameRound)) continue;
      const item = { ...openingRef(source, record), playerId: local, opponentPlayerId: opponent,
        phase: record.phase, source: v.source ?? null, boundary: v.boundary ?? null, pairingScope: v.pairingScope ?? null,
        ghost: v.ghost ?? null, players: v.players ?? [] };
      observations.push(item);
      if (v.ghost === true || Array.isArray(v.players) && v.players.some(p => [local, opponent].includes(p.playerId)
        && (typeof p.health === 'number' && p.health <= 0 || ['LOST', 'CONCEDED', 'DEAD'].includes(p.playState)))) rejectedTerminal.push(item);
      if (v.kind !== 'combat_pairing' || local !== record.playerId || local === opponent
        || !players(room).some(player => player.id === opponent) || v.round != null && v.round !== gameRound
        || v.ghost === true || !Array.isArray(v.players) || ![local, opponent].every(id => living(v.players.find(p => p.playerId === id)))
        || (record.missing ?? []).some(issue => issue !== 'ghost:unknown' && /^(players|ghost|localPlayerId|opponentPlayerId|round)([.:])/.test(issue))
        || openingInterrupted(snapshot, source, record.seq, record.seq, ['pairings'])) { missing.push('pairing:living_primary_pair'); continue; }
      const candidate = { ...item, targetId: local === playerId ? opponent : local };
      actual.push(candidate);
      if (local === playerId && record.phase === 'recruit' && v.source === 'next_opponent_player_id'
        && v.boundary === 'next_opponent_observed' && v.pairingScope === 'scheduled_in_recruit') early.push(candidate);
    }
  const targets = openingUnique(actual.map(item => item.targetId));
  const conflict = targets.length > 1 || actual.length > 0 && rejectedTerminal.length > 0
    || snapshot.conflicts.some(item => item.section === 'pairings' && item.round === gameRound
      && observations.some(record => record.sourceId === item.sourceId));
  return { targetId: targets.length === 1 && !conflict ? targets[0] : null, early, actual, observations,
    conflict, missing: openingUnique(missing) };
}

export function openingTerminals(room, snapshot, playerId, beforeRound) {
  const result = [];
  for (const source of snapshot.sources) for (const round of source.rounds) if (round.round < beforeRound) {
    for (const [kind, rows] of [['player', round.players ?? []], ['boundary', round.sections?.boundaries ?? []]])
      for (const record of rows) {
        const v = record.value;
        if (!v || !openingPrimary(room, snapshot, source, record, round.round, kind !== 'player')
          || record.missing?.length || v.complete === false || ['incomplete', 'unknown', 'coverage_gap'].includes(v.quality)
          || openingInterrupted(snapshot, source, record.seq, record.seq, [kind === 'player' ? 'players' : 'boundaries'])) continue;
        if (kind === 'player' && v.playerId === playerId && v.placementStatus !== 'observed_leaderboard'
            && ['LOST', 'CONCEDED'].includes(v.playState)
          || kind === 'boundary' && record.playerId === playerId && record.phase === 'complete'
            && v.kind === 'game_ended' && (v.gameUuid == null || v.gameUuid === snapshot.gameUuid
              || v.gameUuid === record.sourceContext.gameUuid))
          result.push({ ...openingRef(source, record), round: round.round });
      }
  }
  return result.sort((a, b) => a.eventId.localeCompare(b.eventId));
}

function cardRaces(entity, catalog, build) {
  const definition = catalog.cards[entity.cardId], metadata = entity.metadata ?? {};
  if (!definition || metadata.gameBuild != null && String(metadata.gameBuild) !== build) return null;
  const source = metadata.raceSource;
  if (source != null && !['catalog', 'log_primary_tag', 'log_primary_tag_with_catalog_races'].includes(source)) return null;
  if (!['log_primary_tag', 'log_primary_tag_with_catalog_races'].includes(source))
    return Array.isArray(definition.races) && definition.races.every(race => races.has(race)) ? definition.races : null;
  const race = metadata.race;
  if (['BLANK', 'INVALID'].includes(race)) return [];
  if (!races.has(race)) return null;
  return race === definition.race && Array.isArray(definition.races) && definition.races.every(value => races.has(value))
    ? definition.races : [race];
}

function sourceCatalog(room, snapshot, source, opening, getVerifiedCardCatalog) {
  const builds = [];
  for (const round of source.rounds) for (const record of round.sections?.buildObservations ?? []) {
    if (record.seq > opening.seq || !openingPrimary(room, snapshot, source, record, round.round)
      || record.value?.kind !== 'game_build_observed' || !/^[1-9][0-9]{0,11}$/.test(String(record.value.build ?? ''))
      || openingInterrupted(snapshot, source, record.seq, opening.seq, ['buildObservations'])) continue;
    builds.push(String(record.value.build));
  }
  const unique = openingUnique(builds);
  if (unique.length !== 1) return { missing: unique.length ? 'build:conflicting' : 'build:unobserved', dependency: null, catalog: null };
  let catalog;
  try { catalog = getVerifiedCardCatalog?.(unique[0]); } catch { catalog = null; }
  if (!catalog || String(catalog.build) !== unique[0] || !openingInteger(catalog.revision, 1, Number.MAX_SAFE_INTEGER)
    || ![catalog.payloadSha256, catalog.sourceSha256].every(value => /^[a-f0-9]{64}$/.test(value ?? ''))
    || !catalog.cards || catalog.cards instanceof Map) return { missing: 'catalog:verified_matching_build', dependency: null, catalog: null };
  return { missing: null, catalog, dependency: Object.fromEntries(['build', 'revision', 'payloadSha256', 'sourceSha256'].map(key => [key, catalog[key]])) };
}

/** Returns private semantic observations; callers expose only count markers. */
export function openingBoards(room, snapshot, playerId, opponentId, gameRound, selectedTribes, getVerifiedCardCatalog) {
  const observations = [];
  for (const source of snapshot.sources) for (const round of source.rounds) if (round.round === gameRound)
    for (const record of round.sections?.combatOpenings ?? []) {
      const v = record.value, local = v?.localPlayerId, opponent = v?.opponentPlayerId;
      if (!v || ![local, opponent].includes(playerId) || ![local, opponent].includes(opponentId)
        || !openingPrimary(room, snapshot, source, record, gameRound)) continue;
      const side = local === playerId ? 'friendly' : 'opponent', key = side === 'friendly' && !Object.hasOwn(v, 'friendlyBoard') ? 'board' : `${side}Board`;
      const board = v[key], missing = [];
      if (local === opponent || record.phase !== 'combat' || v.trigger !== 'combat_setup_complete'
        || !qualities.has(v.quality) || v.complete === false || (side === 'friendly'
          ? v.friendlyBoardComplete !== true && v.localBoardComplete !== true : v.opponentBoardComplete !== true)) missing.push('board:complete_boundary');
      if (!Array.isArray(board) || board.length > 7 || Object.keys(board).length !== board.length) missing.push('board:shape');
      else if (new Set(board.map(e => e?.entityId)).size !== board.length || board.some(entity => !entity
        || !openingInteger(entity.entityId, 1, Number.MAX_SAFE_INTEGER) || !['MINION', '4'].includes(entity.cardType)
        || !['PLAY', '1'].includes(entity.zone) || entity.definitionComplete !== true
        || entity.controller !== playerId)) missing.push('board:entities');
      for (const issue of record.missing ?? []) {
        // Client catalog race arrays may be null with an old embedded build.
        // The trusted exact-build registry supplies them; an invalid log origin cannot fall back to static.
        const metadata = issue.includes('.metadata.');
        const relevantMetadata = selectedTribes && /\.metadata\.(raceSource|gameBuild):invalid$/.test(issue);
        const entityField = /\.(entityId|controller|cardType|zone|definitionComplete):/.test(issue)
          || selectedTribes && (/\.cardId:/.test(issue) || /\.metadata:/.test(issue));
        if (issue.startsWith(`${key}:`) || issue.startsWith(`${key}.`) && (metadata ? relevantMetadata : entityField)
          || issue.startsWith(`${side}BoardComplete:`)) missing.push(`board:${issue}`);
      }
      if (openingInterrupted(snapshot, source, record.seq, record.seq, ['combatOpenings'])) missing.push('board:continuity');
      let count = Array.isArray(board) ? board.length : null, catalogDependency = null, semanticRaces = null;
      if (selectedTribes && !missing.length && board.length) {
        const trusted = sourceCatalog(room, snapshot, source, record, getVerifiedCardCatalog);
        if (trusted.missing) missing.push(trusted.missing);
        else {
          catalogDependency = trusted.dependency;
          semanticRaces = board.map(entity => cardRaces(entity, trusted.catalog, String(trusted.catalog.build)));
          if (semanticRaces.some(value => value === null)) missing.push('catalog:card_races_unproven');
          else {
            const selected = selectedTribes.map(value => tribes[value]);
            if (selected.some(value => !value)) missing.push('declaration:tribes');
            count = semanticRaces.filter(values => values.length === 0 ? selected.includes('NEUTRAL')
              : selected.some(value => value !== 'NEUTRAL' && (values.includes(value) || values.includes('ALL')))).length;
          }
        }
      }
      observations.push({ ...openingRef(source, record), side, missing: openingUnique(missing), count,
        catalogDependency, semanticDigest: hashOpening({ board: Array.isArray(board) ? board.map((entity, index) => ({
          entityId: entity?.entityId ?? null, controller: entity?.controller ?? null, cardId: selectedTribes ? entity?.cardId ?? null : null,
          races: semanticRaces?.[index] ?? null })) : null, count, catalogDependency }) });
    }
  const reliable = observations.filter(item => !item.missing.length), counts = openingUnique(reliable.map(item => item.count));
  return { observations, reliable, count: counts.length === 1 ? counts[0] : null, conflict: counts.length > 1,
    dependencies: [...new Map(reliable.filter(item => item.catalogDependency).map(item => [hashOpening(item.catalogDependency), item.catalogDependency])).values()] };
}

export function openingFoxClosure(room, snapshot, sourceId, gameRound) {
  const result = [];
  for (const source of snapshot.sources) for (const round of source.rounds) {
    for (const record of round.players ?? []) if (round.round === gameRound + 1 && record.playerId === sourceId
      && openingPrimary(room, snapshot, source, record, round.round) && record.phase === 'recruit'
      && record.value?.boundary === 'round_start' && !openingInterrupted(snapshot, source, record.seq, record.seq, ['players']))
      result.push({ ...openingRef(source, record), round: round.round, ended: false });
    for (const record of round.players ?? []) if (round.round >= gameRound && record.playerId === sourceId
      && openingPrimary(room, snapshot, source, record, round.round) && record.value?.playerId === sourceId
      && ['LOST', 'CONCEDED'].includes(record.value.playState) && record.value.placementStatus !== 'observed_leaderboard'
      && record.value.complete !== false && !record.missing?.length
      && !openingInterrupted(snapshot, source, record.seq, record.seq, ['players']))
      result.push({ ...openingRef(source, record), round: round.round, ended: true });
    for (const record of round.sections?.boundaries ?? []) if (round.round >= gameRound && record.playerId === sourceId
      && openingPrimary(room, snapshot, source, record, round.round) && record.phase === 'complete'
      && record.value?.kind === 'game_ended' && (record.value.gameUuid == null || record.value.gameUuid === snapshot.gameUuid
        || record.value.gameUuid === record.sourceContext.gameUuid)
      && !openingInterrupted(snapshot, source, record.seq, record.seq, ['boundaries']))
      result.push({ ...openingRef(source, record), round: round.round, ended: true });
  }
  return result.sort((a, b) => a.eventId.localeCompare(b.eventId))[0] ?? null;
}
