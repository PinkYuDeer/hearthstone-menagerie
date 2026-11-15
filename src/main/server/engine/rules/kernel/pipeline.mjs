/** Fixed stages; every skill calculation operates on Effects before trace projection.
 * Source: architecture §6 / checklist 3.1–3.6, confirmed 2026-11-03. */
import { at, contains, intersect, whole, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { need, note, score, sourceOf, uniqueEffects, validateEffect } from '#server/engine/rules/kernel/effects.mjs';
import { immutable, canonical } from '#server/engine/rules/shared/immutable.mjs';
import { legacyTrace } from '#server/engine/rules/compat/trace.mjs';
import { batchHooks, prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { deriveExecutionObligations, completedReflectionRewards } from '#server/engine/rules/kernel/execution-obligations.mjs';
import { reconcileObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { deriveExecutionPenalties } from '#server/engine/rules/kernel/execution-penalties.mjs';
import { CONSTRAINT_DEFINITIONS, EXECUTION_PENALTY_REQUIREMENTS } from '#server/engine/rules/constraints/catalog.mjs';
import { rational, sum, number } from '#server/engine/rules/shared/rational.mjs';
import { applyConstraintPrecedence } from '#server/engine/rules/kernel/constraint-precedence.mjs';
import { compileSuppression } from '#server/engine/rules/kernel/suppression.mjs';

export const PIPELINE_STAGES = Object.freeze(['placement', 'emit', 'intercept', 'derive', 'adjust', 'finalize', 'penalty', 'total']);
export const SCORE_PIPELINE_STAGES = PIPELINE_STAGES;
// These are configuration for the present beta contract, not animal branches.
export const SETTLEMENT_PARAMS = immutable({ untimedLegacyRound: 100, penalty: CONSTRAINT_DEFINITIONS[0].penalty.delta,
  penaltyRequirements: EXECUTION_PENALTY_REQUIREMENTS });

function adjustmentFor(records, id) {
  const rows = records.decisions.filter(row => row.kind === 'adjustment' && row.playerId === id);
  let amount = 0;
  const notes = [];
  for (const row of rows) {
    const value = typeof row.value === 'object' && row.value !== null
      ? row.value.delta ?? row.value.amount ?? row.value.adjustment : row.value;
    if (!Number.isFinite(value)) throw new TypeError('Adjustment must be finite');
    amount += value;
    if (row.note ?? row.value?.note) notes.push(String(row.note ?? row.value.note));
  }
  if (!Number.isFinite(amount)) throw new TypeError('Adjustment total must be finite');
  return { amount, note: notes.join('；') };
}

function windowEffect(effect, activation, timeOutcome = null) {
  const unbounded = JSON.stringify(activation.window) === JSON.stringify(whole());
  const requestWindow = effect.timing === 'request_window';
  if (requestWindow) {
    const requestId = activation.use?.useId ?? activation.source?.legacyRequestId;
    if (requestId == null || !effect.refs.some(ref => ref.identity?.requestId === requestId
      && ref.qualification?.judgeApproved === true && ref.qualification.timing === 'request_window'))
      throw new TypeError('Window timing requires judge evidence for this request');
  }
  const outside = () => ({ effect: { ...effect, kind: 'note', delta: 0, tags: ['undirected'], label: { key: 'outsideWindow' } }, needs: [] });
  if (effect.kind === 'note') return { effect, needs: [] };
  if (isEmpty(activation.window)) return outside();
  let eventWindow = effect.eventTime?.possibleWindow;
  if (eventWindow && timeOutcome?.state === 'known' && Number.isSafeInteger(timeOutcome.value)) eventWindow = intersect(eventWindow, at(timeOutcome.value));
  if (eventWindow && isEmpty(eventWindow)) return outside();
  const provenWindow = eventWindow && Array.from({ length: whole().until }, (_unused, index) => index + 1)
    .every(round => !contains(eventWindow, round) || contains(activation.window, round));
  if (effect.round == null && (unbounded || provenWindow || requestWindow))
    return { effect: requestWindow && !effect.eventTime ? { ...effect, eventTime: { possibleWindow: activation.window } } : effect, needs: [] };
  if (effect.round == null) {
    return { effect: null, needs: [need(activation, { state: 'unknown', value: null, source: 'effect', reason: 'effect_round_missing' },
      { kind: 'eliminationRound', key: { playerId: effect.recipient }, slot: effect.key })] };
  }
  return contains(activation.window, effect.round) ? { effect, needs: [] } : outside();
}

function uniqueNeeds(needs) {
  const groups = new Map();
  const ordered = values => [...new Set(values)].sort();
  for (const row of needs) {
    if (!row?.key || !['unknown', 'conflict'].includes(row.state)) throw new TypeError('Invalid animal need');
    groups.set(row.key, [...(groups.get(row.key) ?? []), row]);
  }
  return [...groups.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([, rows]) => {
    const sorted = rows.toSorted((left, right) => JSON.stringify(canonical(left)).localeCompare(JSON.stringify(canonical(right))));
    const selected = sorted.find(row => row.state === 'conflict') ?? sorted[0];
    const refs = new Map(rows.flatMap(row => row.refs ?? []).map(ref => [JSON.stringify(canonical(ref)), ref]));
    return { ...selected, reason: ordered(rows.map(row => row.reason)).join(';'),
      refs: [...refs.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, ref]) => ref),
      audience: ordered(rows.flatMap(row => row.audience)), blocks: ordered(rows.flatMap(row => row.blocks)) };
  });
}

function prepareSuppression({ ruleSet, instances, records, facts, scoreInputs }) {
  const original = prepareAnimalRuntime({ instances, records, facts, scoreInputs, constraints: ruleSet.constraints });
  const emissions = new Map(), pendingNeeds = [], candidates = [];
  const sources = original.activations.filter(row => row.instance.definition.suppression?.rule);
  if (!sources.length) return { runtime: original, suppression: compileSuppression({ candidates: [], uses: [], scope: scoreInputs.scope }),
    instances, records, scoreInputs, preEmitted: new Map(), needs: [] };
  const clock = facts.get('game.clock', {});
  for (const activation of sources) {
    const definition = activation.instance.definition, effects = [], needs = [];
    emissions.set(activation, { effects, needs });
    if (isEmpty(activation.window) || original.terminal.state === 'known' && original.terminal.value < activation.window.from) continue;
    const trustedDeclaration = Number.isSafeInteger(activation.use?.declaredRound) && activation.use.declaredRound >= 1
      && activation.use.declaredRound <= activation.window.from;
    if (clock.state !== 'known') {
      pendingNeeds.push({ activation, needs: [need(activation, clock, { kind: 'game.clock', reason: 'suppression_clock_unresolved' })] });
      if (definition.suppression.announce !== 'declaration' || !trustedDeclaration) continue;
    }
    // Forecasts announce qualified future targets, never activate the future constraint.
    const forecast = clock.state !== 'known' || clock.value.gameRound < activation.window.from;
    if (forecast && definition.suppression.announce !== 'declaration') continue;
    if (forecast && !trustedDeclaration) {
      pendingNeeds.push({ activation, needs: [need(activation, { state: 'unknown', value: null, source: 'declaration' },
        { kind: 'declaration.round', key: { useId: activation.use.useId }, reason: 'suppression_declaration_round_missing' })] });
      continue;
    }
    const ctx = original.contextFor(activation), resolution = definition.resolve?.(activation, ctx) ?? { state: 'bound', value: null };
    if (resolution.state === 'notApplicable') continue;
    if (resolution.state === 'need') { pendingNeeds.push({ activation, needs: resolution.needs }); continue; }
    if (resolution.state !== 'bound') throw new TypeError('Invalid ability resolution');
    const emitted = definition.emit(activation, ctx, resolution.value);
    if (!emitted || !Array.isArray(emitted.effects) || !Array.isArray(emitted.needs))
      throw new TypeError('Animal emit must return effects and needs arrays');
    if (!forecast) effects.push(...emitted.effects);
    pendingNeeds.push({ activation, needs: emitted.needs });
    for (const effect of emitted.effects) {
      validateEffect(effect);
      if (JSON.stringify(canonical(effect.source)) !== JSON.stringify(canonical(sourceOf(activation))))
        throw new TypeError('Animal emitted another activation source');
      if (effect.recipient != null && !scoreInputs.players.some(player => player.id === effect.recipient))
        throw new TypeError('Unknown effect recipient');
      if (effect.kind !== 'constraint' || effect.rule !== definition.suppression.rule) continue;
      const applied = windowEffect(effect, activation);
      if (applied.effect?.kind !== 'constraint') continue;
      candidates.push({ scope: scoreInputs.scope, effect: applied.effect,
        announce: definition.suppression.announce === 'declaration' && trustedDeclaration,
        acceptedOrder: Math.max(0, records.declarations.findIndex(use => use.useId === effect.source.useId)) });
    }
  }
  const uses = records.declarations.map(use => {
    const activation = original.activations.find(row => row.use?.useId === use.useId);
    return { ...use, effectiveRound: use.payload?.effectiveRound ?? (activation
      ? Math.max(activation.window.from, use.declaredRound ?? activation.window.from) : use.status === 'pending' ? whole().until : use.declaredRound) };
  });
  const suppression = compileSuppression({ scope: scoreInputs.scope, uses, candidates, clock,
    applyInteractions: effect => original.interactions.apply(effect) });
  const interrupted = new Map([...records.declarations.filter(use => use.interruption).map(use => [use.useId, use.interruption]),
    ...suppression.interruptions.map(row => [row.useId, row])]);
  const blocked = new Set([...interrupted.keys(), ...suppression.quarantinedUseIds]);
  const effectiveInstances = instances.map(instance => blocked.has(instance.sourceUseId) ? { ...instance, state: 'revoked' } : instance);
  const activeIds = new Set(effectiveInstances.filter(instance => instance.state === 'active').map(instance => instance.instanceId));
  const effectiveScoreInputs = { ...scoreInputs, activationInputs: scoreInputs.activationInputs.filter(input =>
    activeIds.has(input.instanceId) && !blocked.has(input.useId) && !blocked.has(input.grantUseId)
      && !blocked.has(input.legacyRequestId)) };
  const effectiveRecords = { ...records, declarations: records.declarations.map(use => interrupted.has(use.useId)
    ? { ...use, interruption: interrupted.get(use.useId) } : use) };
  const runtime = prepareAnimalRuntime({ instances: effectiveInstances, records: effectiveRecords, facts,
    scoreInputs: effectiveScoreInputs, constraints: ruleSet.constraints, suppression });
  const preEmitted = new Map(sources.map(activation => [JSON.stringify(canonical(sourceOf(activation))), emissions.get(activation)]));
  return { runtime, suppression, instances: effectiveInstances, scoreInputs: effectiveScoreInputs, records: effectiveRecords, preEmitted,
    needs: [...suppression.needs, ...pendingNeeds.filter(row => !blocked.has(row.activation.use?.useId)).flatMap(row => row.needs)] };
}

export function runPipeline({ ruleSet, instances, records, facts, scoreInputs, recordedObligations = {} }) {
  const needs = [], rawEffects = [], diagnostics = [], triggered = new Set(), coverageInputs = [];
  const prepared = prepareSuppression({ ruleSet, instances, records, facts, scoreInputs });
  const { runtime, suppression } = prepared;
  ({ instances, records, scoreInputs } = prepared);
  needs.push(...prepared.needs);
  for (const key of suppression.triggered ?? []) triggered.add(key);
  const { players, baseScores } = scoreInputs;
  if (!Array.isArray(baseScores) || baseScores.length !== players.length || baseScores.some(value => !Number.isFinite(value)))
    throw new TypeError('Placement score table must contain one finite score per player');
  const { activations, contextFor } = runtime;
  const sourceActivation = effect => activations.find(activation =>
    JSON.stringify(canonical(sourceOf(activation))) === JSON.stringify(canonical(effect.source)));
  const acceptedEffects = new Map();
  function accept(effect, expected = null) {
    validateEffect(effect);
    const activation = sourceActivation(effect);
    if (!activation || expected && JSON.stringify(canonical(effect.source)) !== JSON.stringify(canonical(sourceOf(expected))))
      throw new TypeError('Animal emitted another activation source');
    if (effect.recipient != null && !scoreInputs.players.some(player => player.id === effect.recipient))
      throw new TypeError('Unknown effect recipient');
    let timeOutcome = null;
    if (effect.eventTime?.query) {
      const timeSource = effect.eventTime.sourceInstanceId ?? effect.source.instanceId;
      const owner = activations.find(row => row.instance.instanceId === timeSource);
      if (!owner?.instance.definition.uses.includes(effect.eventTime.query.kind))
        throw new RangeError('Effect time query is not a declared fact dependency');
      if (timeSource !== effect.source.instanceId) {
        const parent = acceptedEffects.get(effect.parentEffectKey);
        const originalTimeSource = parent?.eventTime?.sourceInstanceId ?? parent?.source.instanceId;
        const withoutOwner = value => value && Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'sourceInstanceId'));
        if (!effect.tags.includes('derived') || !parent || originalTimeSource !== timeSource || effect.round !== parent.round
          || JSON.stringify(canonical(withoutOwner(effect.eventTime))) !== JSON.stringify(canonical(withoutOwner(parent.eventTime))))
          throw new TypeError('Derived event time must inherit an accepted parent effect');
      }
      timeOutcome = contextFor(owner).facts.get(effect.eventTime.query.kind, effect.eventTime.query.key ?? {});
    }
    if (!['score', 'note', 'constraint'].includes(effect.kind)) diagnostics.push({ kind: 'unimplementedEffectKind', effectKey: effect.key, effectKind: effect.kind });
    if (effect.kind === 'constraint' && !ruleSet.constraints?.some(definition => definition.rule === effect.rule))
      diagnostics.push({ kind: 'unregisteredConstraint', effectKey: effect.key, rule: effect.rule });
    const applied = windowEffect(effect, activation, timeOutcome);
    needs.push(...applied.needs);
    if (applied.effect) acceptedEffects.set(applied.effect.key, applied.effect);
    return applied.effect;
  }
  const placement = runtime.projectPlacement({ accept });
  const { placements, eliminations, terminal, blasts, blastCandidates, interactions, facts: projectedFacts } = placement;
  needs.push(...placement.needs); diagnostics.push(...placement.diagnostics); rawEffects.push(...placement.effects);
  placement.triggered.forEach(key => triggered.add(key));
  for (const activation of activations) {
    const definition = activation.instance.definition;
    if (isEmpty(activation.window) || terminal.state === 'known' && terminal.value < activation.window.from) {
      rawEffects.push(note(activation, 'inactive', { label: { key: 'outsideWindow' }, refs: terminal.refs ?? [] }));
      continue;
    }
    if (typeof definition.emit !== 'function') continue;
    const preEmitted = prepared.preEmitted.get(JSON.stringify(canonical(sourceOf(activation))));
    if (preEmitted) {
      for (const effect of preEmitted.effects) {
        if (effect.kind === 'constraint' && effect.rule === definition.suppression.rule) continue;
        const applied = accept(effect, activation); if (applied) rawEffects.push(applied);
      }
      continue;
    }
    const ctx = contextFor(activation), resolution = definition.resolve?.(activation, ctx) ?? { state: 'bound', value: null };
    if (resolution.state === 'need') { needs.push(...resolution.needs); continue; }
    if (resolution.state === 'notApplicable') continue;
    if (resolution.state !== 'bound') throw new TypeError('Invalid ability resolution');
    if (typeof definition.coverageRequests === 'function') for (const request of definition.coverageRequests(activation, ctx, resolution.value))
      coverageInputs.push({ request, instance: activation.instance, source: activation.source });
    const emission = definition.emit(activation, ctx, resolution.value);
    if (!emission || !Array.isArray(emission.effects) || !Array.isArray(emission.needs))
      throw new TypeError('Animal emit must return effects and needs arrays');
    needs.push(...emission.needs);
    for (const effect of emission.effects) { const applied = accept(effect, activation); if (applied) rawEffects.push(applied); }
  }
  const processed = [];
  function intercept(effects) {
    const primary = [], derived = [];
    for (const effect of uniqueEffects(effects)) {
      const result = interactions.apply(effect);
      needs.push(...result.needs); result.triggered.forEach(key => triggered.add(key));
      primary.push(result.effect); derived.push(...result.derived);
    }
    for (const effect of uniqueEffects(derived)) {
      const accepted = accept(effect);
      if (!accepted) continue;
      const result = interactions.apply(accepted);
      if (result.derived.length) throw new TypeError('Derived effects cannot reenter reflection');
      needs.push(...result.needs); result.triggered.forEach(key => triggered.add(key)); primary.push(result.effect);
    }
    return uniqueEffects(primary);
  }
  const activeSources = new Set(activations.map(activation => JSON.stringify(canonical(sourceOf(activation)))));
  const suppressionEffects = (suppression.effects ?? []).filter(effect => activeSources.has(JSON.stringify(canonical(effect.source))))
    .map(effect => accept(effect)).filter(Boolean);
  processed.push(...applyConstraintPrecedence([...intercept(rawEffects), ...suppressionEffects], { constraints: ruleSet.constraints ?? [] }));
  const execution = deriveExecutionObligations({ effects: processed.filter(effect => !effect.notApplicable),
    announcements: (suppression.announcements ?? []).filter(effect => activeSources.has(JSON.stringify(canonical(effect.source)))), activations, contextFor,
    constraints: ruleSet.constraints ?? [], executionInputs: scoreInputs.executionInputs, recorded: recordedObligations });
  const animalWork = activations.flatMap(activation => {
    const work = activation.instance.definition.execution?.obligations?.(activation, contextFor(activation)) ?? [];
    const useId = activation.use?.useId ?? activation.source?.legacyRequestId ?? null;
    if (!Array.isArray(work) || work.some(row => row.instanceId !== activation.instance.instanceId || row.useId !== useId))
      throw new TypeError('Animal obligation must belong to its activation');
    return work;
  });
  for (const reward of completedReflectionRewards(execution, interactions.layers)) {
    const { effect, layer, delta } = reward;
    const derived = score(layer.activation, 'constraint-reflection', layer.subjectId, delta, {
      discriminator: { groupKey: reward.groupKey, layerKey: layer.key }, round: effect.round, tags: ['derived'],
      refs: [...(effect.refs ?? []), ...layer.refs], label: { key: 'reward', args: { delta, recipient: effect.recipient } },
      reflectionReward: true, nonScoreReflection: true, reflectedRequestId: effect.source.useId ?? effect.source.legacyRequestId,
      reflectedPlayerId: effect.recipient, originalTargetId: reward.originalRecipient, backlash: delta < 0,
      reflectionLayerIndex: (effect.reflectionLayers ?? []).findIndex(row => row.key === layer.key), parentEffectKey: effect.key,
    });
    processed.push(...intercept([accept(derived)]));
  }
  const adjustmentRecords = { ...records, decisions: records.decisions.map(row => {
    if (row.kind !== 'adjustment') return row;
    const matches = scoreInputs.players.filter(player => String(player.id) === String(row.playerId));
    if (matches.length !== 1) throw new TypeError('Unknown or ambiguous adjustment player');
    return { ...row, playerId: matches[0].id };
  }) };
  const totals = () => placements.filter(row => row.outcome.state === 'known').map(({ playerId, outcome }) => {
    const skillScore = uniqueEffects(processed).filter(effect => effect.recipient === playerId && effect.kind === 'score')
      .reduce((sum, effect) => sum + effect.delta, 0);
    const adjustment = adjustmentFor(adjustmentRecords, playerId), baseScore = scoreInputs.baseScores[outcome.value - 1];
    const adjustments = adjustmentRecords.decisions.filter(row => row.kind === 'adjustment' && row.playerId === playerId)
      .map(row => typeof row.value === 'object' && row.value !== null
        ? row.value.delta ?? row.value.amount ?? row.value.adjustment : row.value);
    const exactTotal = sum([baseScore, ...uniqueEffects(processed).filter(effect => effect.recipient === playerId && effect.kind === 'score')
      .map(effect => effect.exactDelta ?? rational(effect.delta)), ...adjustments]);
    return { playerId, rank: outcome.value, baseScore, skillScore, adjustment: adjustment.amount,
      total: baseScore + skillScore + adjustment.amount, exactTotal };
  });
  const exactShares = new Map(), finalDerivedKeys = new Set();
  let duckBindingProjection = { state: 'known', edges: [] };
  for (const hook of batchHooks(activations.filter(activation => terminal.state !== 'known' || terminal.value >= activation.window.from), 'finalize')) {
    const result = hook.apply(immutable({ activations: hook.activations, totals: totals(), effects: uniqueEffects(processed),
      placements, terminal, facts: projectedFacts, contextFor, interactions }));
    if (!result || !Array.isArray(result.effects) || !Array.isArray(result.needs)) throw new TypeError('Finalize hook must return effects and needs');
    needs.push(...result.needs);
    if (result.duckBindingProjection) duckBindingProjection = result.duckBindingProjection;
    const raw = result.effects.map(effect => accept(effect)).filter(Boolean);
    const finalEffects = result.intercepted === true ? raw : intercept(raw);
    result.triggered?.forEach(key => triggered.add(key));
    for (const effect of finalEffects) if (effect.tags.includes('derived')) finalDerivedKeys.add(effect.key);
    for (const share of result.finalShares ?? []) {
      const original = raw.find(effect => effect.key === share.effectKey && effect.recipient === share.playerId && effect.tags.includes('final'));
      const applied = finalEffects.find(effect => effect.key === share.effectKey);
      if ((!original && result.intercepted !== true) || !Number.isFinite(share.total)) throw new TypeError('Invalid exact final share');
      if (result.intercepted === true || applied?.delta === original.delta && !applied.immune && !applied.turtleAdjusted)
        exactShares.set(share.playerId, { total: share.total, complete: result.intercepted === true });
    }
    processed.push(...finalEffects);
  }
  if (!needs.length) for (const layer of interactions.layers) {
    if (triggered.has(layer.key) || terminal.state === 'known' && terminal.value < layer.window.from) continue;
    processed.push(note(layer.activation, 'interceptor.no-trigger', { refs: layer.refs, label: { key: 'noTrigger' } }));
  }
  const ordered = uniqueEffects(processed), params = ruleSet.settlementParams ?? SETTLEMENT_PARAMS;
  const trace = legacyTrace(ordered, { definitions: ruleSet.animals,
    defaultRound: terminal.state === 'known' ? terminal.value : params.untimedLegacyRound,
    untimedRound: params.untimedLegacyRound });
  const penalties = deriveExecutionPenalties(execution.groups, execution.obligationState,
    ruleSet.constraints ?? [], records.penalties, scoreInputs.scope, records.penaltyReviews);
  const preview = totals().map(row => {
    const playerTrace = trace.filter(entry => entry.playerId === row.playerId), adjustment = adjustmentFor(adjustmentRecords, row.playerId);
    const penaltyScore = penalties.filter(record => record.playerId === row.playerId && record.active === true)
      .reduce((sum, record) => sum + record.delta, 0);
    const postShare = ordered.filter(effect => effect.recipient === row.playerId && finalDerivedKeys.has(effect.key))
      .reduce((sum, effect) => sum + effect.delta, 0);
    const share = exactShares.get(row.playerId);
    const finalScore = (share ? share.total + (share.complete ? 0 : postShare) : number(row.exactTotal)) + penaltyScore;
    if (!Number.isFinite(finalScore)) throw new TypeError('Settlement total must be finite');
    return { playerId: row.playerId, rank: row.rank, baseScore: row.baseScore, skillScore: row.skillScore, skillDelta: row.skillScore,
      adjustment: row.adjustment, penaltyScore, finalScore,
      note: [...playerTrace.map(entry => entry.label), adjustment.note].filter(Boolean).join('；'), trace: playerTrace };
  });
  const unmet = uniqueNeeds(needs), state = unmet.length ? 'blocked' : diagnostics.length ? 'partial' : 'ready';
  const obligations = [...execution.obligations, ...animalWork];
  return immutable({ stages: SCORE_PIPELINE_STAGES, constraints: ruleSet.constraints ?? [], suppression,
    effectiveInstanceStates: instances.map(({ instanceId, state }) => ({ instanceId, state })),
    effectiveActivationInputs: scoreInputs.activationInputs, records,
    effects: ordered, needs: unmet, diagnostics, placements, eliminations, terminal, blasts, blastCandidates,
    obligations, obligationState: reconcileObligations(obligations, recordedObligations), executionGroups: execution.groups, duckBindingProjection, coverageInputs, penalties,
    settlement: { state, results: state === 'ready' ? preview : null, preview, trace } });
}
