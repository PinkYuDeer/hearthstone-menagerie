import { sourcesOf } from '#server/engine/rules/shared/source-inputs.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';

/** Read-time companion display projection.
 *
 * The retired `formalCompanion` display cache (rosterStatus, battles, gameNames,
 * leaderboards, gameOver) is never written by the new command layer: it is a
 * projection over the sealed ingest evidence (typed source_inputs snapshot)
 * plus the derived fact pool. The DTO field names/shape stay those the website
 * already consumed, so the page does not need a second display model. */
const text = value => typeof value === 'string' && value.length > 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const safeRound = value => Number.isSafeInteger(value) && value >= 0 && value <= 100;
const timeOf = record => text(record?.proof?.observedAt) ? record.proof.observedAt : null;
const laterTime = (left, right) => !left ? right : !right ? left
  : Date.parse(right) > Date.parse(left) ? right : left;
/** Latest accepted observation per player/field wins, ordered by round then seq. */
function latest(map, playerId, field, value, round, seq) {
  if (value == null) return;
  const key = `${field}:${playerId}`, row = map.get(key);
  if (row && (row.round > round || row.round === round && row.seq > seq)) return;
  map.set(key, { playerId, field, value, round, seq });
}
const rounded = round => safeRound(round?.round) ? round.round : null;

function battleRow(battles, round, playerId) {
  if (!text(playerId) || !safeRound(round)) return null;
  const key = `${round}:${playerId}`;
  let row = battles.get(key);
  if (!row) { row = { gameRound: round, playerId }; battles.set(key, row); }
  return row;
}

/** Select only the snapshot named by the authenticated admission boundary. */
export function selectedCompanionSnapshot(room) {
  const document = room.observationInputs?.selectedSnapshotAdmission?.document;
  if (!document) return null;
  const matches = sourcesOf(room, 'snapshot').filter(input => input.origin.source.kind === document.kind
    && input.origin.source.documentHash === document.documentHash);
  return matches.length === 1 ? matches[0].data : null;
}

export function projectIngestCompanionDisplay(room) {
  const snapshot = selectedCompanionSnapshot(room), context = sourcesOf(room, 'context')[0]?.data;
  if (!snapshot || !Array.isArray(snapshot.sources) || !context
    || context.roomRound !== room.meta?.gameNumber || context.gameUuid !== room.observationInputs?.scope?.gameUuid) return null;
  const players = new Map((room.roster.players ?? []).map(player => [player.id, { playerId: player.id }]));
  const best = new Map(), battles = new Map();
  let gameRound = 0, observedAt = null, gameOver = null;
  const observe = record => { observedAt = laterTime(observedAt, timeOf(record)); };
  const playerRow = id => players.get(id) ?? null;
  for (const source of snapshot.sources) {
    for (const round of source.rounds ?? []) {
      const number = rounded(round);
      if (number == null) continue;
      gameRound = Math.max(gameRound, number);
      for (const record of round.players ?? []) {
        observe(record);
        if (!playerRow(record.playerId)) continue;
        const value = record.value ?? {};
        latest(best, record.playerId, 'health', finite(value.endHealth) ? value.endHealth : value.health, number, record.seq);
        latest(best, record.playerId, 'armor', value.armor, number, record.seq);
        latest(best, record.playerId, 'tavernTier', value.tavernTier, number, record.seq);
        latest(best, record.playerId, 'place', value.placement, number, record.seq);
        latest(best, record.playerId, 'leaderboardPlace', value.leaderboardPlace, number, record.seq);
        latest(best, record.playerId, 'eliminationRound', value.eliminationRound, number, record.seq);
        latest(best, record.playerId, 'eliminated', value.eliminated, number, record.seq);
      }
      for (const record of round.sections?.outcomes ?? []) {
        observe(record);
        if (!playerRow(record.playerId)) continue;
        const value = record.value ?? {};
        if (finite(value.rank)) {
          latest(best, record.playerId, 'gameRank', value.rank, number, record.seq);
          latest(best, record.playerId, 'eliminated', value.rank > 1, number, record.seq);
        }
        latest(best, record.playerId, 'eliminationRound', value.eliminationRound, number, record.seq);
      }
      for (const record of round.sections?.pairings ?? []) {
        observe(record);
        const value = record.value ?? {}, playerId = record.playerId ?? value.localPlayerId;
        const row = battleRow(battles, number, playerId);
        if (!row) continue;
        if (text(value.opponentPlayerId)) row.opponentPlayerId = value.opponentPlayerId;
      }
      for (const record of round.sections?.combatResults ?? []) {
        observe(record);
        const value = record.value ?? {}, playerId = value.localPlayerId ?? record.playerId;
        const row = battleRow(battles, number, playerId);
        if (!row) continue;
        if (text(value.outcome)) row.result = value.outcome;
        if (finite(value.damageApplied)) row.damage = value.damageApplied;
        if (text(value.opponentPlayerId)) row.opponentPlayerId ??= value.opponentPlayerId;
      }
      for (const record of round.sections?.publicCombats ?? []) {
        observe(record);
        const value = record.value ?? {}, roundNumber = safeRound(value.gameRound) ? value.gameRound : number;
        const row = battleRow(battles, roundNumber, record.playerId);
        if (!row) continue;
        if (finite(value.damageTaken)) row.damageTaken = value.damageTaken;
        if (finite(value.damageDealt)) row.damageDealt = value.damageDealt;
        if (value.ghost === true) row.ghost = true;
      }
      for (const record of round.sections?.boundaries ?? []) {
        observe(record);
        if (record.value?.kind !== 'game_ended') continue;
        const playerId = record.playerId ?? record.sourceContext?.localPlayerId ?? null;
        const at = timeOf(record);
        if (!text(playerId) || !at) continue;
        if (gameOver && (Date.parse(gameOver.at) < Date.parse(at)
          || Date.parse(gameOver.at) === Date.parse(at) && gameOver.localPlayerId <= playerId)) continue;
        gameOver = { at, localPlayerId: playerId };
      }
    }
  }
  if (battles.size) {
    const facts = createRoomFacts(room);
    for (const row of battles.values()) {
      const key = { playerId: row.playerId, gameRound: row.gameRound };
      for (const kind of ['battle.result', 'opponent.actual', 'opponent.next']) {
        const outcome = facts.get(kind, key);
        if (outcome.state === 'conflict') break;
        if (outcome.state !== 'known') continue;
        if (outcome.value.opponentId === row.opponentPlayerId && typeof outcome.value.ghost === 'boolean')
          row.ghost = outcome.value.ghost;
        break;
      }
    }
  }
  // Kill facts carry the actual killer; pairing rows name the victim only.
  for (const fact of automaticFactPool(room)?.facts ?? []) {
    if (fact.kind !== 'kill' || fact.state !== 'known') continue;
    const round = fact.key?.gameRound, victimId = fact.key?.victimId, killerId = fact.value?.killerId;
    const row = battleRow(battles, round, victimId);
    if (row && text(killerId)) row.killerPlayerId = killerId;
  }
  for (const row of best.values()) {
    const player = players.get(row.playerId);
    if (!player) continue;
    player[row.field] = row.value;
    if (row.field === 'place') player.placeRound = row.round;
    if (row.field === 'leaderboardPlace') player.leaderboardPlaceRound = row.round;
  }
  if (gameOver) {
    const placement = players.get(gameOver.localPlayerId)?.gameRank;
    if (Number.isInteger(placement) && placement >= 1 && placement <= 8) gameOver.placement = placement;
  }
  return { rosterStatus: { gameRound, ...(observedAt ? { observedAt } : {}), players: [...players.values()] },
    battles: Object.fromEntries(battles), ...(gameOver ? { gameOver } : {}) };
}
