/** Current declaration metadata and first-game symbiosis timing invariants.
 * Animal definitions own stages/charges; grants and facts own eligibility. */
import { KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { readPreparationChecks } from '#server/engine/rules/adapters/preparation-checks.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { selectionHolders, resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { declarationAvailable } from '#server/engine/rules/kernel/declarations.mjs';

function requiredTimings(room, derivation) {
  const host = room.current?.god?.boundPlayerId;
  if (room.roundNumber !== 1 || !host) return [];
  const inputs = derivation.scoreInputs ?? readRoomScoreInputs(room, derivation);
  const instances = new Map(derivation.instances.map(instance => [instance.instanceId, instance]));
  const active = inputs.activationInputs.map(input => ({ ...input, instance: instances.get(input.instanceId) }))
    .filter(input => input.instance?.state === 'active');
  const gods = active.filter(input => input.origin === 'symbiosis');
  const godUse = gods.some(input => input.instance.definition?.records?.preparation?.(room, input.use,
    { input, start: input.instance.grantWindow.from }) ?? true);
  const placements = derivation.placements ?? (room.players ?? []).map(player => ({ playerId: player.id,
    outcome: derivation.facts.get('placement.final', { playerId: player.id }) }));
  const ranks = placements.filter(row => row.outcome.state === 'known')
    .toSorted((left, right) => left.outcome.value - right.outcome.value).map(row => row.playerId);
  const hasGodImmunity = gods.some(input => input.instance.definition?.intercept?.slot === 'immunity');
  const entry = symbiosisEntryAlivePlayerIds(room, derivation.facts), alive = entry && new Set(entry);
  const requested = new Set(godUse ? [ranks[1]] : []);
  for (const input of active) for (const playerId of input.instance.definition?.records?.requiredTimings?.(room, input.use,
    { input, host, ranks, alive, hasGodImmunity }) ?? []) requested.add(playerId);
  // Resolved blast casualties have a rule-projected death already. Excluding
  // them from a timing question does not promote that death into a physical fact.
  const casualties = new Set((derivation.blasts ?? []).flatMap(blast => blast.alivePlayerIds
    .filter(id => !blast.protectedPlayerIds.includes(id))));
  return ranks.filter((id, index) => id && index > 0 && !casualties.has(id) && requested.has(id))
    .map(playerId => ({ playerId, outcome: derivation.facts.get('eliminationRound', { playerId }) }));
}

export function readPreparationInputs(room, derivation, options = {}) {
  const declarations = [];
  const selectionWork = selectionHolders(room, options).map(holder => ({ ownerId: holder.ownerId,
    actorType: holder.actorType,
    confirmed: resolveSelectedAbility(room, { actorType: holder.actorType, ownerId: holder.ownerId,
      playerId: holder.playerId, animalKey: holder.selectedAnimalKey }, options) != null }));
  for (const instance of derivation.instances.filter(row => row.state !== 'revoked')) {
    const declaration = instance.definition?.declare;
    if (!declaration || !declarationAvailable(instance.definition,
      { origin: instance.origin, fromRound: instance.grantWindow.from })) continue;
    const kind = isGrantProvider(instance.animalKey, { animals: [instance.definition] }) ? 'copy' : 'use';
    for (const stage of declaration.stages.filter(stage => ['pre', 'post'].includes(stage))) {
      if (stage === 'post' && instance.state === 'pendingBinding') continue;
      const uses = derivation.records.declarations.filter(use => use.instanceId === instance.instanceId
        && use.kind === kind && !use.withdrawn && use.status !== 'rejected');
      declarations.push({ instanceId: instance.instanceId, ownerId: instance.owner, animalKey: instance.animalKey,
        origin: instance.origin, stage, kind, charges: declaration.charges,
        enforced: true,
        uses: uses.map(({ useId, status }) => ({ useId, status })) });
    }
  }
  return immutable({ declarations, selections: selectionWork, checks: readPreparationChecks(room, derivation), bindingNotRequired: room.roundNumber === 1
      && derivation.terminal?.state === 'known' && derivation.terminal.value < KERNEL_PARAMS.symbiosisFirstRound,
    requiredTimings: requiredTimings(room, derivation) });
}
