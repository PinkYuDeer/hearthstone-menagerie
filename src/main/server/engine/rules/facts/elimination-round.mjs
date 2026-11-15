import { factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { eliminationValues, factInput } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { rosterKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalOwner } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { roundNumber } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { effectiveFactEvents } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { physicalEliminationTiming } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { hasManualCoordinates } from '#server/engine/rules/adapters/manual-facts.mjs';
import killFact from '#server/engine/rules/facts/kill.mjs';
import recruitBoardFact from '#server/engine/rules/facts/board-recruit-start.mjs';
import { ingestObservations } from '#server/engine/rules/adapters/ingest-observations.mjs';
import { openingInterrupted } from '#server/ingest/rules/ingest-opening-proof.mjs';

export function physicalElimination(room, key, context = {}, events = effectiveFactEvents(room, context)) {
  const { playerId } = keyObject(key), owner = canonicalOwner(room, 'eliminations', playerId);
  const cleared = owner?.authority === 'human' && owner.value === null;
  const confirmed = eliminationValues(room)[playerId];
  if (confirmed != null && !integer(roundNumber(confirmed))) return conflict('elimination_round_invalid');
  const timing = physicalEliminationTiming(room, playerId);
  if (timing?.authority === 'human') return known(timing.round, 'human');
  const deaths = events.filter(row => factInput(row).lethal !== false && factInput(row).victimId === playerId
    && (!cleared || human(row)));
  if (!deaths.length) return cleared ? unknown('human_cleared', 'human')
    : timing ? known(timing.round, timing.authority) : unknown('elimination_round_missing');
  const manual = deaths.filter(human), candidates = manual.length ? manual : deaths;
  // Availability precedes value validation: a pending/withdrawn malformed row
  // is missing evidence, not an authoritative contradictory physical death.
  const availability = mergeRows(candidates, () => true, 'combatEvents');
  if (availability.state !== 'known') return availability;
  if (candidates.some(row => !integer(roundNumber(factGameRound(row))))) return conflict('elimination_round_invalid');
  return mergeRows(candidates, () => Math.min(...candidates.map(row => roundNumber(factGameRound(row))),
    ...(!manual.length && timing ? [timing.round] : [])), 'combatEvents');
}

function outcomeElimination(record, observedRound) {
  const v = record.value;
  if (v.kind !== 'player_outcome') return null;
  const key = { playerId: record.playerId };
  const unavailable = { key, state: 'unknown', value: null, reason: 'elimination_time_unproven' };
  if (v.complete === false || v.eliminated !== true || !integer(v.eliminationRound) || record.sourceContext.intervalId == null
    || (record.missing ?? []).some(issue => /^(elimination|evidence:|playState:|complete:)/.test(issue))) return unavailable;
  const proof = v.eliminationEvidence;
  const precise = proof && integer(proof.heroEntityId, 1, Number.MAX_SAFE_INTEGER)
    && proof.transitionRound === v.eliminationRound && proof.transitionRound < proof.confirmationRound
    && proof.confirmationRound === observedRound && record.phase === 'recruit' && integer(proof.transitionRound)
    && integer(proof.transitionLine, 1, Number.MAX_SAFE_INTEGER)
    && integer(proof.confirmationLine, proof.transitionLine + 1, Number.MAX_SAFE_INTEGER)
    && integer(proof.healthBefore, 1, 1_000_000) && integer(proof.healthAfter, -1_000_000, 0)
    && ['HEALTH', 'DAMAGE'].includes(proof.transitionTag) && proof.confirmationBoundary === 'next_recruitment_boundary';
  const conceded = record.playerId === record.sourceContext.localPlayerId && v.playState === 'CONCEDED'
    && v.eliminationRound === observedRound && ['recruit', 'combat'].includes(record.phase)
    && Array.isArray(v.evidence) && v.evidence.includes('game_net_log:player_conceded');
  if (precise && v.playState === 'WON')
    return { key, state: 'conflict', value: null, reason: 'winner_elimination_disagrees' };
  return precise || conceded ? { key, state: 'known', value: { gameRound: v.eliminationRound },
    confirmation: precise ? { fromRound: proof.transitionRound, throughRound: observedRound } : null } : unavailable;
}

function confirmationInterrupted(snapshot, source, start, end, intervalId) {
  const changedInterval = source.rounds.some(round => [...round.players, ...Object.values(round.sections).flat()]
    .some(record => record.seq >= start && record.seq <= end && record.sourceContext?.intervalId != null
      && record.sourceContext.intervalId !== intervalId));
  return changedInterval || openingInterrupted(snapshot, source, start, end, ['players']);
}

function automaticEliminations(room, snapshot) {
  const outcomes = ingestObservations(room, snapshot, 'players', outcomeElimination, { ownView: false });
  for (const row of outcomes) if (row.state === 'known' && row.confirmation) {
    const source = snapshot.sources.find(source => source.sourceId === row.sourceId);
    // Core line counters are not transport sequence numbers. Without an exact
    // transition seq, conservatively check the observed round span in full.
    const starts = source.rounds.filter(round => round.round >= row.confirmation.fromRound
      && round.round <= row.confirmation.throughRound).map(round => round.firstSeq ?? 1);
    if (!source.rounds.some(round => round.round === row.confirmation.fromRound)) starts.push(1);
    const start = Math.min(...starts, row.seq), intervalId = row.refs[0].identity.intervalId;
    if (confirmationInterrupted(snapshot, source, start, row.seq, intervalId))
      Object.assign(row, { state: 'unknown', value: null, reason: 'elimination_confirmation_interrupted' });
  }
  const boards = recruitBoardFact.automatic.extract(room, snapshot).filter(row => row.state === 'known');
  const comparisons = [];
  for (const after of boards) for (const before of boards) {
    if (before.sourceId !== after.sourceId || before.intervalId !== after.intervalId || before.seq >= after.seq
      || before.key.gameRound + 1 !== after.key.gameRound) continue;
    const source = snapshot.sources.find(row => row.sourceId === after.sourceId);
    if (confirmationInterrupted(snapshot, source, before.seq, after.seq, after.intervalId)) continue;
    for (const player of before.value.players) if (player.health > 0
      && after.value.players.find(row => row.playerId === player.playerId)?.health <= 0)
      comparisons.push({ ...after, key: { playerId: player.playerId }, value: { gameRound: before.key.gameRound },
        refs: [...before.refs, ...after.refs] });
  }
  return [...outcomes, ...comparisons].map(row => {
    if (row.state !== 'known') return row;
    const disagreeing = boards.filter(board => {
      const player = board.value.players.find(player => player.playerId === row.key.playerId);
      return board.key.gameRound <= row.value.gameRound ? player.health <= 0 : player.health > 0;
    });
    return disagreeing.length ? { ...row, state: 'conflict', value: null, reason: 'elimination_board_disagrees',
      refs: [...row.refs, ...disagreeing.flatMap(board => board.refs)] } : row;
  });
}

function mergeAutomaticElimination(read, automatic) {
  if (read.source !== 'kill') return automatic;
  const refs = [...(read.refs ?? []), ...(automatic.refs ?? [])];
  if (automatic.state === 'unknown') return { ...read, refs };
  if (automatic.state !== 'known' || read.state !== 'known') return { ...automatic, refs };
  return known(Math.min(read.value, automatic.value), 'automatic', { refs });
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticEliminations, merge: mergeAutomaticElimination },
  manual: manualInput({ title: '实际淘汰回合', key: { playerId: playerField('淘汰选手') },
    value: { gameRound: roundField('实际淘汰回合') }, project: value => value.gameRound }),
  "kind":"eliminationRound","scope":"player","shape":{"gameRound":"integer"},"boundary":"elimination","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"elimination-round","authority":"judge"},"ingest":{"claimKinds":["elimination.round"],"sections":["players","continuity"]}},"merge":"humanOverAuto",
  read(room, key, context) {
    // A corrected manual kill owns its physical coordinates. Exclude only that
    // replaced source from raw combat decoding; preserve the original audit row.
    const combatEvents = effectiveFactEvents(room, context).filter(row => !hasManualCoordinates(room, killFact, factInput(row)));
    const existing = physicalElimination(room, key, context, combatEvents);
    if (existing.reason === 'human_cleared') return existing;
    const explicit = eliminationValues(room)[key.playerId];
    if (explicit != null && existing.source !== 'automatic') return existing;
    const deaths = context.observe('kill', whole(), { victimId: key.playerId });
    const disputed = deaths.items.find(row => row.state === 'conflict');
    if (disputed) return { ...disputed, source: 'kill' };
    const unavailable = deaths.items.find(row => row.state !== 'known');
    if (unavailable) return { ...unavailable, source: 'kill' };
    const confirmed = deaths.items.filter(row => row.state === 'known' && row.value.lethal === true);
    if (!confirmed.length) return existing;
    const rounds = confirmed.map(row => row.value.gameRound);
    if (existing.state === 'known' && !(existing.source === 'automatic' && confirmed.some(row => row.source === 'human')))
      rounds.push(existing.value);
    return known(Math.min(...rounds), confirmed.some(row => row.source === 'human') ? 'human' : 'kill',
      { refs: confirmed.flatMap(row => row.refs) });
  }, keys: rosterKeys, sourceModule: import.meta.url,
});
