/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationRoom} DeclarationRoom */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationUse} DeclarationUse */
/** @typedef {import('../shared/declaration-records.mjs').DeclarationReadRoom} DeclarationReadRoom */
/** @typedef {{params?: typeof KERNEL_PARAMS, animals?: readonly import('../declaration-types.js').AnimalDefinition[]}} GrantOptions */
/** Grants are projections of choices and accepted copies, never synthetic uses.
 * Source: architecture §5.1 / D2, confirmed 2026-11-03. */
import { animalKeyOf, GRANT_PRIORITY, KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { from, whole } from '#server/engine/rules/shared/windows.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { draftPick, resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { declarationUses, declarationReview, declarationIsActive } from '#server/engine/rules/shared/declaration-records.mjs';

export const instanceIdFor = (origin, ownerId, animalKey) => `${origin}:${ownerId}:${animalKey}`;
const kindOf = use => use.kind;
const sameOwner = (left, right) => right.actorType === 'god'
  ? left.actorType === 'god' && left.ownerId === right.ownerId
  : left.actorType !== 'god' && left.playerId === right.playerId;
const excluded = (left, right) => left === right || right?.id != null && left.id === right.id;
const grantProvider = (room, use, options) => {
  try {
    const selected = resolveSelectedAbility(room, use, options);
    return selected != null && isGrantProvider(selected, options);
  } catch { return false; }
};
const copyAllowed = (key, options) => {
  if (animalDefinitionFor(key, options)?.interactions.copy === 'forbidden') throw new RangeError('Ability cannot be copied');
  return key;
};

/** @param {DeclarationReadRoom} room
 * @param {GrantOptions} [options] */
export function approvedCopy(room, owner, excludedUse = null, options = {}) {
  const copy = declarationUses(room).find(use => !excluded(use, excludedUse)
    && sameOwner(use, owner) && grantProvider(room, use, options)
    && kindOf(use) === 'copy' && declarationReview(room, use)?.status === 'approved');
  // Do not fall through to a later duplicate approval when the original grant
  // is retired or interrupted; those rows never manufacture a replacement.
  return copy && declarationIsActive(room, copy)
    ? copy : undefined;
}

/** Resolve the declared ability, retaining a withdrawn use's historical animal. */
/** @param {DeclarationReadRoom} room
 * @param {GrantOptions} [options] */
export function animalForUse(room, use, options = {}) {
  const original = animalKeyOf(use.animalKey, options);
  const selected = resolveSelectedAbility(room, { animalKey: original,
    actorType: use.actorType, ownerId: use.ownerId, playerId: use.playerId }, options);
  if (selected == null) throw new RangeError('Ability form requires judge confirmation');
  if (!isGrantProvider(selected, options) || kindOf(use) === 'copy') return selected;
  if ((declarationReview(room, use)?.status === 'rejected' || use.withdrawal?.active || declarationReview(room, use)?.interruption) && use.payload?.copiedAnimalKey != null) {
    const historical = animalKeyOf(use.payload.copiedAnimalKey, options);
    return copyAllowed(historical, options);
  }
  const copy = use.sourceUseId == null && use.id == null ? approvedCopy(room, use, use, options)
    : declarationUses(room).find(row => row.id === use.sourceUseId && kindOf(row) === 'copy' && sameOwner(row, use) && declarationIsActive(room, row));
  if (!copy) throw new RangeError('Copied ability has no approved grant');
  const donor = copy.payload?.copiedAnimalKey;
  const copied = animalKeyOf(donor, options);
  copyAllowed(copied, options);
  if (use.payload?.copiedAnimalKey != null && animalKeyOf(use.payload.copiedAnimalKey, options) !== copied)
    throw new RangeError('Copied ability differs from its approved grant');
  return copied;
}

/** @param {DeclarationRoom} room
 * @param {typeof KERNEL_PARAMS} [params] */
export function symbiosisWindow(room, params = KERNEL_PARAMS) {
  const god = room.current?.god;
  const start = god != null && Object.hasOwn(god, 'effectStartRound')
    ? god.effectStartRound : room.meta?.gameNumber === 1 ? params.symbiosisFirstRound : 1;
  return from(start);
}

/** @param {DeclarationRoom} room
 * @param {GrantOptions} [options] */
export function deriveGrants(room, { params = KERNEL_PARAMS, animals } = {}) {
  const instances = new Map();
  function add(animalKey, owner, subject, origin, state, grantWindow, sourceUseId, selectedAnimalKey) {
    const instanceId = instanceIdFor(origin, owner, animalKey), existing = instances.get(instanceId);
    if (existing?.state === 'active' || existing?.state === 'pendingBinding' && state === 'revoked') return;
    instances.set(instanceId, { instanceId, animalKey, selectedAnimalKey, owner, subject, origin,
      priority: GRANT_PRIORITY[origin], grantWindow, state, sourceUseId });
  }
  /** @type {{ owner: string, subject: string | null, animalKey: ReturnType<typeof animalKeyOf>, origin: string, window: ReturnType<typeof whole> }[]} */
  const choices = (room.roster.players ?? []).filter(player => draftPick(room, player.id) != null)
    .map(player => ({ owner: player.id, subject: player.id,
      animalKey: animalKeyOf(draftPick(room, player.id), { animals }), origin: 'native', window: whole() }));
  const god = room.current?.god;
  if (room.roster?.god?.id != null && room.current?.records?.draft?.godAnimalKey != null) choices.push({ owner: room.roster?.god?.id,
    subject: room.current?.records?.decisions?.godBinding?.playerId ?? god?.boundPlayerId ?? null, animalKey: animalKeyOf(room.current.records?.draft?.godAnimalKey, { animals }),
    origin: 'symbiosis', window: symbiosisWindow(room, params) });
  for (const originalChoice of choices) {
    const selectedAnimalKey = originalChoice.animalKey;
    const source = originalChoice.origin === 'symbiosis'
      ? { actorType: 'god', ownerId: originalChoice.owner, playerId: originalChoice.subject, animalKey: selectedAnimalKey }
      : { playerId: originalChoice.owner, animalKey: selectedAnimalKey };
    const selectedDefinition = animalDefinitionFor(selectedAnimalKey, { animals });
    const effective = selectedDefinition ? resolveSelectedAbility(room, source, { animals }) : selectedAnimalKey;
    if (effective == null || originalChoice.origin === 'symbiosis'
      && [selectedDefinition, animalDefinitionFor(effective, { animals })]
        .some(definition => definition?.interactions.symbiosis === 'forbidden')) continue;
    const choice = { ...originalChoice, animalKey: effective };
    const state = choice.subject == null ? 'pendingBinding' : 'active';
    add(choice.animalKey, choice.owner, choice.subject, choice.origin, state, choice.window, null, selectedAnimalKey);
    const definition = animalDefinitionFor(choice.animalKey, { animals });
    if (!definition?.grants) continue;
    const owner = choice.origin === 'symbiosis'
      ? { actorType: 'god', ownerId: choice.owner, playerId: choice.subject } : { playerId: choice.owner };
    const accepted = approvedCopy(room, owner, null, { animals });
    const copies = [];
    for (const use of declarationUses(room)) {
      if (!sameOwner(use, owner) || kindOf(use) !== 'copy' || !grantProvider(room, use, { animals })) continue;
      const status = declarationReview(room, use)?.status;
      if (status !== 'approved' && status !== 'rejected') continue;
      const donor = use.payload?.copiedAnimalKey;
      const copied = copyAllowed(animalKeyOf(donor, { animals }), { animals });
      copies.push({ animalKey: copied, useId: use.id ?? null, current: use === accepted });
    }
    for (const grant of definition.grants({ choice, state, copies })) {
      if (grant.origin === 'symbiosis'
        && animalDefinitionFor(grant.animalKey, { animals })?.interactions.symbiosis === 'forbidden') continue;
      add(grant.animalKey, grant.owner, grant.subject, grant.origin, grant.state, grant.grantWindow, grant.sourceUseId, selectedAnimalKey);
    }
  }
  return [...instances.values()].sort((left, right) => left.priority - right.priority
    || left.instanceId.localeCompare(right.instanceId));
}
