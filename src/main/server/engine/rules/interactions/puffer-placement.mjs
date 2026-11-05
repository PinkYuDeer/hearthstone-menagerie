/** Pure blast-chain reduction. Source qualification belongs to puffer.input. */
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { contains } from '#server/engine/rules/kernel/windows.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { GRANT_PRIORITY } from '#server/engine/rules/ruleset.mjs';

const known = (value, refs = [], extra = {}) => ({ state: 'known', value, source: 'puffer_projection', refs, ...extra });
const unknown = reason => ({ state: 'unknown', value: null, source: 'puffer_projection', reason });
const conflict = reason => ({ state: 'conflict', value: null, source: 'puffer_projection', reason });
const sourceOrder = (a, b) => GRANT_PRIORITY[a.activation.instance.origin] - GRANT_PRIORITY[b.activation.instance.origin]
  || a.activation.instance.instanceId.localeCompare(b.activation.instance.instanceId);
const ordered = (ids, rankings) => rankings == null ? null : ids.every(id => rankings.includes(id))
  ? rankings.filter(id => ids.includes(id)) : null;
const placementsOf = (ids, rankings, refs) => ids.map(playerId => ({ playerId, outcome: rankings.includes(playerId)
  ? known(rankings.indexOf(playerId) + 1, refs) : unknown('puffer_survivor_placement_missing') }));
const request = (activation, outcome, slot) => need(activation, outcome,
  { kind: 'puffer.input', key: { playerId: activation.instance.subject }, slot });

const earlierDeath = (timings, playerId, round) => timings.get(playerId)?.state === 'known'
  && timings.get(playerId).value < round;
const impossible = (row, timings, remaining, last) => !remaining.includes(row.event.victimId)
  || [row.event.killerId, row.event.victimId].some(id => earlierDeath(timings, id, row.event.gameRound))
  || last && !remaining.includes(row.event.killerId);

function boundaryOf(row, timings, remaining, last, excludedEvents) {
  const boundary = row.boundary;
  if (boundary.state !== 'known') return boundary;
  const value = boundary.value, population = value.population;
  if (!population) return boundary;
  const round = row.event.gameRound;
  const physical = row.input.physicalEvents.filter(event => !excludedEvents.has(event.id)
    && event.victimId !== row.event.victimId && event.gameRound <= round
    && !impossible({ event }, timings, remaining, last));
  if (population.kind !== 'atomic' && physical.some(event => event.gameRound === round))
    return unknown('puffer_same_round_population_unproven');
  const unresolved = physical.map(event => event.qualification).find(outcome => outcome?.state === 'conflict')
    ?? physical.map(event => event.qualification).find(outcome => outcome && outcome.state !== 'known');
  if (unresolved) return unresolved;
  if (population.kind === 'physical' && population.requireTimings && remaining.some(id => id !== row.event.victimId
    && timings.get(id)?.state !== 'known')) return unknown('puffer_physical_population_unproven');
  const priorOut = population.priorRankedOut;
  const alivePlayerIds = population.kind === 'physical' ? remaining.filter(id => id !== row.event.victimId
    && !priorOut.includes(id) && !(timings.get(id)?.state === 'known' && timings.get(id).value <= round)) : value.alivePlayerIds;
  if (alivePlayerIds.some(id => priorOut.includes(id) || earlierDeath(timings, id, round)))
    return conflict('puffer_population_prior_death_conflict');
  return known({ alivePlayerIds, rankings: value.rankings });
}

function deathGroup(rows, timings, remaining, last, excludedEvents) {
  const members = rows.toSorted(sourceOrder), row = members[0];
  const refs = members.flatMap(item => item.refs), activations = [...new Set(members.flatMap(item => item.activations))];
  const qualification = members.map(item => item.qualification).find(outcome => outcome.state === 'conflict')
    ?? members.map(item => item.qualification).find(outcome => outcome.state !== 'known');
  let outcome = qualification;
  if (!outcome && new Set(members.map(item => item.event.killerId)).size > 1)
    outcome = conflict('puffer_death_attribution_conflict');
  const boundaries = outcome ? [] : members.map(item => boundaryOf(item, timings, remaining, last, excludedEvents));
  outcome ??= boundaries.find(item => item.state === 'conflict') ?? boundaries.find(item => item.state !== 'known');
  if (!outcome && new Set(boundaries.map(item => JSON.stringify({ alive: [...item.value.alivePlayerIds].sort(), order: item.value.rankings }))).size > 1)
    outcome = conflict('puffer_independent_boundaries_disagree');
  outcome ??= boundaries[0];
  return { ...row, members, refs, activations, outcome,
    event: outcome.state === 'known' ? { ...row.event, ...outcome.value } : row.event };
}

function protections(row, alive, interactions) {
  const layers = [], protectedPlayerIds = [], refs = [...row.refs], triggered = [];
  for (const playerId of [row.event.victimId, ...alive]) {
    const immune = interactions.targetProtection(playerId, row.event.gameRound);
    refs.push(...(immune.refs ?? []));
    if (immune.state !== 'known') return { outcome: immune };
    if (immune.value) {
      if (playerId !== row.event.victimId) {
        protectedPlayerIds.push(playerId);
        triggered.push(...(interactions.layers ?? []).filter(layer => layer.slot === 'immunity'
          && layer.targetId === playerId && contains(layer.window, row.event.gameRound)).map(layer => layer.key));
      }
      continue;
    }
    const reflection = interactions.reflectionLayers(playerId, row.event.gameRound);
    refs.push(...(reflection.refs ?? []));
    if (reflection.state !== 'known') return { outcome: reflection };
    layers.push(...reflection.value.map(layer => ({ ...layer, targetId: playerId })));
    triggered.push(...reflection.value.map(layer => layer.key).filter(key => key != null));
    if (playerId !== row.event.victimId && reflection.value.length % 2) protectedPlayerIds.push(playerId);
  }
  return { outcome: known(null), protectedPlayerIds, layers, refs, triggered,
    reversed: layers.filter(layer => layer.targetId === row.event.victimId).length % 2 === 1 };
}

function reflectionRewards(row, blast) {
  return blast.layers.flatMap(layer => layer.selfReflection ? [] : [score(layer.activation, 'puffer.reflection',
    layer.subjectId, layer.nonScoreReward, { tags: ['derived'], round: row.event.gameRound,
      discriminator: { eventId: row.event.id, targetId: layer.targetId },
      refs: [...row.refs, ...(layer.refs ?? [])], label: { key: 'reward', args: { delta: layer.nonScoreReward } },
      reflectionReward: true, nonScoreReflection: true, reflectedPlayerId: layer.targetId,
      reflectedRequestId: row.activation.use?.useId ?? row.activation.source?.useId ?? row.activation.instance.instanceId,
      combatEventId: row.event.id, reflectionLayerIndex: blast.layers.filter(item => item.targetId === layer.targetId).indexOf(layer),
      backlash: layer.nonScoreReward < 0 })]);
}

function fillSurvivorRanks(remaining, rankings) {
  if (remaining.length === 1) return [...remaining];
  const present = ordered(remaining, rankings);
  if (present) return present;
  const slots = Array.from({ length: remaining.length }, (_value, index) => remaining.includes(rankings[index]) ? rankings[index] : null);
  const missing = remaining.filter(id => !slots.includes(id));
  if (missing.length === 1) slots[slots.indexOf(null)] = missing[0];
  return slots;
}

function physicalTimings(input, ruleDeaths, excludedEvents) {
  const result = new Map(input.eliminations.map(row => [row.playerId, row.outcome]));
  const candidates = input.physicalEvents;
  const supported = new Map(), first = new Map();
  for (const [playerId, outcome] of result) if (outcome.source === 'physical_combat') {
    supported.set(playerId, outcome);
    result.set(playerId, unknown('physical_death_source_excluded'));
  }
  for (const [playerId, outcome] of ruleDeaths) result.set(playerId, outcome);
  for (const event of candidates.toSorted((a, b) => a.gameRound - b.gameRound)) {
    const saved = supported.get(event.victimId);
    if (!saved || excludedEvents.has(event.id)) continue;
    if ([event.killerId, event.victimId].some(id => earlierDeath(result, id, event.gameRound))) continue;
    const current = result.get(event.victimId), previous = first.get(event.victimId);
    if (ruleDeaths.has(event.victimId) && current.value <= event.gameRound || previous < event.gameRound) continue;
    const qualification = event.qualification;
    if (previous === event.gameRound && current.state !== 'known'
      && (current.state === 'conflict' || qualification.state !== 'conflict')) continue;
    const outcome = qualification.state === 'known' ? known(event.gameRound, qualification.refs ?? [], { source: 'physical_combat' }) : qualification;
    result.set(event.victimId, outcome); first.set(event.victimId, event.gameRound);
  }
  return result;
}

/** Batch slot: all puffer abilities share one physical explosion chain. */
export function applyPufferPlacement({ activations, placements, contextFor, interactions }) {
  const ids = placements.map(row => row.playerId), needs = [], effects = [], inputs = [], candidates = [], activationRefs = new Map();
  const blastCandidates = [];
  for (const activation of activations) {
    const fact = contextFor(activation).facts.get('puffer.input', { playerId: activation.instance.subject });
    if (fact.state !== 'known') { needs.push(request(activation, fact, 'input')); continue; }
    inputs.push(fact.value);
    const events = fact.value.events;
    activationRefs.set(activation, { refs: fact.refs ?? [], outside: events.length > 0 });
    for (const event of events) if (!Number.isSafeInteger(event.gameRound) || contains(activation.window, event.gameRound)) {
      activationRefs.get(activation).outside = false;
      candidates.push({ activation, event: { id: event.id, killerId: event.killerId, victimId: event.victimId, gameRound: event.gameRound },
        input: fact.value, boundary: event.boundary, qualification: event.qualification,
        refs: event.refs ?? [], activations: [activation] });
    }
  }
  const unavailable = outcome => immutable({ placements: ids.map(playerId => ({ playerId, outcome })),
    eliminations: inputs[0]?.eliminations ?? [], terminal: outcome, effects: [], needs, blasts: [], blastCandidates });
  if (needs.length) return unavailable(unknown('puffer_input_unresolved'));
  // Merge the same source across abilities, retaining every distinct death candidate.
  const grouped = new Map();
  for (const row of candidates.toSorted(sourceOrder)) {
    const key = JSON.stringify([row.event.victimId, row.event.id]);
    const previous = grouped.get(key);
    if (previous) {
      if (JSON.stringify([previous.event, previous.boundary, previous.qualification]) !== JSON.stringify([row.event, row.boundary, row.qualification])) {
        needs.push(request(row.activation, conflict('puffer_same_death_boundaries_disagree'), 'death'));
      } else { previous.refs.push(...row.refs); previous.activations.push(row.activation); }
    } else grouped.set(key, { ...row, refs: [...row.refs], activations: [row.activation] });
  }
  if (needs.length) return unavailable(conflict('puffer_death_unresolved'));
  const pending = [...grouped.values()];
  const invalid = pending.find(row => !Number.isSafeInteger(row.event.gameRound));
  if (invalid) {
    needs.push(request(invalid.activation, { ...invalid.qualification, refs: invalid.refs }, 'death'));
    return unavailable(invalid.qualification);
  }
  if (!pending.length) {
    const base = inputs[0];
    for (const [activation, data] of activationRefs) effects.push(note(activation, 'puffer.trigger',
      { label: { key: data.outside ? 'outsideWindow' : 'notTriggered' }, refs: data.refs }));
    const physical = base ? physicalTimings(base, new Map(), new Set()) : new Map();
    return immutable({ placements: base ? placementsOf(ids, base.initialRankings, []) : placements,
      eliminations: base ? ids.map(playerId => ({ playerId, outcome: physical.get(playerId) ?? unknown('physical_death_missing') })) : [],
      terminal: physical.get(base?.initialRankings[1]) ?? unknown('physical_terminal_missing'), effects, needs, blasts: [] });
  }
  const physicalInput = inputs[0], excludedEvents = new Set(), ruleDeaths = new Map();
  let eliminations = physicalTimings(physicalInput, ruleDeaths, excludedEvents);
  let remaining = [...ids], suffix = [], last = null;
  const blasts = [], triggered = [], triggeredActivations = new Set();
  while (pending.length) {
    const round = Math.min(...pending.map(row => row.event.gameRound));
    // Causal eligibility precedes attribution, boundary needs and same-round order.
    const rejected = pending.filter(row => row.event.gameRound === round && impossible(row, eliminations, remaining, last));
    if (rejected.length) {
      for (const row of rejected) { excludedEvents.add(row.event.id); pending.splice(pending.indexOf(row), 1); }
      eliminations = physicalTimings(physicalInput, ruleDeaths, excludedEvents);
      continue;
    }
    const subjects = new Map();
    for (const row of pending.filter(item => item.event.gameRound === round)) {
      if (!subjects.has(row.event.victimId)) subjects.set(row.event.victimId, []);
      subjects.get(row.event.victimId).push(row);
    }
    const batch = [...subjects.values()].map(rows => deathGroup(rows, eliminations, remaining, last, excludedEvents));
    const first = batch.length === 1 ? batch : batch.filter(row => row.outcome.state === 'known'
      && batch.every(other => other === row || row.event.alivePlayerIds.includes(other.event.victimId)
        && (other.outcome.state !== 'known' || !other.event.alivePlayerIds.includes(row.event.victimId))));
    if (first.length !== 1) {
      const unresolved = batch.filter(row => row.outcome.state !== 'known');
      const outcome = unresolved.find(row => row.outcome.state === 'conflict')?.outcome
        ?? unresolved[0]?.outcome ?? conflict('puffer_same_round_order_unproven');
      for (const row of unresolved.length ? unresolved : batch) needs.push(request(row.activation,
        { ...(unresolved.length ? row.outcome : outcome), refs: row.refs }, 'order'));
      return unavailable(outcome);
    }
    const row = first[0];
    if (row.outcome.state !== 'known') {
      needs.push(request(row.activation, { ...row.outcome, refs: row.refs }, 'boundary'));
      return unavailable(row.outcome);
    }
    for (const member of row.members) pending.splice(pending.indexOf(member), 1);
    const alive = remaining.filter(id => row.event.alivePlayerIds.includes(id));
    const protectedState = protections(row, alive, interactions);
    if (protectedState.outcome.state !== 'known') {
      needs.push(request(row.activation, protectedState.outcome, 'interactions'));
      return unavailable(protectedState.outcome);
    }
    const protectedIds = protectedState.protectedPlayerIds;
    const casualties = alive.filter(id => !protectedIds.includes(id));
    const prior = remaining.filter(id => id !== row.event.victimId && !alive.includes(id));
    const order = row.event.rankings;
    const casualtyOrder = ordered(casualties, order) ?? (casualties.length <= 1 ? [...casualties] : null);
    const priorOrder = ordered(prior, order) ?? ordered(prior, row.input.finalRankings);
    // A qualified causal death and its protections exist before board order.
    // Expose that work without inventing placements, rewards or an endpoint.
    const awaitingRankings = !last && !order || !casualtyOrder || !priorOrder;
    const candidate = { event: row.event, alivePlayerIds: alive, protectedPlayerIds: protectedIds,
      reversed: protectedState.reversed, awaitingRankings: true };
    blastCandidates.push(candidate);
    if (awaitingRankings) {
      needs.push(request(row.activation, unknown('puffer_pre_explosion_order_missing'), `board.${row.event.id}`));
      return unavailable(unknown('puffer_pre_explosion_order_missing'));
    }
    const dead = protectedState.reversed ? casualtyOrder.toReversed() : casualtyOrder;
    const segment = [...dead, row.event.victimId, ...priorOrder];
    const nextSuffix = [...segment, ...suffix];
    if (!last && row.input.initialRankings.some((id, index) => id != null && prior.includes(id)
      && protectedIds.length + nextSuffix.indexOf(id) !== index)) {
      candidate.rankingsConflict = true;
      needs.push(request(row.activation, conflict('puffer_prior_placement_conflict'), `prior.${row.event.id}`));
      return unavailable(conflict('puffer_prior_placement_conflict'));
    }
    candidate.awaitingRankings = false;
    for (const id of [...casualties, row.event.victimId]) {
      eliminations.set(id, known(row.event.gameRound, protectedState.refs));
      ruleDeaths.set(id, known(row.event.gameRound, protectedState.refs));
    }
    const blast = { event: row.event, alivePlayerIds: alive, protectedPlayerIds: protectedIds,
      reversed: protectedState.reversed, layers: protectedState.layers, refs: protectedState.refs };
    triggered.push(...protectedState.triggered);
    effects.push(...reflectionRewards(row, blast));
    for (const activation of row.activations) {
      triggeredActivations.add(activation);
      effects.push(note(activation, 'puffer.trigger', { round: row.event.gameRound,
        label: { key: 'triggered', args: { gameRound: row.event.gameRound } }, refs: row.refs, combatEventId: row.event.id }));
    }
    const publicLayers = blast.layers.map(({ source, instanceId, useId, origin, subjectId, targetId,
      selfReflection, nonScoreReward, rewardSign, refs }) => ({ source, instanceId, useId, origin, subjectId, targetId,
      selfReflection, nonScoreReward, rewardSign, refs }));
    blasts.push({ ...blast, layers: publicLayers,
      sourceLayers: publicLayers.filter(layer => layer.targetId === row.event.victimId),
      protectionLayers: publicLayers.filter(layer => layer.targetId !== row.event.victimId) });
    remaining = protectedIds; suffix = nextSuffix; last = row;
    eliminations = physicalTimings(physicalInput, ruleDeaths, excludedEvents);
  }
  for (const [activation, data] of activationRefs) if (!triggeredActivations.has(activation))
    effects.push(note(activation, 'puffer.trigger', { label: { key: data.outside ? 'outsideWindow' : 'notTriggered' }, refs: data.refs }));
  if (!last) return immutable({ placements: placementsOf(ids, physicalInput.initialRankings, []),
    eliminations: ids.map(playerId => ({ playerId, outcome: eliminations.get(playerId) ?? unknown('physical_death_missing') })),
    terminal: eliminations.get(physicalInput.initialRankings[1]) ?? unknown('physical_terminal_missing'), effects, needs, blasts });
  const survivorRanks = fillSurvivorRanks(remaining, last.input.finalRankings), rankings = [...survivorRanks, ...suffix];
  let endpoint;
  if (remaining.length <= 1) endpoint = known(last.event.gameRound, blasts.at(-1).refs,
    remaining.length ? {} : { eliminatedWinnerId: rankings[0] });
  else {
    const second = rankings[1], physical = eliminations.get(second) ?? unknown('puffer_survivor_terminal_missing');
    endpoint = physical.state === 'known' && physical.value > last.event.gameRound ? physical
      : physical.state === 'conflict' ? physical : unknown('puffer_survivor_terminal_missing');
    if (second != null && endpoint.state !== 'known') needs.push(need(last.activation, endpoint,
      { kind: 'eliminationRound', key: { playerId: second }, slot: 'survivorTerminal' }));
  }
  const refs = blasts.flatMap(blast => blast.refs);
  return immutable({ placements: placementsOf(ids, rankings, refs),
    eliminations: ids.map(playerId => ({ playerId, outcome: eliminations.get(playerId) ?? unknown('physical_death_missing') })),
    terminal: endpoint, effects, needs, blasts, triggered: [...new Set(triggered)] });
}
