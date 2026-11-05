import { ruleSnapshotRosterDigest } from "#server/ingest/service/rule-snapshot.mjs";
import { validateIngestRuleSnapshot } from "#server/ingest/integration/ingest-rule-evidence.mjs";
import { ingestDogSubjects } from "./ingest-dog-identity.mjs";
import { combatInteger as integer, combatText as text, combatHash as hash, combatOrdered as ordered,
  combatScope, sameCombatScope, combatRoster, combatRef as ref, combatPrimary as primary,
  combatFreeze as freeze } from "#server/ingest/combat/ingest-combat-common.mjs";

const tier = value => integer(value, 1, 7);
const number = value => integer(value, 0, Number.MAX_SAFE_INTEGER);
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const buildId = value => typeof value === 'string' && /^[1-9][0-9]{0,11}$/.test(value);
const pair = (value, playerId, opponentId) => value?.localPlayerId !== value?.opponentPlayerId
  && [value?.localPlayerId, value?.opponentPlayerId].includes(playerId)
  && [value?.localPlayerId, value?.opponentPlayerId].includes(opponentId);
const evidence = value => typeof value === 'string' && text(value)
  || Array.isArray(value) && value.length > 0 && value.every(text);
const qualities = new Set(['complete', 'observed_complete', 'combat_setup_complete', 'observed_setup_boundary']);
const fields = ['health', 'armor', 'immune', 'iceBlock', 'damageCapEnabled', 'damageCap'];
const typed = (key, value) => ['immune', 'iceBlock', 'damageCapEnabled'].includes(key)
  ? typeof value === 'boolean' : number(value);
const semanticRecord = (source, record, value) => ({ ...ref(source, record), value });

function interrupted(snapshot, source, round, fromSeq, throughSeq, sections) {
  const intersects = record => (record.value?.appliesFromSeq ?? record.seq) <= throughSeq
    && (record.value?.appliesThroughSeq ?? record.seq) >= fromSeq;
  // Normalization lists unknown fields for all eight protection rows and both
  // board sides. Validate only the fields actually used below; those ordinary
  // field gaps do not turn an unrelated row into a source continuity break.
  return source.rounds.some(item => (item.sections?.continuity ?? []).some(intersects))
    || [...snapshot.missing.filter(item => item.section === 'continuity'), ...snapshot.conflicts].some(issue =>
      issue.sourceId === source.sourceId && issue.reason !== 'section_missing'
      && (issue.round == null || issue.round === round || issue.round === 0)
      && (issue.seq == null || issue.seq >= fromSeq && issue.seq <= throughSeq)
      && (issue.section === 'continuity' || sections.includes(issue.section)));
}

function latest(items) {
  const values = new Map();
  for (const item of items) {
    const key = item.source.sourceId, previous = values.get(key);
    if (!previous || item.record.seq > previous.record.seq) values.set(key, item);
  }
  return [...values.values()].sort((a, b) => a.source.sourceId.localeCompare(b.source.sourceId));
}

function boundary(room, snapshot, item, section) {
  const { source, round, record } = item, value = record.value;
  return primary(room, snapshot, source, round, record) && record.phase === 'combat'
    && value?.trigger === 'combat_setup_complete' && value.complete !== false
    && (value.round == null || value.round === round.round) && (value.observedRound == null || value.observedRound === round.round)
    && (value.phase == null || value.phase === 'combat')
    && !['phase:unknown', 'observedRound:mismatch', 'quality:incomplete'].some(issue => record.missing?.includes(issue))
    && !interrupted(snapshot, source, round.round, record.seq, record.seq, [section]);
}

function catalogFor(room, snapshot, item, getter) {
  const { source, record: opening } = item, observations = [];
  for (const round of source.rounds) for (const record of round.sections?.buildObservations ?? []) {
    if (record.seq > opening.seq || !primary(room, snapshot, source, round, record)
      || record.value?.kind !== 'game_build_observed'
      || interrupted(snapshot, source, item.round.round, record.seq, opening.seq, ['buildObservations'])) continue;
    observations.push(semanticRecord(source, record, { build: record.value.build ?? null }));
  }
  const builds = ordered(observations.map(row => String(row.value.build ?? ''))), missing = [], conflicts = [];
  if (!builds.length) missing.push('dog_build_unobserved');
  else if (builds.some(value => !buildId(value))) missing.push('dog_build_invalid');
  else if (builds.length > 1) conflicts.push('dog_build_conflict');
  const build = builds.length === 1 && buildId(builds[0]) ? builds[0] : null;
  let catalog = null;
  if (build) try { catalog = getter?.(build) ?? null; } catch { /* A rejected signature is unknown, never a fallback. */ }
  if (build && (!catalog || String(catalog.build) !== build || !integer(catalog.revision, 1, Number.MAX_SAFE_INTEGER)
    || !sha(catalog.payloadSha256) || !sha(catalog.sourceSha256) || !Object.isFrozen(catalog)
    || !catalog.cards || catalog.cards instanceof Map || !Object.isFrozen(catalog.cards))) {
    catalog = null; missing.push('dog_catalog_verified_exact_build');
  }
  const dependency = catalog ? { build, revision: catalog.revision, payloadSha256: catalog.payloadSha256,
    sourceSha256: catalog.sourceSha256 } : null;
  return { build, catalog, dependency, observations: ordered(observations), missing, conflicts };
}

function unitTier(entity, catalog, build) {
  const definition = catalog.cards[entity.cardId], metadata = entity.metadata ?? {}, missing = [], conflicts = [];
  if (!definition || !Object.isFrozen(definition) || !tier(definition.tavernTier)) missing.push('dog_catalog_card_tier');
  if (metadata.gameBuild != null && String(metadata.gameBuild) !== build) conflicts.push('dog_unit_game_build_conflict');
  const expected = definition?.tavernTier;
  if (metadata.tavernTierSource === 'log_tag') {
    if (!tier(metadata.tavernTier)) missing.push('dog_log_tier_unproven');
    else if (metadata.tavernTier !== expected) conflicts.push('dog_log_static_tier_conflict');
  } else if (metadata.tavernTierSource != null && metadata.tavernTierSource !== 'catalog') missing.push('dog_tier_origin_unproven');
  if (Object.hasOwn(entity.tags ?? {}, 'TECH_LEVEL')) {
    const raw = entity.tags.TECH_LEVEL, value = typeof raw === 'number' ? raw : /^\d+$/.test(raw ?? '') ? Number(raw) : null;
    if (!tier(value)) missing.push('dog_log_tier_unproven');
    else if (value !== expected) conflicts.push('dog_log_static_tier_conflict');
  }
  // An old embedded catalog may omit metadata. Only a claim explicitly bound
  // to these exact verified static bytes can contradict this server catalog.
  if (String(metadata.catalogBuild) === build && metadata.catalogSourceSha256 === catalog.sourceSha256
    && metadata.tavernTier != null && (!tier(metadata.tavernTier) || metadata.tavernTier !== expected))
    conflicts.push('dog_matching_catalog_tier_conflict');
  return { tier: missing.length || conflicts.length ? null : expected, missing, conflicts };
}

function boardsFor(room, snapshot, items, playerId, opponentId, getter) {
  const observations = [], missing = [], conflicts = [], dependencies = [], builds = [];
  const candidates = latest(items.filter(({ record }) => [playerId, opponentId].includes(record.playerId)));
  for (const item of candidates) {
    const { source, record } = item, value = record.value ?? {};
    const side = value.localPlayerId === opponentId ? 'friendly' : 'opponent';
    const key = side === 'friendly' && !Object.hasOwn(value, 'friendlyBoard') ? 'board' : `${side}Board`;
    const board = value[key], localMissing = [], localConflicts = [];
    const observation = semanticRecord(source, record, { localPlayerId: value.localPlayerId ?? null,
      opponentPlayerId: value.opponentPlayerId ?? null, trigger: value.trigger ?? null, quality: value.quality ?? null,
      complete: value.complete ?? null, side, board: board ?? null,
      boardComplete: side === 'friendly' ? value.friendlyBoardComplete ?? value.localBoardComplete ?? null : value.opponentBoardComplete ?? null });
    if (!boundary(room, snapshot, item, 'combatOpenings') || !pair(value, playerId, opponentId)
      || !qualities.has(value.quality) || (side === 'friendly'
        ? value.friendlyBoardComplete !== true && value.localBoardComplete !== true : value.opponentBoardComplete !== true))
      localMissing.push('dog_board_complete_boundary');
    if (!Array.isArray(board) || board.length > 7 || Object.keys(board).length !== board.length) localMissing.push('dog_board_shape');
    else if (new Set(board.map(entity => entity?.entityId)).size !== board.length || board.some(entity => !entity
      || !integer(entity.entityId, 1, Number.MAX_SAFE_INTEGER) || !text(entity.cardId)
      || entity.controller !== opponentId || !['MINION', '4'].includes(entity.cardType)
      || !['PLAY', '1'].includes(entity.zone) || entity.definitionComplete !== true)) localMissing.push('dog_board_entities');
    for (const issue of record.missing ?? []) if (issue.startsWith(`${key}.`)
      && (/\.metadata\.(tavernTier|tavernTierSource|gameBuild|catalogBuild|catalogSourceSha256):invalid$/.test(issue)
        || /\.tags\.TECH_LEVEL:invalid$/.test(issue))) localMissing.push('dog_board_tier_metadata_invalid');
    const trusted = boundary(room, snapshot, item, 'combatOpenings') && pair(value, playerId, opponentId)
      ? catalogFor(room, snapshot, item, getter) : null;
    if (trusted?.build) builds.push(trusted.build);
    // The complete empty board proves zero potential without card definitions.
    const cards = [];
    if (!localMissing.length && board.length) {
      localMissing.push(...trusted.missing); localConflicts.push(...trusted.conflicts);
      if (trusted.catalog) for (const entity of board) {
        const checked = unitTier(entity, trusted.catalog, trusted.build);
        localMissing.push(...checked.missing); localConflicts.push(...checked.conflicts);
        cards.push([entity.cardId, checked.tier, trusted.build]);
      }
    }
    cards.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const reliable = !localMissing.length && !localConflicts.length;
    const dependency = reliable && board.length ? { ...trusted.dependency, cards } : null;
    if (dependency) dependencies.push(dependency);
    observations.push({ ...observation, buildObservations: trusted?.observations ?? [],
      catalogDependency: trusted?.dependency ?? null, cards, reliable,
      missing: ordered(localMissing), conflicts: ordered(localConflicts) });
    conflicts.push(...localConflicts);
  }
  const reliable = observations.filter(item => item.reliable), multisets = ordered(reliable.map(item => item.cards));
  if (ordered(builds).length > 1) conflicts.push('dog_sources_game_build_conflict');
  if (multisets.length > 1) conflicts.push('dog_opponent_board_conflict');
  if (!reliable.length) missing.push('dog_opponent_board_unproven', ...observations.flatMap(item => item.missing));
  return { observations: ordered(observations), missing: ordered(missing), conflicts: ordered(conflicts),
    cards: multisets.length === 1 ? multisets[0] : null, dependencies: ordered(dependencies),
    evidenceRefs: ordered(reliable.map(({ sourceId, seq, eventId, intervalId }) => ({ sourceId, seq, eventId, intervalId }))) };
}

function protectionFor(room, snapshot, protections, openings, playerId, opponentId) {
  const observations = [], known = Object.fromEntries(fields.map(key => [key, []])), taverns = [], evidenceRefs = [];
  for (const item of latest(protections)) {
    const { source, record } = item, value = record.value ?? {}, rows = value.players;
    if (!boundary(room, snapshot, item, 'protections') || value.quality !== 'observed_setup_boundary'
      || !Array.isArray(rows) || Object.keys(rows).length !== rows.length) continue;
    const own = rows.filter(row => row?.playerId === playerId), opponent = rows.filter(row => row?.playerId === opponentId);
    observations.push(semanticRecord(source, record, { self: own, opponent: opponent.map(row => ({ playerId: row.playerId,
      tavernTier: row.tavernTier ?? null, evidence: row.evidence ?? null })) }));
    if (own.length === 1 && evidence(own[0].evidence)) {
      for (const key of fields) if (typed(key, own[0][key])) known[key].push(own[0][key]);
      evidenceRefs.push(ref(source, record));
    }
    if (opponent.length === 1 && evidence(opponent[0].evidence) && number(opponent[0].tavernTier)) {
      taverns.push(opponent[0].tavernTier); evidenceRefs.push(ref(source, record));
    }
  }
  for (const item of latest(openings.filter(({ record }) => [playerId, opponentId].includes(record.playerId)))) {
    const { source, record } = item, value = record.value;
    if (!boundary(room, snapshot, item, 'combatOpenings') || !pair(value, playerId, opponentId) || !qualities.has(value.quality)) continue;
    const rows = (value.players ?? []).filter(row => row?.playerId === opponentId);
    observations.push(semanticRecord(source, record, { opponent: rows.map(row => ({ playerId: row.playerId, tavernTier: row.tavernTier ?? null })) }));
    if (rows.length === 1 && number(rows[0].tavernTier)) { taverns.push(rows[0].tavernTier); evidenceRefs.push(ref(source, record)); }
  }
  const missing = [], conflicts = [], summary = {};
  for (const key of fields) {
    const values = ordered(known[key]); summary[key] = values.length === 1 ? values[0] : null;
    if (values.length > 1) conflicts.push(`dog_protection_${key}_conflict`);
  }
  const tiers = ordered(taverns); summary.opponentTavernTier = tiers.length === 1 ? tiers[0] : null;
  if (tiers.length > 1) conflicts.push('dog_opponent_tavern_tier_conflict');
  if (!tier(summary.opponentTavernTier)) missing.push('dog_opponent_tavern_tier');
  for (const key of ['health', 'armor', 'immune', 'iceBlock', 'damageCapEnabled'])
    if (summary[key] === null || key === 'health' && summary[key] < 1) missing.push(`dog_protection_${key}`);
  if (summary.damageCapEnabled === true && !integer(summary.damageCap, 1, Number.MAX_SAFE_INTEGER)) missing.push('dog_protection_damageCap');
  return { summary, observations: ordered(observations), missing: ordered(missing), conflicts: ordered(conflicts), evidenceRefs: ordered(evidenceRefs) };
}

function assess(room, snapshot, combatProof, playerId, gameRound, items, getter) {
  const battles = (combatProof.battles ?? []).filter(item => item.playerId === playerId && item.gameRound === gameRound);
  const missing = [], conflicts = [], evidenceRefs = [], closureRefs = [];
  const decisive = battles.filter(item => item.state === 'satisfied' && item.ghost === false
    || item.state === 'not_applicable' && item.ghost === true);
  if (battles.some(item => item.state === 'conflict') || new Set(decisive.map(item => item.battleKey)).size > 1) conflicts.push('dog_combat_conflict');
  if (!decisive.length) missing.push('dog_combat_result');
  const battle = decisive.length === 1 ? decisive[0] : null, opponentId = battle?.opponentId ?? null;
  evidenceRefs.push(...battles.flatMap(item => item.evidenceRefs ?? []));
  if (battle) closureRefs.push(...battle.closureRefs ?? []);
  let classification = 'pending_evidence', protection = null, boards = null, openingLife = null,
    boardPotential = null, cappedPotential = null, survived = null;
  if (battle?.closed !== true) missing.push('dog_round_closure');
  if (battle?.ghost === true) classification = 'not_applicable';
  else if (battle?.state === 'satisfied') {
    if (battle.outcome === 'loss' && battle.lethal === true && battle.damageRecipientId === playerId) {
      survived = false; classification = 'proven_not_triggered';
    } else {
      protection = protectionFor(room, snapshot, items.protections, items.combatOpenings, playerId, opponentId);
      boards = boardsFor(room, snapshot, items.combatOpenings, playerId, opponentId, getter);
      const self = protection.summary;
      if (battle.setupConflict || number(self.health) && battle.setup && battle.setup.selfHealth !== self.health)
        conflicts.push('dog_opening_health_conflict');
      openingLife = number(self.health) && self.health > 0 && number(self.armor) && number(self.health + self.armor) ? self.health + self.armor : null;
      if (boards.cards?.length === 0) boardPotential = 0;
      else if (boards.cards && tier(self.opponentTavernTier)) boardPotential = self.opponentTavernTier + boards.cards.reduce((sum, card) => sum + card[1], 0);
      if (boardPotential !== null) cappedPotential = self.damageCapEnabled === false ? boardPotential
        : self.damageCapEnabled === true && integer(self.damageCap, 1, Number.MAX_SAFE_INTEGER) ? Math.min(boardPotential, self.damageCap) : null;
      survived = ['win', 'tie'].includes(battle.outcome) ? true : battle.outcome === 'loss'
        && battle.lethal === false && number(battle.healthLost) && number(battle.armorLost) && number(battle.damageApplied)
        && battle.healthLost + battle.armorLost === battle.damageApplied && openingLife !== null && battle.damageApplied < openingLife ? true : null;
      evidenceRefs.push(...protection.evidenceRefs, ...boards.evidenceRefs);
      conflicts.push(...protection.conflicts, ...boards.conflicts);
      const negative = self.immune === true || self.iceBlock === true
        || openingLife !== null && self.damageCapEnabled === true && integer(self.damageCap, 1, Number.MAX_SAFE_INTEGER) && self.damageCap < openingLife
        || boardPotential !== null && openingLife !== null && boardPotential < openingLife;
      if (negative) classification = 'proven_not_triggered';
      else {
        missing.push(...protection.missing, ...boards.missing);
        if (openingLife === null) missing.push('dog_opening_life');
        if (cappedPotential === null) missing.push('dog_maximum_damage');
        if (survived !== true) missing.push('dog_survival_unproven');
        if (!missing.length && self.immune === false && self.iceBlock === false && cappedPotential >= openingLife)
          classification = 'proven_survival';
      }
    }
  }
  if (conflicts.length) classification = 'conflict';
  else if (missing.length) classification = 'pending_evidence';
  const value = { playerId, gameRound, opponentId, battleKey: battle?.battleKey ?? null, classification,
    closed: battle?.closed === true, openingLife, boardPotential, cappedPotential, survived,
    protectionSummary: protection?.summary ?? null, catalogDependencies: boards?.dependencies ?? [],
    battleDigest: battle?.evidenceDigest ?? null,
    dependencies: { battles: ordered(battles), protections: protection?.observations ?? [], boards: boards?.observations ?? [],
      currentResults: ordered(latest(items.combatResults.filter(({ record }) =>
        [record.value?.localPlayerId, record.value?.opponentPlayerId].includes(playerId)))
        .map(({ source, record }) => semanticRecord(source, record, { result: record.value, missing: record.missing ?? [] }))),
      unassessedInputs: battle ? [] : ordered([
        ...latest(items.protections).map(({ source, record }) => semanticRecord(source, record,
          { self: (record.value?.players ?? []).filter(row => row?.playerId === playerId) })),
        ...latest(items.combatOpenings.filter(({ record }) => record.playerId === playerId))
          .map(({ source, record }) => semanticRecord(source, record, { opponentPlayerId: record.value?.opponentPlayerId ?? null,
            board: record.value?.opponentBoard ?? null, complete: record.value?.opponentBoardComplete ?? null })),
      ]) },
    evidenceRefs: ordered(evidenceRefs), closureRefs: ordered(closureRefs), missing: ordered(missing), conflicts: ordered(conflicts) };
  // Public claim refs identify the current room seal, which can change when an
  // unrelated source switches perspective. Keep them for audit, but bind the
  // decision to actual combat semantics and source-local evidence instead.
  const semantic = { ...value, evidenceRefs: value.evidenceRefs.filter(item => item.sourceId),
    dependencies: { ...value.dependencies, battles: value.dependencies.battles.map(item => {
      const { evidenceRefs: _refs, ...battle } = item;
      return battle;
    }) } };
  return { ...value, evidenceDigest: hash({ scope: combatProof.scope, ...semantic }) };
}

/** Fixed private revision5 evidence and a transaction-pinned, verified catalog
 * getter only. No file reads, room writes, domain actions or score calculation. */
export function evaluateIngestDogProof({ room, snapshot, combatProof, getVerifiedCardCatalog } = {}) {
  const scope = combatProof?.scope ?? combatScope(room ?? {}), rounds = [], missing = [], conflicts = [];
  const finish = () => {
    const value = { version: 1, scope, combatProofDigest: combatProof?.digest ?? null,
      snapshotRef: snapshot?.digest ? { snapshotId: `rules-${snapshot.digest}`, digest: snapshot.digest } : null,
      rounds: ordered(rounds), missing: ordered(missing), conflicts: ordered(conflicts) };
    return freeze({ ...value, digest: hash(value) });
  };
  if (!snapshot) { missing.push({ reason: 'dog_snapshot_missing' }); return finish(); }
  try { snapshot = validateIngestRuleSnapshot(snapshot, { ...scope, contextRevision: snapshot.contextRevision,
    digest: snapshot.digest, snapshotId: `rules-${snapshot.digest}` }); }
  catch { conflicts.push({ reason: 'dog_snapshot_invalid' }); return finish(); }
  const roster = combatRoster(room ?? {}), currentScope = combatScope(room ?? {});
  if (!combatProof || combatProof.version !== 1 || !sha(combatProof.digest)
    || combatProof.snapshotRef?.digest !== snapshot.digest || !sameCombatScope(scope, snapshot)
    || !sameCombatScope({ ...currentScope, gameUuid: currentScope.gameUuid ?? snapshot.gameUuid }, scope)
    || roster.length !== 8 || snapshot.rosterDigest !== ruleSnapshotRosterDigest(roster)
    || snapshot.contextRevision > room.revision || !['playing', 'postgame', 'settlement'].includes(room.phase)) {
    conflicts.push({ reason: 'dog_scope_mismatch' }); return finish();
  }
  for (const issue of combatProof.missing ?? []) missing.push({ reason: issue.reason });
  for (const issue of combatProof.conflicts ?? []) conflicts.push({ reason: issue.reason });
  const subjects = ingestDogSubjects(room);
  if (!subjects.length) return finish();
  const byRound = new Map();
  for (const source of snapshot.sources) for (const round of source.rounds) if (integer(round.round)) {
    const items = byRound.get(round.round) ?? { protections: [], combatOpenings: [], combatResults: [] };
    for (const section of ['protections', 'combatOpenings', 'combatResults']) for (const record of round.sections?.[section] ?? []) items[section].push({ source, round, record });
    byRound.set(round.round, items);
  }
  for (const battle of combatProof.battles ?? []) if (integer(battle.gameRound) && !byRound.has(battle.gameRound))
    byRound.set(battle.gameRound, { protections: [], combatOpenings: [], combatResults: [] });
  for (const [gameRound, items] of byRound) for (const playerId of subjects)
    rounds.push(assess(room, snapshot, combatProof, playerId, gameRound, items, getVerifiedCardCatalog));
  return finish();
}
