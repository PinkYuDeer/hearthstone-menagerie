const PUBLIC_KINDS = new Set(['identity.name', 'identity.fullBattleTag', 'player.hero',
  'player.health_observed', 'player.health_end', 'player.tavern_tier', 'player.armor',
  'player.hero_powers', 'player.trinket_lesser', 'player.trinket_greater',
  'battle.pair', 'battle.result', 'battle.damage', 'kill.actor',
  'elimination.round', 'placement.final']);

const integer = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const text = (value, maximum = 512) => typeof value === 'string' && value.length > 0 && value.length <= maximum;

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
  const key = JSON.stringify([review.kind, review.playerId, review.value]);
  if (!formal.reviews.some(item => item.key === key)) formal.reviews.push({ key, ...review });
  formal.reviewCount = formal.reviews.length;
}

function updateFact(formal, fact, players) {
  const player = players.get(fact.playerId);
  if (!player) return;
  if (fact.kind === 'player.hero' && text(fact.value, 128)) player.heroCardId = fact.value;
  else if (['player.health_observed', 'player.health_end'].includes(fact.kind)
      && integer(fact.value, -1_000_000, 1_000_000)) player.health = fact.value;
  else if (fact.kind === 'player.armor' && integer(fact.value, 0, 1_000_000)) player.armor = fact.value;
  else if (fact.kind === 'player.tavern_tier' && integer(fact.value, 1, 7)) player.tavernTier = fact.value;
  else if (fact.kind === 'player.hero_powers' && Array.isArray(fact.value)) {
    // Same shape the live roster renders: a present list replaces every power.
    player.heroPowers = fact.value.slice(0, 9).filter(power => power && (integer(power.dbId, 1, 10_000_000) || text(power.cardId, 128)))
      .map(power => ({ dbId: integer(power.dbId, 1, 10_000_000) ? power.dbId : null, cardId: text(power.cardId, 128) ? power.cardId : null }));
  } else if (fact.kind === 'player.trinket_lesser' && integer(fact.value, 1, 10_000_000)) player.lesserTrinketDbId = fact.value;
  else if (fact.kind === 'player.trinket_greater' && integer(fact.value, 1, 10_000_000)) player.greaterTrinketDbId = fact.value;
  else if (fact.kind === 'placement.final' && integer(fact.value, 1, 8)) {
    player.gameRank = fact.value;
    player.eliminated = fact.value > 1;
  } else if (fact.kind === 'elimination.round' && integer(fact.value, 0, 100)) {
    player.eliminated = true;
    player.eliminationRound = fact.value;
  } else if (fact.kind.startsWith('battle.') || fact.kind === 'kill.actor') {
    const key = battleKey(fact), prior = formal.battles?.[key] ?? { gameRound: fact.gameRound, playerId: fact.playerId };
    formal.battles ??= {};
    if (fact.kind === 'battle.pair' && text(fact.value, 256)) prior.opponentPlayerId = fact.value;
    else if (fact.kind === 'battle.result' && text(fact.value, 64)) prior.result = fact.value;
    else if (fact.kind === 'battle.damage' && integer(fact.value, -1_000_000, 1_000_000)) prior.damage = fact.value;
    else if (fact.kind === 'kill.actor' && text(fact.value, 256)) prior.killerPlayerId = fact.value;
    formal.battles[key] = prior;
  }
}

/** Applies only sealed public facts. Raw evidence, source identity and private
 * animal claims never enter the website room or its SSE projection. */
export function applyIngestRoomEvents(engine, events) {
  const changed = new Map(), domain = new Map();
  for (const raw of events) {
    const fact = parseIngestRoomEvent(raw), room = engine.rooms[fact.roomId];
    // A dissolved room or an event for an earlier website round is terminal
    // for this cursor. It must not block later rooms forever.
    if (!room || fact.roomRound !== (room.roundNumber ?? 0)) continue;
    if (raw.contextRevision > (room.revision ?? 0)) throw new Error('ingest_room_event_context_ahead');
    const existing = room.formalCompanion;
    const freshGame = existing?.roomRound !== fact.roomRound || existing?.gameUuid !== fact.gameUuid;
    const formal = freshGame || !existing ? { enabled: true, version: 2,
      roomRound: fact.roomRound ?? room.roundNumber ?? 0, gameUuid: fact.gameUuid ?? null,
      rosterStatus: { players: [] }, battles: {}, reviewCount: 0 } : structuredClone(existing);
    const players = roster(formal, room);
    if (fact.type === 'review') addReview(formal, { kind: fact.kind, playerId: fact.playerId,
      value: fact.value, reason: 'ingest_review_required' });
    else {
      updateFact(formal, fact, players);
      const plan = domain.get(room.id) ?? { placements: [], eliminations: [] };
      if (fact.kind === 'placement.final' && integer(fact.value, 1, 8))
        plan.placements.push({ playerId: fact.playerId, rank: fact.value });
      if (fact.kind === 'elimination.round' && integer(fact.value, 1, 100))
        plan.eliminations.push({ playerId: fact.playerId, gameRound: fact.value });
      domain.set(room.id, plan);
    }
    formal.rosterStatus = { players: [...players.values()],
      ...(fact.gameRound === null ? formal.rosterStatus?.gameRound === undefined ? {} : { gameRound: formal.rosterStatus.gameRound }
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
        if (prior != null && prior !== elimination.gameRound) {
          addReview(current.formalCompanion, { kind: 'elimination.round', playerId: elimination.playerId,
            value: elimination.gameRound, reason: 'website_record_conflict' });
        } else if (prior !== elimination.gameRound) {
          engine.applyCompanionAction(room.id, { type: 'set_elimination_round',
            playerId: elimination.playerId, gameRound: elimination.gameRound });
        }
      }
    }
    room.revision = (room.revision ?? 0) + 1;
  }
  return [...changed.values()];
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
