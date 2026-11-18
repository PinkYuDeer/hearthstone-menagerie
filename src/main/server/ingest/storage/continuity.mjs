/**
 * The storage layer's one continuity proof. A sealed snapshot holds, per source and round, the ordered observations
 * that passed the protocol table and the account, game and perspective binding. Facts read observations through
 * this module and do not re-derive any of these checks:
 * - same source: the observation belongs to the room player who owns the capture (own view unless asked otherwise);
 * - same interval: two observations are only joined when every record between them shares one source interval;
 * - no gap: no continuity record, continuity issue or conflict touches the sequence range;
 * - watermark: the observation is within the source's sealed acknowledged sequence.
 */
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';

const text = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const roster = room => (room.roster.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && integer(player.seat, 1, 8));
const blocking = new Set(['phase:unknown', 'observedRound:mismatch', 'quality:incomplete']);

/** The stable reference facts cite for one observation. */
export const observationRef = (source, record) => ({ sourceId: source.sourceId, seq: record.seq,
  eventId: record.proof?.eventId ?? null, intervalId: record.sourceContext?.intervalId ?? null });

/** Same source and watermark: the record is the capture owner's own primary observation of this game round. */
export function primaryObservation(room, snapshot, source, record, gameRound, ownView = true) {
  const context = record.sourceContext;
  const owner = roster(room).find(player => player.id === context?.localPlayerId);
  return Boolean(owner && context.localRole === 'player' && context.perspectiveOwner === owner.id
    && ['normal', 'friendly'].includes(context.gameType) && text(context.gameUuid)
    && (!owner.accountId || owner.accountId === source.accountId)
    && (!ownView || record.playerId === owner.id)
    && integer(record.seq, 1, source.throughSeq) && source.throughSeq === snapshot.sourceWatermarks[source.sourceId]
    && record.observedRound === gameRound && text(record.proof?.eventId)
    && !(record.missing ?? []).some(issue => blocking.has(issue)));
}

/** No gap: true when a continuity record, issue or conflict of this source touches the sequence range. */
export function sourceInterrupted(snapshot, source, fromSeq, throughSeq, sections = []) {
  const inRange = item => item.sourceId === source.sourceId && (item.seq == null || item.seq >= fromSeq && item.seq <= throughSeq);
  return source.rounds.some(round => (round.sections?.continuity ?? []).some(record =>
    (record.value?.appliesFromSeq ?? record.seq) <= throughSeq && (record.value?.appliesThroughSeq ?? record.seq) >= fromSeq))
    || snapshot.missing.some(item => inRange(item) && item.section === 'continuity' && item.reason !== 'section_missing')
    || snapshot.conflicts.some(item => inRange(item) && ['continuity', ...sections].includes(item.section));
}

/** Same interval: joining two observations needs the whole range in one known interval and no gap. */
export function intervalInterrupted(snapshot, source, fromSeq, throughSeq, intervalId, sections = []) {
  if (intervalId == null) return true;
  return source.rounds.some(round => [...round.players, ...Object.values(round.sections).flat()]
    .some(record => record.seq >= fromSeq && record.seq <= throughSeq && record.sourceContext?.intervalId !== intervalId))
    || sourceInterrupted(snapshot, source, fromSeq, throughSeq, sections);
}

/**
 * Observations by source and round, in order, each with its proof. `select(record, gameRound)` returns the fact's
 * reading or null; an interrupted or round-incomplete record keeps its key and becomes unknown with the reason.
 */
export function provenObservations(room, snapshot, section, select, { ownView = true } = {}) {
  const rows = [];
  for (const source of snapshot.sources) for (const round of source.rounds)
    for (const record of (section === 'players' ? round.players : round.sections?.[section]) ?? []) {
      // Seals may retain pregame round 0. It is not a played-turn coordinate.
      if (!integer(round.round, GAME_ROUND_MIN, GAME_ROUND_MAX)) continue;
      if (!primaryObservation(room, snapshot, source, record, round.round, ownView)) continue;
      const observation = select(record, round.round);
      if (!observation) continue;
      const interrupted = sourceInterrupted(snapshot, source, record.seq, record.seq, [section]);
      // An invalid explicit round must not become an apparently absent (and therefore optional) one.
      const reason = interrupted ? 'source_interrupted'
        : record.missing?.includes('round:invalid') ? 'source_round_incomplete' : null;
      const ref = observationRef(source, record);
      rows.push({ ...observation, ...(reason ? { state: 'unknown', value: null, partial: null, reason } : {}),
        sourceId: source.sourceId, seq: record.seq,
        refs: [{ source: 'automatic', authority: 'automatic', identity: ref,
          evidenceRefs: [{ ...ref, snapshotDigest: snapshot.digest }] }] });
    }
  return rows;
}
