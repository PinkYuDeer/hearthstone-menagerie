import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { sourcesOf } from '#server/engine/rules/shared/source-inputs.mjs';
import { observationInputs, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { primaryObservation } from '#server/ingest/storage/continuity.mjs';
import { known, unknown } from '#server/engine/rules/facts/support/common.mjs';
import { readManualFact } from '#server/engine/rules/facts/support/manual-facts.mjs';

const phases = new Set(['recruit', 'combat', 'complete']);
const interrupted = new Set(['coverage_gap', 'session_interrupted', 'spectator_ended', 'role_changed', 'perspective_changed']);
const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const ownerId = context => {
  const owner = Object.hasOwn(context, 'perspectiveOwner') ? context.perspectiveOwner
    : context.localPlayerId ?? context.localPlayer;
  return owner && typeof owner === 'object' ? owner.playerId ?? owner.gamePlayerId : owner;
};

/** Public boundary only: a private board's contents never enter this claim.
 * An interruption is also an observation; it revokes this source's old phase
 * until a later reliable semantic boundary is observed. */
export function clockObservation(event, context = {}) {
  const p = event.payload ?? {}, subjectPlayerId = ownerId(context);
  if (subjectPlayerId == null) return null;
  const invalid = () => ({ subjectPlayerId, requestId: 'clock:invalidate',
    value: { available: false, gameRound: null, phase: null } });
  if (interrupted.has(event.kind)) return invalid();
  let phase;
  if (event.kind === 'round_changed') phase = event.phase;
  else if (event.kind === 'player_snapshot' && p.boundary === 'round_start') phase = 'recruit';
  else if (event.kind === 'player_snapshot' && ['combat_start', 'lethal_combat'].includes(p.boundary)) phase = 'combat';
  else if (event.kind === 'board_snapshot' && p.trigger === 'combat_setup_complete') phase = 'combat';
  else if (event.kind === 'combat_start_protection'
      && ['combat_phase_start', 'combat_started_marker', 'combat_setup_complete'].includes(p.trigger)) phase = 'combat';
  else if (event.kind === 'game_ended') {
    if ((context.localRole ?? context.role) !== 'player') return invalid();
    phase = 'complete';
  }
  else return null;
  if (!round(event.gameRound) || !phases.has(phase) || event.phase !== phase
      || p.round !== undefined && p.round !== event.gameRound
      || ['coverage_gap', 'unknown'].includes(p.quality ?? event.evidence?.quality)
      || p.complete === false || event.evidence?.complete === false) return invalid();
  return { subjectPlayerId, requestId: `clock:${phase}`,
    value: { available: true, gameRound: event.gameRound, phase } };
}

export function clockProgress(value) {
  return round(value?.gameRound) && phases.has(value?.phase)
    ? value.gameRound * 4 + ({ recruit: 1, combat: 2, complete: 3 }[value.phase]) : 0;
}

/** Same-source ordering is sourceSeq, never HTTP order or local wall time.
 * A late record of an older boundary cannot revive a stale phase. */
export function sourceClockState(claims) {
  const observations = claims.filter(claim => claim.kind === 'game.clock'
    && Number.isSafeInteger(claim.sourceSeq) && claim.sourceSeq >= 1)
    .sort((a, b) => b.sourceSeq - a.sourceSeq);
  const latest = observations[0] ?? null;
  const frontier = observations.filter(claim => claim.value?.available === true && claim.value.phase !== 'complete')
    .sort((a, b) => clockProgress(b.value) - clockProgress(a.value) || b.sourceSeq - a.sourceSeq)[0] ?? null;
  const latestValues = new Set(observations.filter(claim => claim.sourceSeq === latest?.sourceSeq)
    .map(claim => JSON.stringify(claim.value)));
  const current = latest?.value?.available === true && clockProgress(latest.value)
    && latestValues.size === 1 && clockProgress(latest.value) >= clockProgress(frontier?.value) ? latest : null;
  return { latest, frontier, current };
}

const clockSections = ['players', 'boundaries', 'combatOpenings', 'protections'];
const issueAffectsClock = issue => issue.section === 'continuity' || clockSections.includes(issue.section)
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
    if (!primaryObservation(room, snapshot, source, record, round) || !record.sourceContext.intervalId) {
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

/** Actual saved clock: no journal, display-stage or room-round inference. */
export function currentSourceClock(room) {
  const boundary = observationInputs(room, observationScope(room)).value;
  const admission = boundary?.selectedSnapshotAdmission;
  const selected = row => !admission || row.origin.source.kind === admission.document.kind
    && row.origin.source.documentHash === admission.document.documentHash;
  const context = sourcesOf(room, 'context').find(selected)?.data;
  if (!context || context.version !== 2 || context.roomRound !== room.meta?.gameNumber
    || typeof context.gameUuid !== 'string' || !context.gameUuid.trim() || context.gameUuid.length > 256) return null;
  const value = sourcesOf(room, 'clock').find(selected)?.data, binding = value?.binding;
  const snapshot = admission && sourcesOf(room, 'snapshot').find(row => row.data.digest === binding?.snapshotDigest
    && row.origin.source.kind === admission.document.kind
    && row.origin.source.documentHash === admission.document.documentHash);
  // A modern seal stores witnesses, not a computed clock. Re-evaluate the
  // physical observation with that admission's frozen roster, never the live one.
  const clock = snapshot ? readAdmittedSnapshotClock(snapshot.data, { ...room, roster: { ...room.roster, players: admission.players } }).clock : value?.clock;
  if (!clock || binding?.roomRound !== context.roomRound || binding?.gameUuid !== context.gameUuid
    || !Number.isSafeInteger(value.revision) || value.revision < 1
    || !Number.isSafeInteger(clock.gameRound) || clock.gameRound < 1 || clock.gameRound > 100
    || !['recruit', 'combat', 'complete'].includes(clock.phase)
    || typeof clock.evidenceFactId !== 'string' || !clock.evidenceFactId.trim() || clock.evidenceFactId.length > 256) return null;
  return { gameRound: clock.gameRound, phase: clock.phase, evidenceFactId: clock.evidenceFactId };
}

/** Actual observation time, never a declaration payload, match number or update timestamp.
 * 来源：R1.5，用户确认于2026-11-05。 */
const clockFact = defineFact({
  kind: 'game.clock', scope: 'game', shape: { gameRound: 'integer', phase: 'recruit|combat|complete' },
  lifecycle: 'round', boundary: 'recruit', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'game-clock', authority: 'judge' },
    ingest: { sections: ['players', 'boundaries', 'combatOpenings', 'protections', 'continuity'] } },
  manual: manualInput({ title: '当前实际游戏回合', value: { gameRound: roundField(),
    phase: field('enum', '实际阶段', { options: ['recruit', 'combat', 'complete'],
      optionLabels: { recruit: '招募中', combat: '战斗中', complete: '已结束' } }) } }),
  read(room) {
    const clock = currentSourceClock(room);
    return clock ? known(clock, 'game.clock') : unknown('game_clock_missing');
  },
  keys: () => [{}], sourceModule: import.meta.url,
});

/** Input adapters need this same physical clock without importing the full
 * fact catalog while a single fact module is still being initialized. */
export function readGameClock(room) {
  return readManualFact(room, clockFact) ?? clockFact.read(room);
}

export default clockFact;
