/** Per-derivation game coordinates and physical queries. No record reshaping. */
import { observationScope, observationInputs } from '#server/engine/rules/shared/observation-inputs.mjs';
import { sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { readIngestFact } from '#server/engine/rules/shared/ingest-fact-readers.mjs';
import recruitBoard from '#server/engine/rules/facts/board-recruit-start.mjs';
import { readManualFact } from '#server/engine/rules/adapters/manual-facts.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

/** @param {{ facts?: object, mechanical?: boolean }} [options] */
export function gameContext(room, { facts, mechanical } = {}) {
  const scope = observationScope(room), god = room.current?.god, decision = room.current?.records?.decisions?.godBinding;
  const binding = decision ? { ...god, boundPlayerId: decision.playerId, boundAtGameRound: decision.gameRound,
    alivePlayerIds: decision.alivePlayerIds, ...(decision.rankings ? { rankingsAtBinding: decision.rankings } : {}) } : god;
  return Object.freeze({ scope, matchRound: room.meta?.gameNumber, players: immutable(room.roster.players.map(({ id }) => ({ id }))),
    baseScores: immutable(room.meta?.baseScores), godId: room.roster?.god?.id ?? 'god',
    binding: binding ? immutable({ ...binding, confirmedAlivePlayerIds: symbiosisEntryAlivePlayerIds(room, facts) }) : null,
    mechanical: typeof mechanical === 'boolean' ? mechanical
       : sourcesOf(room, 'context')[0]?.data.enabled === true || room.meta?.testRoom?.fullCompanionTest === true,
    judgeIds: immutable((room.roster?.judges ?? []).map(({ id }) => id)) });
}

export function gameObservations(room) {
  const input = observationInputs(room, observationScope(room)).value;
  const sources = room.current?.records?.observations?.sources ?? [];
  if ((input && !Array.isArray(input.penalties)) || (!input && sources.some(ref => ref.kind === 'penalty_inputs')))
    throw new TypeError('Execution penalty inputs are invalid');
  if ((input && !Array.isArray(input.registrations))
    || (!input && sources.some(ref => ['registration_inputs', 'legacy_automatic'].includes(ref.kind))))
    throw new TypeError('Registration inputs are invalid');
  if ((input && !Array.isArray(input.sourceInputs))
    || (!input && sources.some(ref => ['source_inputs', 'sealed_snapshot', 'direct_companion', 'legacy_automatic', 'legacy_unique_formal'].includes(ref.kind))))
    throw new TypeError('Source inputs are invalid');
  return Object.freeze({ penalties: immutable(input?.penalties ?? []), registrations: immutable(input?.registrations ?? []), clock: readGameClock(room),
    readTargetBoard: gameRound => readManualFact(room, recruitBoard, { gameRound }) ?? readIngestFact(room, recruitBoard, { gameRound }) });
}
