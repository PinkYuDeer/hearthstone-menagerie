/** Capability-limited animal context over original six-class records and linked S/J. */
import { at } from '#server/engine/rules/shared/windows.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { suppressedRounds } from '#server/engine/rules/kernel/suppression.mjs';

export function createAnimalContext({ definition, activation, facts, instances, records, links, game,
  observations, runtimeState = {}, qualifiedCoverageReviews = [], interactions, diagnostic }) {
  const useId = activation.use?.id ?? activation.source?.useId ?? activation.source?.legacyRequestId ?? null;
  const observationRounds = [...suppressedRounds({ windows: runtimeState.windows ?? [], subjectId: activation.instance.subject,
    origin: activation.instance.origin, scope: game.scope })];
  const restricted = facts.restrict(definition.uses, { requestId: useId, subjectId: activation.instance.subject,
    grantWindow: activation.window, suppression: { rounds: observationRounds,
      observations: definition.suppression?.observations ?? [], subjectId: activation.instance.subject } });
  const base = rank => {
    if (!Number.isSafeInteger(rank) || rank < 1 || rank > game.baseScores.length)
      throw new RangeError('Placement score rank is invalid');
    return game.baseScores[rank - 1];
  };
  return Object.freeze({ scope: game.scope, matchRound: game.matchRound,
    params: definition.params, facts: restricted,
    interactions: Object.freeze({ boundaries: window => {
      if (!interactions) throw new Error('Interaction queries require compiled activations');
      return interactions.boundaries(window);
    }, targetProtection: (playerId, gameRound) => {
      if (!interactions) throw new Error('Interaction queries require compiled activations');
      return interactions.targetProtection(playerId, gameRound);
    }, reflectionLayers: (playerId, gameRound) => {
      if (!interactions) throw new Error('Interaction queries require compiled activations');
      return interactions.reflectionLayers(playerId, gameRound);
    }, targetAvailability: (playerId, gameRound) => {
      if (!interactions) throw new Error('Interaction queries require compiled activations');
      return interactions.targetAvailability(definition, playerId, gameRound);
    } }),
    timeline: Object.freeze({
      finalRound: () => restricted.get('game.terminal', { kind: 'rules' }),
      eliminationRound: playerId => restricted.get('eliminationRound', { playerId }),
      pairing: (gameRound, playerId) => restricted.get('opponent.actual', { gameRound, playerId }),
      boundary: gameRound => restricted.get('board.recruitStart', { gameRound }),
      combats: (window, key) => restricted.list('kill', window, key),
      battleResults: (window, key) => restricted.list('battle.result', window, key), at,
    }),
    placement: Object.freeze({ rankOf: playerId => restricted.get('placement.final', { playerId }), base }),
    players: immutable(game.players),
    instances: immutable(instances.map(({ definition: _definition, ...instance }) => instance)),
    records, links, game, observations, runtimeState, qualifiedCoverageReviews, diagnostic,
  });
}
