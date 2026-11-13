/** Capability-limited animal context. Source: architecture §5/§15.2, 1013/v2, 2026-11-03. */
import { at } from '#server/engine/rules/kernel/windows.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { suppressedRounds } from '#server/engine/rules/kernel/suppression.mjs';

export function createAnimalContext({ definition, activation, facts, instances, records, scoreInputs, interactions, suppression }) {
  const useId = activation.use?.useId ?? activation.source?.useId ?? activation.source?.legacyRequestId ?? null;
  const observationRounds = [...suppressedRounds({ windows: suppression?.windows ?? [], subjectId: activation.instance.subject,
    origin: activation.instance.origin, scope: scoreInputs.scope })];
  const restricted = facts.restrict(definition.uses, { requestId: useId, subjectId: activation.instance.subject,
    grantWindow: activation.window, suppression: { rounds: observationRounds,
      observations: definition.suppression?.observations ?? [], subjectId: activation.instance.subject } });
  const forUse = row => row.useId != null ? useId != null && row.useId === useId
    && (row.instanceId == null || row.instanceId === activation.instance.instanceId)
    : row.instanceId === activation.instance.instanceId;
  const forInstance = row => row.instanceId === activation.instance.instanceId;
  const base = rank => {
    if (!Number.isSafeInteger(rank) || rank < 1 || rank > scoreInputs.baseScores.length)
      throw new RangeError('Placement score rank is invalid');
    return scoreInputs.baseScores[rank - 1];
  };
  return Object.freeze({ scope: scoreInputs.scope, matchRound: scoreInputs.matchRound,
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
      battleResults: (window, key) => restricted.list('battle.result', window, key),
      at,
    }),
    placement: Object.freeze({ rankOf: playerId => restricted.get('placement.final', { playerId }), base }),
    players: immutable(scoreInputs.players),
    instances: immutable(instances.map(({ definition: _definition, ...instance }) => instance)),
    declarations: immutable(records.declarations),
    decisions: immutable(records.decisions.filter(forUse)),
    locks: immutable(records.locks.filter(forUse)),
    resolutions: immutable((scoreInputs.resolutions ?? []).filter(forUse)),
    provenance: immutable(scoreInputs.provenance.filter(forInstance)),
    binding: scoreInputs.bindings?.god ?? null,
    history: scoreInputs.history,
  });
}
