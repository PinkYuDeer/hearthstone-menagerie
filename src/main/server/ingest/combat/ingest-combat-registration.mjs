import { pufferfishDeathEvents } from "#server/engine/skills.mjs";
import { createHash } from 'node:crypto';

const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const relevantReview = new Set(['kill.actor', 'battle.pair', 'battle.result', 'battle.public',
  'battle.ghost', 'elimination.round', 'leaderboard.snapshot']);
const relevantReviews = (room, gameRound, participants) => (room.formalCompanion.reviews ?? [])
  .filter(item => relevantReview.has(item.kind)
    && (item.kind === 'leaderboard.snapshot' || participants.includes(item.playerId))
    && (item.gameRound == null || item.gameRound === gameRound));

function review(formal, candidate, reason) {
  const value = { gameRound: candidate.gameRound, killerId: candidate.killerId, victimId: candidate.victimId };
  const key = JSON.stringify(['combat.registration', value, reason]);
  const reviews = formal.reviews ??= [];
  if (reviews.some(item => item.key === key)) return;
  reviews.push({ key, kind: 'combat.registration', playerId: candidate.victimId,
    gameRound: candidate.gameRound, value, reason });
  formal.reviewCount = reviews.length;
}

function roundStartAlive(room, gameRound, participants) {
  const board = room.formalCompanion.leaderboards?.[gameRound];
  const ids = (room.players ?? []).filter(player => !player.managed).map(player => player.id);
  return board?.boundary === 'round_start' && board.phase === 'recruit' && ids.length === 8
    && Array.isArray(board.players) && board.players.length === 8
    && new Set(board.players.map(player => player.playerId)).size === 8
    && board.players.every(player => ids.includes(player.playerId) && Number.isFinite(player.health))
    && participants.every(id => board.players.find(player => player.playerId === id)?.health > 0);
}

function ineligibleReason(room, battle) {
  const ids = new Set((room.players ?? []).filter(player => !player.managed).map(player => player.id));
  const { gameRound, playerId: victimId, killerPlayerId: killerId } = battle;
  if (!round(gameRound) || !ids.has(victimId) || !ids.has(killerId) || victimId === killerId) return 'invalid_real_players';
  const formal = room.formalCompanion, rows = formal.rosterStatus?.players ?? [];
  const participants = [killerId, victimId];
  const deaths = playerId => [rows.find(row => row.playerId === playerId)?.eliminationRound,
    room.current?.eliminationRounds?.[playerId]].filter(round);
  const victimDeaths = deaths(victimId);
  if (!victimDeaths.length || victimDeaths.some(value => value !== gameRound)
      || deaths(killerId).some(value => value < gameRound)) return 'death_round_unproven_or_conflicting';
  if (!roundStartAlive(room, gameRound, participants)) return 'round_start_living_players_unproven';
  if (relevantReviews(room, gameRound, participants).length) return 'source_evidence_requires_review';
  const battles = Object.values(formal.battles ?? {}).filter(item => item.gameRound === gameRound);
  let paired = false;
  for (const item of battles) {
    const opponents = [item.opponentPlayerId, item.publicOpponentPlayerId].filter(Boolean);
    const involved = participants.includes(item.playerId) || opponents.some(id => participants.includes(id));
    if (!involved) continue;
    if (item.ghost) return 'ghost_opponent';
    if (participants.includes(item.playerId)) {
      const otherId = item.playerId === killerId ? victimId : killerId;
      if (opponents.some(id => id !== otherId)) return 'conflicting_opponents';
      if (opponents.includes(otherId)) paired = true;
      if (item.result === 'tie' || item.playerId === killerId && item.result === 'loss'
          || item.playerId === victimId && item.result === 'win') return 'conflicting_battle_result';
    } else if (opponents.some(id => participants.includes(id))) return 'conflicting_opponents';
  }
  return paired ? null : 'real_opponent_unproven';
}

export function ingestCombatEvidenceDigest(room, registration) {
  const { gameRound, killerId, victimId, eventId } = registration;
  const participants = [killerId, victimId];
  const battles = Object.values(room.formalCompanion.battles ?? {}).filter(item => item.gameRound === gameRound
    && [item.playerId, item.opponentPlayerId, item.publicOpponentPlayerId].some(id => participants.includes(id)))
    .map(({ playerId, opponentPlayerId, publicOpponentPlayerId, killerPlayerId, result, ghost }) =>
      ({ playerId, opponentPlayerId, publicOpponentPlayerId, killerPlayerId, result, ghost }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId));
  const reviews = relevantReviews(room, gameRound, participants)
    .map(item => JSON.stringify([item.kind, item.playerId, item.gameRound, item.value])).sort();
  const event = (room.current.combatEvents ?? []).find(item => item.id === eventId);
  const board = room.formalCompanion.leaderboards?.[gameRound];
  const value = { gameRound, killerId, victimId, battles, reviews,
    start: board ? { boundary: board.boundary, phase: board.phase,
      players: board.players?.map(player => [player.playerId, player.health]).sort() } : null,
    deaths: participants.map(id => [id, room.current.eliminationRounds?.[id],
      room.formalCompanion.rosterStatus?.players?.find(player => player.playerId === id)?.eliminationRound]),
    event: event ? [event.id, event.killerId, event.victimId, event.gameRound, event.lethal] : null };
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function requireReview(room, registration, reason) {
  const digest = ingestCombatEvidenceDigest(room, registration);
  if (registration.reviewedDigest === digest) return;
  const reviews = room.current.ingestCombatReviews ??= [];
  const previous = reviews.find(item => item.eventId === registration.eventId);
  if (previous?.status === 'pending' && previous.digest === digest) return;
  const record = { id: `ingest-combat:${registration.eventId}`, eventId: registration.eventId,
    provenanceKey: `${registration.gameRound}:${registration.victimId}`, gameRound: registration.gameRound,
    killerId: registration.killerId, victimId: registration.victimId, reason, digest, status: 'pending' };
  if (previous) Object.assign(previous, record); else reviews.push(record);
  review(room.formalCompanion, registration, reason);
}

export function preserveIngestCombatManualDecision(room, eventId, { name, role }, at, approved = false) {
  const registration = Object.values(room.formalCompanion?.combatRegistrations ?? {}).find(item => item.eventId === eventId);
  if (!registration) return;
  registration.manualOverride = true;
  for (const item of room.current.ingestCombatReviews ?? []) if (item.eventId === eventId && item.status === 'pending')
    Object.assign(item, { status: 'resolved', approved, resolvedAt: at, resolvedBy: { name, role },
      note: approved ? '裁判已明确登记真实击杀修正' : '裁判已撤销真实击杀登记' });
}

/** Register sealed, explicitly attributed real kills in the shared domain
 * ledger. Display damage is deliberately not an actual-loss proof. A missing
 * living roster remains missing, and a pufferfish waits for its atomic context.
 * The provenance survives restarts and prevents capture from undoing a judge's
 * removal or correction of an already registered kill. */
export function registerIngestCombats(engine, room) {
  if (room.workflowVersion !== 2 || !['playing', 'postgame', 'settlement'].includes(room.phase)
      || !room.formalCompanion) return { registered: 0 };
  let registered = 0;
  // Recheck prior conclusions before filtering new candidates: a later ghost,
  // source conflict or missing death proof must not leave an unreviewed score.
  for (const registration of Object.values(room.formalCompanion.combatRegistrations ?? {})) {
    if (registration.manualOverride) continue;
    const battle = room.formalCompanion.battles?.[`${registration.gameRound}:${registration.victimId}`];
    const event = (room.current.combatEvents ?? []).find(item => item.id === registration.eventId);
    const reason = !event || event.killerId !== registration.killerId || event.victimId !== registration.victimId
      || event.gameRound !== registration.gameRound || event.lethal === false
      ? 'registered_combat_changed_requires_review' : !battle ? 'registered_combat_evidence_removed'
        : battle.killerPlayerId !== registration.killerId ? 'registered_combat_actor_changed'
          : ineligibleReason(room, battle);
    if (reason) requireReview(room, registration, reason);
  }
  const candidates = Object.values(room.formalCompanion.battles ?? {})
    .filter(battle => battle.killerPlayerId != null)
    .toSorted((a, b) => a.gameRound - b.gameRound || String(a.playerId).localeCompare(String(b.playerId)));
  for (const battle of candidates) {
    let current = engine.rooms[room.id] ?? room;
    if (ineligibleReason(current, battle)) continue;
    const candidate = { killerId: battle.killerPlayerId, victimId: battle.playerId,
      gameRound: battle.gameRound, lethal: true };
    const formal = current.formalCompanion, key = `${candidate.gameRound}:${candidate.victimId}`;
    const provenance = formal.combatRegistrations?.[key];
    const events = current.current.combatEvents ?? [];
    const same = events.find(event => event.lethal !== false && event.victimId === candidate.victimId
      && event.killerId === candidate.killerId && event.gameRound === candidate.gameRound);
    if (provenance) {
      continue;
    }
    // An existing manual ledger entry is authoritative, including a different
    // killer or death round. Never create a competing second death.
    if (events.some(event => event.lethal !== false && event.victimId === candidate.victimId)) {
      if (!same) review(formal, candidate, 'website_combat_conflict');
      continue;
    }
    const simulated = { ...current, current: { ...current.current, combatEvents: [...events, candidate] } };
    if (!current.current.pufferfishPreRankings
        && pufferfishDeathEvents(simulated, { includeUnproven: true }).some(event => event === candidate)) continue;
    try {
      engine.applyCompanionAction(room.id, { type: 'record_combat', ...candidate, ingestEvidenceVersion: 2 });
      current = engine.rooms[room.id] ?? room;
      const saved = current.current.combatEvents.find(event => event.lethal !== false
        && event.killerId === candidate.killerId && event.victimId === candidate.victimId
        && event.gameRound === candidate.gameRound);
      if (!saved?.id) throw new Error('ingest_combat_registration_not_persisted');
      (current.formalCompanion.combatRegistrations ??= {})[key] = { eventId: saved.id, ...candidate };
      registered++;
    } catch (error) {
      if (!Number.isInteger(error?.status) || error.status < 400 || error.status > 499) throw error;
      review((engine.rooms[room.id] ?? room).formalCompanion, candidate, error.message);
    }
  }
  return { registered };
}
