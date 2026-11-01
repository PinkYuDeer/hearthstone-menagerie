import { pendingViperTargets, roleForSkill, runtimeSkillEffect, viperHitInputs } from './skills.mjs';
import { ingestLeaderboardSnapshot, pufferfishOwnsRankings, pufferfishUploadRequired, settleIngestPufferfish } from './ingest-pufferfish.mjs';
import { registerIngestCombats } from './ingest-combat-registration.mjs';
import { registerIngestBattles } from './ingest-battle-registration.mjs';
import { ingestGameClock } from './ingest-game-clock.mjs';
import { ingestRuleSnapshotReference } from './ingest-rule-evidence.mjs';
import { usesIngestOpeningExecution } from './ingest-opening-ledger.mjs';

const PUBLIC_KINDS = new Set(['identity.name', 'identity.fullBattleTag', 'player.hero',
  'player.health_observed', 'player.health_end', 'player.tavern_tier', 'player.armor',
  'player.hero_powers', 'player.trinket_lesser', 'player.trinket_greater', 'player.quest_rewards',
  'battle.pair', 'battle.result', 'battle.damage', 'battle.public', 'battle.actual', 'battle.ghost', 'kill.actor',
  'player.leaderboard_place', 'player.leaderboard_current', 'leaderboard.snapshot', 'player.triples', 'player.tribe',
  'elimination.round', 'placement.final', 'game.ended', 'player.ended', 'game.clock']);
const TRIBES = new Set(['BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MECHANICAL', 'MURLOC', 'NAGA', 'PIRATE', 'QUILBOAR',
  'UNDEAD', 'ABERRATION']);

const integer = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const text = (value, maximum = 512) => typeof value === 'string' && value.length > 0 && value.length <= maximum;
const timestamp = value => text(value, 64) && Number.isFinite(Date.parse(value));
const observationTime = raw => (Array.isArray(raw.evidence) ? raw.evidence : [])
  .map(value => value?.observedAt).filter(timestamp).sort((a, b) => Date.parse(a) - Date.parse(b))[0];

function decodeParts(key) {
  if (!text(key, 4096)) throw new Error('invalid_ingest_room_event_key');
  try { return key.split('/').map(decodeURIComponent); }
  catch { throw new Error('invalid_ingest_room_event_key'); }
}

export function parseIngestRoomEvent(event) {
  if (!event || !integer(event.cursor, 1, Number.MAX_SAFE_INTEGER)
      || !integer(event.roomRev, 1, Number.MAX_SAFE_INTEGER) || !text(event.roomId, 256)
      || !text(event.eventId, 256) || !text(event.sealId, 256)
      || !integer(event.contextRevision, 0, Number.MAX_SAFE_INTEGER)) throw new Error('invalid_ingest_room_event');
  const parts = decodeParts(event.key);
  const snapshot = ingestRuleSnapshotReference(event);
  if (snapshot) return { type: 'rule_snapshot', ...snapshot, event };
  // An isolated source (e.g. a capture of another game) is reviewed per
  // source, not per player fact. It must never stall the cursor.
  if (parts.length === 3 && parts[0] === 'review' && parts[1] === 'source' && text(parts[2], 256))
    return { type: 'source_review', roomId: event.roomId, sourceId: parts[2], event };
  const review = parts[0] === 'review', offset = review ? 1 : 0;
  if (parts.length < 6 + offset || parts.length > 7 + offset
      || parts[offset] !== event.roomId || !PUBLIC_KINDS.has(parts[4 + offset]))
    throw new Error('invalid_ingest_room_event_key');
  const roomRound = Number(parts[1 + offset]);
  if (!integer(roomRound, 0, Number.MAX_SAFE_INTEGER) || !text(parts[2 + offset], 256)
      || !text(parts[5 + offset], 256))
    throw new Error('invalid_ingest_room_event_key');
  const gameRound = parts[3 + offset] === 'game' ? null : Number(parts[3 + offset]);
  if (gameRound !== null && !integer(gameRound, 0, 100)) throw new Error('invalid_ingest_room_event_key');
  return { type: review ? 'review' : 'fact', roomId: parts[offset], roomRound,
    gameUuid: parts[2 + offset], gameRound, kind: parts[4 + offset], playerId: parts[5 + offset],
    discriminator: parts[6 + offset] ?? null, value: structuredClone(event.value), event };
}

function roster(formal, room) {
  const prior = new Map((formal.rosterStatus?.players ?? []).map(player => [player.playerId, structuredClone(player)]));
  const rows = (room.players ?? []).filter(player => !player.managed).map(player => prior.get(player.id)
    ?? { playerId: player.id, gameRank: null, eliminated: false });
  return new Map(rows.map(row => [row.playerId, row]));
}

function battleKey(fact) { return `${fact.gameRound ?? 'game'}:${fact.playerId}`; }

function addReview(formal, review) {
  formal.reviews ??= [];
  const key = JSON.stringify([review.kind, review.playerId, review.gameRound ?? null, review.value]);
  if (!formal.reviews.some(item => item.key === key)) formal.reviews.push({ key, ...review });
  formal.reviewCount = formal.reviews.length;
}

function updateFact(formal, fact, players) {
  ingestGameClock(formal, fact);
  const player = players.get(fact.playerId);
  if (!player) return;
  if (fact.kind === 'battle.actual') {
    const value = fact.value;
    if (!integer(fact.gameRound, 1, 100) || !players.has(value?.opponentPlayerId)
        || value.opponentPlayerId === fact.playerId || !['win', 'loss', 'tie'].includes(value.outcome)
        || typeof value.lethal !== 'boolean' || value.ghost !== false
        || ![value.healthLost, value.armorLost, value.damageApplied].every(loss =>
          typeof loss === 'number' && Number.isFinite(loss) && loss >= 0)
        || value.healthLost + value.armorLost !== value.damageApplied
        || Object.keys(value).some(key => !['opponentPlayerId', 'outcome', 'healthLost', 'armorLost',
          'damageApplied', 'lethal', 'ghost'].includes(key))) throw new Error('invalid_ingest_actual_battle');
    (formal.actualBattles ??= {})[battleKey(fact)] = { playerId: fact.playerId, gameRound: fact.gameRound,
      ...value, evidenceRefs: (fact.event.evidence ?? []).map(ref => ref.eventId).filter(id => text(id, 256)) };
    return;
  }
  const at = observationTime(fact.event);
  if (fact.kind === 'player.hero' && text(fact.value, 128)) {
    formal.heroRounds ??= {};
    const round = fact.gameRound ?? 0;
    if (round >= (formal.heroRounds[fact.playerId] ?? 0)) {
      player.heroCardId = fact.value;
      formal.heroRounds[fact.playerId] = round;
    }
  }
  else if (['player.health_observed', 'player.health_end'].includes(fact.kind)
      && integer(fact.value, -1_000_000, 1_000_000)) player.health = fact.value;
  else if (fact.kind === 'player.armor' && integer(fact.value, 0, 1_000_000)) player.armor = fact.value;
  else if (fact.kind === 'player.tavern_tier' && integer(fact.value, 1, 7)) player.tavernTier = fact.value;
  else if (fact.kind === 'player.leaderboard_place' && integer(fact.value, 1, 8)) {
    // Every round's start board is kept: a viper's poison names a place on it.
    if (integer(fact.gameRound, 1, 100)) ((formal.roundStartPlaces ??= {})[fact.gameRound] ??= {})[fact.playerId] = fact.value;
    if ((fact.gameRound ?? 0) >= (player.placeRound ?? 0)) {
      player.place = fact.value;
      player.placeRound = fact.gameRound ?? 0;
    }
  } else if (fact.kind === 'player.leaderboard_current' && integer(fact.value, 1, 8)
      && (fact.gameRound ?? 0) >= (player.leaderboardPlaceRound ?? 0)) {
    player.leaderboardPlace = fact.value;
    player.leaderboardPlaceRound = fact.gameRound ?? 0;
  } else if (fact.kind === 'player.triples' && integer(fact.value, 1, 100)) player.triples = Math.max(player.triples ?? 0, fact.value);
  else if (fact.kind === 'player.tribe' && fact.value && typeof fact.value === 'object'
      && (fact.gameRound ?? 0) >= (player.tribeRound ?? 0)
      && (fact.value.tribe === null || TRIBES.has(fact.value.tribe) && integer(fact.value.count, 1, 7))) {
    player.tribe = fact.value.tribe === null ? { tribe: null } : { tribe: fact.value.tribe, count: fact.value.count };
    player.tribeRound = fact.gameRound ?? 0;
  }
  else if (fact.kind === 'player.hero_powers' && Array.isArray(fact.value)) {
    // Same shape the live roster renders: a present list replaces every power.
    player.heroPowers = fact.value.slice(0, 9).filter(power => power && (integer(power.dbId, 1, 10_000_000) || text(power.cardId, 128)))
      .map(power => ({ dbId: integer(power.dbId, 1, 10_000_000) ? power.dbId : null, cardId: text(power.cardId, 128) ? power.cardId : null }));
  } else if (fact.kind === 'player.quest_rewards' && Array.isArray(fact.value)) {
    // Every quest reward the leaderboard shows, with whether it is earned.
    player.questRewards = fact.value.slice(0, 2).filter(reward => reward && ['quest', 'hero_power'].includes(reward.source)
      && integer(reward.dbId, 1, 10_000_000)).map(reward => ({ source: reward.source, dbId: reward.dbId,
      cardId: text(reward.cardId, 128) && /^[A-Za-z0-9_]+$/.test(reward.cardId) ? reward.cardId : null, completed: reward.completed === true }));
  } else if (fact.kind === 'player.trinket_lesser' && integer(fact.value, 1, 10_000_000)) player.lesserTrinketDbId = fact.value;
  else if (fact.kind === 'player.trinket_greater' && integer(fact.value, 1, 10_000_000)) player.greaterTrinketDbId = fact.value;
  else if (fact.kind === 'placement.final' && integer(fact.value, 1, 8)) {
    player.gameRank = fact.value;
    player.eliminated = fact.value > 1;
  } else if (fact.kind === 'elimination.round' && integer(fact.value, 0, 100)) {
    player.eliminated = true;
    player.eliminationRound = fact.value;
  } else if (at && ['game.ended', 'player.ended'].includes(fact.kind) && fact.value?.ended === true) {
    const hasPlacement = fact.kind === 'player.ended' && integer(fact.value.placement, 1, 8);
    if (hasPlacement) {
      player.gameRank = fact.value.placement;
      player.eliminated = fact.value.placement > 1;
    }
    if (!formal.gameOver || Date.parse(at) < Date.parse(formal.gameOver.at)
        || at === formal.gameOver.at && fact.playerId < (formal.gameOver.localPlayerId ?? '')) {
      const placement = hasPlacement ? fact.value.placement
        : formal.gameOver?.localPlayerId === fact.playerId ? formal.gameOver.placement : undefined;
      formal.gameOver = { at, localPlayerId: fact.playerId,
        ...(integer(placement, 1, 8) ? { placement } : {}) };
    } else if (hasPlacement && formal.gameOver.localPlayerId === fact.playerId) {
      formal.gameOver.placement = fact.value.placement;
    }
  } else if (fact.kind.startsWith('battle.') || fact.kind === 'kill.actor') {
    const key = battleKey(fact), prior = formal.battles?.[key] ?? { gameRound: fact.gameRound, playerId: fact.playerId };
    formal.battles ??= {};
    if (fact.kind === 'battle.pair' && text(fact.value, 256)) prior.opponentPlayerId = fact.value;
    else if (fact.kind === 'battle.result' && text(fact.value, 64)) prior.result = fact.value;
    else if (fact.kind === 'battle.damage' && integer(fact.value, -1_000_000, 1_000_000)) prior.damage = fact.value;
    else if (fact.kind === 'kill.actor' && text(fact.value, 256)) prior.killerPlayerId = fact.value;
    else if (fact.kind === 'battle.ghost' && fact.value === true) prior.ghost = true;
    else if (fact.kind === 'battle.public' && fact.value && integer(fact.value.damageTaken, 0, 1_000_000)) {
      if (text(fact.value.opponentPlayerId, 256)) prior.publicOpponentPlayerId = fact.value.opponentPlayerId;
      prior.damageTaken = fact.value.damageTaken;
      prior.died = fact.value.diedThisRound === true;
    }
    formal.battles[key] = prior;
  }
}

/** Applies only sealed public facts. Raw evidence, source identity and private
 * animal claims never enter the website room or its SSE projection. */
export function applyIngestRoomEvents(engine, events) {
  const changed = new Map(), domain = new Map();
  for (const raw of events) {
    const fact = parseIngestRoomEvent(raw), room = engine.rooms[fact.roomId];
    // Source classification is shown from ingest status, not as a room fact.
    if (fact.type === 'source_review') continue;
    // A dissolved room or an event for an earlier website round is terminal
    // for this cursor. It must not block later rooms forever.
    if (!room || fact.roomRound !== (room.roundNumber ?? 0)) continue;
    if (!pufferfishUploadRequired(room)) continue;
    if (raw.contextRevision > (room.revision ?? 0)) throw new Error('ingest_room_event_context_ahead');
    // Identity claims are used by ingest to bind sources to website seats;
    // they carry no display state here and cannot select or reset a game.
    if (fact.type === 'rule_snapshot' || fact.kind.startsWith('identity.')) continue;
    const existing = room.formalCompanion;
    const currentGame = existing?.roomRound === fact.roomRound ? existing.gameUuid : null;
    // A review cannot establish a game. Once public facts have established
    // this attempt's game, another capture's UUID cannot clear its live state.
    // A new website round or an explicit beta restart (which deletes this
    // projection) releases the binding. Ingest still authenticates attempts
    // and excludes games that started before the room's current attempt.
    if (currentGame && currentGame !== fact.gameUuid) continue;
    if (fact.type === 'review' && !currentGame) continue;
    const freshGame = existing?.roomRound !== fact.roomRound || existing?.gameUuid !== fact.gameUuid;
    const formal = freshGame || !existing ? { enabled: true, version: 2,
      roomRound: fact.roomRound ?? room.roundNumber ?? 0, gameUuid: fact.gameUuid ?? null,
      rosterStatus: { players: [] }, battles: {}, reviewCount: 0 } : structuredClone(existing);
    const players = roster(formal, room);
    if (fact.type === 'review') addReview(formal, { kind: fact.kind, playerId: fact.playerId, gameRound: fact.gameRound,
      value: fact.value, reason: 'ingest_review_required' });
    else {
      updateFact(formal, fact, players);
      ingestLeaderboardSnapshot(formal, fact, [...players.keys()]);
      const plan = domain.get(room.id) ?? { placements: [], eliminations: [] };
      if (fact.kind === 'placement.final' && integer(fact.value, 1, 8))
        plan.placements.push({ playerId: fact.playerId, rank: fact.value });
      if (fact.kind === 'elimination.round' && integer(fact.value, 1, 100))
        plan.eliminations.push({ playerId: fact.playerId, gameRound: fact.value });
      domain.set(room.id, plan);
    }
    const priorRound = formal.rosterStatus?.gameRound ?? 0;
    const observed = observationTime(raw);
    const priorAt = formal.rosterStatus?.observedAt;
    const observedAt = fact.type !== 'fact' || fact.gameRound === null || fact.gameRound < priorRound ? priorAt
      : fact.gameRound > priorRound ? observed
        : observed && (!timestamp(priorAt) || Date.parse(observed) < Date.parse(priorAt)) ? observed : priorAt;
    formal.rosterStatus = { players: [...players.values()],
      ...(observedAt ? { observedAt } : {}),
      ...(fact.type !== 'fact' || fact.gameRound === null ? formal.rosterStatus?.gameRound === undefined ? {} : { gameRound: formal.rosterStatus.gameRound }
        : { gameRound: Math.max(formal.rosterStatus?.gameRound ?? 0, fact.gameRound) }) };
    formal.ingest = { cursor: raw.cursor, roomRev: raw.roomRev, contextRevision: raw.contextRevision,
      eventId: raw.eventId, sealId: raw.sealId };
    room.formalCompanion = formal;
    changed.set(room.id, room);
  }
  for (const room of changed.values()) {
    const plan = domain.get(room.id) ?? { placements: [], eliminations: [] };
    if (plan.placements.length || plan.eliminations.length) {
      if (!['playing', 'postgame', 'settlement'].includes(room.phase))
        throw new Error('ingest_room_event_domain_not_ready');
      for (const placement of plan.placements.toSorted((a, b) => b.rank - a.rank)) {
        const current = engine.getPrivateRoom(room.id), atRank = current.current.rankings[placement.rank - 1];
        if (pufferfishOwnsRankings(current)) continue;
        const otherRank = current.current.rankings.findIndex(id => id === placement.playerId);
        if (atRank && atRank !== placement.playerId || otherRank >= 0 && otherRank !== placement.rank - 1) {
          addReview(current.formalCompanion, { kind: 'placement.final', playerId: placement.playerId,
            value: placement.rank, reason: 'website_record_conflict' });
        } else if (atRank !== placement.playerId) {
          engine.applyCompanionAction(room.id, { type: 'rank', playerId: placement.playerId, rank: placement.rank });
        }
      }
      for (const elimination of plan.eliminations) {
        const current = engine.getPrivateRoom(room.id), prior = current.current.eliminationRounds?.[elimination.playerId];
        if (current.current.pufferfishAutomaticEliminations?.[elimination.playerId] != null) continue;
        if (prior != null && prior !== elimination.gameRound) {
          addReview(current.formalCompanion, { kind: 'elimination.round', playerId: elimination.playerId,
            value: elimination.gameRound, reason: 'website_record_conflict' });
        } else if (prior !== elimination.gameRound) {
          engine.applyCompanionAction(room.id, { type: 'set_elimination_round',
            playerId: elimination.playerId, gameRound: elimination.gameRound });
        }
      }
    }
    bindRoundEightGod(engine, room);
    settleIngestPufferfish(engine, engine.rooms[room.id] ?? room);
    registerIngestCombats(engine, engine.rooms[room.id] ?? room);
    registerIngestBattles(engine, engine.rooms[room.id] ?? room);
    confirmViperTargets(engine, room);
    bindFoxOpponents(engine, room);
    const latest = engine.rooms[room.id] ?? room;
    latest.revision = (latest.revision ?? 0) + 1;
    changed.set(room.id, latest);
  }
  return [...changed.values()];
}

/** The first game's God is bound at the start of game round eight to the last
 * of the complete eight-player leaderboard, eliminated players at their place.
 * A ranking the engine rejects is kept for the judge and not retried. */
export function roundEightGodRanking(room) {
  const formal = room.formalCompanion, rows = formal?.rosterStatus?.players ?? [];
  const roster = room.players.filter(player => !player.managed).map(player => player.id);
  if (roster.length !== 8 || rows.length !== 8 || (formal.rosterStatus.gameRound ?? 0) < 8) return null;
  const dead = row => row.eliminated === true && (row.eliminationRound == null || row.eliminationRound < 8);
  const placed = rows.map(row => ({ playerId: row.playerId, dead: dead(row),
    place: row.placeRound === 8 ? row.place : dead(row) ? row.gameRank ?? row.place : null }));
  if (placed.some(row => !integer(row.place, 1, 8) || !roster.includes(row.playerId))
      || new Set(placed.map(row => row.place)).size !== 8) return null;
  const ordered = placed.toSorted((a, b) => a.place - b.place);
  const firstDead = ordered.findIndex(row => row.dead);
  if (firstDead >= 0 && ordered.slice(firstDead).some(row => !row.dead)) return null;
  return { rankings: ordered.map(row => row.playerId), alivePlayerIds: ordered.filter(row => !row.dead).map(row => row.playerId) };
}

/** The complete eight-player leaderboard at the start of a game round. A
 * player eliminated in an earlier round stands at their final place. */
export function roundStartRanking(room, gameRound) {
  const formal = room.formalCompanion, rows = formal?.rosterStatus?.players ?? [];
  const places = formal?.roundStartPlaces?.[gameRound] ?? {};
  const roster = room.players.filter(player => !player.managed).map(player => player.id);
  if (!integer(gameRound, 1, 100) || roster.length !== 8 || rows.length !== 8) return null;
  const dead = row => row.eliminationRound != null ? row.eliminationRound < gameRound
    : row.eliminated === true && places[row.playerId] == null;
  const placed = rows.map(row => ({ playerId: row.playerId, dead: dead(row),
    place: dead(row) ? row.gameRank ?? places[row.playerId] : places[row.playerId] }));
  if (placed.some(row => !integer(row.place, 1, 8) || !roster.includes(row.playerId))
      || new Set(placed.map(row => row.place)).size !== 8) return null;
  return placed.toSorted((a, b) => a.place - b.place);
}

/** A viper declares a round and a place; the player at that place on the
 * round's complete start board is poisoned. Without that board, or when the
 * engine rejects the target, the judge confirms it as before. */
function confirmViperTargets(engine, room) {
  const current = engine.rooms[room.id] ?? room;
  if (current.workflowVersion !== 2 || !['playing', 'postgame'].includes(current.phase) || !current.formalCompanion) return;
  for (const request of pendingViperTargets(current)) {
    const hits = viperHitInputs(request.payload ?? {});
    const targets = hits.map(hit => hit.targetId || roundStartRanking(current, Number(hit.gameRound))
      ?.find(row => row.place === Number(hit.targetRank) && !row.dead)?.playerId || null);
    if (!targets.length || targets.some(targetId => !targetId)) continue;
    const attempt = JSON.stringify([request.id, targets]);
    if (current.formalCompanion.viperTargetsRejected?.includes(attempt)) continue;
    try {
      engine.applyCompanionAction(room.id, { type: 'confirm_viper_target', requestId: request.id,
        payload: hits.length === 1 ? { targetId: targets[0] } : { hits: targets.map(targetId => ({ targetId })) } });
    } catch (error) {
      if (!(Number.isInteger(error?.status) && error.status >= 400 && error.status < 500)) throw error;
      const latest = (engine.rooms[room.id] ?? room).formalCompanion;
      latest.viperTargetsRejected = [...(latest.viperTargetsRejected ?? []), attempt];
      addReview(latest, { kind: 'viper.target', playerId: targets[0], value: { requestId: request.id, targets }, reason: error.message });
    }
  }
}

/** The player paired with a fox in its effect round, from the companion's
 * pairing or public combat row; a ghost or a disagreement names nobody. */
export function foxOpponent(formal, foxId, gameRound) {
  const battles = Object.values(formal?.battles ?? {}).filter(battle => battle.gameRound === gameRound);
  if (battles.some(battle => battle.ghost && [battle.playerId, battle.opponentPlayerId].includes(foxId))) return null;
  const opponents = new Set();
  for (const battle of battles) for (const opponent of [battle.opponentPlayerId, battle.publicOpponentPlayerId]) {
    if (!opponent) continue;
    if (battle.playerId === foxId) opponents.add(opponent);
    else if (opponent === foxId) opponents.add(battle.playerId);
  }
  opponents.delete(foxId);
  return opponents.size === 1 ? [...opponents][0] : null;
}

/** A fox notifies only its actual opponent: once the effect round's pairing
 * is observed, bind it; the engine then notifies that player. */
function bindFoxOpponents(engine, room) {
  const current = engine.rooms[room.id] ?? room;
  if (current.workflowVersion !== 2 || current.phase !== 'playing' || current.settings?.automaticReferee || !current.formalCompanion) return;
  for (const request of current.current.skills ?? []) {
    if (usesIngestOpeningExecution(current, request)) continue;
    if (request.status !== 'approved' || request.collaboration || request.payload?.targetId != null
        || (request.kind ?? request.payload?.mode) === 'copy') continue;
    let effect;
    try { if (roleForSkill(current, request) !== 10) continue; effect = runtimeSkillEffect(current, request); } catch { continue; }
    if (!effect.awaitingTarget || !Number.isSafeInteger(effect.effectRound)) continue;
    const foxId = request.actorType === 'god' ? current.current.god?.boundPlayerId : request.playerId;
    const targetId = foxId && foxOpponent(current.formalCompanion, foxId, effect.effectRound);
    if (!targetId) continue;
    const attempt = JSON.stringify([request.id, effect.effectRound, targetId]);
    if (current.formalCompanion.foxBindingsRejected?.includes(attempt)) continue;
    try {
      engine.applyCompanionAction(room.id, { type: 'bind_formal_fox_opponent', requestId: request.id,
        targetId, gameRound: effect.effectRound, source: 'companion' });
    } catch (error) {
      if (!(Number.isInteger(error?.status) && error.status >= 400 && error.status < 500)) throw error;
      const latest = (engine.rooms[room.id] ?? room).formalCompanion;
      latest.foxBindingsRejected = [...(latest.foxBindingsRejected ?? []), attempt];
      addReview(latest, { kind: 'fox.opponent', playerId: targetId, value: { requestId: request.id, gameRound: effect.effectRound }, reason: error.message });
    }
  }
}

function bindRoundEightGod(engine, room) {
  const current = engine.rooms[room.id] ?? room;
  if (current.roundNumber !== 1 || current.phase !== 'playing' || !current.god?.id || current.god.automatic
      || !current.current?.god || current.current.god.boundPlayerId) return;
  const ranking = roundEightGodRanking(current);
  if (!ranking) return;
  const attempt = JSON.stringify(ranking);
  if (current.formalCompanion.godBindingRejected === attempt) return;
  try {
    engine.applyCompanionAction(room.id, { type: 'bind_god', gameRound: 8, playerId: ranking.rankings.at(-1), ...ranking });
  } catch (error) {
    if (!(Number.isInteger(error?.status) && error.status >= 400 && error.status < 500)) throw error;
    const latest = engine.rooms[room.id] ?? room;
    latest.formalCompanion.godBindingRejected = attempt;
    addReview(latest.formalCompanion, { kind: 'god.binding', playerId: ranking.rankings.at(-1),
      value: ranking.rankings, reason: error.message });
  }
}

export function createIngestRoomEventReader({ origin, token, fetchImpl = fetch } = {}) {
  if (!origin || !token) throw new Error('ingest room event reader requires origin and internal token');
  return async ({ cursor, limit }) => {
    const url = new URL('/internal/v2/events', origin);
    url.searchParams.set('cursor', String(cursor)); url.searchParams.set('limit', String(limit));
    const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
    if (!response.ok) throw new Error(`ingest_room_events_${response.status}`);
    const events = await response.json();
    if (!Array.isArray(events) || events.length > limit) throw new Error('invalid_ingest_room_events_response');
    return events;
  };
}
