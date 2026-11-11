/** Grants are projections of choices and accepted copies, never synthetic uses.
 * Source: architecture §5.1 / D2, 1013/v2, confirmed 2026-11-03. */
import { animalKeyOf, GRANT_PRIORITY, KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { from, whole } from '#server/engine/rules/kernel/windows.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';

export const instanceIdFor = (origin, ownerId, animalKey) => `${origin}:${ownerId}:${animalKey}`;
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
const sameOwner = (left, right) => right.actorType === 'god'
  ? left.actorType === 'god' && left.ownerId === right.ownerId
  : left.actorType !== 'god' && left.playerId === right.playerId;
const excluded = (left, right) => left === right || right?.id != null && left.id === right.id;
const grantProvider = (use, options) => { try { return isGrantProvider(use.animalKey, options); } catch { return false; } };
const copyAllowed = (key, options) => {
  if (animalDefinitionFor(key, options)?.interactions.copy === 'forbidden') throw new RangeError('Ability cannot be copied');
  return key;
};

export function approvedCopy(room, owner, excludedUse = null, options = {}) {
  return (room.current?.skills ?? []).find(use => !excluded(use, excludedUse)
    && sameOwner(use, owner) && grantProvider(use, options)
    && kindOf(use) === 'copy' && use.status === 'approved');
}

/** Resolve the declared ability, retaining a withdrawn use's historical animal. */
export function animalForUse(room, use, options = {}) {
  const selected = animalKeyOf(use.animalKey ?? room.current?.picks?.[use.playerId]);
  if (!isGrantProvider(selected, options) || kindOf(use) === 'copy') return selected;
  if (use.status === 'rejected' && use.payload?.copiedAnimalKey != null) {
    const historical = animalKeyOf(use.payload.copiedAnimalKey);
    return copyAllowed(historical, options);
  }
  const copy = approvedCopy(room, use, use, options);
  if (!copy) throw new RangeError('Copied ability has no approved grant');
  const copied = animalKeyOf(copy.payload?.copiedAnimalKey ?? room.current?.picks?.[copy.payload?.targetId]);
  copyAllowed(copied, options);
  if (use.payload?.copiedAnimalKey != null && animalKeyOf(use.payload.copiedAnimalKey) !== copied)
    throw new RangeError('Copied ability differs from its approved grant');
  return copied;
}

export function symbiosisWindow(room, params = KERNEL_PARAMS) {
  const raw = room.current?.god?.effectStartRound ?? (room.roundNumber === 1 ? params.symbiosisFirstRound : 1);
  const start = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return from(start);
}

export function deriveGrants(room, { params = KERNEL_PARAMS, animals } = {}) {
  const instances = new Map();
  function add(animalKey, owner, subject, origin, state, grantWindow, sourceUseId, selectedAnimalKey) {
    const instanceId = instanceIdFor(origin, owner, animalKey), existing = instances.get(instanceId);
    if (existing?.state === 'active' || existing?.state === 'pendingBinding' && state === 'revoked') return;
    instances.set(instanceId, { instanceId, animalKey, selectedAnimalKey, owner, subject, origin,
      priority: GRANT_PRIORITY[origin], grantWindow, state, sourceUseId });
  }
  const choices = (room.players ?? []).filter(player => room.current?.picks?.[player.id] != null)
    .map(player => ({ owner: player.id, subject: player.id,
      animalKey: animalKeyOf(room.current.picks[player.id]), origin: 'native', window: whole() }));
  const god = room.current?.god;
  if (room.god?.id != null && god?.borrowedAnimalKey != null) choices.push({ owner: room.god.id,
    subject: god.boundPlayerId ?? null, animalKey: animalKeyOf(god.borrowedAnimalKey),
    origin: 'symbiosis', window: symbiosisWindow(room, params) });
  for (const choice of choices) {
    const state = choice.subject == null ? 'pendingBinding' : 'active';
    add(choice.animalKey, choice.owner, choice.subject, choice.origin, state, choice.window, null, choice.animalKey);
    const definition = animalDefinitionFor(choice.animalKey, { animals });
    if (!definition?.grants) continue;
    const owner = choice.origin === 'symbiosis'
      ? { actorType: 'god', ownerId: choice.owner, playerId: choice.subject } : { playerId: choice.owner };
    const accepted = approvedCopy(room, owner, null, { animals });
    const copies = [];
    for (const use of room.current?.skills ?? []) {
      if (!sameOwner(use, owner) || kindOf(use) !== 'copy' || !grantProvider(use, { animals })) continue;
      if (!['approved', 'rejected'].includes(use.status)) continue;
      const copied = copyAllowed(animalKeyOf(use.payload?.copiedAnimalKey ?? room.current?.picks?.[use.payload?.targetId]), { animals });
      copies.push({ animalKey: copied, useId: use.id ?? null, current: use === accepted && !use.withdrawn });
    }
    for (const grant of definition.grants({ choice, state, copies }))
      add(grant.animalKey, grant.owner, grant.subject, grant.origin, grant.state, grant.grantWindow, grant.sourceUseId, choice.animalKey);
  }
  return [...instances.values()].sort((left, right) => left.priority - right.priority
    || left.instanceId.localeCompare(right.instanceId));
}
