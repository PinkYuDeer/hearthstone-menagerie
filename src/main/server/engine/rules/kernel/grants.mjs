/** Grants are projections of choices and accepted copies, never synthetic uses.
 * Source: architecture §5.1 / D2, 1013/v2, confirmed 2026-11-03. */
import { animalKeyOf, GRANT_PRIORITY, KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { from, whole } from '#server/engine/rules/kernel/windows.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';

export const instanceIdFor = (origin, ownerId, animalKey) => `${origin}:${ownerId}:${animalKey}`;
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
const sameOwner = (left, right) => right.actorType === 'god'
  ? left.actorType === 'god' && left.ownerId === right.ownerId
  : left.actorType !== 'god' && left.playerId === right.playerId;
const excluded = (left, right) => left === right || right?.id != null && left.id === right.id;
const isParrot = use => { try { return animalKeyOf(use.animalKey) === 'parrot'; } catch { return false; } };

export function approvedCopy(room, owner, excludedUse = null) {
  return (room.current?.skills ?? []).find(use => !excluded(use, excludedUse)
    && sameOwner(use, owner) && isParrot(use)
    && kindOf(use) === 'copy' && use.status === 'approved');
}

/** Resolve the declared ability, retaining a withdrawn use's historical animal. */
export function animalForUse(room, use) {
  const selected = animalKeyOf(use.animalKey ?? room.current?.picks?.[use.playerId]);
  if (selected !== 'parrot' || kindOf(use) === 'copy') return selected;
  if (use.status === 'rejected' && use.payload?.copiedAnimalKey != null) {
    const historical = animalKeyOf(use.payload.copiedAnimalKey);
    if (historical === 'parrot') throw new RangeError('Parrot cannot copy parrot');
    return historical;
  }
  const copy = approvedCopy(room, use, use);
  if (!copy) throw new RangeError('Copied ability has no approved grant');
  const copied = animalKeyOf(copy.payload?.copiedAnimalKey ?? room.current?.picks?.[copy.payload?.targetId]);
  if (copied === 'parrot') throw new RangeError('Parrot cannot copy parrot');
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
  function add(animalKey, owner, subject, origin, state, grantWindow, sourceUseId = null) {
    const instanceId = instanceIdFor(origin, owner, animalKey), existing = instances.get(instanceId);
    if (existing?.state === 'active' || existing?.state === 'pendingBinding' && state === 'revoked') return;
    instances.set(instanceId, { instanceId, animalKey, owner, subject, origin,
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
    add(choice.animalKey, choice.owner, choice.subject, choice.origin, state, choice.window);
    const definition = animals === undefined ? loadAnimal(choice.animalKey)
      : animals.find(animal => animal.key === choice.animalKey);
    if (!definition?.grants) continue;
    const owner = choice.origin === 'symbiosis'
      ? { actorType: 'god', ownerId: choice.owner, playerId: choice.subject } : { playerId: choice.owner };
    const accepted = approvedCopy(room, owner);
    const copies = [];
    for (const use of room.current?.skills ?? []) {
      if (!sameOwner(use, owner) || kindOf(use) !== 'copy' || !isParrot(use)) continue;
      if (!['approved', 'rejected'].includes(use.status)) continue;
      const copied = animalKeyOf(use.payload?.copiedAnimalKey ?? room.current?.picks?.[use.payload?.targetId]);
      copies.push({ animalKey: copied, useId: use.id ?? null, current: use === accepted && !use.withdrawn });
    }
    for (const grant of definition.grants({ choice, state, copies }))
      add(grant.animalKey, grant.owner, grant.subject, grant.origin, grant.state, grant.grantWindow, grant.sourceUseId);
  }
  return [...instances.values()].sort((left, right) => left.priority - right.priority
    || left.instanceId.localeCompare(right.instanceId));
}
