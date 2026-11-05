/** Runtime interceptor compilation and pure queries; no room state is stored.
 * Source: architecture §§6.2–6.5 / user D2, confirmed 2026-11-03. */
import { at, whole, intersect, contains, isEmpty, until } from '#server/engine/rules/kernel/windows.mjs';
import { need, sourceOf, validateEffect } from '#server/engine/rules/kernel/effects.mjs';
import { canonical, immutable } from '#server/engine/rules/shared/immutable.mjs';
import { GRANT_PRIORITY } from '#server/engine/rules/ruleset.mjs';
import { reflectionLayerLedger, reflectionScoreLedger, reflectionReward } from '#server/engine/rules/interactions/reflection.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';

const encoded = value => JSON.stringify(canonical(value));
const identity = activation => encoded([activation.instance.instanceId, activation.use?.useId ?? activation.source?.useId ?? null]);
const refsOf = rows => [...new Map(rows.flat().map(row => [encoded(row), row])).entries()]
  .sort(([left], [right]) => left.localeCompare(right)).map(([, row]) => row);
const known = (value, refs = []) => immutable({ state: 'known', value, source: 'rule_interactions', refs });
const missing = (state, reason, refs) => immutable({ state, value: null, source: 'rule_interactions', reason, refs });
const eventRounds = window => Array.from({ length: whole().until }, (_unused, index) => index + 1).filter(round => contains(window, round));

export function createInteractions({ activations, contextFor, terminal = { state: 'unknown', value: null }, constraints = CONSTRAINT_DEFINITIONS }) {
  activations = immutable(activations);
  const compiled = new Map();
  for (const activation of activations) {
    const facet = activation.instance.definition?.intercept;
    if (!facet || isEmpty(activation.window)) continue;
    const ctx = contextFor(activation), targetId = facet.target(activation, ctx);
    if (!ctx.players.some(player => player.id === targetId)) throw new TypeError('Unknown interceptor target');
    const source = sourceOf(activation), key = identity(activation);
    const layer = { activation, key, instanceId: source.instanceId, useId: source.useId, origin: source.origin,
      subjectId: source.subjectId, targetId, source, params: activation.instance.definition.params, slot: facet.slot, window: activation.window,
      refs: [{ kind: 'ability.intercept', identity: { instanceId: source.instanceId, useId: source.useId,
        grantUseId: source.grantUseId }, origin: source.origin, subjectId: source.subjectId, targetId }], apply: facet.apply };
    const previous = compiled.get(key);
    if (previous && (previous.slot !== layer.slot || previous.targetId !== layer.targetId || encoded(previous.window) !== encoded(layer.window)))
      throw new TypeError('Conflicting interceptor activation identity');
    compiled.set(key, layer);
  }
  const layers = [...compiled.values()].sort((left, right) => GRANT_PRIORITY[left.origin] - GRANT_PRIORITY[right.origin]
    || left.key.localeCompare(right.key));
  const activeLayers = terminal.state === 'known'
    ? layers.filter(layer => !isEmpty(intersect(layer.window, until(terminal.value)))) : layers;
  const conflicts = [], visited = new Set();
  for (const layer of activeLayers) {
    if (visited.has(layer.key)) continue;
    const connected = new Set([layer]);
    for (const member of connected) {
      visited.add(member.key);
      for (const other of activeLayers) if (other.slot === member.slot && other.targetId === member.targetId && other.origin === member.origin
        && !isEmpty(intersect(intersect(other.window, member.window), terminal.state === 'known' ? until(terminal.value) : whole()))) connected.add(other);
    }
    if (connected.size < 2) continue;
    const refs = refsOf([...connected].map(row => row.refs));
    conflicts.push(need(layer.activation, missing('conflict', 'duplicate_interceptor_origin', refs), {
      kind: 'ability.interceptors', key: { slot: layer.slot, playerId: layer.targetId, origin: layer.origin }, slot: layer.slot }));
  }

  function query(slot, playerId, window, aura = slot !== 'reflection', effect = null) {
    const eligible = layers.filter(layer => layer.slot === slot && layer.targetId === playerId
      && !(effect?.tags.includes('selfSource') && effect.source.instanceId === layer.instanceId));
    const rounds = eventRounds(window), selected = rounds.map(round => eligible.filter(layer => contains(layer.window, round)));
    const refs = refsOf(selected.flatMap(rows => rows.map(row => row.refs)));
    if (selected.some(rows => new Set(rows.map(layer => layer.origin)).size !== rows.length))
      return missing('conflict', 'duplicate_interceptor_origin', refs);
    if (!selected.length) return known([]);
    const signatures = selected.map(rows => aura ? String(rows.length > 0) : rows.map(row => row.key).join('|'));
    if (!signatures.every(signature => signature === signatures[0])) return missing('unknown', 'interceptor_time_unknown', refs);
    return known([...new Map(selected.flat().map(layer => [layer.key, layer])).values()], refs);
  }

  const actualWindow = round => {
    if (!Number.isSafeInteger(round)) throw new RangeError('Interceptor queries require an actual game round');
    return at(round);
  };
  const reflectionLayers = (playerId, round) => {
    const result = query('reflection', playerId, actualWindow(round));
    return result.state === 'known' ? immutable({ ...result, value: reflectionLayerLedger(result.value, playerId) }) : result;
  };
  const targetProtection = (playerId, round) => {
    const result = query('immunity', playerId, actualWindow(round));
    return result.state === 'known' ? known(result.value.length > 0, result.refs) : result;
  };
  const targetAvailability = (definition, playerId, round) => {
    const targets = definition?.declare?.targets;
    if (!targets?.directed || targets.deferred === true) return known(true);
    const protection = targetProtection(playerId, round);
    return protection.state === 'known' ? known(!protection.value, protection.refs) : protection;
  };

  function timingFor(effect) {
    if (effect.round != null) return { window: at(effect.round), query: null, outcome: null };
    let window = effect.eventTime?.possibleWindow ?? whole();
    const owner = activations.find(activation => activation.instance.instanceId === effect.source.instanceId);
    const timeOwner = activations.find(activation => activation.instance.instanceId === (effect.eventTime?.sourceInstanceId ?? effect.source.instanceId));
    window = intersect(window, (effect.eventTime?.sourceInstanceId ? timeOwner : owner)?.window ?? whole());
    if (terminal.state === 'known') window = intersect(window, until(terminal.value));
    const query = effect.eventTime?.query;
    let outcome = null;
    if (query) {
      if (!timeOwner?.instance.definition.uses.includes(query.kind)) throw new RangeError('Effect time query is not a declared fact dependency');
      outcome = contextFor(timeOwner).facts.get(query.kind, query.key ?? {});
      if (outcome.state === 'known' && Number.isSafeInteger(outcome.value)) window = intersect(window, at(outcome.value));
    }
    return { window, query, outcome };
  }

  function policyFor(effect, slot) {
    const definition = activations.find(activation => activation.instance.instanceId === effect.source.instanceId)?.instance.definition;
    return definition?.interactions?.[slot] !== 'none';
  }

  function selectedFor(effect, slot) {
    if (!policyFor(effect, slot)) return { layers: [], needs: [] };
    const timing = timingFor(effect), selected = query(slot, effect.recipient, timing.window, slot !== 'reflection', effect);
    if (selected.state === 'known') return { layers: slot === 'reflection'
      ? reflectionLayerLedger(selected.value, effect.recipient) : selected.value, needs: [] };
    const owner = activations.find(activation => activation.instance.instanceId === effect.source.instanceId);
    if (!owner) throw new TypeError('Effect source has no activation');
    const outcome = { ...selected, ...(timing.outcome?.state === 'conflict' ? { state: 'conflict', reason: 'effect_time_conflict' } : {}),
      refs: refsOf([effect.refs ?? [], selected.refs, timing.outcome?.refs ?? []]) };
    return { layers: [], needs: [need(owner, outcome, { ...(timing.query ?? {
      kind: 'effect.round', key: { effectKey: effect.key, playerId: effect.recipient } }), slot: `${slot}:${effect.key}` })] };
  }

  function applySlot(effect, slot) {
    const selected = selectedFor(effect, slot);
    if (selected.needs.length || !selected.layers.length) return { effect, derived: [], needs: selected.needs, triggered: [] };
    const implementations = new Set(selected.layers.map(layer => layer.apply));
    if (implementations.size !== 1) throw new TypeError('A slot requires one registered interceptor implementation');
    let result = selected.layers[0].apply(effect, selected.layers, { constraints });
    if (!result || !Array.isArray(result.derived)) throw new TypeError('Interceptor must return effect and derived effects');
    validateEffect(result.effect);
    if (result.effect.key !== effect.key || encoded(result.effect.source) !== encoded(effect.source))
      throw new TypeError('An interceptor cannot replace effect identity');
    for (const derived of result.derived) {
      validateEffect(derived);
      if (!derived.tags.includes('derived')) throw new TypeError('An interceptor can only emit derived effects');
    }
    const triggered = selected.layers.map(layer => layer.key);
    // Redirected restrictions must respect protection of their actual recipient.
    // This is target protection within reflection, using the same immunity slot.
    if (slot === 'reflection' && effect.kind === 'constraint' && result.effect.recipient !== effect.recipient) {
      const protection = selectedFor(result.effect, 'immunity');
      if (protection.needs.length) return { ...result, needs: protection.needs, triggered };
      if (protection.layers.length) {
        result = { ...result, effect: protection.layers[0].apply(result.effect, protection.layers).effect };
        triggered.push(...protection.layers.map(layer => layer.key));
      }
    }
    return { ...result, needs: [], triggered };
  }

  function applyFinal(effect) {
    let current = effect;
    const needs = [], triggered = [], derived = [];
    for (const slot of ['immunity', 'armor']) {
      const result = applySlot(current, slot);
      needs.push(...result.needs); triggered.push(...result.triggered); current = result.effect;
      if (needs.length || current.immune) break;
    }
    if (!needs.length && current.delta !== 0 && !current.immune) {
      const result = selectedFor(current, 'reflection');
      needs.push(...result.needs);
      if (!result.needs.length) for (const [index, layer] of reflectionScoreLedger(current.delta, result.layers).entries()) {
        triggered.push(layer.key);
        if (!layer.selfReflection) derived.push(reflectionReward(current, layer, layer.reward, index, true));
      }
    }
    return { effect: current, derived, needs, triggered };
  }

  function apply(effect) {
    validateEffect(effect);
    if (effect.kind === 'note' || effect.tags.includes('undirected') || effect.kind === 'score' && effect.delta === 0)
      return { effect, derived: [], needs: [], triggered: [] };
    if (effect.tags.includes('selfSource')) {
      const source = activations.find(activation => activation.instance.instanceId === effect.source.instanceId);
      if (!['immunity', 'armor'].includes(source?.instance.definition.intercept?.slot))
        throw new TypeError('selfSource requires an immunity or armor source');
    }
    if (effect.tags.includes('final')) return applyFinal(effect);
    let current = effect;
    const derived = [], needs = [], triggered = [];
    for (const slot of ['immunity', 'reflection', 'armor']) {
      if (slot === 'reflection' && effect.tags.includes('derived') || slot === 'armor' && effect.kind !== 'score') continue;
      const result = applySlot(current, slot);
      current = result.effect; derived.push(...result.derived); needs.push(...result.needs); triggered.push(...result.triggered);
      if (needs.length || current.immune) break;
    }
    return { effect: current, derived, needs, triggered };
  }
  const boundaries = window => [...new Set([window.from, window.until + 1, ...layers.flatMap(layer =>
    [layer.window.from, layer.window.until + 1]).filter(round => round > window.from && round <= window.until)])].sort((a, b) => a - b);
  return Object.freeze({ layers: immutable(layers), needs: immutable(conflicts), boundaries, targetProtection, targetAvailability, reflectionLayers, apply, applyFinal });
}
