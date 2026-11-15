/** A clock is a sealed semantic observation, not elapsed time, a UI stage or a
 * terminal score conclusion. This adapter never derives scores or writes facts. */
import { clockObservation, clockProgress, sourceClockState } from '#server/ingest/service/clock-claims.mjs';
import { openingPrimary } from '#server/ingest/rules/ingest-opening-proof.mjs';
import { validateIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';

const clone = structuredClone;
const phases = ['players', 'boundaries', 'combatOpenings', 'protections'];
const issueAffectsClock = issue => issue.section === 'continuity' || phases.includes(issue.section)
  && /phase|observedRound|round:invalid|quality:incomplete|owner|perspective|role|account|sequence|event_proof|observation_conflict/.test(issue.reason ?? '');
const reference = (source, record) => ({ sourceId: source.sourceId, seq: record.seq,
  eventId: record.proof.eventId, intervalId: record.sourceContext.intervalId ?? null });
const recordList = source => source.rounds.flatMap(round => [
  ...round.players.map(record => ({ round: round.round, section: 'players', record })),
  ...Object.entries(round.sections).flatMap(([section, records]) => records.map(record => ({ round: round.round, section, record }))),
]);
function eventFor(section, record, gameRound) {
  const value = record.value;
  let kind;
  if (section === 'players' && value.kind === 'player_snapshot') kind = 'player_snapshot';
  else if (section === 'combatOpenings') kind = 'board_snapshot';
  else if (section === 'protections') kind = 'combat_start_protection';
  else if (section === 'boundaries' && ['round_changed', 'game_ended'].includes(value.kind)) kind = value.kind;
  else return null;
  return { kind, gameRound, phase: record.phase, payload: value };
}
function sourceState(room, snapshot, source) {
  const entries = recordList(source), claims = [], continuity = entries.filter(row => row.section === 'continuity');
  const issues = [...snapshot.missing, ...snapshot.conflicts].filter(issue => issue.sourceId === source.sourceId
    && issue.reason !== 'section_missing' && issueAffectsClock(issue));
  const invalidate = (sourceSeq, refs = []) => claims.push({ kind: 'game.clock', sourceSeq,
    value: { available: false, gameRound: null, phase: null }, refs });
  for (const { record } of continuity) invalidate(record.seq, [reference(source, record)]);
  for (const issue of issues) invalidate(Number.isSafeInteger(issue.seq) ? issue.seq : source.throughSeq);
  for (const { round, section, record } of entries) {
    const event = eventFor(section, record, round); if (!event) continue;
    if (section === 'players' && record.playerId !== record.sourceContext?.localPlayerId) continue;
    // Snapshot authorization binds accounts, perspective and game once. Check
    // that this exact retained observation is still the source owner's record.
    if (!openingPrimary(room, snapshot, source, record, round) || !record.sourceContext.intervalId) {
      invalidate(record.seq); continue;
    }
    const inGap = continuity.some(({ record: gap }) => (gap.value.appliesFromSeq ?? gap.seq) <= record.seq
      && (gap.value.appliesThroughSeq ?? gap.seq) >= record.seq);
    const badIssue = issues.some(issue => issue.seq === record.seq);
    const observation = clockObservation(event, record.sourceContext);
    if (!observation) continue;
    claims.push({ kind: 'game.clock', sourceSeq: record.seq,
      value: inGap || badIssue ? { available: false, gameRound: null, phase: null } : observation.value,
      refs: [reference(source, record)] });
  }
  return sourceClockState(claims);
}

/** Return only clock/null plus the exact sealed source witnesses. Stale input
 * cannot supply a current clock; admission and command replay decide no-ops. */
export function readSnapshotClock(snapshot, room) {
  if (!validateIngestSnapshot(room, snapshot)) return { clock: null, refs: [], snapshotDigest: snapshot.digest };
  return readAdmittedSnapshotClock(snapshot, room);
}

/** The observation boundary has already verified the immutable seal and selected scope. */
export function readAdmittedSnapshotClock(snapshot, room) {
  const states = snapshot.sources.map(source => sourceState(room, snapshot, source));
  const frontier = states.map(state => state.frontier).filter(Boolean)
    .sort((a, b) => clockProgress(b.value) - clockProgress(a.value))[0];
  const healthy = states.map(state => state.current).filter(Boolean), active = healthy.filter(row => row.value.phase !== 'complete');
  const choices = (active.length ? active : healthy).filter(row => clockProgress(row.value) >= clockProgress(frontier?.value))
    .sort((a, b) => clockProgress(b.value) - clockProgress(a.value)
      || JSON.stringify(a.refs).localeCompare(JSON.stringify(b.refs)));
  const chosen = choices[0], witnesses = chosen ? choices.filter(row => clockProgress(row.value) === clockProgress(chosen.value))
    : states.map(state => state.latest).filter(Boolean);
  const refs = [...new Map(witnesses.flatMap(row => row.refs ?? []).map(ref => [JSON.stringify(ref), ref])).values()]
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.seq - b.seq || a.eventId.localeCompare(b.eventId));
  return { clock: chosen ? { gameRound: chosen.value.gameRound, phase: chosen.value.phase, evidenceFactId: refs[0].eventId } : null,
    refs, snapshotDigest: snapshot.digest };
}

/** Clock admission records only the real binding, witnesses and revision. Clock values stay in RAM. */
export function snapshotClockPatch(room, snapshot) {
  if (!validateIngestSnapshot(room, snapshot)) return { patch: {} };
  const watermarks = room.current.records.observations.watermarks;
  if (watermarks.gameClockBinding?.snapshotDigest === snapshot.digest
    && watermarks.gameClockBinding.roomRound === snapshot.roomRound
    && watermarks.gameClockBinding.gameUuid === snapshot.gameUuid) return { patch: {} };
  const { refs } = readSnapshotClock(snapshot, room);
  return { patch: { 'current.records.observations.watermarks': { ...clone(watermarks),
    gameClockBinding: { roomRound: snapshot.roomRound, gameUuid: snapshot.gameUuid, snapshotDigest: snapshot.digest, refs },
    gameClockRevision: (Number.isSafeInteger(watermarks.gameClockRevision) ? watermarks.gameClockRevision : 0) + 1 } } };
}
