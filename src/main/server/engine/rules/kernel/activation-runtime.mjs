/** Shared pre-Emit compilation for scoring and coverage facets. No coverage is read here. */
import { contains, intersect, whole } from '#server/engine/rules/kernel/windows.mjs';
import { need } from '#server/engine/rules/kernel/effects.mjs';
import { createAnimalContext } from '#server/engine/rules/kernel/context.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { createInteractions } from '#server/engine/rules/interactions/registry.mjs';

function placementFor(facts, scoreInputs) {
  const { players } = scoreInputs;
  if (!Array.isArray(players) || !players.length || players.some(player => !player || !(typeof player.id === 'string' && player.id
    || typeof player.id === 'number' && Number.isFinite(player.id))) || new Set(players.map(player => player.id)).size !== players.length)
    throw new TypeError('Settlement players must have unique identities');
  const observed = players.map(player => ({ playerId: player.id,
    outcome: facts.get('placement.final', { playerId: player.id }) }));
  const known = observed.filter(row => row.outcome.state === 'known');
  if (known.some(row => !Number.isSafeInteger(row.outcome.value) || row.outcome.value < 1 || row.outcome.value > players.length))
    throw new TypeError('Placement ranks must be in range');
  // Separate public corrections can temporarily assign two players the same
  // place. Keep the observations as a conflict so notification reads remain
  // usable while settlement stays blocked until the judge finishes correcting.
  return observed.map(row => {
    const duplicates = known.filter(other => other.outcome.value === row.outcome.value);
    return row.outcome.state === 'known' && duplicates.length > 1 ? { ...row, outcome: {
      state: 'conflict', value: null, source: 'placement.final', reason: 'duplicate_placement',
      refs: duplicates.flatMap(other => other.outcome.refs ?? []) } } : row;
  });
}

function validatePlacements(placements, players) {
  if (!Array.isArray(placements) || placements.length !== players.length
    || new Set(placements.map(row => row.playerId)).size !== players.length
    || placements.some(row => !players.some(player => player.id === row.playerId)
      || !['known', 'unknown', 'conflict'].includes(row.outcome?.state))) throw new TypeError('Invalid projected placements');
  const known = placements.filter(row => row.outcome.state === 'known').map(row => row.outcome.value);
  if (known.some(rank => !Number.isSafeInteger(rank) || rank < 1 || rank > players.length)
    || new Set(known).size !== known.length) throw new TypeError('Projected ranks must be distinct and in range');
}

export function batchHooks(activations, facet) {
  const groups = new Map();
  for (const activation of activations) {
    const hook = activation.instance.definition?.[facet];
    if (!hook) continue;
    const previous = groups.get(hook.slot);
    if (previous && previous.apply !== hook.apply) throw new TypeError('A batch slot requires one implementation');
    groups.set(hook.slot, { apply: hook.apply, activations: [...(previous?.activations ?? []), activation] });
  }
  return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, group]) => group);
}

/** Contexts share the effective fact view. Placement can feed accepted Effects to
 * the scoring pipeline without running Emit or asking for coverage authority. */
export function prepareAnimalRuntime({ instances, records, facts, scoreInputs, constraints, suppression }) {
  const needs = [], diagnostics = [...(scoreInputs.diagnostics ?? [])];
  let placements = placementFor(facts, scoreInputs), projectedFacts = facts;
  let terminal = facts.definitions.some(fact => fact.kind === 'game.terminal')
    ? facts.get('game.terminal', { kind: 'rules' }) : { state: 'unknown', value: null };
  let interactions, eliminations = [];
  const contextFor = activation => createAnimalContext({ definition: activation.instance.definition,
    activation, facts: projectedFacts, instances, records, scoreInputs, interactions, suppression });
  const activations = [];

  for (const instance of instances.filter(row => row.state === 'active')) {
    if (!['emit', 'intercept', 'placement', 'finalize', 'grants'].some(facet => instance.definition?.[facet])) {
      diagnostics.push({ kind: 'unmigratedAnimal', instanceId: instance.instanceId, animalKey: instance.animalKey });
      continue;
    }
    for (const input of (scoreInputs.activationInputs ?? []).filter(row => row.instanceId === instance.instanceId)) {
      const initial = immutable({ instance, use: input.use, source: { ...input, useId: input.useId }, window: instance.grantWindow });
      const skillWindow = instance.definition.window?.(initial, contextFor(initial)) ?? whole();
      activations.push(immutable({ ...initial, window: intersect(instance.grantWindow, skillWindow) }));
    }
  }
  interactions = createInteractions({ activations, contextFor, terminal, constraints });
  function projectPlacement({ accept = effect => effect } = {}) {
    const effects = [], blasts = [], blastCandidates = [], triggered = new Set();
    for (const hook of batchHooks(activations, 'placement')) {
      const result = hook.apply(immutable({ activations: hook.activations, placements, terminal,
        facts: projectedFacts, contextFor, interactions }));
      if (!result || !Array.isArray(result.effects) || !Array.isArray(result.needs)) throw new TypeError('Placement hook must return effects and needs');
      placements = result.placements ?? placements;
      validatePlacements(placements, scoreInputs.players);
      eliminations = result.eliminations ?? eliminations;
      terminal = result.terminal ?? terminal;
      if (!['known', 'unknown', 'conflict'].includes(terminal.state)
        || terminal.state === 'known' && (!Number.isSafeInteger(terminal.value) || !contains(whole(), terminal.value)))
        throw new TypeError('Invalid projected terminal');
      if (typeof facts.withProjection !== 'function') throw new TypeError('Placement requires a projecting fact reader');
      projectedFacts = facts.withProjection({ placements, eliminations, terminal });
      blasts.push(...(result.blasts ?? [])); blastCandidates.push(...(result.blastCandidates ?? [])); needs.push(...result.needs);
      for (const key of result.triggered ?? []) {
        if (!interactions.layers.some(layer => layer.key === key)) throw new TypeError('Unknown triggered interceptor');
        triggered.add(key);
      }
      for (const effect of result.effects) { const applied = accept(effect); if (applied) effects.push(applied); }
    }
    for (const instance of instances.filter(row => row.state === 'pendingBinding'))
      if (terminal.state !== 'known' || terminal.value >= instance.grantWindow.from)
        needs.push(need({ instance }, { state: 'unknown', source: 'grant', reason: 'awaiting_binding' },
          { kind: 'god.binding', key: { instanceId: instance.instanceId } }));
    interactions = createInteractions({ activations, contextFor, terminal, constraints });
    needs.push(...interactions.needs);
    const source = { instance: { instanceId: 'kernel:placement', animalKey: 'kernel', origin: 'native', owner: 'judge', subject: null } };
    for (const { playerId, outcome } of placements) if (outcome.state !== 'known')
      needs.push(need(source, outcome, { kind: 'placement.final', key: { playerId } }));
    return Object.freeze({ facts: projectedFacts, placements, eliminations, terminal, blasts, blastCandidates, effects,
      needs, diagnostics, triggered, interactions });
  }
  return Object.freeze({ activations: immutable(activations), contextFor, projectPlacement, interactions, terminal });
}
