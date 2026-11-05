/** Declaration metadata and transitional command invariants for shadow gates.
 * Animal definitions provide stages/charges. Only unauthored legacy metadata
 * and first-game timing qualification remain adapter bridges until stage 5. */
import { skillStagesFor, skillUseLimit, requiredEliminationTimingIds, PASSIVE_ROLE_IDS } from '#server/engine/skills.mjs';
import { godBindingNotRequired } from '#server/ingest/settlement/ingest-game-termination.mjs';
import { legacyIdFor, KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { readPreparationChecks } from '#server/engine/rules/adapters/preparation-checks.mjs';

export function readPreparationInputs(room, derivation) {
  const declarations = [];
  for (const instance of derivation.instances.filter(row => row.state !== 'revoked')) {
    const definition = instance.definition, roleId = legacyIdFor(instance.animalKey);
    const kind = instance.animalKey === 'parrot' ? 'copy' : 'use';
    const source = { playerId: instance.subject, roleId, kind, payload: {},
      ...(instance.origin === 'symbiosis' ? { actorType: 'god', ownerId: instance.owner } : {}) };
    const fallback = !definition?.archetype && !PASSIVE_ROLE_IDS.includes(roleId);
    if (!definition?.declare && !fallback) continue;
    const stages = definition?.declare?.stages ?? skillStagesFor(room, source);
    const charges = definition?.declare?.charges ?? skillUseLimit(room, source);
    for (const stage of stages.filter(stage => ['pre', 'post'].includes(stage))) {
      if (stage === 'post' && instance.state === 'pendingBinding') continue;
      const uses = derivation.records.declarations.filter(use => use.instanceId === instance.instanceId
        && use.kind === kind && !use.withdrawn && use.status !== 'rejected');
      declarations.push({ instanceId: instance.instanceId, ownerId: instance.owner, animalKey: instance.animalKey,
        origin: instance.origin, stage, kind, charges,
        enforced: room.settings?.[stage === 'pre' ? 'pregameConfirmationVersion' : 'postgameConfirmationVersion'] === 1,
        uses: uses.map(({ useId, status }) => ({ useId, status })) });
    }
  }
  return immutable({ declarations, checks: readPreparationChecks(room, derivation), bindingNotRequired: godBindingNotRequired(room)
      || !!room.current?.pufferfishPlayerId && room.roundNumber === 1
        && derivation.terminal?.state === 'known' && derivation.terminal.value < KERNEL_PARAMS.symbiosisFirstRound,
    requiredTimings: requiredEliminationTimingIds(room).map(playerId => ({ playerId,
      outcome: derivation.facts.get('eliminationRound', { playerId }) })) });
}
