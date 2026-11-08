/** Converts pure animal coverage facets to authenticated command candidates. */
import { ANIMAL_IMPLEMENTATIONS } from '#server/engine/rules/animals/implementations.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { whole, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { coverageActive, coverageScope, coverageFingerprint, coverageHash } from '#server/engine/rules/adapters/coverage-records.mjs';

function endpoint(room, facts, request) {
  const ids = (room.players ?? []).map(row => row.id);
  const ranks = ids.map(playerId => ({ playerId, outcome: facts.get('placement.final', { playerId }) }));
  const complete = ids.length === 8 && ranks.every(row => row.outcome.state === 'known')
    && new Set(ranks.map(row => row.outcome.value)).size === ids.length;
  const winnerId = ranks.find(row => row.outcome.state === 'known' && row.outcome.value === 1)?.playerId;
  const finish = facts.get('game.terminal', { kind: 'rules' });
  const deaths = ids.map(playerId => ({ playerId, fact: facts.get('eliminationRound', { playerId }) }));
  const target = deaths.find(row => row.playerId === request.subjectId)?.fact;
  const actual = value => Number.isSafeInteger(value) && value >= 1 && value <= whole().until;
  if (finish.state === 'conflict' || target?.state === 'conflict') return false;
  const eliminatedWinner = finish.state === 'known' && finish.eliminatedWinnerId === winnerId;
  if (complete && !eliminatedWinner && deaths.find(row => row.playerId === winnerId)?.fact.state !== 'unknown') return false;
  if (complete && finish.state === 'known' && deaths.some(({ playerId, fact }) => fact.state === 'conflict'
    || fact.state === 'known' && (playerId === winnerId && !eliminatedWinner || fact.value > finish.value))) return false;
  const boundary = request.endpoint;
  if (boundary && boundary.factKind === request.factKind && actual(boundary.gameRound)
    && boundary.gameRound === request.window.until) {
    const observed = facts.observe(boundary.factKind, request.window, boundary.key);
    if (observed.state === 'known' && observed.items.some(item => item.state === 'known'
      && item.value?.gameRound === boundary.gameRound)) return true;
  }
  return target?.state === 'known' && actual(target.value) && target.value <= request.window.until
    || complete && finish.state === 'known' && actual(finish.value) && finish.value <= request.window.until;
}

export function projectCombatCoverageCandidates(room, derivation) {
  if (!coverageActive(room)) return immutable([]);
  return immutable((derivation.coverageInputs ?? []).flatMap(({ request, instance, source }) => {
    const definition = instance.definition;
    if (typeof request.slot !== 'string' || !request.slot || !definition.uses.includes(request.factKind)
        || typeof request.noTrigger !== 'boolean' || isEmpty(request.window)) return [];
    const requestId = source.useId ?? source.legacyRequestId ?? instance.instanceId;
    const dependencies = { requestId, grantUseId: instance.sourceUseId, instanceId: instance.instanceId,
      factKinds: definition.uses, params: definition.params };
    const canConfirm = request.ready === true && endpoint(room, derivation.facts, request);
    const candidate = { requestId, slot: request.slot, metric: request.metric, animalKey: instance.animalKey,
      ownerId: instance.owner, actorType: source.actorType, subjectId: request.subjectId,
      fromRound: request.window.from, throughRound: request.window.until, noTrigger: request.noTrigger,
      canConfirm, reason: canConfirm ? null : 'coverage_requires_complete_current_finite_facts',
      scope: coverageScope(room), fingerprint: coverageFingerprint(room, dependencies), dependencies };
    return [{ ...candidate, digest: coverageHash(candidate) }];
  }));
}

export function combatCoverageCandidates(room, { definitions = [] } = {}) {
  if (!coverageActive(room)) return [];
  const registered = new Map([...ANIMAL_IMPLEMENTATIONS, ...definitions].map(definition => [definition.key, definition]));
  const instances = deriveGrants(room).map(instance => ({ ...instance,
    definition: registered.get(instance.animalKey) }));
  const records = roomRecords(room), scoreInputs = readRoomScoreInputs(room, { instances, records });
  if (!scoreInputs.activationInputs.some(input => instances.some(instance => instance.instanceId === input.instanceId
    && instance.state === 'active' && typeof instance.definition?.coverageRequests === 'function'))) return [];
  const runtime = prepareAnimalRuntime({ instances, records, scoreInputs, facts: createRoomFacts(room) });
  const { facts, terminal } = runtime.projectPlacement();
  const output = [];
  for (const activation of runtime.activations) {
    const { instance, source: input } = activation, definition = instance.definition;
    if (typeof definition.coverageRequests !== 'function'
      || terminal.state === 'known' && terminal.value < activation.window.from) continue;
    const ctx = runtime.contextFor(activation);
    const resolved = definition.resolve?.(activation, ctx) ?? { state: 'bound', value: null };
    if (resolved.state !== 'bound') continue;
    for (const request of definition.coverageRequests(activation, ctx, resolved.value)) {
      if (typeof request.slot !== 'string' || !request.slot || !definition.uses.includes(request.factKind)
        || typeof request.noTrigger !== 'boolean' || isEmpty(request.window)) continue;
      const requestId = input.useId ?? input.legacyRequestId;
      if (!requestId) continue;
      const dependencies = { requestId, grantUseId: instance.sourceUseId, instanceId: instance.instanceId,
        factKinds: definition.uses, params: definition.params };
      const fingerprint = coverageFingerprint(room, dependencies), scope = coverageScope(room);
      const canConfirm = request.ready === true && endpoint(room, facts, request);
      const candidate = { requestId, slot: request.slot, metric: request.metric, animalKey: instance.animalKey,
        ownerId: instance.owner, actorType: input.actorType, subjectId: request.subjectId,
        fromRound: request.window.from, throughRound: request.window.until,
        noTrigger: request.noTrigger, canConfirm, reason: canConfirm ? null : 'coverage_requires_complete_current_finite_facts',
        scope, fingerprint, dependencies };
      output.push({ ...candidate, digest: coverageHash(candidate) });
    }
  }
  return immutable(output);
}
