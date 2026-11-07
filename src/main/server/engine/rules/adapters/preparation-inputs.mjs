/** Current declaration metadata and first-game symbiosis timing invariants.
 * Animal definitions own stages/charges; grants and facts own eligibility. */
import { godBindingNotRequired } from '#server/ingest/settlement/ingest-game-termination.mjs';
import { KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { readPreparationChecks } from '#server/engine/rules/adapters/preparation-checks.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';

function requiredTimings(room, derivation) {
  const host = room.current?.god?.boundPlayerId;
  if (room.roundNumber !== 1 || !host) return [];
  const inputs = derivation.scoreInputs ?? readRoomScoreInputs(room, derivation);
  const instances = new Map(derivation.instances.map(instance => [instance.instanceId, instance]));
  const active = inputs.activationInputs.map(input => ({ ...input, instance: instances.get(input.instanceId) }))
    .filter(input => input.instance?.state === 'active');
  const gods = active.filter(input => input.origin === 'symbiosis');
  const hasGod = key => gods.some(input => input.animalKey === key);
  const godUse = gods.some(input => {
    const { animalKey, use, instance } = input, start = instance.grantWindow.from;
    // Entry-only restrictions never extend into the delayed first-game grant.
    if (animalKey === 'pangolin') return false;
    if (animalKey === 'viper') return (use?.payload?.hits ?? []).some(hit => hit.gameRound >= start);
    if (animalKey === 'peacock') return (use?.payload?.gameRounds ?? []).some(round => round >= start);
    return true;
  });
  const placements = derivation.placements ?? (room.players ?? []).map(player => ({ playerId: player.id,
    outcome: derivation.facts.get('placement.final', { playerId: player.id }) }));
  const ranks = placements.filter(row => row.outcome.state === 'known')
    .toSorted((left, right) => left.outcome.value - right.outcome.value).map(row => row.playerId);
  const godBear = hasGod('bear'), ordinaryPanda = active.some(input => input.origin !== 'symbiosis'
    && input.subjectId !== host && input.animalKey === 'panda');
  const elephantHost = ranks.indexOf(host) + 1 >= 4 && active.some(input => input.subjectId === host
    && input.animalKey === 'elephant' && (input.origin === 'symbiosis' || godBear));
  const entry = symbiosisEntryAlivePlayerIds(room, derivation.facts), alive = entry && new Set(entry);
  // Resolved blast casualties have a rule-projected death already. Excluding
  // them from a timing question does not promote that death into a physical fact.
  const casualties = new Set((derivation.blasts ?? []).flatMap(blast => blast.alivePlayerIds
    .filter(id => !blast.protectedPlayerIds.includes(id))));
  return ranks.filter((id, index) => id && index > 0 && !casualties.has(id)
    && (hasGod('panda') && (!alive || alive.has(id)) || godUse && index === 1
      || (godBear && ordinaryPanda || elephantHost || hasGod('rooster')) && id === host))
    .map(playerId => ({ playerId, outcome: derivation.facts.get('eliminationRound', { playerId }) }));
}

export function readPreparationInputs(room, derivation) {
  const declarations = [];
  for (const instance of derivation.instances.filter(row => row.state !== 'revoked')) {
    const declaration = instance.definition?.declare;
    if (!declaration) continue;
    const kind = instance.animalKey === 'parrot' ? 'copy' : 'use';
    for (const stage of declaration.stages.filter(stage => ['pre', 'post'].includes(stage))) {
      if (stage === 'post' && instance.state === 'pendingBinding') continue;
      const uses = derivation.records.declarations.filter(use => use.instanceId === instance.instanceId
        && use.kind === kind && !use.withdrawn && use.status !== 'rejected');
      declarations.push({ instanceId: instance.instanceId, ownerId: instance.owner, animalKey: instance.animalKey,
        origin: instance.origin, stage, kind, charges: declaration.charges,
        enforced: room.settings?.[stage === 'pre' ? 'pregameConfirmationVersion' : 'postgameConfirmationVersion'] === 1,
        uses: uses.map(({ useId, status }) => ({ useId, status })) });
    }
  }
  return immutable({ declarations, checks: readPreparationChecks(room, derivation), bindingNotRequired: godBindingNotRequired(room)
      || (derivation.blasts?.length ?? 0) > 0 && room.roundNumber === 1
        && derivation.terminal?.state === 'known' && derivation.terminal.value < KERNEL_PARAMS.symbiosisFirstRound,
    requiredTimings: requiredTimings(room, derivation) });
}
